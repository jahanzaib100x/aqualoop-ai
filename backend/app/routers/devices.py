"""Device protocol endpoints authenticated exclusively via X-Device-Secret (API_CONTRACT.md §4.7)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Request

from app.auth.dependencies import get_authenticated_device
from app.db.context import AuthenticatedDevice, TenantContextManager
from app.db.repositories import (
    CommandRepository,
    DeviceRepository,
    IncidentRepository,
    PumpRepository,
    RecoveryRunRepository,
    TankRepository,
    TelemetryRepository,
)
from app.db.repositories.base import fetch_one_dict
from app.errors import DomainValidationError, ForbiddenError
from app.schemas import (
    DeviceCommandAckRequest,
    DeviceCommandAckResponse,
    DeviceCommandPollResponse,
    DeviceNextCommandOut,
    DeviceTelemetryRequest,
    DeviceTelemetryResponse,
)

router = APIRouter(prefix="/devices/{device_id}", tags=["devices"])

MAX_FUTURE_CLOCK_SKEW_SECONDS = 60
DEFAULT_COMMAND_LEASE_SECONDS = 10
RECOVERY_SETTLEMENT_SECONDS = 15


def _open_incident_if_none_open(
    ctx,
    *,
    incident_type: str,
    severity: str,
    details: dict,
) -> None:
    existing = fetch_one_dict(
        ctx.conn,
        """
        SELECT id
        FROM public.incidents
        WHERE site_id = %s
          AND status = 'open'
          AND type = %s
        LIMIT 1
        """,
        (ctx.site_id, incident_type),
    )
    if existing is None:
        IncidentRepository.create_incident(
            ctx,
            incident_type=incident_type,  # type: ignore[arg-type]
            severity=severity,  # type: ignore[arg-type]
            details=details,
        )


@router.post("/telemetry", response_model=DeviceTelemetryResponse)
async def ingest_device_telemetry(
    device_id: UUID,
    body: DeviceTelemetryRequest,
    request: Request,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
) -> DeviceTelemetryResponse:
    """Ingest idempotent device telemetry enforcing tank assignments, sensor health, and ordering."""
    if device.device_id != device_id:
        raise ForbiddenError("Device path identifier mismatch.")

    now_utc = datetime.now(timezone.utc)
    if body.observed_at > now_utc + timedelta(seconds=MAX_FUTURE_CLOCK_SKEW_SECONDS):
        raise DomainValidationError(
            "observed_at cannot be more than 60 seconds in the future."
        )

    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> tuple[bool, bool]:
        with db_ctx.device_site(
            device_id=device.device_id,
            expected_site_id=device.site_id,
            read_only=False,
        ) as ctx:
            # 1. Deduplicate raw telemetry packet by (device_id, event_id).
            event_rec, deduplicated = TelemetryRepository.insert_device_event(
                ctx,
                event_id=body.event_id,
                boot_id=body.boot_id,
                boot_session_id=body.boot_session_id,
                sequence=body.sequence,
                payload=body.model_dump(mode="json"),
                observed_at=body.observed_at,
            )
            if deduplicated or event_rec is None:
                return True, False

            # 2. Verify all referenced tanks are assigned to this device in device_tanks.
            assignments = TankRepository.list_device_tank_assignments(
                ctx, device_id=ctx.device_id
            )
            assigned_tank_ids = {a.tank_id for a in assignments}
            tanks_by_id = {t.id: t for t in TankRepository.list_tanks(ctx)}
            for tank_reading in body.tanks:
                if tank_reading.id not in assigned_tank_ids:
                    raise ForbiddenError("Device is not assigned to the target tank.")
                tank = tanks_by_id.get(tank_reading.id)
                if tank is None:
                    raise ForbiddenError("Target tank not found in authorized site.")
                if (
                    tank_reading.current_liters is not None
                    and tank_reading.current_liters > tank.capacity_liters
                ):
                    raise DomainValidationError("current_liters exceeds tank capacity.")

            # 3. Verify all referenced pumps are owned by this device.
            owned_pumps = {p.id: p for p in PumpRepository.list_pumps_for_device(ctx)}
            for pump_status in body.pumps:
                if pump_status.id not in owned_pumps:
                    raise ForbiddenError("Device does not own the referenced pump.")

            # 4. Persist valid readings or mark invalid/disconnected sensor health (never insert 0).
            reading_source = "sensor" if ctx.site_mode == "real" else "simulated"
            faults_lower = {f.strip().lower() for f in body.faults}
            for tank_reading in body.tanks:
                if tank_reading.current_liters is None:
                    health = (
                        "disconnected"
                        if "sensor_disconnected" in faults_lower
                        else "invalid"
                    )
                    reason = (
                        "sensor_disconnected"
                        if health == "disconnected"
                        else "sensor_invalid"
                    )
                    TankRepository.update_tank_sensor_health(
                        ctx,
                        tank_id=tank_reading.id,
                        sensor_health=health,
                        observed_at=body.observed_at,
                        sensor_fault_reason=reason,
                    )
                    _open_incident_if_none_open(
                        ctx,
                        incident_type="sensor_fault",
                        severity="warning",
                        details={
                            "device_id": str(ctx.device_id),
                            "tank_id": str(tank_reading.id),
                            "reason": reason,
                        },
                    )
                else:
                    TelemetryRepository.insert_reading(
                        ctx,
                        tank_id=tank_reading.id,
                        liters=tank_reading.current_liters,
                        source=reading_source,  # type: ignore[arg-type]
                        observed_at=body.observed_at,
                        device_id=ctx.device_id,
                        event_id=body.event_id if reading_source == "sensor" else None,
                    )
                    TankRepository.update_tank_sensor_health(
                        ctx,
                        tank_id=tank_reading.id,
                        sensor_health="ok",
                        observed_at=body.observed_at,
                        sensor_fault_reason=None,
                    )

            # 5. Update projected device & pump state ONLY when (observed_at, boot_id, sequence) is newer.
            safety_flags = {
                "leak_detected": body.leak_detected,
                "source_low": body.source_low,
                "destination_full": body.destination_full,
                "physical_reset_cleared": body.physical_reset_cleared,
            }
            state_updated = DeviceRepository.update_device_telemetry_state(
                ctx,
                observed_at=body.observed_at,
                boot_id=body.boot_id,
                boot_session_id=body.boot_session_id,
                sequence=body.sequence,
                firmware_version=body.firmware_version,
                safety_flags=safety_flags,
                last_faults=body.faults,
            )

            if state_updated:
                for pump_status in body.pumps:
                    PumpRepository.update_pump_reported_state(
                        ctx,
                        pump_id=pump_status.id,
                        reported_status=pump_status.status,
                        locked=pump_status.locked,
                        lock_reason=pump_status.lock_reason,
                        fault_flags=pump_status.fault_flags,
                        observed_at=body.observed_at,
                    )
                    if pump_status.locked and not body.leak_detected:
                        _open_incident_if_none_open(
                            ctx,
                            incident_type="pump_fault",
                            severity="critical",
                            details={
                                "device_id": str(ctx.device_id),
                                "pump_id": str(pump_status.id),
                                "lock_reason": pump_status.lock_reason,
                            },
                        )

                if body.leak_detected:
                    _open_incident_if_none_open(
                        ctx,
                        incident_type="leak",
                        severity="critical",
                        details={
                            "device_id": str(ctx.device_id),
                            "event_id": body.event_id,
                        },
                    )

            return False, state_updated

    deduplicated, state_updated = await anyio.to_thread.run_sync(_run)
    return DeviceTelemetryResponse(
        accepted=True,
        deduplicated=deduplicated,
        state_updated=state_updated,
        server_utc=datetime.now(timezone.utc),
    )


@router.get("/commands/next", response_model=DeviceCommandPollResponse)
async def poll_next_command(
    device_id: UUID,
    request: Request,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
) -> DeviceCommandPollResponse:
    """Lease the next eligible command for this device (`STOP` prioritized, `no-store`)."""
    if device.device_id != device_id:
        raise ForbiddenError("Device path identifier mismatch.")

    db_ctx: TenantContextManager = request.app.state.db_context

    def _run():
        with db_ctx.device_site(
            device_id=device.device_id,
            expected_site_id=device.site_id,
            read_only=False,
        ) as ctx:
            return CommandRepository.poll_next_command_for_device(
                ctx, lease_seconds=DEFAULT_COMMAND_LEASE_SECONDS
            )

    cmd = await anyio.to_thread.run_sync(_run)
    server_utc = datetime.now(timezone.utc)
    if cmd is None:
        return DeviceCommandPollResponse(command=None, server_utc=server_utc)

    ttl_seconds = max(0, int((cmd.expires_at - server_utc).total_seconds()))
    return DeviceCommandPollResponse(
        command=DeviceNextCommandOut(
            id=cmd.id,
            pump_id=cmd.pump_id,
            action=cmd.action,
            duration_seconds=cmd.duration_seconds,
            expires_at=cmd.expires_at,
            ttl_seconds=ttl_seconds,
            stop_barrier_seq=cmd.stop_barrier_seq,
            created_at=cmd.created_at,
            dispatch_attempt=cmd.dispatch_attempts,
        ),
        server_utc=server_utc,
    )


@router.post("/commands/{command_id}/ack", response_model=DeviceCommandAckResponse)
async def ack_device_command(
    device_id: UUID,
    command_id: UUID,
    body: DeviceCommandAckRequest,
    request: Request,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
) -> DeviceCommandAckResponse:
    """Apply a legal command ACK transition and update recovery settlement window if applicable."""
    if device.device_id != device_id:
        raise ForbiddenError("Device path identifier mismatch.")

    db_ctx: TenantContextManager = request.app.state.db_context

    def _run():
        with db_ctx.device_site(
            device_id=device.device_id,
            expected_site_id=device.site_id,
            read_only=False,
        ) as ctx:
            cmd, deduplicated = CommandRepository.ack_command_for_device(
                ctx,
                command_id=command_id,
                status=body.status,
                reason=body.reason,
            )
            if not deduplicated:
                now_utc = datetime.now(timezone.utc)
                if cmd.action == "start":
                    if body.status == "completed":
                        RecoveryRunRepository.mark_physical_completed(
                            ctx,
                            command_id=cmd.id,
                            completed_at=now_utc,
                            settlement_seconds=RECOVERY_SETTLEMENT_SECONDS,
                        )
                    elif body.status in ("failed", "rejected"):
                        RecoveryRunRepository.mark_failed(
                            ctx,
                            command_id=cmd.id,
                            failed_at=now_utc,
                            verification_note=body.reason or f"command_{body.status}",
                        )
                if body.status == "failed":
                    IncidentRepository.create_incident(
                        ctx,
                        incident_type="pump_fault",
                        severity="critical",
                        details={
                            "device_id": str(ctx.device_id),
                            "pump_id": str(cmd.pump_id),
                            "command_id": str(cmd.id),
                            "reason": body.reason,
                        },
                    )
            return cmd, deduplicated

    cmd, deduplicated = await anyio.to_thread.run_sync(_run)
    return DeviceCommandAckResponse(
        command_id=cmd.id,
        status=cmd.status,
        deduplicated=deduplicated,
    )
