"""Live water state and authorized manual reading endpoints (API_CONTRACT.md §4.3)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Query, Request, status

from app.auth.dependencies import get_current_user
from app.db.context import AuthenticatedUser, TenantContextManager
from app.db.models import (
    DeviceRecord,
    PumpRecord,
    ReadingRecord,
    SiteRecord,
    TankRecord,
)
from app.db.repositories import (
    DeviceRepository,
    IncidentRepository,
    PumpRepository,
    SiteRepository,
    TankRepository,
    TelemetryRepository,
)
from app.domain.planning import WaterPlanResult
from app.errors import DomainValidationError, NotFoundError
from app.routers.assets import to_device_out
from app.schemas import (
    ForecastResponse,
    ManualReadingCreateRequest,
    PumpStateOut,
    ReadingOut,
    SiteStateResponse,
    TankStateOut,
)
from app.services.intelligence import compute_site_water_plan

router = APIRouter(prefix="/sites/{site_id}", tags=["state"])

MAX_FUTURE_CLOCK_SKEW_SECONDS = 60


def build_tank_state(
    tank: TankRecord,
    latest_reading: ReadingRecord | None,
    *,
    now_utc: datetime,
    stale_threshold_seconds: int,
) -> TankStateOut:
    """Compute contract-compliant TankStateOut with strict invalid/disconnected/stale hygiene.

    Contract rule (docs/API_CONTRACT.md §4.3 & docs/AGENT_POLICY.md §1.1):
    - Never substitute `0` for missing, invalid, or disconnected readings.
    - If `tank.sensor_health IN ('invalid', 'disconnected')` and
      `sensor_health_observed_at >= latest_reading.observed_at` (or no reading exists),
      `current_liters`, `source`, and `observed_at` MUST be `None` and `stale` MUST be `True`,
      while any older valid reading is isolated strictly in `last_valid_liters` / `last_valid_observed_at`.
    """
    last_valid_liters = latest_reading.liters if latest_reading is not None else None
    last_valid_observed_at = latest_reading.observed_at if latest_reading is not None else None

    sensor_fault_supersedes = tank.sensor_health in ("invalid", "disconnected") and (
        latest_reading is None
        or (
            tank.sensor_health_observed_at is not None
            and tank.sensor_health_observed_at >= latest_reading.observed_at
        )
    )

    if latest_reading is None or sensor_fault_supersedes:
        current_liters = None
        source = None
        observed_at = None
        stale = True
    else:
        current_liters = latest_reading.liters
        source = latest_reading.source
        observed_at = latest_reading.observed_at
        age_seconds = (now_utc - latest_reading.observed_at).total_seconds()
        stale = age_seconds > stale_threshold_seconds

    return TankStateOut(
        id=tank.id,
        name=tank.name,
        kind=tank.kind,
        capacity_liters=tank.capacity_liters,
        current_liters=current_liters,
        source=source,
        observed_at=observed_at,
        stale=stale,
        sensor_health=tank.sensor_health,
        sensor_fault_reason=tank.sensor_fault_reason,
        last_valid_liters=last_valid_liters,
        last_valid_observed_at=last_valid_observed_at,
        is_calibrated=tank.is_calibrated,
    )


def _to_pump_state(rec: PumpRecord) -> PumpStateOut:
    return PumpStateOut(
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


@router.get("/state", response_model=SiteStateResponse)
async def get_site_state(
    site_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SiteStateResponse:
    """Return live water state (manager gets `devices` diagnostics; resident gets `devices: null`)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> tuple[
        bool,
        SiteRecord,
        list[TankRecord],
        dict[UUID, ReadingRecord],
        list[PumpRecord],
        list[DeviceRecord] | None,
        int,
    ]:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            site = SiteRepository.get_site(ctx)
            if site is None:
                raise NotFoundError("Site not found.")
            tanks = TankRepository.list_tanks(ctx)
            latest_readings = TelemetryRepository.get_latest_readings_by_tank(ctx)
            pumps = PumpRepository.list_pumps(ctx)
            incidents_open = IncidentRepository.count_open_incidents(ctx)
            devices = DeviceRepository.list_devices(ctx) if ctx.is_manager else None
            return ctx.is_manager, site, tanks, latest_readings, pumps, devices, incidents_open

    _is_mgr, site, tanks, latest_readings, pumps, devices, incidents_open = (
        await anyio.to_thread.run_sync(_run)
    )
    now_utc = datetime.now(timezone.utc)

    return SiteStateResponse(
        site_id=site.id,
        name=site.name,
        mode=site.mode,
        demo_scale_label=site.demo_scale_label,
        utc_now=now_utc,
        reserve_liters=site.reserve_liters,
        nonpotable_reuse_approved=site.nonpotable_reuse_approved,
        incidents_open=incidents_open,
        tanks=[
            build_tank_state(
                tank,
                latest_readings.get(tank.id),
                now_utc=now_utc,
                stale_threshold_seconds=site.stale_threshold_seconds,
            )
            for tank in tanks
        ],
        pumps=[_to_pump_state(p) for p in pumps],
        devices=[to_device_out(d) for d in devices] if devices is not None else None,
    )


