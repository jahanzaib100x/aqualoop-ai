"""Focused tests for J2 submission readiness:
1. Simulated circular recovery completion & existing verify_operation integration.
2. Duplicate completion prevention & terminal state conflict protection.
3. Simulation failure, STOP barrier priority, expiry, lock, and commissioning gates.
4. Real-site rejection of simulation operations + supervised manual-reading bench_test START.
5. Demo seed dry-run, confirmation gate, and idempotency logic.
6. Single-origin SPA routing without API interference, path traversal, or dotfile exposure.
"""

from __future__ import annotations

import json
import sys
import time
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterator
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jwt.algorithms import ECAlgorithm

from app.agent.tool_services import TrustedRunContext, WaterIntelligenceToolService
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings
from app.db.context import (
    AuthorizedSiteContext,
    authorize_member_role,
)
from app.db.models import (
    CommandRecord,
    DeviceRecord,
    IncidentRecord,
    PumpRecord,
    ReadingRecord,
    RecoveryRunRecord,
    SiteRecord,
    TankRecord,
)
from app.db.repositories import (
    CommandRepository,
    DeviceRepository,
    IncidentRepository,
    PumpRepository,
    RecoveryRunRepository,
    SiteRepository,
    TankRepository,
    TelemetryRepository,
)
from app.errors import ConflictError, ForbiddenError
from app.main import create_app
from app.services.virtual_device import process_simulation_pump_event

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "backend" / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import seed_demo_sites  # noqa: E402

TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
TEST_JWKS_URL = f"{TEST_ISSUER}/.well-known/jwks.json"
TEST_PEPPER = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"


