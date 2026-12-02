"""Water infrastructure endpoints: tanks, devices, device-tank assignments, and pumps."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Request, status

from app.auth.dependencies import get_current_user
from app.auth.device import generate_device_secret, hash_device_secret
from app.config import Settings
from app.db.context import AuthenticatedUser, TenantContextManager
from app.db.models import (
    DeviceRecord,
    DeviceTankAssignmentRecord,
    PumpRecord,
    TankRecord,
)
from app.db.repositories import DeviceRepository, PumpRepository, TankRepository
from app.errors import DomainValidationError, NotFoundError
from app.schemas import (
    DeviceCreateRequest,
    DeviceCreateResponse,
    DeviceOut,
    DeviceRevokeResponse,
    DeviceSecretRotateResponse,
    DevicesListResponse,
    DeviceTankAssignmentOut,
    DeviceTankAssignRequest,
    PumpCreateRequest,
    PumpManagerOut,
    PumpPatchRequest,
    PumpResidentOut,
    PumpsListResponse,
    TankCreateRequest,
    TankOut,
    TankPatchRequest,
    TanksListResponse,
    UnassignedResponse,
)

router = APIRouter(prefix="/sites/{site_id}", tags=["infrastructure"])


def to_tank_out(rec: TankRecord) -> TankOut:
    return TankOut(
        id=rec.id,
        name=rec.name,
        kind=rec.kind,
        capacity_liters=rec.capacity_liters,
        is_calibrated=rec.is_calibrated,
        calibration_metadata=rec.calibration_metadata,
        sensor_health=rec.sensor_health,
        sensor_health_observed_at=rec.sensor_health_observed_at,
        sensor_fault_reason=rec.sensor_fault_reason,
        created_at=rec.created_at,
    )


def to_device_out(rec: DeviceRecord) -> DeviceOut:
    return DeviceOut(
        id=rec.id,
        name=rec.name,
        device_kind=rec.device_kind,
        status=rec.status,
        firmware_version=rec.firmware_version,
        last_seen_at=rec.last_seen_at,
        last_boot_id=rec.last_boot_id,
        last_sequence=rec.last_sequence,
        safety_flags=rec.safety_flags,
        last_faults=rec.last_faults,
        assigned_tank_ids=list(rec.assigned_tank_ids),
    )


def to_pump_manager_out(rec: PumpRecord) -> PumpManagerOut:
    return PumpManagerOut(
        id=rec.id,
        device_id=rec.device_id,
        name=rec.name,
        pump_role=rec.pump_role,
        source_tank_id=rec.source_tank_id,
        destination_tank_id=rec.destination_tank_id,
        status=rec.reported_status,
        locked=rec.locked,
        lock_reason=rec.lock_reason,
        autonomous_allowed=rec.autonomous_allowed,
        last_status_observed_at=rec.last_status_observed_at,
        max_runtime_seconds=rec.max_runtime_seconds,
        required_safety_sensors=rec.required_safety_sensors,
        safety_sensors_verified=rec.safety_sensors_verified,
        commissioned_at=rec.commissioned_at,
        commissioned_by=rec.commissioned_by,
        fault_flags=rec.fault_flags,
        stop_barrier_seq=rec.stop_barrier_seq,
        created_at=rec.created_at,
    )


def to_pump_resident_out(rec: PumpRecord) -> PumpResidentOut:
    return PumpResidentOut(
        id=rec.id,
        name=rec.name,
        pump_role=rec.pump_role,
        source_tank_id=rec.source_tank_id,
        destination_tank_id=rec.destination_tank_id,
        status=rec.reported_status,
        locked=rec.locked,
        lock_reason=rec.lock_reason,
        autonomous_allowed=rec.autonomous_allowed,
        last_status_observed_at=rec.last_status_observed_at,
    )


# ---------------------------------------------------------------------------
# Tanks
# ---------------------------------------------------------------------------


@router.get("/tanks", response_model=TanksListResponse)
async def list_tanks(
    site_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> TanksListResponse:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[TankRecord]:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            return TankRepository.list_tanks(ctx)

    records = await anyio.to_thread.run_sync(_run)
    return TanksListResponse(tanks=[to_tank_out(r) for r in records])


@router.post("/tanks", response_model=TankOut, status_code=status.HTTP_201_CREATED)
async def create_tank(
    site_id: UUID,
    body: TankCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> TankOut:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> TankRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return TankRepository.create_tank(
                ctx,
                name=body.name,
                kind=body.kind,
                capacity_liters=body.capacity_liters,
                is_calibrated=body.is_calibrated,
                calibration_metadata=body.calibration_metadata,
            )

    record = await anyio.to_thread.run_sync(_run)
    return to_tank_out(record)


@router.patch("/tanks/{tank_id}", response_model=TankOut)
async def patch_tank(
    site_id: UUID,
    tank_id: UUID,
    body: TankPatchRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> TankOut:
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        raise DomainValidationError("At least one tank field must be provided.")
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> TankRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = TankRepository.update_tank(ctx, tank_id=tank_id, updates=updates)
            if updated is None:
                raise NotFoundError("Tank not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return to_tank_out(record)


# ---------------------------------------------------------------------------
# Devices & Device-Tank Assignments (Manager-Only)
# ---------------------------------------------------------------------------


@router.get("/devices", response_model=DevicesListResponse)
async def list_devices(
    site_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> DevicesListResponse:
    """List site devices (manager-only; never exposes `secret_hash`)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[DeviceRecord]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            return DeviceRepository.list_devices(ctx)

    records = await anyio.to_thread.run_sync(_run)
    return DevicesListResponse(devices=[to_device_out(r) for r in records])