@router.post("/readings", response_model=ReadingOut, status_code=status.HTTP_201_CREATED)
async def create_manual_reading(
    site_id: UUID,
    body: ManualReadingCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ReadingOut:
    """Record an authorized manager manual tank level reading (`source='manual'`)."""
    now_utc = datetime.now(timezone.utc)
    observed_at = body.observed_at if body.observed_at is not None else now_utc
    if observed_at > now_utc + timedelta(seconds=MAX_FUTURE_CLOCK_SKEW_SECONDS):
        raise DomainValidationError(
            "observed_at cannot be more than 60 seconds in the future."
        )

    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> ReadingRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            tank = TankRepository.get_tank(ctx, tank_id=body.tank_id)
            if tank is None:
                raise NotFoundError("Tank not found.")
            if body.current_liters > tank.capacity_liters:
                raise DomainValidationError("current_liters exceeds tank capacity.")
            return TelemetryRepository.insert_reading(
                ctx,
                tank_id=tank.id,
                liters=body.current_liters,
                source="manual",
                observed_at=observed_at,
                entered_by=ctx.user_id,
            )

    record = await anyio.to_thread.run_sync(_run)
    return ReadingOut(
        id=record.id,
        site_id=record.site_id,
        tank_id=record.tank_id,
        liters=record.liters,
        source=record.source,
        observed_at=record.observed_at,
    )


@router.get("/forecast", response_model=ForecastResponse)
async def get_site_forecast(
    site_id: UUID,
    request: Request,
    horizon_hours: Decimal | None = Query(default=None, gt=Decimal("0"), le=Decimal("168")),
    user: AuthenticatedUser = Depends(get_current_user),
) -> ForecastResponse:
    """Return deterministic demand forecast and time-phased water plan (Manager & Resident)."""
    now_utc = datetime.now(timezone.utc)
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> WaterPlanResult:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            _forecast, plan = compute_site_water_plan(
                ctx,
                horizon_hours=horizon_hours,
                now_utc=now_utc,
            )
            return plan

    plan = await anyio.to_thread.run_sync(_run)
    return ForecastResponse(
        plan_status=plan.plan_status,
        demand_liters_per_hour=plan.demand_liters_per_hour,
        potable_demand_liters_per_hour=plan.potable_demand_liters_per_hour,
        eligible_nonpotable_demand_liters_per_hour=plan.eligible_nonpotable_demand_liters_per_hour,
        available_liters=plan.available_liters,
        reserve_liters=plan.reserve_liters,
        confirmed_inflow_liters=plan.confirmed_inflow_liters,
        unconfirmed_scheduled_inflow_liters=plan.unconfirmed_scheduled_inflow_liters,
        approved_nonpotable_substitution_liters=plan.approved_nonpotable_substitution_liters,
        horizon_hours=plan.horizon_hours,
        hours_to_reserve=plan.hours_to_reserve,
        horizon_shortfall_liters=plan.horizon_shortfall_liters,
        peak_time_phased_shortfall_liters=plan.peak_time_phased_shortfall_liters,
        shortfall_liters=plan.shortfall_liters,
        minimum_projected_fresh_liters=plan.minimum_projected_fresh_liters,
        first_reserve_breach_at=plan.first_reserve_breach_at,
        confidence=plan.confidence,
        method=plan.method,
        stale_data_warning=plan.stale_data_warning,
        calculated_at=plan.calculated_at,
    )