class _InMemorySimState:
    """Deterministic in-memory store backing repository stubs for simulation & verification tests."""

    def __init__(self, *, site_mode: str = "simulation") -> None:
        self.now = datetime(2026, 12, 4, 10, 0, 0, tzinfo=timezone.utc)
        self.site_id = uuid4()
        self.user_id = uuid4()
        self.site_mode = site_mode

        self.grey_tank = TankRecord(
            id=uuid4(),
            site_id=self.site_id,
            name="Greywater Collection Tank",
            kind="grey",
            capacity_liters=Decimal("500.00"),
            is_calibrated=True,
            calibration_metadata={},
            sensor_health="ok",
            sensor_health_observed_at=self.now - timedelta(minutes=2),
            sensor_fault_reason=None,
            created_at=self.now - timedelta(days=1),
            updated_at=self.now - timedelta(minutes=2),
        )
        self.recovered_tank = TankRecord(
            id=uuid4(),
            site_id=self.site_id,
            name="Recovered Non-Potable Tank",
            kind="recovered",
            capacity_liters=Decimal("500.00"),
            is_calibrated=True,
            calibration_metadata={},
            sensor_health="ok",
            sensor_health_observed_at=self.now - timedelta(minutes=2),
            sensor_fault_reason=None,
            created_at=self.now - timedelta(days=1),
            updated_at=self.now - timedelta(minutes=2),
        )
        self.tanks: dict[UUID, TankRecord] = {
            self.grey_tank.id: self.grey_tank,
            self.recovered_tank.id: self.recovered_tank,
        }
        self.device = DeviceRecord(
            id=uuid4(),
            site_id=self.site_id,
            name="Virtual Digital Twin Controller",
            device_kind="virtual" if site_mode == "simulation" else "esp32",
            status="active",
            firmware_version="virtual-twin-1.0",
            last_boot_id=1,
            last_boot_session_id="sim00001",
            last_sequence=1,
            last_state_observed_at=self.now - timedelta(minutes=1),
            last_seen_at=self.now - timedelta(minutes=1),
            safety_flags={"leak_detected": False, "source_low": False, "destination_full": False},
            last_faults=[],
            created_at=self.now - timedelta(days=1),
            updated_at=self.now - timedelta(minutes=1),
            assigned_tank_ids=(self.grey_tank.id, self.recovered_tank.id),
        )
        self.pump = PumpRecord(
            id=uuid4(),
            site_id=self.site_id,
            device_id=self.device.id,
            name="Virtual Circular Recovery Pump",
            pump_role="recovery",
            source_tank_id=self.grey_tank.id,
            destination_tank_id=self.recovered_tank.id,
            max_runtime_seconds=120,
            required_safety_sensors=[
                "leak_probe",
                "source_low_float",
                "destination_full_float",
                "calibrated_level_sensors",
            ],
            safety_sensors_verified=True,
            autonomous_allowed=True,
            commissioned_at=self.now - timedelta(hours=2),
            commissioned_by=self.user_id,
            commissioning_evidence={"simulated": True},
            reported_status="off",
            locked=False,
            lock_reason=None,
            fault_flags=[],
            stop_barrier_seq=0,
            last_status_observed_at=self.now - timedelta(minutes=1),
            created_at=self.now - timedelta(days=1),
            updated_at=self.now - timedelta(minutes=1),
        )
        self.readings: list[ReadingRecord] = [
            ReadingRecord(
                id=uuid4(),
                site_id=self.site_id,
                tank_id=self.grey_tank.id,
                device_id=None,
                event_id=None,
                entered_by=None,
                liters=Decimal("260.00"),
                source="simulated",
                observed_at=self.now - timedelta(minutes=2),
                created_at=self.now - timedelta(minutes=2),
            ),
            ReadingRecord(
                id=uuid4(),
                site_id=self.site_id,
                tank_id=self.recovered_tank.id,
                device_id=None,
                event_id=None,
                entered_by=None,
                liters=Decimal("80.00"),
                source="simulated",
                observed_at=self.now - timedelta(minutes=2),
                created_at=self.now - timedelta(minutes=2),
            ),
        ]
        self.commands: dict[UUID, CommandRecord] = {}
        self.recovery_runs: dict[UUID, RecoveryRunRecord] = {}
        self.incidents: list[IncidentRecord] = []

    def add_start_command(
        self,
        *,
        duration_seconds: int = 60,
        status: str = "pending",
        expires_in_seconds: int = 60,
        run_id: UUID | None = None,
        stop_barrier_seq: int | None = None,
        with_recovery_run: bool = True,
    ) -> tuple[CommandRecord, RecoveryRunRecord | None]:
        cmd = CommandRecord(
            id=uuid4(),
            site_id=self.site_id,
            pump_id=self.pump.id,
            action="start",
            duration_seconds=duration_seconds,
            expires_at=self.now + timedelta(seconds=expires_in_seconds),
            status=status,  # type: ignore[arg-type]
            stop_barrier_seq=(
                self.pump.stop_barrier_seq if stop_barrier_seq is None else stop_barrier_seq
            ),
            idempotency_key=f"cmd-{uuid4()}",
            request_payload_hash="a" * 64,
            run_id=run_id,
            issued_by=None if run_id is not None else self.user_id,
            dispatch_attempts=1 if status in ("dispatched", "accepted", "completed", "failed") else 0,
            last_dispatched_at=self.now if status != "pending" else None,
            dispatch_lease_expires_at=None,
            ack_reason=None,
            acked_at=self.now if status in ("accepted", "completed", "failed") else None,
            created_at=self.now - timedelta(seconds=5),
        )
        self.commands[cmd.id] = cmd
        rr: RecoveryRunRecord | None = None
        if with_recovery_run:
            rr = RecoveryRunRecord(
                id=uuid4(),
                site_id=self.site_id,
                command_id=cmd.id,
                source_tank_id=self.grey_tank.id,
                destination_tank_id=self.recovered_tank.id,
                source_before_liters=Decimal("260.00"),
                source_after_liters=None,
                destination_before_liters=Decimal("80.00"),
                destination_after_liters=None,
                verified_liters=None,
                physical_completed_at=None,
                verify_after_utc=None,
                status="pending_verification",
                verification_note=None,
                verified_at=None,
                created_at=self.now - timedelta(seconds=5),
            )
            self.recovery_runs[cmd.id] = rr
        return cmd, rr

    def add_stop_command(self) -> CommandRecord:
        self.pump = replace(self.pump, stop_barrier_seq=self.pump.stop_barrier_seq + 1)
        cmd = CommandRecord(
            id=uuid4(),
            site_id=self.site_id,
            pump_id=self.pump.id,
            action="stop",
            duration_seconds=None,
            expires_at=self.now + timedelta(seconds=60),
            status="pending",
            stop_barrier_seq=self.pump.stop_barrier_seq,
            idempotency_key=f"stop-{uuid4()}",
            request_payload_hash="b" * 64,
            run_id=None,
            issued_by=self.user_id,
            dispatch_attempts=0,
            last_dispatched_at=None,
            dispatch_lease_expires_at=None,
            ack_reason=None,
            acked_at=None,
            created_at=self.now - timedelta(seconds=2),
        )
        self.commands[cmd.id] = cmd
        return cmd

    def make_ctx(self) -> AuthorizedSiteContext:
        return AuthorizedSiteContext(
            conn=None,  # type: ignore[arg-type]
            user_id=self.user_id,
            site_id=self.site_id,
            role="manager",
            site_mode=self.site_mode,  # type: ignore[arg-type]
            read_only=False,
        )

    def patch_repositories(self, monkeypatch: pytest.MonkeyPatch) -> None:
        state = self

        monkeypatch.setattr(
            PumpRepository,
            "get_pump",
            staticmethod(lambda _ctx, *, pump_id, for_update=False: state.pump if pump_id == state.pump.id else None),
        )
        monkeypatch.setattr(
            DeviceRepository,
            "get_device",
            staticmethod(lambda _ctx, *, device_id: state.device if device_id == state.device.id else None),
        )
        monkeypatch.setattr(
            TankRepository,
            "get_tank",
            staticmethod(lambda _ctx, *, tank_id, for_update=False: state.tanks.get(tank_id)),
        )

        def _update_tank_health(_ctx, *, tank_id, sensor_health, observed_at, sensor_fault_reason=None):
            t = state.tanks.get(tank_id)
            if t is None:
                return None
            updated = replace(
                t,
                sensor_health=sensor_health,
                sensor_health_observed_at=observed_at,
                sensor_fault_reason=sensor_fault_reason,
            )
            state.tanks[tank_id] = updated
            return updated

        monkeypatch.setattr(TankRepository, "update_tank_sensor_health", staticmethod(_update_tank_health))

        def _update_pump_sim(
            _ctx,
            *,
            pump_id,
            reported_status,
            locked=None,
            lock_reason=None,
            clear_fault_flags=False,
            observed_at,
        ):
            if pump_id != state.pump.id:
                return False
            updates: dict[str, Any] = {
                "reported_status": reported_status,
                "last_status_observed_at": observed_at,
            }
            if locked is not None:
                updates["locked"] = locked
                updates["lock_reason"] = lock_reason
                if clear_fault_flags:
                    updates["fault_flags"] = []
            state.pump = replace(state.pump, **updates)
            return True

        monkeypatch.setattr(PumpRepository, "update_pump_simulated_state", staticmethod(_update_pump_sim))

        monkeypatch.setattr(
            CommandRepository,
            "get_command",
            staticmethod(lambda _ctx, *, command_id, for_update=False: state.commands.get(command_id)),
        )

        def _find_active(_ctx, *, pump_id, for_update=True):
            cands = [
                c
                for c in state.commands.values()
                if c.pump_id == pump_id and c.status in ("pending", "dispatched", "accepted")
            ]
            cands.sort(key=lambda c: (0 if c.action == "stop" else 1, c.created_at, str(c.id)))
            return cands[0] if cands else None

        monkeypatch.setattr(CommandRepository, "find_active_command_for_pump", staticmethod(_find_active))

        def _superseded(_ctx, *, pump_id, stop_barrier_seq):
            return [
                c
                for c in state.commands.values()
                if c.pump_id == pump_id
                and c.action == "start"
                and c.status == "accepted"
                and c.stop_barrier_seq < stop_barrier_seq
            ]

        monkeypatch.setattr(CommandRepository, "list_superseded_accepted_starts", staticmethod(_superseded))

        def _expire(_ctx, *, command_id, reason="simulated_command_expired"):
            c = state.commands[command_id]
            updated = replace(c, status="expired", ack_reason=reason)
            state.commands[command_id] = updated
            return updated

        monkeypatch.setattr(CommandRepository, "expire_command_for_simulation", staticmethod(_expire))

        def _transition(_ctx, *, command_id, status, reason=None, acked_at=None):
            c = state.commands[command_id]
            if c.status == status and status in ("rejected", "completed", "failed"):
                return c, True
            if c.status in ("rejected", "completed", "failed", "expired", "cancelled"):
                raise ConflictError("Invalid transition", code="INVALID_COMMAND_TRANSITION")
            attempts = c.dispatch_attempts + (1 if c.status == "pending" else 0)
            updated = replace(
                c,
                status=status,
                dispatch_attempts=attempts,
                last_dispatched_at=c.last_dispatched_at or acked_at or state.now,
                ack_reason=reason,
                acked_at=acked_at or state.now,
            )
            state.commands[command_id] = updated
            return updated, False

        monkeypatch.setattr(
            CommandRepository, "transition_command_for_virtual_device", staticmethod(_transition)
        )

        monkeypatch.setattr(
            RecoveryRunRepository,
            "get_by_command_id",
            staticmethod(lambda _ctx, *, command_id, for_update=False: state.recovery_runs.get(command_id)),
        )

        def _mark_phys(_ctx, *, command_id, completed_at, settlement_seconds=15):
            rr = state.recovery_runs.get(command_id)
            if rr is None or rr.status != "pending_verification":
                return None
            updated = replace(
                rr,
                physical_completed_at=completed_at,
                verify_after_utc=completed_at + timedelta(seconds=settlement_seconds),
            )
            state.recovery_runs[command_id] = updated
            return updated

        monkeypatch.setattr(RecoveryRunRepository, "mark_physical_completed", staticmethod(_mark_phys))

        def _mark_failed(_ctx, *, command_id, failed_at, verification_note=None):
            rr = state.recovery_runs.get(command_id)
            if rr is None or rr.status != "pending_verification":
                return None
            updated = replace(
                rr,
                status="failed",
                verified_at=failed_at,
                verification_note=verification_note,
            )
            state.recovery_runs[command_id] = updated
            return updated

        monkeypatch.setattr(RecoveryRunRepository, "mark_failed", staticmethod(_mark_failed))

        def _record_ver(
            _ctx,
            *,
            recovery_run_id,
            status,
            source_after_liters,
            destination_after_liters,
            verified_liters,
            verified_at,
            verification_note=None,
        ):
            for cmd_id, rr in state.recovery_runs.items():
                if rr.id == recovery_run_id and rr.status == "pending_verification":
                    updated = replace(
                        rr,
                        status=status,
                        source_after_liters=source_after_liters,
                        destination_after_liters=destination_after_liters,
                        verified_liters=verified_liters,
                        verified_at=verified_at,
                        verification_note=verification_note,
                    )
                    state.recovery_runs[cmd_id] = updated
                    return updated
            return None

        monkeypatch.setattr(RecoveryRunRepository, "record_verification_result", staticmethod(_record_ver))

        def _latest_readings(_ctx):
            by_tank: dict[UUID, ReadingRecord] = {}
            for r in sorted(state.readings, key=lambda x: (x.observed_at, x.created_at)):
                by_tank[r.tank_id] = r
            return by_tank

        monkeypatch.setattr(TelemetryRepository, "get_latest_readings_by_tank", staticmethod(_latest_readings))

        def _insert_reading(_ctx, *, tank_id, liters, source, observed_at, device_id=None, event_id=None, entered_by=None):
            rec = ReadingRecord(
                id=uuid4(),
                site_id=state.site_id,
                tank_id=tank_id,
                device_id=device_id,
                event_id=event_id,
                entered_by=entered_by,
                liters=Decimal(str(liters)),
                source=source,
                observed_at=observed_at,
                created_at=observed_at,
            )
            state.readings.append(rec)
            return rec

        monkeypatch.setattr(TelemetryRepository, "insert_reading", staticmethod(_insert_reading))

        def _list_readings(_ctx, *, tank_id=None, since_utc=None, until_utc=None, limit=100, offset=0, ascending=False):
            items = [
                r
                for r in state.readings
                if (tank_id is None or r.tank_id == tank_id)
                and (since_utc is None or r.observed_at >= since_utc)
                and (until_utc is None or r.observed_at <= until_utc)
            ]
            items.sort(key=lambda x: (x.observed_at, x.created_at), reverse=not ascending)
            return items[offset : offset + limit]

        monkeypatch.setattr(TelemetryRepository, "list_readings", staticmethod(_list_readings))

        def _find_open_inc(_ctx, *, incident_type, run_id=None):
            for inc in state.incidents:
                if inc.status == "open" and inc.type == incident_type:
                    return inc
            return None

        monkeypatch.setattr(IncidentRepository, "find_open_incident_by_type", staticmethod(_find_open_inc))

        def _create_inc(_ctx, *, incident_type, severity, details=None, run_id=None):
            inc = IncidentRecord(
                id=uuid4(),
                site_id=state.site_id,
                type=incident_type,
                severity=severity,
                status="open",
                details=dict(details or {}),
                run_id=run_id,
                resolved_by=None,
                resolution_note=None,
                resolved_at=None,
                created_at=state.now,
            )
            state.incidents.append(inc)
            return inc

        monkeypatch.setattr(IncidentRepository, "create_incident", staticmethod(_create_inc))


