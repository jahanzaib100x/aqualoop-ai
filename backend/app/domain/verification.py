"""Deterministic Circular V2 asynchronous recovery verification engine.

Enforces docs/AGENT_POLICY.md §2.3 #10, docs/HARDWARE_SPEC.md §2.4, and
docs/DATABASE_SCHEMA.md §3.16:
- Command acknowledgement (`ACK`) alone is NEVER proof of physical water movement.
- Rejects premature verification before `commands.status == 'completed'`,
  `physical_completed_at IS NOT NULL`, and `now_utc >= verify_after_utc`.
- Requires calibrated post-settlement `source` (grey) and `destination` (recovered)
  readings with `observed_at >= verify_after_utc` and `sensor_health == 'ok'`.
- Computes exact `Decimal` tank deltas and distinguishes `pending`, `acknowledged`,
  `physically_verified`, `unverified`, `failed`, and `unavailable` outcomes.
- Never claims recovered water is potable.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal

from app.db.context import SiteMode
from app.db.models import (
    CommandRecord,
    IncidentSeverity,
    ReadingRecord,
    RecoveryRunRecord,
    RecoveryRunStatus,
    TankRecord,
    ensure_decimal,
    ensure_utc,
)
from app.domain.common import (
    ZERO,
    ZERO_LITERS,
    is_reading_valid_for_tank,
    quantize_liters,
    sensor_fault_supersedes,
)

VerificationOutcome = Literal[
    "pending",
    "acknowledged",
    "physically_verified",
    "unverified",
    "failed",
    "unavailable",
]

DEFAULT_MIN_MEASURABLE_LITERS = Decimal("0.20")
DEFAULT_SENSOR_TOLERANCE_LITERS = Decimal("0.50")


@dataclass(frozen=True, slots=True)
class RecoveryVerificationInput:
    """Inputs for deterministic post-settlement recovery verification."""

    recovery_run: RecoveryRunRecord
    command: CommandRecord
    source_tank: TankRecord | None
    destination_tank: TankRecord | None
    source_after_reading: ReadingRecord | None
    destination_after_reading: ReadingRecord | None
    site_mode: SiteMode
    now_utc: datetime
    min_measurable_liters: Decimal = DEFAULT_MIN_MEASURABLE_LITERS
    sensor_tolerance_liters: Decimal = DEFAULT_SENSOR_TOLERANCE_LITERS


@dataclass(frozen=True, slots=True)
class RecoveryVerificationDecision:
    """Deterministic verification outcome and persistence instructions."""

    outcome: VerificationOutcome
    should_persist: bool
    new_recovery_status: RecoveryRunStatus
    source_after_liters: Decimal | None
    destination_after_liters: Decimal | None
    delta_source_liters: Decimal | None
    delta_destination_liters: Decimal | None
    verified_liters: Decimal | None
    should_open_incident: bool
    incident_severity: IncidentSeverity | None
    reason: str
    note: str
    seconds_until_verify_after: int | None = None


def evaluate_recovery_verification(
    inp: RecoveryVerificationInput,
) -> RecoveryVerificationDecision:
    """Evaluate a Circular V2 recovery run against calibrated post-settlement telemetry."""
    now_utc = ensure_utc(inp.now_utc, field_name="now_utc")
    min_measurable = ensure_decimal(
        inp.min_measurable_liters,
        field_name="min_measurable_liters",
        allow_zero=False,
    )
    tolerance = ensure_decimal(
        inp.sensor_tolerance_liters,
        field_name="sensor_tolerance_liters",
        allow_zero=True,
    )
    run = inp.recovery_run
    cmd = inp.command

    # 1. Already finalized recovery run -> idempotent return without re-writing.
    if run.status != "pending_verification":
        delta_src = (
            quantize_liters(run.source_before_liters - run.source_after_liters)
            if run.source_before_liters is not None and run.source_after_liters is not None
            else None
        )
        delta_dst = (
            quantize_liters(run.destination_after_liters - run.destination_before_liters)
            if run.destination_before_liters is not None
            and run.destination_after_liters is not None
            else None
        )
        if run.status in ("verified", "partial"):
            outcome: VerificationOutcome = "physically_verified"
        elif run.status == "unverified":
            outcome = "unverified"
        else:
            outcome = "failed"
        return RecoveryVerificationDecision(
            outcome=outcome,
            should_persist=False,
            new_recovery_status=run.status,
            source_after_liters=run.source_after_liters,
            destination_after_liters=run.destination_after_liters,
            delta_source_liters=delta_src,
            delta_destination_liters=delta_dst,
            verified_liters=run.verified_liters,
            should_open_incident=False,
            incident_severity=None,
            reason="already_finalized",
            note=(
                run.verification_note
                or "Recovery run was already finalized; recovered water is strictly non-potable."
            ),
        )

    # 2. Command reached a terminal failure/cancellation state -> fail recovery run.
    if cmd.status in ("failed", "rejected", "expired", "cancelled"):
        return RecoveryVerificationDecision(
            outcome="failed",
            should_persist=True,
            new_recovery_status="failed",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=ZERO_LITERS,
            should_open_incident=False,
            incident_severity=None,
            reason=f"command_{cmd.status}",
            note=f"Pump command ended in terminal status '{cmd.status}'; zero water recovery verified.",
        )

    # 3. Command not yet acknowledged by device -> pending.
    if cmd.status in ("pending", "dispatched"):
        return RecoveryVerificationDecision(
            outcome="pending",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="command_not_acknowledged",
            note=(
                f"Command status is '{cmd.status}'; device has not yet acknowledged or completed "
                "physical pumping."
            ),
        )

    # 4. Command acknowledged (in progress) -> ACK alone is NOT proof of water transfer.
    if cmd.status == "accepted":
        return RecoveryVerificationDecision(
            outcome="acknowledged",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="command_acknowledged_not_completed",
            note=(
                "Device acknowledged command execution, but physical completion and post-settlement "
                "calibrated tank measurements have not occurred. ACK alone is not proof of water movement."
            ),
        )

    # 5. Command completed: enforce physical completion + settlement window before measuring.
    if run.physical_completed_at is None or run.verify_after_utc is None:
        return RecoveryVerificationDecision(
            outcome="pending",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="missing_physical_completion_window",
            note="Physical completion timestamp and settlement deadline have not yet been recorded.",
        )

    if now_utc < run.verify_after_utc:
        remaining_s = max(1, int((run.verify_after_utc - now_utc).total_seconds()))
        return RecoveryVerificationDecision(
            outcome="pending",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="settlement_window_not_elapsed",
            note=(
                f"Settlement window has not elapsed ({remaining_s}s remaining until verify_after_utc). "
                "Verify asynchronously in a subsequent run."
            ),
            seconds_until_verify_after=remaining_s,
        )

    # 6. Validate calibrated tanks and healthy sensors.
    src_tank = inp.source_tank
    dst_tank = inp.destination_tank
    if src_tank is None or dst_tank is None:
        return RecoveryVerificationDecision(
            outcome="unavailable",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="recovery_tanks_missing",
            note="Source or destination tank record could not be resolved for verification.",
        )

    if not src_tank.is_calibrated or not dst_tank.is_calibrated:
        return RecoveryVerificationDecision(
            outcome="unavailable",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="recovery_tanks_uncalibrated",
            note="Both grey source and recovered destination tanks must be calibrated to verify transfer.",
        )

    if src_tank.sensor_health != "ok" or dst_tank.sensor_health != "ok":
        return RecoveryVerificationDecision(
            outcome="unavailable",
            should_persist=False,
            new_recovery_status="pending_verification",
            source_after_liters=None,
            destination_after_liters=None,
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=None,
            should_open_incident=False,
            incident_severity=None,
            reason="post_completion_sensor_unhealthy",
            note=(
                f"Sensor health must be 'ok' on both tanks (source={src_tank.sensor_health!r}, "
                f"destination={dst_tank.sensor_health!r})."
            ),
        )

    # 7. Require valid post-settlement readings (observed_at >= verify_after_utc).
    src_after = inp.source_after_reading
    dst_after = inp.destination_after_reading
    for label, tank, reading in (
        ("source", src_tank, src_after),
        ("destination", dst_tank, dst_after),
    ):
        if reading is None:
            return RecoveryVerificationDecision(
                outcome="unavailable",
                should_persist=False,
                new_recovery_status="pending_verification",
                source_after_liters=None,
                destination_after_liters=None,
                delta_source_liters=None,
                delta_destination_liters=None,
                verified_liters=None,
                should_open_incident=False,
                incident_severity=None,
                reason="awaiting_post_settlement_readings",
                note=(
                    f"No calibrated post-settlement reading available yet for {label} tank "
                    "(requires observed_at >= verify_after_utc)."
                ),
            )
        valid, invalid_reason = is_reading_valid_for_tank(
            reading,
            tank,
            site_id=run.site_id,
            site_mode=inp.site_mode,
            now_utc=now_utc,
        )
        if not valid or sensor_fault_supersedes(tank, reading):
            return RecoveryVerificationDecision(
                outcome="unavailable",
                should_persist=False,
                new_recovery_status="pending_verification",
                source_after_liters=None,
                destination_after_liters=None,
                delta_source_liters=None,
                delta_destination_liters=None,
                verified_liters=None,
                should_open_incident=False,
                incident_severity=None,
                reason="post_settlement_reading_invalid",
                note=f"Post-settlement reading for {label} tank is invalid ({invalid_reason or 'sensor_fault'}).",
            )
        if reading.observed_at.astimezone(timezone.utc) < run.verify_after_utc:
            return RecoveryVerificationDecision(
                outcome="unavailable",
                should_persist=False,
                new_recovery_status="pending_verification",
                source_after_liters=None,
                destination_after_liters=None,
                delta_source_liters=None,
                delta_destination_liters=None,
                verified_liters=None,
                should_open_incident=False,
                incident_severity=None,
                reason="awaiting_post_settlement_readings",
                note=(
                    f"Latest {label} tank reading precedes verify_after_utc; awaiting post-settlement telemetry."
                ),
            )

    assert src_after is not None and dst_after is not None

    # 8. Pre-run snapshots must exist to compute calibrated deltas.
    if run.source_before_liters is None or run.destination_before_liters is None:
        return RecoveryVerificationDecision(
            outcome="unverified",
            should_persist=True,
            new_recovery_status="unverified",
            source_after_liters=quantize_liters(src_after.liters),
            destination_after_liters=quantize_liters(dst_after.liters),
            delta_source_liters=None,
            delta_destination_liters=None,
            verified_liters=ZERO_LITERS,
            should_open_incident=True,
            incident_severity="warning",
            reason="missing_pre_run_snapshot",
            note="Pre-run tank snapshots were missing; recovery transfer cannot be verified.",
        )

    delta_source = quantize_liters(run.source_before_liters - src_after.liters)
    delta_dest = quantize_liters(dst_after.liters - run.destination_before_liters)

    # 9. Verify physical transfer volume and conservation bounds.
    if delta_dest < min_measurable or delta_source <= ZERO:
        return RecoveryVerificationDecision(
            outcome="unverified",
            should_persist=True,
            new_recovery_status="unverified",
            source_after_liters=quantize_liters(src_after.liters),
            destination_after_liters=quantize_liters(dst_after.liters),
            delta_source_liters=delta_source,
            delta_destination_liters=delta_dest,
            verified_liters=ZERO_LITERS,
            should_open_incident=True,
            incident_severity="warning",
            reason="insufficient_measured_transfer",
            note=(
                f"Measured transfer failed verification (delta_source={delta_source} L, "
                f"delta_dest={delta_dest} L, minimum required={min_measurable} L)."
            ),
        )

    if delta_dest > delta_source + tolerance:
        return RecoveryVerificationDecision(
            outcome="unverified",
            should_persist=True,
            new_recovery_status="unverified",
            source_after_liters=quantize_liters(src_after.liters),
            destination_after_liters=quantize_liters(dst_after.liters),
            delta_source_liters=delta_source,
            delta_destination_liters=delta_dest,
            verified_liters=ZERO_LITERS,
            should_open_incident=True,
            incident_severity="warning",
            reason="inconsistent_tank_deltas",
            note=(
                f"Destination gain ({delta_dest} L) exceeded source drop ({delta_source} L) "
                f"beyond tolerance ({tolerance} L); marked unverified."
            ),
        )

    verified_qty = quantize_liters(min(delta_dest, delta_source))
    unexplained_loss = delta_source - delta_dest
    loss_limit = max(tolerance, delta_source * Decimal("0.50"))
    if unexplained_loss > loss_limit:
        return RecoveryVerificationDecision(
            outcome="physically_verified",
            should_persist=True,
            new_recovery_status="partial",
            source_after_liters=quantize_liters(src_after.liters),
            destination_after_liters=quantize_liters(dst_after.liters),
            delta_source_liters=delta_source,
            delta_destination_liters=delta_dest,
            verified_liters=verified_qty,
            should_open_incident=True,
            incident_severity="warning",
            reason="partial_transfer_with_loss",
            note=(
                f"Partial non-potable transfer verified ({verified_qty} L), but unexplained "
                f"source-to-destination loss ({quantize_liters(unexplained_loss)} L) detected. "
                "Recovered water is strictly non-potable."
            ),
        )

    return RecoveryVerificationDecision(
        outcome="physically_verified",
        should_persist=True,
        new_recovery_status="verified",
        source_after_liters=quantize_liters(src_after.liters),
        destination_after_liters=quantize_liters(dst_after.liters),
        delta_source_liters=delta_source,
        delta_destination_liters=delta_dest,
        verified_liters=verified_qty,
        should_open_incident=False,
        incident_severity=None,
        reason="verified_nonpotable_transfer",
        note=(
            f"Physically verified {verified_qty} L non-potable recovery transfer from calibrated "
            "post-settlement tank deltas. Recovered water is non-potable only."
        ),
    )
