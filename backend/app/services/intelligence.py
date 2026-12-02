"""Repository-backed deterministic water intelligence & procurement services.

Bridges existing tenant-scoped repositories (`app.db.repositories`) and pure
Decimal domain engines (`app.domain.*`). Reused directly by both FastAPI
endpoints and Gate 2B Gemini ADK tool wrappers without duplicating business logic.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timezone
from decimal import Decimal
from typing import Callable
from uuid import UUID

from app.db.context import AuthorizedSiteContext, SiteScopedContext
from app.db.models import (
    ProcurementRecord,
    ReadingRecord,
    RecoveryRunRecord,
    SiteRecord,
    SupplierRecord,
    SupplyEventRecord,
    TankKind,
    TankRecord,
    compute_payload_hash,
    ensure_decimal,
    ensure_utc,
)
from app.db.repositories import (
    CommandRepository,
    ProcurementRepository,
    PumpRepository,
    RecoveryRunRepository,
    SiteRepository,
    SupplyRepository,
    TankRepository,
    TelemetryRepository,
)
from app.domain.common import (
    DEFAULT_MAX_INTERVAL_GAP_HOURS,
    DEFAULT_MIN_VALID_INTERVALS,
    PumpStartWindow,
    build_exclusion_windows,
    hours_to_timedelta,
    quantize_liters,
    site_calendar_day_utc_bounds,
)
from app.domain.consumption import (
    ConsumptionInput,
    ConsumptionResult,
    calculate_consumption,
)
from app.domain.forecasting import ForecastInput, ForecastResult, forecast_demand
from app.domain.planning import WaterPlanInput, WaterPlanResult, calculate_water_plan
from app.domain.procurement import (
    ValidatedProcurementPlan,
    should_supersede_active_draft,
    validate_procurement_decision,
)
from app.domain.suppliers import (
    RankedSupplierOption,
    SupplierComparisonInput,
    compare_suppliers,
)
from app.errors import ConflictError, DomainValidationError, NotFoundError


def _fetch_readings_in_window(
    ctx: SiteScopedContext,
    *,
    tank_ids: list[UUID],
    since_utc: datetime,
    until_utc: datetime,
    max_pages_per_tank: int = 10,
) -> list[ReadingRecord]:
    """Fetch chronological readings for the specified tanks using repository pagination."""
    page_size = 500
    all_readings: list[ReadingRecord] = []
    for tid in tank_ids:
        offset = 0
        for _ in range(max_pages_per_tank):
            batch = TelemetryRepository.list_readings(
                ctx,
                tank_id=tid,
                since_utc=since_utc,
                until_utc=until_utc,
                limit=page_size,
                offset=offset,
                ascending=True,
            )
            all_readings.extend(batch)
            if len(batch) < page_size:
                break
            offset += page_size
    return all_readings


def _list_start_command_windows(
    ctx: SiteScopedContext,
    *,
    since_utc: datetime | None = None,
    until_utc: datetime | None = None,
) -> list[PumpStartWindow]:
    """Fetch minimal sanitized start-command exclusion windows consistently across all authorized roles.

    Uses the narrow server-side `CommandRepository.list_start_command_windows` query so
    managers and residents always compute identical consumption and forecast results over
    the same site history without exposing privileged command audit details to residents.
    """
    raw_windows = CommandRepository.list_start_command_windows(
        ctx,
        since_utc=since_utc,
        until_utc=until_utc,
        limit=200,
    )
    return [
        PumpStartWindow(pump_id=pump_id, start_utc=start_ts, end_utc=end_ts)
        for pump_id, start_ts, end_ts in raw_windows
    ]


def compute_site_consumption(
    ctx: SiteScopedContext,
    *,
    window_start_utc: datetime,
    window_end_utc: datetime,
    now_utc: datetime | None = None,
    site: SiteRecord | None = None,
    target_tank_kinds: tuple[TankKind, ...] = ("fresh",),
    max_interval_gap_hours: Decimal = DEFAULT_MAX_INTERVAL_GAP_HOURS,
    require_calibrated: bool = False,
) -> ConsumptionResult:
    """Compute refill- and noise-excluding historical consumption from DB records."""
    ref_utc = ensure_utc(now_utc or datetime.now(timezone.utc), field_name="now_utc")
    start_utc = ensure_utc(window_start_utc, field_name="window_start_utc")
    end_utc = ensure_utc(window_end_utc, field_name="window_end_utc")

    site_rec = site if site is not None else SiteRepository.get_site(ctx)
    if site_rec is None:
        raise NotFoundError("Site not found.")

    tanks = TankRepository.list_tanks(ctx)
    target_ids = [
        t.id
        for t in tanks
        if t.site_id == site_rec.id and t.kind in target_tank_kinds
    ]
    latest_by_tank = TelemetryRepository.get_latest_readings_by_tank(ctx)
    readings = _fetch_readings_in_window(
        ctx,
        tank_ids=target_ids,
        since_utc=start_utc,
        until_utc=end_utc,
    )
    supply_events = SupplyRepository.list_supply_events(
        ctx,
        from_utc=start_utc,
        to_utc=end_utc,
        limit=200,
    )
    pumps = PumpRepository.list_pumps(ctx)
    command_windows = _list_start_command_windows(ctx, since_utc=start_utc, until_utc=end_utc)
    recovery_runs = RecoveryRunRepository.list_recovery_runs(ctx, limit=100)

    exclusions = build_exclusion_windows(
        site_id=site_rec.id,
        supply_events=supply_events,
        command_windows=command_windows,
        pumps=pumps,
        recovery_runs=recovery_runs,
        include_arrived_supplies=False,  # Handled directly via supply_events in calculate_consumption
    )

    return calculate_consumption(
        ConsumptionInput(
            site_id=site_rec.id,
            site_mode=site_rec.mode,
            tanks=tanks,
            readings=readings,
            window_start_utc=start_utc,
            window_end_utc=end_utc,
            now_utc=ref_utc,
            refill_noise_epsilon_liters=site_rec.refill_noise_epsilon_liters,
            stale_threshold_seconds=site_rec.stale_threshold_seconds,
            target_tank_kinds=target_tank_kinds,
            max_interval_gap_hours=max_interval_gap_hours,
            latest_readings_by_tank=latest_by_tank,
            supply_events=supply_events,
            exclusion_windows=exclusions,
            require_calibrated=require_calibrated,
        )
    )


def compute_site_forecast(
    ctx: SiteScopedContext,
    *,
    horizon_hours: Decimal | None = None,
    lookback_hours: Decimal | None = None,
    now_utc: datetime | None = None,
    site: SiteRecord | None = None,
    min_valid_intervals: int = DEFAULT_MIN_VALID_INTERVALS,
    max_interval_gap_hours: Decimal = DEFAULT_MAX_INTERVAL_GAP_HOURS,
) -> ForecastResult:
    """Compute deterministic demand forecast for the authorized site."""
    ref_utc = ensure_utc(now_utc or datetime.now(timezone.utc), field_name="now_utc")
    site_rec = site if site is not None else SiteRepository.get_site(ctx)
    if site_rec is None:
        raise NotFoundError("Site not found.")

    effective_lookback = ensure_decimal(
        lookback_hours if lookback_hours is not None else site_rec.forecast_lookback_hours,
        field_name="lookback_hours",
        allow_zero=False,
    )
    window_start_utc = ref_utc - hours_to_timedelta(effective_lookback)

    tanks = TankRepository.list_tanks(ctx)
    fresh_ids = [t.id for t in tanks if t.site_id == site_rec.id and t.kind == "fresh"]
    latest_by_tank = TelemetryRepository.get_latest_readings_by_tank(ctx)
    readings = _fetch_readings_in_window(
        ctx,
        tank_ids=fresh_ids,
        since_utc=window_start_utc,
        until_utc=ref_utc,
    )
    supply_events = SupplyRepository.list_supply_events(
        ctx,
        from_utc=window_start_utc,
        to_utc=ref_utc,
        limit=200,
    )
    pumps = PumpRepository.list_pumps(ctx)
    command_windows = _list_start_command_windows(
        ctx, since_utc=window_start_utc, until_utc=ref_utc
    )
    recovery_runs = RecoveryRunRepository.list_recovery_runs(ctx, limit=100)
    exclusions = build_exclusion_windows(
        site_id=site_rec.id,
        supply_events=supply_events,
        command_windows=command_windows,
        pumps=pumps,
        recovery_runs=recovery_runs,
        include_arrived_supplies=False,
    )

    return forecast_demand(
        ForecastInput(
            site=site_rec,
            tanks=tanks,
            readings=readings,
            now_utc=ref_utc,
            latest_readings_by_tank=latest_by_tank,
            horizon_hours=horizon_hours,
            lookback_hours=effective_lookback,
            min_valid_intervals=min_valid_intervals,
            min_coverage_minutes=site_rec.forecast_min_coverage_minutes,
            max_interval_gap_hours=max_interval_gap_hours,
            refill_noise_epsilon_liters=site_rec.refill_noise_epsilon_liters,
            supply_events=supply_events,
            exclusion_windows=exclusions,
        )
    )


def compute_site_water_plan(
    ctx: SiteScopedContext,
    *,
    horizon_hours: Decimal | None = None,
    now_utc: datetime | None = None,
    site: SiteRecord | None = None,
) -> tuple[ForecastResult, WaterPlanResult]:
    """Compute both deterministic demand forecast and time-phased water plan in one read pass."""
    ref_utc = ensure_utc(now_utc or datetime.now(timezone.utc), field_name="now_utc")
    site_rec = site if site is not None else SiteRepository.get_site(ctx)
    if site_rec is None:
        raise NotFoundError("Site not found.")

    effective_horizon = ensure_decimal(
        horizon_hours if horizon_hours is not None else site_rec.forecast_horizon_hours,
        field_name="horizon_hours",
        allow_zero=False,
    )
    if effective_horizon > Decimal("168"):
        raise DomainValidationError("horizon_hours must not exceed 168 hours.")

    effective_lookback = site_rec.forecast_lookback_hours
    lookback_start_utc = ref_utc - hours_to_timedelta(effective_lookback)
    horizon_end_utc = ref_utc + hours_to_timedelta(effective_horizon)

    tanks = TankRepository.list_tanks(ctx)
    fresh_ids = [t.id for t in tanks if t.site_id == site_rec.id and t.kind == "fresh"]
    recovered_ids = [
        t.id
        for t in tanks
        if t.site_id == site_rec.id and t.kind == "recovered" and t.is_calibrated
    ]
    latest_by_tank = TelemetryRepository.get_latest_readings_by_tank(ctx)

    fresh_readings = _fetch_readings_in_window(
        ctx,
        tank_ids=fresh_ids,
        since_utc=lookback_start_utc,
        until_utc=ref_utc,
    )

    supply_events = SupplyRepository.list_supply_events(
        ctx,
        from_utc=lookback_start_utc,
        to_utc=horizon_end_utc,
        limit=200,
    )
    pumps = PumpRepository.list_pumps(ctx)
    command_windows = _list_start_command_windows(
        ctx, since_utc=lookback_start_utc, until_utc=ref_utc
    )
    recovery_runs = RecoveryRunRepository.list_recovery_runs(ctx, limit=100)

    exclusions = build_exclusion_windows(
        site_id=site_rec.id,
        supply_events=supply_events,
        command_windows=command_windows,
        pumps=pumps,
        recovery_runs=recovery_runs,
        include_arrived_supplies=False,
    )

    forecast = forecast_demand(
        ForecastInput(
            site=site_rec,
            tanks=tanks,
            readings=fresh_readings,
            now_utc=ref_utc,
            latest_readings_by_tank=latest_by_tank,
            horizon_hours=effective_horizon,
            lookback_hours=effective_lookback,
            min_coverage_minutes=site_rec.forecast_min_coverage_minutes,
            refill_noise_epsilon_liters=site_rec.refill_noise_epsilon_liters,
            supply_events=supply_events,
            exclusion_windows=exclusions,
        )
    )

    cumulative_verified = Decimal("0.00")
    verified_runs: list[RecoveryRunRecord] = []
    recovered_readings_today: list[ReadingRecord] = []
    recovered_readings_history: list[ReadingRecord] = []
    recovered_exclusions = exclusions
    if site_rec.nonpotable_reuse_approved and recovered_ids:
        verified_runs = RecoveryRunRepository.list_verified_recovery_runs(ctx, limit=500)
        if verified_runs:
            cumulative_verified = quantize_liters(
                sum((r.verified_liters or Decimal("0.00") for r in verified_runs), Decimal("0.00"))
            )
        else:
            cumulative_verified = RecoveryRunRepository.sum_verified_recovered_liters(ctx)

        day_start_utc, _day_end_utc = site_calendar_day_utc_bounds(
            ref_utc, tz_name=site_rec.timezone
        )
        history_start_utc = day_start_utc
        if verified_runs:
            earliest_run_ts = min(
                ensure_utc(
                    r.physical_completed_at or r.verified_at or r.created_at,
                    field_name="recovery_credit_ts",
                )
                for r in verified_runs
            )
            if earliest_run_ts < history_start_utc:
                history_start_utc = earliest_run_ts

        recovered_readings_history = _fetch_readings_in_window(
            ctx,
            tank_ids=recovered_ids,
            since_utc=history_start_utc,
            until_utc=ref_utc,
        )
        recovered_readings_today = [
            r for r in recovered_readings_history if r.observed_at >= day_start_utc
        ]
        if history_start_utc < lookback_start_utc:
            hist_cmd_windows = _list_start_command_windows(
                ctx, since_utc=history_start_utc, until_utc=ref_utc
            )
            recovered_exclusions = build_exclusion_windows(
                site_id=site_rec.id,
                supply_events=supply_events,
                command_windows=hist_cmd_windows,
                pumps=pumps,
                recovery_runs=[*recovery_runs, *verified_runs],
                include_arrived_supplies=False,
            )

    plan = calculate_water_plan(
        WaterPlanInput(
            site=site_rec,
            tanks=tanks,
            latest_readings_by_tank=latest_by_tank,
            forecast=forecast,
            supply_events=supply_events,
            now_utc=ref_utc,
            horizon_hours=effective_horizon,
            cumulative_verified_recovered_liters=cumulative_verified,
            recovered_tank_readings_today=recovered_readings_today,
            recovered_exclusion_windows=recovered_exclusions,
            verified_recovery_runs=verified_runs,
            recovered_tank_readings_history=recovered_readings_history,
        )
    )
    return forecast, plan


@dataclass(frozen=True, slots=True)
class SiteSupplierComparisonResult:
    """Combined site supplier listing and ranked comparison."""

    suppliers: list[SupplierRecord]
    comparison: list[RankedSupplierOption]
    hours_to_reserve: Decimal | None
    plan_status: str


def compare_site_suppliers(
    ctx: AuthorizedSiteContext,
    *,
    required_liters: Decimal,
    horizon_hours: Decimal | None = None,
    now_utc: datetime | None = None,
) -> SiteSupplierComparisonResult:
    """Fetch site suppliers and deterministically rank them using current reserve timing."""
    ctx.require_manager()
    required = ensure_decimal(
        required_liters,
        field_name="required_liters",
        allow_zero=False,
    )
    suppliers = SupplyRepository.list_suppliers(ctx, active_only=False)
    _forecast, plan = compute_site_water_plan(
        ctx,
        horizon_hours=horizon_hours,
        now_utc=now_utc,
    )
    ranked = compare_suppliers(
        SupplierComparisonInput(
            site_id=ctx.site_id,
            required_liters=required,
            suppliers=suppliers,
            hours_to_reserve=plan.hours_to_reserve,
        )
    )
    return SiteSupplierComparisonResult(
        suppliers=suppliers,
        comparison=ranked,
        hours_to_reserve=plan.hours_to_reserve,
        plan_status=plan.plan_status,
    )


@dataclass(frozen=True, slots=True)
class ProcurementDraftResult:
    """Auditable outcome of a server-validated procurement draft decision."""

    procurement: ProcurementRecord
    validated_plan: ValidatedProcurementPlan | None
    water_plan: WaterPlanResult | None
    idempotent_replay: bool
    duplicate_prevented: bool
    superseded_draft_id: UUID | None
    requires_human_approval: bool = True


def create_procurement_draft(
    ctx: AuthorizedSiteContext,
    *,
    supplier_id: UUID | str,
    requested_liters: Decimal | int | str,
    rationale: str,
    run_id: UUID | str | None = None,
    idempotency_key: str | None = None,
    idempotency_key_from_validated: Callable[[ValidatedProcurementPlan], str] | None = None,
    horizon_hours: Decimal | None = None,
    now_utc: datetime | None = None,
) -> ProcurementDraftResult:
    """Recalculate shortage/eligibility server-side and persist a draft procurement safely.

    Follows docs/DATABASE_SCHEMA.md §5.2 #5 and docs/AGENT_POLICY.md §1.4:
    - Requires writable manager context (never places external orders or payments).
    - Locks `sites` row `FOR UPDATE` to serialize active draft decisions per site.
    - Checks idempotency key + payload hash (replay -> returns existing; mismatch -> 409).
    - Recomputes `WaterPlanResult` and supplier eligibility strictly from PostgreSQL state.
    - Enforces one active draft per site with >= 5% materiality supersession protection.
    """
    ctx.require_writable_manager()
    ref_utc = ensure_utc(now_utc or datetime.now(timezone.utc), field_name="now_utc")
    req_liters = ensure_decimal(
        requested_liters,
        field_name="liters",
        quant=Decimal("0.01"),
        allow_zero=False,
    )
    cleaned_rationale = rationale.strip() if isinstance(rationale, str) else ""
    if not (1 <= len(cleaned_rationale) <= 1000):
        raise DomainValidationError(
            "Procurement rationale must be a non-empty string up to 1000 characters."
        )

    cleaned_idem: str | None = None
    payload_hash: str | None = None
    if idempotency_key is not None and idempotency_key_from_validated is not None:
        raise DomainValidationError(
            "Specify at most one of idempotency_key or idempotency_key_from_validated."
        )
    if idempotency_key is not None:
        cleaned_idem = idempotency_key.strip()
        if not (1 <= len(cleaned_idem) <= 128):
            raise DomainValidationError("idempotency_key must be between 1 and 128 characters.")
        payload_hash = compute_payload_hash(
            {
                "supplier_id": str(supplier_id),
                "liters": quantize_liters(req_liters),
                "rationale": cleaned_rationale,
            }
        )

    # 1. Serialize concurrent site draft decisions at the DB row level.
    site = SiteRepository.get_site(ctx, for_update=True)
    if site is None:
        raise NotFoundError("Site not found.")

    # 2. Check explicit idempotency key before recalculating/mutating.
    if cleaned_idem is not None and payload_hash is not None:
        existing_idem = ProcurementRepository.get_by_idempotency_key(
            ctx, idempotency_key=cleaned_idem
        )
        if existing_idem is not None:
            if existing_idem.request_payload_hash != payload_hash:
                raise ConflictError(
                    "Idempotency key was already used with a different payload.",
                    code="IDEMPOTENCY_KEY_CONFLICT",
                )
            return ProcurementDraftResult(
                procurement=existing_idem,
                validated_plan=None,
                water_plan=None,
                idempotent_replay=True,
                duplicate_prevented=False,
                superseded_draft_id=existing_idem.supersedes_id,
                requires_human_approval=True,
            )

    # 3. Recompute authoritative water plan and supplier eligibility server-side.
    _forecast, plan = compute_site_water_plan(
        ctx,
        horizon_hours=horizon_hours,
        now_utc=ref_utc,
        site=site,
    )
    supplier = SupplyRepository.get_supplier(ctx, supplier_id=supplier_id)
    validated = validate_procurement_decision(
        plan=plan,
        supplier=supplier,
        requested_liters=req_liters,
        rationale=cleaned_rationale,
        now_utc=ref_utc,
    )
    assert supplier is not None

    if idempotency_key_from_validated is not None:
        derived_key = idempotency_key_from_validated(validated).strip()
        if not (1 <= len(derived_key) <= 128):
            raise DomainValidationError("Derived idempotency_key must be between 1 and 128 characters.")
        cleaned_idem = derived_key
        payload_hash = compute_payload_hash(
            {
                "supplier_id": str(validated.supplier_id),
                "liters": validated.order_liters,
                "rationale": validated.rationale,
            }
        )
        existing_idem = ProcurementRepository.get_by_idempotency_key(
            ctx, idempotency_key=cleaned_idem
        )
        if existing_idem is not None:
            if existing_idem.request_payload_hash != payload_hash:
                raise ConflictError(
                    "Idempotency key was already used with a different payload.",
                    code="IDEMPOTENCY_KEY_CONFLICT",
                )
            return ProcurementDraftResult(
                procurement=existing_idem,
                validated_plan=validated,
                water_plan=plan,
                idempotent_replay=True,
                duplicate_prevented=False,
                superseded_draft_id=existing_idem.supersedes_id,
                requires_human_approval=True,
            )

    # 4. Enforce single active draft with >= 5% materiality supersession rule.
    active_draft = ProcurementRepository.get_active_draft(ctx, for_update=True)
    effective_fingerprint = validated.shortage_fingerprint
    expected_superseded_id: UUID | None = None

    if active_draft is not None:
        if not should_supersede_active_draft(
            active_draft,
            new_supplier_id=validated.supplier_id,
            new_shortfall_liters=validated.shortfall_snapshot_liters,
            new_arrival_feasibility=validated.arrival_feasibility,
        ):
            # Change is immaterial (< 5%, same supplier, same feasibility): keep existing draft.
            effective_fingerprint = active_draft.shortage_fingerprint
        else:
            expected_superseded_id = active_draft.id
            if effective_fingerprint == active_draft.shortage_fingerprint:
                effective_fingerprint = compute_payload_hash(
                    {
                        "base_fingerprint": validated.shortage_fingerprint,
                        "supersedes_id": str(active_draft.id),
                    }
                )

    record, idempotent_replay, duplicate_prevented = (
        ProcurementRepository.create_or_supersede_draft(
            ctx,
            supplier_id=validated.supplier_id,
            liters=validated.order_liters,
            estimated_cost_pkr=validated.estimated_cost_pkr,
            shortfall_snapshot_liters=validated.shortfall_snapshot_liters,
            shortage_fingerprint=effective_fingerprint,
            arrival_feasibility=validated.arrival_feasibility,
            rationale=validated.rationale,
            run_id=run_id,
            idempotency_key=cleaned_idem,
            request_payload_hash=payload_hash,
        )
    )

    # Ensure supplier display metadata is always populated on newly inserted rows.
    if record.supplier_name is None or record.supplier_is_fictional is None:
        record = replace(
            record,
            supplier_name=supplier.name,
            supplier_is_fictional=supplier.is_fictional,
        )

    return ProcurementDraftResult(
        procurement=record,
        validated_plan=validated,
        water_plan=plan,
        idempotent_replay=idempotent_replay,
        duplicate_prevented=duplicate_prevented,
        superseded_draft_id=(
            expected_superseded_id
            if (not idempotent_replay and not duplicate_prevented)
            else record.supersedes_id
        ),
        requires_human_approval=True,
    )