# =============================================================================
# 1. Simulation recovery completion and existing verify_operation verification
# =============================================================================


def test_simulation_recovery_completion_and_verify_operation_end_to_end(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    cmd, _rr = sim.add_start_command(duration_seconds=60)

    summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        liters=Decimal("40.00"),
        details={"settlement_seconds": 0},
        now_utc=sim.now,
    )

    # Virtual completion NEVER fabricates 'verified'; it persists simulated readings & settlement window.
    assert summary["simulated"] is True
    assert summary["command_status"] == "completed"
    assert summary["recovery_run_status"] == "pending_verification"
    assert summary["water_transferred_liters"] == 40.0
    assert summary["source_after_liters"] == 220.0
    assert summary["destination_after_liters"] == 120.0
    assert summary["ready_for_verification"] is True
    assert summary["idempotent_replay"] is False
    assert len(sim.readings) == 4
    assert all(r.source == "simulated" for r in sim.readings[-2:])

    # Existing verify_operation verifies the recovery honestly from persisted simulated readings.
    @contextmanager
    def _tx(_read_only: bool) -> Iterator[AuthorizedSiteContext]:
        yield sim.make_ctx()

    tool_svc = WaterIntelligenceToolService(
        trusted_ctx=TrustedRunContext(
            site_id=sim.site_id,
            site_mode="simulation",
            run_id=uuid4(),
            trigger="verify_recovery",
            actor_user_id=sim.user_id,
            started_at=sim.now,
        ),
        site_tx_factory=_tx,
        clock=lambda: sim.now + timedelta(seconds=1),
    )
    ver = tool_svc.verify_operation(command_id=cmd.id)

    assert ver.verification_outcome == "physically_verified"
    assert ver.physically_verified is True
    assert ver.recovery_status == "verified"
    assert ver.verified_liters == Decimal("40.00")
    assert ver.delta_source_liters == Decimal("40.00")
    assert ver.delta_destination_liters == Decimal("40.00")
    assert sim.recovery_runs[cmd.id].status == "verified"


def test_simulation_no_flow_marks_unverified_and_opens_incident(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    cmd, _ = sim.add_start_command(duration_seconds=30)

    summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        details={"simulate_no_flow": True, "settlement_seconds": 0},
        now_utc=sim.now,
    )
    assert summary["water_transferred_liters"] == 0.0
    assert summary["recovery_run_status"] == "pending_verification"

    @contextmanager
    def _tx(_read_only: bool) -> Iterator[AuthorizedSiteContext]:
        yield sim.make_ctx()

    tool_svc = WaterIntelligenceToolService(
        trusted_ctx=TrustedRunContext(
            site_id=sim.site_id,
            site_mode="simulation",
            run_id=uuid4(),
            trigger="verify_recovery",
            actor_user_id=sim.user_id,
            started_at=sim.now,
        ),
        site_tx_factory=_tx,
        clock=lambda: sim.now + timedelta(seconds=1),
    )
    ver = tool_svc.verify_operation(command_id=cmd.id)

    assert ver.verification_outcome == "unverified"
    assert ver.physically_verified is False
    assert ver.recovery_status == "unverified"
    assert ver.incident_id is not None
    assert any(inc.type == "recovery_unverified" for inc in sim.incidents)