@router.post(
    "/devices",
    response_model=DeviceCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_device(
    site_id: UUID,
    body: DeviceCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> DeviceCreateResponse:
    """Register a device and return its one-time 256-bit `device_secret` (`no-store`)."""
    settings: Settings = request.app.state.settings
    pepper = settings.require_device_auth_pepper().get_secret_value()
    raw_secret = generate_device_secret()
    secret_hash = hash_device_secret(raw_secret, pepper)
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> DeviceRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return DeviceRepository.create_device(
                ctx,
                name=body.name,
                device_kind=body.device_kind,
                secret_hash=secret_hash,
                firmware_version=body.firmware_version,
            )

    record = await anyio.to_thread.run_sync(_run)
    return DeviceCreateResponse(device=to_device_out(record), device_secret=raw_secret)


@router.post("/devices/{device_id}/rotate-secret", response_model=DeviceSecretRotateResponse)
async def rotate_device_secret(
    site_id: UUID,
    device_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> DeviceSecretRotateResponse:
    """Rotate a device's secret and return the new one-time credential (`no-store`)."""
    settings: Settings = request.app.state.settings
    pepper = settings.require_device_auth_pepper().get_secret_value()
    raw_secret = generate_device_secret()
    secret_hash = hash_device_secret(raw_secret, pepper)
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> DeviceRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = DeviceRepository.rotate_device_secret(
                ctx, device_id=device_id, secret_hash=secret_hash
            )
            if updated is None:
                raise NotFoundError("Device not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return DeviceSecretRotateResponse(
        device_id=record.id,
        device_secret=raw_secret,
        rotated_at=datetime.now(timezone.utc),
    )


@router.post("/devices/{device_id}/revoke", response_model=DeviceRevokeResponse)
async def revoke_device(
    site_id: UUID,
    device_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> DeviceRevokeResponse:
    """Revoke a device (DB trigger automatically invalidates linked commissioned pumps)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> DeviceRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            revoked = DeviceRepository.revoke_device(ctx, device_id=device_id)
            if revoked is None:
                raise NotFoundError("Device not found.")
            return revoked

    record = await anyio.to_thread.run_sync(_run)
    return DeviceRevokeResponse(device_id=record.id, status="revoked")


@router.post(
    "/devices/{device_id}/tanks/{tank_id}",
    response_model=DeviceTankAssignmentOut,
    status_code=status.HTTP_201_CREATED,
)
async def assign_device_tank(
    site_id: UUID,
    device_id: UUID,
    tank_id: UUID,
    request: Request,
    body: DeviceTankAssignRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
) -> DeviceTankAssignmentOut:
    """Bind a tank sensor channel to a device (auto-invalidates linked commissioning)."""
    db_ctx: TenantContextManager = request.app.state.db_context
    channel = body.sensor_channel if body is not None else None

    def _run() -> DeviceTankAssignmentRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return TankRepository.assign_device_tank(
                ctx, device_id=device_id, tank_id=tank_id, sensor_channel=channel
            )

    record = await anyio.to_thread.run_sync(_run)
    return DeviceTankAssignmentOut(
        device_id=record.device_id,
        tank_id=record.tank_id,
        sensor_channel=record.sensor_channel,
    )


@router.delete("/devices/{device_id}/tanks/{tank_id}", response_model=UnassignedResponse)
async def unassign_device_tank(
    site_id: UUID,
    device_id: UUID,
    tank_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> UnassignedResponse:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> bool:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return TankRepository.unassign_device_tank(
                ctx, device_id=device_id, tank_id=tank_id
            )

    removed = await anyio.to_thread.run_sync(_run)
    if not removed:
        raise NotFoundError("Device-to-tank assignment not found.")
    return UnassignedResponse(unassigned=True)


# ---------------------------------------------------------------------------
# Pumps
# ---------------------------------------------------------------------------


@router.get("/pumps", response_model=PumpsListResponse)
async def list_pumps(
    site_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpsListResponse:
    """List site pumps (full view for managers; sanitized subset for residents)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> tuple[bool, list[PumpRecord]]:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            return ctx.is_manager, PumpRepository.list_pumps(ctx)

    is_manager, records = await anyio.to_thread.run_sync(_run)
    if is_manager:
        return PumpsListResponse(pumps=[to_pump_manager_out(r) for r in records])
    return PumpsListResponse(pumps=[to_pump_resident_out(r) for r in records])


@router.post("/pumps", response_model=PumpManagerOut, status_code=status.HTTP_201_CREATED)
async def create_pump(
    site_id: UUID,
    body: PumpCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpManagerOut:
    """Register a pump (always uncommissioned and disarmed; blocks grey/recovered->fresh)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> PumpRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return PumpRepository.create_pump(
                ctx,
                device_id=body.device_id,
                name=body.name,
                pump_role=body.pump_role,
                source_tank_id=body.source_tank_id,
                destination_tank_id=body.destination_tank_id,
                max_runtime_seconds=body.max_runtime_seconds,
                required_safety_sensors=body.required_safety_sensors,
            )

    record = await anyio.to_thread.run_sync(_run)
    return to_pump_manager_out(record)


@router.patch("/pumps/{pump_id}", response_model=PumpManagerOut)
async def patch_pump(
    site_id: UUID,
    pump_id: UUID,
    body: PumpPatchRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpManagerOut:
    """Update pump configuration (rejects commissioning flags; auto-disarms on safety edits)."""
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        raise DomainValidationError("At least one pump field must be provided.")
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> PumpRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = PumpRepository.update_pump(ctx, pump_id=pump_id, updates=updates)
            if updated is None:
                raise NotFoundError("Pump not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return to_pump_manager_out(record)


@router.post("/pumps/{pump_id}/disarm", response_model=PumpManagerOut)
async def disarm_pump(
    site_id: UUID,
    pump_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpManagerOut:
    """Immediately disarm autonomous pump operation (re-enabling requires admin CLI)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> PumpRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = PumpRepository.disarm_pump(ctx, pump_id=pump_id)
            if updated is None:
                raise NotFoundError("Pump not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return to_pump_manager_out(record)
