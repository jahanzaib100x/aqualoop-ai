"""Simulation-only virtual device command processor for AquaLoop Digital Twin.

Strictly restricted to `mode = 'simulation'` sites and `device_kind = 'virtual'`
controllers. Never touches `real` sites or physical ESP32 hardware.

Reuses existing command, recovery run, telemetry, incident, and safety models so:
- Pending/dispatched/accepted commands follow legal PostgreSQL trigger transitions.
- `STOP` commands take priority, never clear `FAULT_LOCKED`, and supersede older `START`s.
- Expired, superseded, safety-locked, or uncommissioned autonomous `START`s are never executed.
- Completed recovery runs record `physical_completed_at` and `verify_after_utc` and emit
  persisted `source = 'simulated'` tank readings so existing `verify_operation` verifies
  recovery honestly from persisted measurements without ever fabricating `'verified'`.
- Re-running completion on an already-completed command is strictly idempotent (zero duplicate
  water transfers or readings).
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Literal, Mapping
from uuid import UUID

from app.db.context import AuthorizedSiteContext
from app.db.models import CommandRecord, PumpRecord, ensure_utc, format_utc_iso
from app.db.repositories import (
    CommandRepository,
    DeviceRepository,
    IncidentRepository,
    PumpRepository,
    RecoveryRunRepository,
    TankRepository,
    TelemetryRepository,
)
from app.domain.common import ZERO, ZERO_LITERS, quantize_liters
from app.errors import ConflictError, DomainValidationError, ForbiddenError, NotFoundError

DEFAULT_SIMULATED_FLOW_LITERS_PER_SECOND = Decimal("0.50")
MAX_SIMULATED_SETTLEMENT_SECONDS = 600


def _parse_settlement_seconds(details: Mapping[str, Any]) -> int:
    raw = details.get("settlement_seconds", 0)
    if isinstance(raw, bool) or not isinstance(raw, int) or not (0 <= raw <= MAX_SIMULATED_SETTLEMENT_SECONDS):
        raise DomainValidationError(
            f"details.settlement_seconds must be an integer between 0 and {MAX_SIMULATED_SETTLEMENT_SECONDS}."
        )
    return raw


def _parse_failure_reason(details: Mapping[str, Any]) -> str:
    raw = details.get("reason")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()[:200]
    return "simulated_pump_failure"


def _active_safety_fault_reason(
    pump: PumpRecord,
    safety_flags: Mapping[str, Any],
) -> str | None:
    if pump.locked:
        return pump.lock_reason or "physical_interlock_locked"
    if safety_flags.get("leak_detected"):
        return "leak_detected"
    if safety_flags.get("source_low"):
        return "source_low"
    if safety_flags.get("destination_full"):
        return "destination_full"
    return None


def _reject_or_fail_start_command(
    ctx: AuthorizedSiteContext,
    *,
    cmd: CommandRecord,
    pump: PumpRecord,
    reason: str,
    now_utc: datetime,
) -> dict[str, Any]:
    target_status: Literal["rejected", "failed"] = (
        "failed" if cmd.status == "accepted" else "rejected"
    )
    updated_cmd, _ = CommandRepository.transition_command_for_virtual_device(
        ctx,
        command_id=cmd.id,
        status=target_status,
        reason=reason,
        acked_at=now_utc,
    )
    failed_run = RecoveryRunRepository.mark_failed(
        ctx,
        command_id=cmd.id,
        failed_at=now_utc,
        verification_note=f"Simulated virtual device {target_status} START: {reason}",
    )
    PumpRepository.update_pump_simulated_state(
        ctx,
        pump_id=pump.id,
        reported_status="off",
        locked=None,
        observed_at=now_utc,
    )
    return {
        "simulated": True,
        "pump_id": str(pump.id),
        "device_id": str(pump.device_id),
        "command_id": str(updated_cmd.id),
        "action": updated_cmd.action,
        "command_status": updated_cmd.status,
        "ack_reason": updated_cmd.ack_reason,
        "pump_status": "off",
        "locked": pump.locked,
        "idempotent_replay": False,
        "water_transferred_liters": 0.0,
        "recovery_run_id": str(failed_run.id) if failed_run is not None else None,
        "recovery_run_status": failed_run.status if failed_run is not None else None,
    }


def process_simulation_pump_event(
    ctx: AuthorizedSiteContext,
    *,
    event_type: Literal["pump_complete", "pump_fail"],
    pump_id: UUID,
    command_id: UUID | None = None,
    liters: Decimal | None = None,
    details: Mapping[str, Any] | None = None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Advance a simulated virtual-device pump command (`pump_complete` or `pump_fail`)."""
    ctx.require_writable_manager()
    ctx.require_simulation_mode()

    ref_utc = ensure_utc(now_utc or datetime.now(timezone.utc), field_name="now_utc")
    event_details = dict(details) if details is not None else {}

    pump = PumpRepository.get_pump(ctx, pump_id=pump_id, for_update=True)
    if pump is None:
        raise NotFoundError("Pump not found.")

    device = DeviceRepository.get_device(ctx, device_id=pump.device_id)
    if device is None or device.device_kind != "virtual":
        raise ForbiddenError(
            "Simulation pump events are restricted to virtual devices on simulation sites.",
            code="SIMULATION_ONLY_ENDPOINT",
        )
    if device.status != "active":
        raise DomainValidationError(
            "Virtual controller device is not active.",
            code="SAFETY_PRECONDITION_FAILED",
        )

    # 1. Resolve target command (explicit command_id OR active command with STOP priority).
    cmd: CommandRecord | None = None
    if command_id is not None:
        cmd = CommandRepository.get_command(ctx, command_id=command_id, for_update=True)
        if cmd is None or cmd.pump_id != pump.id:
            raise NotFoundError("Pump command not found for target pump.")

        if event_type == "pump_complete" and cmd.status == "completed":
            existing_run = RecoveryRunRepository.get_by_command_id(ctx, command_id=cmd.id)
            return {
                "simulated": True,
                "pump_id": str(pump.id),
                "device_id": str(pump.device_id),
                "command_id": str(cmd.id),
                "action": cmd.action,
                "command_status": cmd.status,
                "ack_reason": cmd.ack_reason,
                "pump_status": pump.reported_status,
                "locked": pump.locked,
                "idempotent_replay": True,
                "water_transferred_liters": 0.0,
                "recovery_run_id": str(existing_run.id) if existing_run is not None else None,
                "recovery_run_status": existing_run.status if existing_run is not None else None,
            }

        if event_type == "pump_fail" and cmd.status == "failed":
            existing_run = RecoveryRunRepository.get_by_command_id(ctx, command_id=cmd.id)
            return {
                "simulated": True,
                "pump_id": str(pump.id),
                "device_id": str(pump.device_id),
                "command_id": str(cmd.id),
                "action": cmd.action,
                "command_status": cmd.status,
                "ack_reason": cmd.ack_reason,
                "pump_status": pump.reported_status,
                "locked": pump.locked,
                "idempotent_replay": True,
                "water_transferred_liters": 0.0,
                "recovery_run_id": str(existing_run.id) if existing_run is not None else None,
                "recovery_run_status": existing_run.status if existing_run is not None else None,
            }

        if cmd.status in ("completed", "failed", "rejected", "expired", "cancelled"):
            raise ConflictError(
                f"Cannot apply {event_type!r} to command already in terminal status {cmd.status!r}.",
                code="INVALID_COMMAND_TRANSITION",
            )
    else:
        cmd = CommandRepository.find_active_command_for_pump(
            ctx, pump_id=pump.id, for_update=True
        )

    # 2. Fallback when no active command exists (preserves backward compatibility safely).
    if cmd is None:
        if event_type == "pump_fail":
            reason = _parse_failure_reason(event_details)
            PumpRepository.update_pump_simulated_state(
                ctx,
                pump_id=pump.id,
                reported_status="off",
                locked=True,
                lock_reason=reason,
                observed_at=ref_utc,
            )
            inc = IncidentRepository.create_incident(
                ctx,
                incident_type="pump_fault",
                severity="critical",
                details={"simulated": True, "pump_id": str(pump.id), "reason": reason, **event_details},
            )
            return {
                "simulated": True,
                "pump_id": str(pump.id),
                "device_id": str(pump.device_id),
                "command_id": None,
                "status": "off",
                "pump_status": "off",
                "locked": True,
                "lock_reason": reason,
                "incident_id": str(inc.id),
                "water_transferred_liters": 0.0,
                "idempotent_replay": False,
            }

        # pump_complete with no active command: ensure pump is reported off without unlocking
        # any active interlock or fabricating any water transfer.
        PumpRepository.update_pump_simulated_state(
            ctx,
            pump_id=pump.id,
            reported_status="off",
            locked=None,
            observed_at=ref_utc,
        )
        return {
            "simulated": True,
            "pump_id": str(pump.id),
            "device_id": str(pump.device_id),
            "command_id": None,
            "status": "off",
            "pump_status": "off",
            "locked": pump.locked,
            "no_active_command": True,
            "water_transferred_liters": 0.0,
            "idempotent_replay": False,
        }

    # 3. Priority STOP handling (always executes, never clears FAULT_LOCKED, supersedes older STARTs).
    if cmd.action == "stop":
        updated_cmd, was_replay = CommandRepository.transition_command_for_virtual_device(
            ctx,
            command_id=cmd.id,
            status="completed",
            reason="simulated_stop_completed",
            acked_at=ref_utc,
        )
        superseded_ids: list[str] = []
        superseded_starts = CommandRepository.list_superseded_accepted_starts(
            ctx,
            pump_id=pump.id,
            stop_barrier_seq=pump.stop_barrier_seq,
        )
        for old_start in superseded_starts:
            CommandRepository.transition_command_for_virtual_device(
                ctx,
                command_id=old_start.id,
                status="failed",
                reason="superseded_by_newer_stop",
                acked_at=ref_utc,
            )
            RecoveryRunRepository.mark_failed(
                ctx,
                command_id=old_start.id,
                failed_at=ref_utc,
                verification_note="Simulated START superseded by newer STOP barrier.",
            )
            superseded_ids.append(str(old_start.id))

        # STOP strictly preserves existing lock state (never clears FAULT_LOCKED).
        PumpRepository.update_pump_simulated_state(
            ctx,
            pump_id=pump.id,
            reported_status="off",
            locked=None,
            observed_at=ref_utc,
        )
        return {
            "simulated": True,
            "pump_id": str(pump.id),
            "device_id": str(pump.device_id),
            "command_id": str(updated_cmd.id),
            "action": "stop",
            "command_status": updated_cmd.status,
            "ack_reason": updated_cmd.ack_reason,
            "status": "off",
            "pump_status": "off",
            "locked": pump.locked,
            "superseded_start_command_ids": superseded_ids,
            "water_transferred_liters": 0.0,
            "idempotent_replay": was_replay,
        }

    # 4. Simulated failure on an active START command.
    if event_type == "pump_fail":
        reason = _parse_failure_reason(event_details)
        updated_cmd, was_replay = CommandRepository.transition_command_for_virtual_device(
            ctx,
            command_id=cmd.id,
            status="failed",
            reason=reason,
            acked_at=ref_utc,
        )
        failed_run = RecoveryRunRepository.mark_failed(
            ctx,
            command_id=cmd.id,
            failed_at=ref_utc,
            verification_note=f"Simulated virtual pump failure: {reason}",
        )
        PumpRepository.update_pump_simulated_state(
            ctx,
            pump_id=pump.id,
            reported_status="off",
            locked=True,
            lock_reason=reason,
            observed_at=ref_utc,
        )
        inc = IncidentRepository.create_incident(
            ctx,
            incident_type="pump_fault",
            severity="critical",
            details={
                "simulated": True,
                "pump_id": str(pump.id),
                "command_id": str(updated_cmd.id),
                "reason": reason,
                **event_details,
            },
        )
        return {
            "simulated": True,
            "pump_id": str(pump.id),
            "device_id": str(pump.device_id),
            "command_id": str(updated_cmd.id),
            "action": "start",
            "command_status": updated_cmd.status,
            "ack_reason": updated_cmd.ack_reason,
            "status": "off",
            "pump_status": "off",
            "locked": True,
            "lock_reason": reason,
            "incident_id": str(inc.id),
            "recovery_run_id": str(failed_run.id) if failed_run is not None else None,
            "recovery_run_status": failed_run.status if failed_run is not None else None,
            "water_transferred_liters": 0.0,
            "idempotent_replay": was_replay,
        }

    # 5. Simulated completion on an active START command: enforce all safety & validity gates first.
    if cmd.status in ("pending", "dispatched") and cmd.expires_at <= ref_utc:
        expired_cmd = CommandRepository.expire_command_for_simulation(
            ctx,
            command_id=cmd.id,
            reason="simulated_command_expired",
        )
        failed_run = RecoveryRunRepository.mark_failed(
            ctx,
            command_id=cmd.id,
            failed_at=ref_utc,
            verification_note="Simulated START command expired before execution.",
        )
        PumpRepository.update_pump_simulated_state(
            ctx,
            pump_id=pump.id,
            reported_status="off",
            locked=None,
            observed_at=ref_utc,
        )
        return {
            "simulated": True,
            "pump_id": str(pump.id),
            "device_id": str(pump.device_id),
            "command_id": str(expired_cmd.id),
            "action": "start",
            "command_status": expired_cmd.status,
            "ack_reason": expired_cmd.ack_reason,
            "status": "off",
            "pump_status": "off",
            "locked": pump.locked,
            "recovery_run_id": str(failed_run.id) if failed_run is not None else None,
            "recovery_run_status": failed_run.status if failed_run is not None else None,
            "water_transferred_liters": 0.0,
            "idempotent_replay": False,
        }

    if cmd.stop_barrier_seq < pump.stop_barrier_seq:
        return _reject_or_fail_start_command(
            ctx,
            cmd=cmd,
            pump=pump,
            reason="superseded_by_newer_stop",
            now_utc=ref_utc,
        )

    safety_fault = _active_safety_fault_reason(pump, device.safety_flags or {})
    if safety_fault is not None:
        return _reject_or_fail_start_command(
            ctx,
            cmd=cmd,
            pump=pump,
            reason=safety_fault,
            now_utc=ref_utc,
        )

    if cmd.run_id is not None:
        # Autonomous agent-issued START strictly requires commissioned Circular V2 recovery pump.
        if (
            pump.pump_role != "recovery"
            or not pump.autonomous_allowed
            or not pump.safety_sensors_verified
            or pump.commissioned_at is None
        ):
            return _reject_or_fail_start_command(
                ctx,
                cmd=cmd,
                pump=pump,
                reason="pump_not_commissioned",
                now_utc=ref_utc,
            )

    settlement_seconds = _parse_settlement_seconds(event_details)

    # Transition command legally to completed (never fabricates recovery verification).
    updated_cmd, was_replay = CommandRepository.transition_command_for_virtual_device(
        ctx,
        command_id=cmd.id,
        status="completed",
        reason="simulated_runtime_completed",
        acked_at=ref_utc,
    )
    PumpRepository.update_pump_simulated_state(
        ctx,
        pump_id=pump.id,
        reported_status="off",
        locked=False,
        lock_reason=None,
        observed_at=ref_utc,
    )

    recovery_run = RecoveryRunRepository.get_by_command_id(
        ctx, command_id=updated_cmd.id, for_update=True
    )
    if recovery_run is None or was_replay:
        return {
            "simulated": True,
            "pump_id": str(pump.id),
            "device_id": str(pump.device_id),
            "command_id": str(updated_cmd.id),
            "action": "start",
            "command_status": updated_cmd.status,
            "ack_reason": updated_cmd.ack_reason,
            "status": "off",
            "pump_status": "off",
            "locked": False,
            "water_transferred_liters": 0.0,
            "recovery_run_id": str(recovery_run.id) if recovery_run is not None else None,
            "recovery_run_status": recovery_run.status if recovery_run is not None else None,
            "idempotent_replay": was_replay,
        }

    # Record completion & settlement window (status stays 'pending_verification').
    completed_run = RecoveryRunRepository.mark_physical_completed(
        ctx,
        command_id=updated_cmd.id,
        completed_at=ref_utc,
        settlement_seconds=settlement_seconds,
    )
    active_run = completed_run if completed_run is not None else recovery_run

    src_tank = TankRepository.get_tank(ctx, tank_id=active_run.source_tank_id, for_update=True)
    dst_tank = TankRepository.get_tank(ctx, tank_id=active_run.destination_tank_id, for_update=True)
    latest_readings = TelemetryRepository.get_latest_readings_by_tank(ctx)

    transferred = ZERO_LITERS
    src_after: Decimal | None = None
    dst_after: Decimal | None = None

    if src_tank is not None and dst_tank is not None:
        src_latest = latest_readings.get(src_tank.id)
        dst_latest = latest_readings.get(dst_tank.id)
        src_current = (
            src_latest.liters
            if src_latest is not None
            else (active_run.source_before_liters or ZERO_LITERS)
        )
        dst_current = (
            dst_latest.liters
            if dst_latest is not None
            else (active_run.destination_before_liters or ZERO_LITERS)
        )

        if bool(event_details.get("simulate_no_flow", False)):
            transferred = ZERO_LITERS
        else:
            requested_liters = (
                quantize_liters(liters)
                if liters is not None
                else quantize_liters(
                    Decimal(updated_cmd.duration_seconds or 10)
                    * DEFAULT_SIMULATED_FLOW_LITERS_PER_SECOND
                )
            )
            dst_headroom = max(ZERO, dst_tank.capacity_liters - dst_current)
            transferred = quantize_liters(max(ZERO, min(requested_liters, src_current, dst_headroom)))

        src_after = quantize_liters(max(ZERO, src_current - transferred))
        dst_after = quantize_liters(min(dst_tank.capacity_liters, dst_current + transferred))

        # Persist actual simulated post-completion tank readings so verify_operation measures real deltas.
        if src_tank.sensor_health not in ("invalid", "disconnected"):
            TelemetryRepository.insert_reading(
                ctx,
                tank_id=src_tank.id,
                liters=src_after,
                source="simulated",
                observed_at=ref_utc,
            )
            TankRepository.update_tank_sensor_health(
                ctx,
                tank_id=src_tank.id,
                sensor_health="ok",
                observed_at=ref_utc,
                sensor_fault_reason=None,
            )
        if dst_tank.sensor_health not in ("invalid", "disconnected"):
            TelemetryRepository.insert_reading(
                ctx,
                tank_id=dst_tank.id,
                liters=dst_after,
                source="simulated",
                observed_at=ref_utc,
            )
            TankRepository.update_tank_sensor_health(
                ctx,
                tank_id=dst_tank.id,
                sensor_health="ok",
                observed_at=ref_utc,
                sensor_fault_reason=None,
            )

    return {
        "simulated": True,
        "pump_id": str(pump.id),
        "device_id": str(pump.device_id),
        "command_id": str(updated_cmd.id),
        "action": "start",
        "command_status": updated_cmd.status,
        "ack_reason": updated_cmd.ack_reason,
        "status": "off",
        "pump_status": "off",
        "locked": False,
        "recovery_run_id": str(active_run.id),
        "recovery_run_status": active_run.status,
        "physical_completed_at": (
            format_utc_iso(active_run.physical_completed_at)
            if active_run.physical_completed_at is not None
            else None
        ),
        "verify_after_utc": (
            format_utc_iso(active_run.verify_after_utc)
            if active_run.verify_after_utc is not None
            else None
        ),
        "settlement_seconds": settlement_seconds,
        "ready_for_verification": settlement_seconds == 0,
        "water_transferred_liters": float(transferred),
        "source_after_liters": float(src_after) if src_after is not None else None,
        "destination_after_liters": float(dst_after) if dst_after is not None else None,
        "idempotent_replay": False,
    }