def test_simulation_settlement_window_keeps_verification_pending(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    cmd, _ = sim.add_start_command(duration_seconds=20)

    summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        liters=Decimal("10.00"),
        details={"settlement_seconds": 15},
        now_utc=sim.now,
    )
    assert summary["ready_for_verification"] is False

    @contextmanager
    def _tx(_read_only: bool) -> Iterator[AuthorizedSiteContext]:
        yield sim.make_ctx()

    tool_svc = WaterIntelligenceToolService(
        trusted_ctx=TrustedRunContext(
            site_id=sim.site_id,
            site_mode="simulation",
            run_id=uuid4(),
            trigger="verify_recovery",
            actor_user_id=sim.user_id,
            started_at=sim.now,
        ),
        site_tx_factory=_tx,
        clock=lambda: sim.now + timedelta(seconds=5),
    )
    ver = tool_svc.verify_operation(command_id=cmd.id)
    assert ver.verification_outcome == "pending"
    assert ver.reason == "settlement_window_not_elapsed"


# =============================================================================
# 2. Duplicate completion prevention & terminal state conflict protection
# =============================================================================


def test_duplicate_pump_complete_is_idempotent_with_zero_extra_transfer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    cmd, _ = sim.add_start_command(duration_seconds=40)

    first = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        liters=Decimal("25.00"),
        now_utc=sim.now,
    )
    assert first["idempotent_replay"] is False
    assert first["water_transferred_liters"] == 25.0
    readings_after_first = len(sim.readings)

    replay = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        liters=Decimal("25.00"),
        now_utc=sim.now + timedelta(seconds=2),
    )
    assert replay["idempotent_replay"] is True
    assert replay["water_transferred_liters"] == 0.0
    assert replay["command_status"] == "completed"
    assert len(sim.readings) == readings_after_first


def test_pump_complete_on_failed_command_raises_conflict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    cmd, _ = sim.add_start_command(duration_seconds=30)

    process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_fail",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        now_utc=sim.now,
    )
    with pytest.raises(ConflictError) as exc_info:
        process_simulation_pump_event(
            sim.make_ctx(),
            event_type="pump_complete",
            pump_id=sim.pump.id,
            command_id=cmd.id,
            now_utc=sim.now + timedelta(seconds=1),
        )
    assert exc_info.value.code == "INVALID_COMMAND_TRANSITION"


# =============================================================================
# 3. Simulation failure, STOP priority/barrier, expiry, lock, and commissioning
# =============================================================================


def test_simulation_pump_fail_locks_pump_fails_recovery_and_opens_incident(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    cmd, _ = sim.add_start_command(duration_seconds=30)

    summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_fail",
        pump_id=sim.pump.id,
        command_id=cmd.id,
        details={"reason": "simulated_dry_run_fault"},
        now_utc=sim.now,
    )
    assert summary["simulated"] is True
    assert summary["command_status"] == "failed"
    assert summary["locked"] is True
    assert summary["recovery_run_status"] == "failed"
    assert summary["water_transferred_liters"] == 0.0
    assert sim.pump.locked is True
    assert len(sim.readings) == 2
    assert any(
        inc.type == "pump_fault" and inc.details.get("simulated") is True
        for inc in sim.incidents
    )


def test_simulation_stop_takes_priority_preserves_lock_and_supersedes_accepted_start(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)
    # Existing accepted START before STOP barrier increment, plus locked pump.
    old_start, _ = sim.add_start_command(duration_seconds=60, status="accepted", stop_barrier_seq=0)
    sim.pump = replace(sim.pump, locked=True, lock_reason="simulated_leak_detected")
    stop_cmd = sim.add_stop_command()

    summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        now_utc=sim.now,
    )
    assert summary["action"] == "stop"
    assert summary["command_id"] == str(stop_cmd.id)
    assert summary["command_status"] == "completed"
    # STOP NEVER clears FAULT_LOCKED.
    assert summary["locked"] is True
    assert sim.pump.locked is True
    assert str(old_start.id) in summary["superseded_start_command_ids"]
    assert sim.commands[old_start.id].status == "failed"
    assert sim.recovery_runs[old_start.id].status == "failed"
    assert summary["water_transferred_liters"] == 0.0


def test_simulation_rejects_expired_and_uncommissioned_autonomous_start(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="simulation")
    sim.patch_repositories(monkeypatch)

    expired_cmd, _ = sim.add_start_command(duration_seconds=30, expires_in_seconds=-5)
    exp_summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=expired_cmd.id,
        now_utc=sim.now,
    )
    assert exp_summary["command_status"] == "expired"
    assert exp_summary["recovery_run_status"] == "failed"
    assert exp_summary["water_transferred_liters"] == 0.0

    # Disarm autonomous_allowed -> autonomous START (run_id set) must be rejected.
    sim.pump = replace(sim.pump, autonomous_allowed=False)
    auto_cmd, _ = sim.add_start_command(duration_seconds=30, run_id=uuid4())
    auto_summary = process_simulation_pump_event(
        sim.make_ctx(),
        event_type="pump_complete",
        pump_id=sim.pump.id,
        command_id=auto_cmd.id,
        now_utc=sim.now,
    )
    assert auto_summary["command_status"] == "rejected"
    assert auto_summary["ack_reason"] == "pump_not_commissioned"
    assert auto_summary["recovery_run_status"] == "failed"
    assert auto_summary["water_transferred_liters"] == 0.0


# =============================================================================
# 4. Real-site rejection of simulation + supervised manual bench_test START
# =============================================================================


def test_real_site_rejects_simulation_virtual_device_operations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sim = _InMemorySimState(site_mode="real")
    sim.patch_repositories(monkeypatch)
    with pytest.raises(ForbiddenError) as exc_info:
        process_simulation_pump_event(
            sim.make_ctx(),
            event_type="pump_complete",
            pump_id=sim.pump.id,
            now_utc=sim.now,
        )
    assert exc_info.value.code == "SIMULATION_ONLY_ENDPOINT"


def _build_api_client(
    *,
    role_map: dict[tuple[UUID, UUID], tuple[str, str]],
    frontend_dist_dir: Path | None = None,
) -> tuple[TestClient, Any]:
    priv = ec.generate_private_key(ec.SECP256R1())
    jwk = json.loads(ECAlgorithm.to_jwk(priv.public_key()))
    jwk["kid"] = "sub-test-1"
    jwk["alg"] = "ES256"
    jwk["use"] = "sig"

    settings = Settings(
        _env_file=None,
        database_url=None,
        supabase_url="https://example-project.supabase.co",
        supabase_jwks_url=TEST_JWKS_URL,
        supabase_jwt_issuer=TEST_ISSUER,
        supabase_jwt_audience="authenticated",
        device_secret_pepper=TEST_PEPPER,
        frontend_dist_dir=str(frontend_dist_dir) if frontend_dist_dir is not None else None,
    )
    app = create_app(settings)
    app.state.jwt_verifier = SupabaseJWTVerifier(
        settings,
        jwks_fetcher=lambda _url: {"keys": [jwk]},
    )

    class _StubCtxMgr:
        @contextmanager
        def user_site(self, *, user_id, site_id, required_role="resident", read_only=True):
            entry = role_map.get((user_id, site_id))
            if entry is None:
                raise ForbiddenError("No access")
            actual_role, site_mode = entry
            role = authorize_member_role(
                actual_role=actual_role,
                required_role=required_role,
                write_operation=not read_only,
            )
            yield AuthorizedSiteContext(
                conn=None,  # type: ignore[arg-type]
                user_id=user_id,
                site_id=site_id,
                role=role,
                site_mode=site_mode,  # type: ignore[arg-type]
                read_only=read_only,
            )

        @contextmanager
        def manager_site(self, *, user_id, site_id, read_only=False):
            with self.user_site(
                user_id=user_id, site_id=site_id, required_role="manager", read_only=read_only
            ) as ctx:
                yield ctx

    app.state.db_context = _StubCtxMgr()

    def _bearer(uid: UUID) -> dict[str, str]:
        now = int(time.time())
        token = jwt.encode(
            {
                "sub": str(uid),
                "iss": TEST_ISSUER,
                "aud": "authenticated",
                "iat": now,
                "exp": now + 300,
            },
            priv,
            algorithm="ES256",
            headers={"kid": "sub-test-1"},
        )
        return {"Authorization": f"Bearer {token}"}

    return TestClient(app), _bearer


def test_real_bench_test_start_allows_fresh_manual_reading_but_blocks_faults(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    site_id = uuid4()
    user_id = uuid4()
    tank_id = uuid4()
    device_id = uuid4()
    pump_id = uuid4()
    now_utc = datetime.now(timezone.utc)

    client, bearer = _build_api_client(role_map={(user_id, site_id): ("manager", "real")})

    # Real site rejects simulation/events with 403 SIMULATION_ONLY_ENDPOINT.
    sim_resp = client.post(
        f"/api/v1/sites/{site_id}/simulation/events",
        headers=bearer(user_id),
        json={"type": "pump_complete", "pump_id": str(pump_id)},
    )
    assert sim_resp.status_code == 403
    assert sim_resp.json()["error"]["code"] == "SIMULATION_ONLY_ENDPOINT"

    bench_tank = TankRecord(
        id=tank_id,
        site_id=site_id,
        name="Bench Fresh Container (Manual Level)",
        kind="fresh",
        capacity_liters=Decimal("20.00"),
        is_calibrated=False,
        calibration_metadata={},
        sensor_health="unknown",
        sensor_health_observed_at=None,
        sensor_fault_reason=None,
        created_at=now_utc,
        updated_at=now_utc,
    )
    bench_device = DeviceRecord(
        id=device_id,
        site_id=site_id,
        name="ESP32 Bench Safety Node",
        device_kind="esp32",
        status="active",
        firmware_version="0.1.0-smart-v1",
        last_boot_id=1,
        last_boot_session_id="esp00001",
        last_sequence=1,
        last_state_observed_at=now_utc,
        last_seen_at=now_utc,
        safety_flags={"leak_detected": False},
        last_faults=[],
        created_at=now_utc,
        updated_at=now_utc,
    )
    bench_pump = PumpRecord(
        id=pump_id,
        site_id=site_id,
        device_id=device_id,
        name="Smart V1 Supervised Bench Pump",
        pump_role="bench_test",
        source_tank_id=tank_id,
        destination_tank_id=None,
        max_runtime_seconds=30,
        required_safety_sensors=["leak_probe"],
        safety_sensors_verified=False,
        autonomous_allowed=False,
        commissioned_at=None,
        commissioned_by=None,
        commissioning_evidence=None,
        reported_status="off",
        locked=False,
        lock_reason=None,
        fault_flags=[],
        stop_barrier_seq=0,
        last_status_observed_at=now_utc,
        created_at=now_utc,
        updated_at=now_utc,
    )
    site_rec = SiteRecord(
        id=site_id,
        name="AquaLoop Physical Prototype",
        mode="real",
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("12.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=30,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=Decimal("1.5000"),
        stale_threshold_seconds=3600,
        nonpotable_reuse_approved=False,
        nonpotable_demand_share=Decimal("0.000"),
        approved_nonpotable_daily_cap_liters=Decimal("0.00"),
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=now_utc,
        updated_at=now_utc,
    )
    manual_reading = ReadingRecord(
        id=uuid4(),
        site_id=site_id,
        tank_id=tank_id,
        device_id=None,
        event_id=None,
        entered_by=user_id,
        liters=Decimal("12.00"),
        source="manual",
        observed_at=now_utc - timedelta(minutes=2),
        created_at=now_utc - timedelta(minutes=2),
    )

    monkeypatch.setattr(PumpRepository, "get_pump", staticmethod(lambda _c, *, pump_id, for_update=False: bench_pump))
    monkeypatch.setattr(CommandRepository, "_check_idempotency", staticmethod(lambda *_a, **_kw: None))
    monkeypatch.setattr(DeviceRepository, "get_device", staticmethod(lambda _c, *, device_id: bench_device))
    monkeypatch.setattr(SiteRepository, "get_site", staticmethod(lambda _c: site_rec))
    monkeypatch.setattr("app.routers.operations.fetch_one_dict", lambda *_a, **_kw: None)
    monkeypatch.setattr(TankRepository, "get_tank", staticmethod(lambda _c, *, tank_id: bench_tank))
    monkeypatch.setattr(
        TelemetryRepository,
        "get_latest_readings_by_tank",
        staticmethod(lambda _c: {tank_id: manual_reading}),
    )

    def _enqueue_start(_c, *, pump_id, duration_seconds, expires_at, idempotency_key, request_payload_hash, issued_by):
        return (
            CommandRecord(
                id=uuid4(),
                site_id=site_id,
                pump_id=pump_id,
                action="start",
                duration_seconds=duration_seconds,
                expires_at=expires_at,
                status="pending",
                stop_barrier_seq=0,
                idempotency_key=idempotency_key,
                request_payload_hash=request_payload_hash,
                run_id=None,
                issued_by=issued_by,
                dispatch_attempts=0,
                last_dispatched_at=None,
                dispatch_lease_expires_at=None,
                ack_reason=None,
                acked_at=None,
                created_at=now_utc,
            ),
            False,
        )

    monkeypatch.setattr(CommandRepository, "enqueue_start_command", staticmethod(_enqueue_start))

    ok_resp = client.post(
        f"/api/v1/sites/{site_id}/pump-commands",
        headers=bearer(user_id),
        json={
            "pump_id": str(pump_id),
            "action": "start",
            "duration_seconds": 10,
            "idempotency_key": "bench-manual-start-1",
        },
    )
    assert ok_resp.status_code == 201
    assert ok_resp.json()["action"] == "start"

    # Disconnected sensor_health MUST still fail closed with 422 SAFETY_PRECONDITION_FAILED.
    fault_tank = replace(bench_tank, sensor_health="disconnected")
    monkeypatch.setattr(TankRepository, "get_tank", staticmethod(lambda _c, *, tank_id: fault_tank))
    blocked_resp = client.post(
        f"/api/v1/sites/{site_id}/pump-commands",
        headers=bearer(user_id),
        json={
            "pump_id": str(pump_id),
            "action": "start",
            "duration_seconds": 10,
            "idempotency_key": "bench-manual-start-2",
        },
    )
    assert blocked_resp.status_code == 422
    assert blocked_resp.json()["error"]["code"] == "SAFETY_PRECONDITION_FAILED"


# =============================================================================
# 5. Demo seed dry-run, confirmation gate, and idempotency logic
# =============================================================================


class _FakeSeedDb:
    """Minimal transactional in-memory SQL double for seed_demo_sites.py unit tests."""

    def __init__(self, valid_users: set[UUID]) -> None:
        self.valid_users = set(valid_users)
        self.committed_state: dict[str, Any] = self._empty_state()
        self.working_state: dict[str, Any] = self._empty_state()
        self.commit_count = 0
        self.rollback_count = 0

    @staticmethod
    def _empty_state() -> dict[str, Any]:
        return {
            "sites": [],
            "memberships": [],
            "tanks": [],
            "devices": [],
            "device_tanks": [],
            "pumps": [],
            "readings": [],
            "supply_events": [],
            "suppliers": [],
        }

    def _clone(self, src: dict[str, Any]) -> dict[str, Any]:
        return {k: [dict(item) for item in v] for k, v in src.items()}

    def commit(self) -> None:
        self.commit_count += 1
        self.committed_state = self._clone(self.working_state)

    def rollback(self) -> None:
        self.rollback_count += 1
        self.working_state = self._clone(self.committed_state)

    def cursor(self, row_factory: Any = None) -> "_FakeSeedCursor":
        return _FakeSeedCursor(self, as_dict=row_factory is not None)


class _FakeSeedCursor:
    def __init__(self, db: _FakeSeedDb, *, as_dict: bool) -> None:
        self.db = db
        self.as_dict = as_dict
        self._result: list[Any] = []
        self.rowcount = 0

    def __enter__(self) -> "_FakeSeedCursor":
        return self

    def __exit__(self, *_exc: Any) -> None:
        return None

    def fetchone(self) -> Any:
        return self._result[0] if self._result else None

    def execute(self, query: str, params: tuple[Any, ...] = ()) -> None:
        sql_norm = " ".join(query.strip().split())
        st = self.db.working_state
        self._result = []
        self.rowcount = 0

        if sql_norm.startswith("SELECT 1 FROM auth.users WHERE id = %s"):
            if params[0] in self.db.valid_users:
                self._result = [(1,)]
        elif sql_norm.startswith("SELECT id FROM public.sites WHERE name = %s AND mode = %s"):
            matches = [s for s in st["sites"] if s["name"] == params[0] and s["mode"] == params[1]]
            if matches:
                self._result = [{"id": matches[0]["id"]}]
        elif sql_norm.startswith("INSERT INTO public.sites"):
            row = {
                "id": uuid4(),
                "name": params[0],
                "mode": params[1],
                "reserve_liters": params[2],
                "refill_noise_epsilon_liters": params[6],
                "fallback_demand_liters_per_hour": params[7],
            }
            st["sites"].append(row)
            self._result = [{"id": row["id"]}]
            self.rowcount = 1
        elif sql_norm.startswith("SELECT id, role FROM public.memberships"):
            matches = [
                m for m in st["memberships"] if m["site_id"] == params[0] and m["user_id"] == params[1]
            ]
            if matches:
                self._result = [matches[0]]
        elif sql_norm.startswith("INSERT INTO public.memberships"):
            st["memberships"].append(
                {"id": uuid4(), "site_id": params[0], "user_id": params[1], "role": params[2]}
            )
            self.rowcount = 1
        elif sql_norm.startswith("SELECT id, capacity_liters FROM public.tanks") or sql_norm.startswith(
            "SELECT id FROM public.tanks"
        ):
            matches = [
                t
                for t in st["tanks"]
                if t["site_id"] == params[0] and t["name"] == params[1] and t["kind"] == params[2]
            ]
            if matches:
                self._result = [
                    {
                        "id": matches[0]["id"],
                        "capacity_liters": matches[0]["capacity_liters"],
                    }
                ]
        elif sql_norm.startswith("INSERT INTO public.tanks"):
            row = {
                "id": uuid4(),
                "site_id": params[0],
                "name": params[1],
                "kind": params[2],
                "capacity_liters": params[3],
                "is_calibrated": params[4],
                "sensor_health": params[6],
            }
            st["tanks"].append(row)
            self._result = [{"id": row["id"], "capacity_liters": row["capacity_liters"]}]
            self.rowcount = 1
        elif sql_norm.startswith("SELECT id FROM public.devices"):
            matches = [
                d
                for d in st["devices"]
                if d["site_id"] == params[0]
                and d["name"] == params[1]
                and d["device_kind"] == params[2]
            ]
            if matches:
                self._result = [{"id": matches[0]["id"]}]
        elif sql_norm.startswith("INSERT INTO public.devices"):
            row = {
                "id": uuid4(),
                "site_id": params[0],
                "name": params[1],
                "device_kind": params[2],
                "secret_hash": params[3],
            }
            st["devices"].append(row)
            self._result = [{"id": row["id"]}]
            self.rowcount = 1
        elif sql_norm.startswith("INSERT INTO public.device_tanks"):
            key = (params[0], params[1], params[2])
            if not any((dt["site_id"], dt["device_id"], dt["tank_id"]) == key for dt in st["device_tanks"]):
                st["device_tanks"].append(
                    {"site_id": params[0], "device_id": params[1], "tank_id": params[2]}
                )
                self.rowcount = 1
        elif sql_norm.startswith("SELECT id, autonomous_allowed"):
            matches = [
                p
                for p in st["pumps"]
                if p["site_id"] == params[0] and p["name"] == params[1] and p["pump_role"] == params[2]
            ]
            if matches:
                self._result = [matches[0]]
        elif sql_norm.startswith("INSERT INTO public.pumps"):
            row = {
                "id": uuid4(),
                "site_id": params[0],
                "device_id": params[1],
                "name": params[2],
                "pump_role": params[3],
                "source_tank_id": params[4],
                "destination_tank_id": params[5],
                "autonomous_allowed": False,
                "safety_sensors_verified": False,
                "commissioned_at": None,
            }
            st["pumps"].append(row)
            self._result = [{"id": row["id"]}]
            self.rowcount = 1
        elif sql_norm.startswith("UPDATE public.pumps SET safety_sensors_verified = true"):
            for p in st["pumps"]:
                if p["site_id"] == params[3] and p["id"] == params[4]:
                    p["safety_sensors_verified"] = True
                    p["autonomous_allowed"] = True
                    p["commissioned_at"] = params[0]
                    self.rowcount = 1
        elif sql_norm.startswith("SELECT COUNT(*)::int FROM public.readings WHERE site_id = %s AND tank_id = %s AND observed_at >= %s"):
            cnt = sum(
                1
                for r in st["readings"]
                if r["site_id"] == params[0] and r["tank_id"] == params[1] and r["observed_at"] >= params[2]
            )
            self._result = [(cnt,)]
        elif sql_norm.startswith("SELECT COUNT(*)::int FROM public.readings WHERE site_id = %s AND tank_id = %s"):
            cnt = sum(1 for r in st["readings"] if r["site_id"] == params[0] and r["tank_id"] == params[1])
            self._result = [(cnt,)]
        elif sql_norm.startswith("INSERT INTO public.readings"):
            source = "simulated" if "'simulated'" in sql_norm else "manual"
            tank = next((t for t in st["tanks"] if t["id"] == params[1] and t["site_id"] == params[0]), None)
            assert tank is not None, "Reading tank must exist"
            assert params[2] <= tank["capacity_liters"], "READING_EXCEEDS_TANK_CAPACITY"
            st["readings"].append(
                {
                    "site_id": params[0],
                    "tank_id": params[1],
                    "liters": params[2],
                    "source": source,
                    "observed_at": params[3],
                }
            )
            self.rowcount = 1
        elif sql_norm.startswith("SELECT COUNT(*)::int FROM public.supply_events"):
            cnt = sum(1 for e in st["supply_events"] if e["site_id"] == params[0])
            self._result = [(cnt,)]
        elif sql_norm.startswith("INSERT INTO public.supply_events"):
            st["supply_events"].append({"site_id": params[0], "status": "scheduled"})
            st["supply_events"].append({"site_id": params[6], "status": "delayed"})
            self.rowcount = 2
        elif sql_norm.startswith("SELECT 1 FROM public.suppliers"):
            matches = [
                s for s in st["suppliers"] if s["site_id"] == params[0] and s["name"] == params[1]
            ]
            if matches:
                self._result = [(1,)]
        elif sql_norm.startswith("INSERT INTO public.suppliers"):
            st["suppliers"].append({"site_id": params[0], "name": params[1], "is_fictional": True})
            self.rowcount = 1
        else:
            raise AssertionError(f"Unexpected SQL in fake seed DB: {sql_norm}")


def test_seed_cli_refuses_commit_without_confirm() -> None:
    rc = seed_demo_sites.main(["--manager-user-id", str(uuid4()), "--commit"])
    assert rc == 2


def test_seed_demo_environments_dry_run_and_idempotent_rerun() -> None:
    mgr_id = uuid4()
    res_id = uuid4()
    db = _FakeSeedDb(valid_users={mgr_id, res_id})
    opts = seed_demo_sites.SeedOptions(manager_user_id=mgr_id, resident_user_id=res_id)

    # 1. Dry-run executes full logic and rolls back without persisting or exposing secrets.
    dry = seed_demo_sites.seed_demo_environments(db, opts, pepper=TEST_PEPPER, commit=False)  # type: ignore[arg-type]
    assert dry["committed"] is False
    assert dry["physical_prototype"]["esp32_device_secret"] == "<generated-on-commit>"
    assert dry["physical_prototype"]["sensor_readings_fabricated"] == 0
    assert dry["physical_prototype"]["ultrasonic_bindings_count"] == 0
    assert dry["physical_prototype"]["autonomous_allowed"] is False
    assert dry["digital_twin"]["recovery_pump_commissioned"] is True
    assert db.rollback_count == 1
    assert db.commit_count == 0
    assert len(db.committed_state["sites"]) == 0

    # 2. First commit creates both isolated environments cleanly.
    first = seed_demo_sites.seed_demo_environments(db, opts, pepper=TEST_PEPPER, commit=True)  # type: ignore[arg-type]
    assert first["committed"] is True
    assert first["digital_twin"]["created"] is True
    assert first["physical_prototype"]["created"] is True
    assert first["physical_prototype"]["esp32_device_secret"].startswith("aql_dev_")
    assert len(db.committed_state["sites"]) == 2
    assert len(db.committed_state["tanks"]) == 4  # 3 digital twin + 1 real bench
    assert len(db.committed_state["devices"]) == 2  # 1 virtual + 1 esp32
    assert len(db.committed_state["device_tanks"]) == 3  # virtual device only; 0 on ESP32
    assert len(db.committed_state["pumps"]) == 2
    assert all(r["source"] != "sensor" for r in db.committed_state["readings"])

    # 3. Second commit is strictly idempotent: zero duplicate sites/tanks/devices/pumps/suppliers/readings.
    second = seed_demo_sites.seed_demo_environments(db, opts, pepper=TEST_PEPPER, commit=True)  # type: ignore[arg-type]
    assert second["digital_twin"]["created"] is False
    assert second["digital_twin"]["simulated_readings_inserted"] == 0
    assert second["digital_twin"]["supply_events_inserted"] == 0
    assert second["digital_twin"]["fictional_suppliers_added"] == 0
    assert second["physical_prototype"]["created"] is False
    assert second["physical_prototype"]["esp32_device_created"] is False
    assert second["physical_prototype"]["esp32_device_secret"] is None
    assert second["physical_prototype"]["manual_readings_inserted"] == 0
    assert second["physical_prototype"]["fictional_suppliers_added"] == 0
    assert len(db.committed_state["sites"]) == 2
    assert len(db.committed_state["tanks"]) == 4
    assert len(db.committed_state["devices"]) == 2
    assert len(db.committed_state["pumps"]) == 2
    assert len(db.committed_state["suppliers"]) == 5


def test_seed_physical_tank_1_5_liters_preserves_invariants_and_no_overwrite() -> None:
    mgr_id = uuid4()
    res_id = uuid4()
    db = _FakeSeedDb(valid_users={mgr_id, res_id})

    opts_1_5 = seed_demo_sites.SeedOptions(
        manager_user_id=mgr_id,
        resident_user_id=res_id,
        physical_tank_capacity_liters=Decimal("1.5"),
    )
    first = seed_demo_sites.seed_demo_environments(db, opts_1_5, pepper=TEST_PEPPER, commit=True)  # type: ignore[arg-type]

    # Physical Prototype uses 1.50 L capacity with valid scaled reserve & initial manual reading.
    pp = first["physical_prototype"]
    assert pp["bench_tank_capacity_liters"] == Decimal("1.50")
    assert pp["bench_reserve_liters"] == Decimal("0.38")
    assert Decimal("0.00") <= pp["bench_reserve_liters"] < pp["bench_tank_capacity_liters"]
    assert pp["manual_readings_inserted"] == 1
    assert pp["initial_manual_reading_liters"] == Decimal("0.90")
    assert pp["initial_manual_reading_liters"] <= pp["bench_tank_capacity_liters"]
    assert pp["sensor_readings_fabricated"] == 0
    assert pp["ultrasonic_bindings_count"] == 0
    assert pp["autonomous_allowed"] is False
    assert pp["requested_capacity_differs_from_existing"] is False

    # Digital Twin settings are completely unchanged.
    dt_site = next(s for s in db.committed_state["sites"] if s["mode"] == "simulation")
    assert dt_site["reserve_liters"] == Decimal("250.00")
    dt_fresh = next(t for t in db.committed_state["tanks"] if t["site_id"] == dt_site["id"] and t["kind"] == "fresh")
    assert dt_fresh["capacity_liters"] == Decimal("1000.00")

    # Rerunning with a different requested capacity MUST NOT overwrite the existing 1.50 L tank.
    opts_20 = seed_demo_sites.SeedOptions(
        manager_user_id=mgr_id,
        resident_user_id=res_id,
        physical_tank_capacity_liters=Decimal("20.00"),
    )
    second = seed_demo_sites.seed_demo_environments(db, opts_20, pepper=TEST_PEPPER, commit=True)  # type: ignore[arg-type]
    assert second["physical_prototype"]["bench_tank_created"] is False
    assert second["physical_prototype"]["bench_tank_capacity_liters"] == Decimal("1.50")
    assert second["physical_prototype"]["requested_capacity_differs_from_existing"] is True
    assert second["physical_prototype"]["manual_readings_inserted"] == 0
    real_site = next(s for s in db.committed_state["sites"] if s["mode"] == "real")
    real_tank = next(t for t in db.committed_state["tanks"] if t["site_id"] == real_site["id"])
    assert real_tank["capacity_liters"] == Decimal("1.50")


def test_seed_physical_tank_1_5_liters_with_skip_initial_manual_reading() -> None:
    mgr_id = uuid4()
    db = _FakeSeedDb(valid_users={mgr_id})
    opts = seed_demo_sites.SeedOptions(
        manager_user_id=mgr_id,
        include_initial_manual_reading=False,
        physical_tank_capacity_liters=Decimal("1.5"),
    )
    result = seed_demo_sites.seed_demo_environments(db, opts, pepper=TEST_PEPPER, commit=True)  # type: ignore[arg-type]

    pp = result["physical_prototype"]
    assert pp["bench_tank_capacity_liters"] == Decimal("1.50")
    assert pp["bench_reserve_liters"] == Decimal("0.38")
    assert pp["manual_readings_inserted"] == 0
    assert pp["initial_manual_reading_liters"] is None
    assert pp["sensor_readings_fabricated"] == 0

    real_site = next(s for s in db.committed_state["sites"] if s["mode"] == "real")
    real_readings = [r for r in db.committed_state["readings"] if r["site_id"] == real_site["id"]]
    assert real_readings == []


@pytest.mark.parametrize(
    "bad_capacity",
    ["0", "0.00", "-1.5", "0.001", "NaN", "Infinity", "-Infinity", "abc", ""],
)
def test_seed_cli_rejects_invalid_physical_tank_capacity(bad_capacity: str) -> None:
    rc = seed_demo_sites.main(
        [
            "--manager-user-id",
            str(uuid4()),
            f"--physical-tank-capacity-liters={bad_capacity}",
            "--dry-run",
        ]
    )
    assert rc == 2


# =============================================================================
# 6. Single-origin SPA routing without API interference or secret exposure
# =============================================================================


def test_spa_routing_preserves_api_404_security_headers_and_blocks_dotfiles(
    tmp_path: Path,
) -> None:
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><html><body>AquaLoop SPA</body></html>", encoding="utf-8")
    (assets_dir / "index-abc123.js").write_text("console.log('aqualoop');", encoding="utf-8")
    (dist_dir / "sw-guard.js").write_text("// sw guard", encoding="utf-8")
    (dist_dir / ".env").write_text("SHOULD_NEVER_BE_SERVED=1", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("OUTSIDE_DIST", encoding="utf-8")

    client, _bearer = _build_api_client(role_map={}, frontend_dist_dir=dist_dir)
    assert client.app.state.frontend_spa_mounted is True  # type: ignore[attr-defined]

    # Root and SPA client-side routes serve index.html with no-cache + security headers.
    for spa_path in ("/", "/water-network", "/ai-operations", "/circular-recovery", "/mobile/home"):
        resp = client.get(spa_path)
        assert resp.status_code == 200
        assert "AquaLoop SPA" in resp.text
        assert resp.headers.get("cache-control") == "no-cache"
        assert resp.headers.get("x-content-type-options") == "nosniff"
        assert resp.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

    # Compiled static assets serve cleanly with appropriate caching.
    js_resp = client.get("/assets/index-abc123.js")
    assert js_resp.status_code == 200
    assert "aqualoop" in js_resp.text
    assert "immutable" in js_resp.headers.get("cache-control", "")

    sw_resp = client.get("/sw-guard.js")
    assert sw_resp.status_code == 200
    assert sw_resp.headers.get("cache-control") == "no-cache"

    # Existing API routes still work and enforce no-store.
    health_resp = client.get("/api/v1/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["service"] == "aqualoop-api"
    assert "no-store" in health_resp.headers.get("cache-control", "")

    # Missing API endpoints NEVER return index.html; always JSON 404 NOT_FOUND + no-store.
    for missing_api in ("/api", "/api/v1/does-not-exist", "/api/v2/unknown"):
        api_404 = client.get(missing_api)
        assert api_404.status_code == 404
        assert api_404.json()["error"]["code"] == "NOT_FOUND"
        assert "AquaLoop SPA" not in api_404.text
        assert "no-store" in api_404.headers.get("cache-control", "")

    # Missing static asset returns 404, not index.html.
    missing_asset = client.get("/assets/missing.js")
    assert missing_asset.status_code == 404

    # Dotfiles and path traversal are strictly blocked.
    assert client.get("/.env").status_code == 404
    assert client.get("/%2e%2e/secret.txt").status_code == 404


def test_backend_only_mode_works_when_frontend_dist_absent(tmp_path: Path) -> None:
    missing_dist = tmp_path / "no-such-dist"
    client, _bearer = _build_api_client(role_map={}, frontend_dist_dir=missing_dist)
    assert client.app.state.frontend_spa_mounted is False  # type: ignore[attr-defined]

    health_resp = client.get("/api/v1/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["status"] == "ok"
    assert client.get("/").status_code == 404
