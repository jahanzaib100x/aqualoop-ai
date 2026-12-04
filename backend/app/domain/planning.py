"""Deterministic time-phased water planning engine (Phase 4 / AGENT_POLICY.md §1.3).

Accounts for:
- Usable freshwater only (never treats grey or recovered water as potable/fresh).
- Explicit unknown and degraded sensor states (never substitutes 0 for missing/faulty sensors).
- Chronological confirmed incoming supplies vs unconfirmed scheduled/delayed/cancelled supplies.
- Piecewise time-phased balance so a future delivery NEVER conceals an earlier reserve breach.
- Tank capacity capping on incoming deliveries.
- 4-way capped verified recovered water substitution for approved nonpotable demand only,
  strictly preventing double counting and never assuming unverified future recovery.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Literal, Mapping, Sequence
from uuid import UUID

from app.db.models import (
    ReadingRecord,
    RecoveryRunRecord,
    SiteRecord,
    SupplyEventRecord,
    TankRecord,
    ensure_decimal,
    ensure_utc,
)
from app.domain.common import (
    DEFAULT_MAX_INTERVAL_GAP_HOURS,
    HOURS_PER_DAY,
    ONE,
    SECONDS_PER_HOUR,
    ZERO,
    ZERO_LITERS,
    ZERO_RATE,
    TimeExclusionWindow,
    hours_to_timedelta,
    interval_overlaps_window,
    is_reading_valid_for_tank,
    is_tank_reading_stale,
    quantize_hours,
    quantize_liters,
    quantize_rate,
    sensor_fault_supersedes,
    site_calendar_day_utc_bounds,
    timedelta_to_decimal_hours,
)
from app.domain.consumption import ConsumptionInput, calculate_consumption
from app.domain.forecasting import ForecastConfidence, ForecastMethod, ForecastResult
from app.errors import DomainValidationError

PlanStatus = Literal[
    "ready",
    "degraded_stale_readings",
    "degraded_sensor_fault",
    "unknown_missing_fresh_reading",
    "unknown_missing_demand",
]


@dataclass(frozen=True, slots=True)
class WaterBalanceCheckpoint:
    """Chronological checkpoint in the piecewise time-phased fresh water projection."""

    timestamp_utc: datetime
    event: str
    projected_before_inflow_liters: Decimal
    confirmed_inflow_liters: Decimal
    projected_after_inflow_liters: Decimal
    reserve_breached: bool


@dataclass(frozen=True, slots=True)
class WaterPlanInput:
    """Inputs for deterministic time-phased water planning."""

    site: SiteRecord
    tanks: Sequence[TankRecord]
    latest_readings_by_tank: Mapping[UUID, ReadingRecord]
    forecast: ForecastResult
    supply_events: Sequence[SupplyEventRecord]
    now_utc: datetime
    horizon_hours: Decimal | None = None
    cumulative_verified_recovered_liters: Decimal = ZERO_LITERS
    recovered_tank_readings_today: Sequence[ReadingRecord] = ()
    recovered_exclusion_windows: Sequence[TimeExclusionWindow] = ()
    verified_nonpotable_reused_today_override: Decimal | None = None
    verified_recovery_runs: Sequence[RecoveryRunRecord] = ()
    recovered_tank_readings_history: Sequence[ReadingRecord] = ()
    prior_days_verified_reused_liters: Decimal = ZERO_LITERS


@dataclass(frozen=True, slots=True)
class WaterPlanResult:
    """Explainable deterministic time-phased water plan output."""

    site_id: UUID
    plan_status: PlanStatus
    demand_liters_per_hour: Decimal | None
    potable_demand_liters_per_hour: Decimal | None
    eligible_nonpotable_demand_liters_per_hour: Decimal | None
    available_liters: Decimal | None
    fresh_capacity_liters: Decimal
    fresh_headroom_liters: Decimal | None
    reserve_liters: Decimal
    confirmed_inflow_liters: Decimal
    unconfirmed_scheduled_inflow_liters: Decimal
    approved_nonpotable_substitution_liters: Decimal | None
    verified_recovered_available_liters: Decimal
    verified_nonpotable_reused_today_liters: Decimal
    remaining_approved_daily_allowance_liters: Decimal
    recoverable_greywater_liters: Decimal | None
    horizon_hours: Decimal
    effective_fresh_drain_liters_per_hour: Decimal | None
    hours_to_reserve: Decimal | None
    horizon_shortfall_liters: Decimal | None
    peak_time_phased_shortfall_liters: Decimal | None
    shortfall_liters: Decimal | None
    minimum_projected_fresh_liters: Decimal | None
    first_reserve_breach_at: datetime | None
    confidence: ForecastConfidence
    method: ForecastMethod
    stale_data_warning: bool
    calculated_at: datetime
    timeline: tuple[WaterBalanceCheckpoint, ...] = field(default_factory=tuple)
    assumptions: tuple[str, ...] = field(default_factory=tuple)
    warnings: tuple[str, ...] = field(default_factory=tuple)
    limitations: tuple[str, ...] = field(default_factory=tuple)


def _compute_recoverable_greywater(
    site: SiteRecord,
    tanks: Sequence[TankRecord],
    latest_readings_by_tank: Mapping[UUID, ReadingRecord],
    *,
    now_utc: datetime,
) -> Decimal | None:
    """Report observable greywater stock separately (NEVER counted as potable or verified supply)."""
    grey_tanks = [t for t in tanks if t.site_id == site.id and t.kind == "grey"]
    if not grey_tanks:
        return None
    total = ZERO
    any_valid = False
    for tank in grey_tanks:
        latest = latest_readings_by_tank.get(tank.id)
        if latest is None:
            continue
        ok, _ = is_reading_valid_for_tank(
            latest,
            tank,
            site_id=site.id,
            site_mode=site.mode,
            now_utc=now_utc,
        )
        if not ok or sensor_fault_supersedes(tank, latest):
            continue
        total += latest.liters
        any_valid = True
    return quantize_liters(total) if any_valid else None


def _extract_calibrated_recovered_outflows(
    inp: WaterPlanInput,
    readings: Sequence[ReadingRecord],
    *,
    now_utc: datetime,
) -> list[tuple[datetime, datetime, Decimal]]:
    """Extract chronological valid non-refill outflows `(t_prev, t_next, delta_liters)` on calibrated recovered tanks."""
    calibrated_recovered = {
        t.id: t
        for t in inp.tanks
        if t.site_id == inp.site.id and t.kind == "recovered" and t.is_calibrated
    }
    if not calibrated_recovered:
        return []

    epsilon = ensure_decimal(
        inp.site.refill_noise_epsilon_liters,
        field_name="refill_noise_epsilon_liters",
        allow_zero=True,
    )
    by_tank: dict[UUID, list[ReadingRecord]] = {tid: [] for tid in calibrated_recovered}
    for r in readings:
        tank = calibrated_recovered.get(r.tank_id)
        if tank is None:
            continue
        ok, _ = is_reading_valid_for_tank(
            r,
            tank,
            site_id=inp.site.id,
            site_mode=inp.site.mode,
            now_utc=now_utc,
        )
        if not ok:
            continue
        if r.observed_at.astimezone(timezone.utc) > now_utc:
            continue
        by_tank[tank.id].append(r)

    outflows: list[tuple[datetime, datetime, Decimal]] = []
    for tid, tank_readings in by_tank.items():
        if len(tank_readings) < 2:
            continue
        ordered = sorted(
            tank_readings,
            key=lambda r: (r.observed_at.astimezone(timezone.utc), r.created_at.astimezone(timezone.utc), str(r.id)),
        )
        for prev_r, next_r in zip(ordered, ordered[1:]):
            t_prev = prev_r.observed_at.astimezone(timezone.utc)
            t_next = next_r.observed_at.astimezone(timezone.utc)
            dt_hours = timedelta_to_decimal_hours(t_next - t_prev)
            # Inventory ledger conservation: unlike demand-rate estimation, do NOT skip
            # calibrated recovered-tank drops spanning > 6h (e.g., overnight or daily manual
            # readings), otherwise previously reused verified water could be double-counted.
            if dt_hours <= ZERO:
                continue
            if any(
                interval_overlaps_window(t_prev, t_next, w, tank_id=tid)
                for w in inp.recovered_exclusion_windows
            ):
                continue
            diff = next_r.liters - prev_r.liters
            if diff > epsilon:
                # Refill or transfer rise; exclude from outflow accounting.
                continue
            if diff > ZERO:
                # Minor sensor noise clamped to zero.
                continue
            delta = prev_r.liters - next_r.liters
            if delta > ZERO:
                outflows.append((t_prev, t_next, delta))
    return outflows


def _compute_verified_recovered_ledger(
    inp: WaterPlanInput,
    *,
    now_utc: datetime,
    cumulative_verified: Decimal,
) -> tuple[Decimal, Decimal]:
    """Compute `(verified_reused_today, remaining_verified_stock)` across multiple days.

    Prevents multi-day double-counting of verified recovered water:
    - When `verified_recovery_runs` is supplied (standard DB path), replays verified recovery
      credits and calibrated recovered-tank outflows in chronological order so verified water
      reused on earlier days permanently reduces `remaining_verified_stock` without counting
      unverified water added later or penalizing unverified outflows prior to recovery.
    - When only `cumulative_verified_recovered_liters` + `recovered_tank_readings_today`
      (and optional `prior_days_verified_reused_liters` / `recovered_tank_readings_history`)
      are supplied, deducts prior-day reuse before computing today's reuse and remaining stock.
    """
    day_start_utc, day_end_utc = site_calendar_day_utc_bounds(
        now_utc, tz_name=inp.site.timezone
    )
    effective_end_utc = min(now_utc, day_end_utc)

    valid_runs = [
        r
        for r in inp.verified_recovery_runs
        if r.site_id == inp.site.id
        and r.status in ("verified", "partial")
        and r.verified_liters is not None
        and r.verified_liters > ZERO
    ]

    if valid_runs:
        history_readings = (
            inp.recovered_tank_readings_history
            if inp.recovered_tank_readings_history
            else inp.recovered_tank_readings_today
        )
        outflows = _extract_calibrated_recovered_outflows(
            inp, history_readings, now_utc=now_utc
        )

        # Build chronological event stream: (timestamp, order_rank, kind, payload)
        # order_rank 0 = credit (applied before outflows ending at the same timestamp)
        events: list[tuple[datetime, int, str, Any]] = []
        for run in valid_runs:
            credit_ts = ensure_utc(
                run.physical_completed_at or run.verified_at or run.created_at,
                field_name="recovery_credit_ts",
            )
            assert run.verified_liters is not None
            events.append((credit_ts, 0, "credit", run.verified_liters))
        for t_prev, t_next, delta in outflows:
            events.append((t_next, 1, "outflow", (t_prev, t_next, delta)))

        events.sort(key=lambda item: (item[0], item[1]))

        verified_stock = ZERO
        reused_today = ZERO
        prior_reused = ZERO
        total_credited = ZERO
        for _ts, _rank, kind, payload in events:
            if kind == "credit":
                verified_stock += payload
                total_credited += payload
            else:
                t_prev, t_next, delta = payload
                consumed_verified = min(verified_stock, delta)
                verified_stock -= consumed_verified
                if consumed_verified <= ZERO:
                    continue
                if t_next <= day_start_utc:
                    prior_reused += consumed_verified
                elif t_prev >= day_start_utc and t_next <= effective_end_utc:
                    reused_today += consumed_verified
                else:
                    # Outflow interval straddles local midnight or now_utc; prorate cleanly.
                    ov_start = max(t_prev, day_start_utc)
                    ov_end = min(t_next, effective_end_utc)
                    total_span = timedelta_to_decimal_hours(t_next - t_prev)
                    if ov_end > ov_start and total_span > ZERO:
                        ov_span = timedelta_to_decimal_hours(ov_end - ov_start)
                        today_part = consumed_verified * (ov_span / total_span)
                        reused_today += today_part
                        prior_reused += consumed_verified - today_part
                    elif t_next > effective_end_utc:
                        prior_reused += consumed_verified

        if inp.verified_nonpotable_reused_today_override is not None:
            override_val = ensure_decimal(
                inp.verified_nonpotable_reused_today_override,
                field_name="verified_nonpotable_reused_today_override",
            )
            effective_total = max(cumulative_verified, total_credited)
            stock_before_today = max(ZERO, effective_total - prior_reused)
            capped_today = min(override_val, stock_before_today)
            return quantize_liters(capped_today), quantize_liters(
                max(ZERO, stock_before_today - capped_today)
            )

        return quantize_liters(reused_today), quantize_liters(max(ZERO, verified_stock))

    # Fallback path when explicit verified_recovery_runs list is not supplied.
    prior_reused = ensure_decimal(
        inp.prior_days_verified_reused_liters,
        field_name="prior_days_verified_reused_liters",
    )
    if prior_reused == ZERO and inp.recovered_tank_readings_history:
        prior_readings = [
            r
            for r in inp.recovered_tank_readings_history
            if r.observed_at.astimezone(timezone.utc) <= day_start_utc
        ]
        if len(prior_readings) >= 2:
            earliest = min(r.observed_at.astimezone(timezone.utc) for r in prior_readings)
            prior_cons = calculate_consumption(
                ConsumptionInput(
                    site_id=inp.site.id,
                    site_mode=inp.site.mode,
                    tanks=inp.tanks,
                    readings=prior_readings,
                    window_start_utc=earliest,
                    window_end_utc=day_start_utc,
                    now_utc=now_utc,
                    refill_noise_epsilon_liters=inp.site.refill_noise_epsilon_liters,
                    stale_threshold_seconds=inp.site.stale_threshold_seconds,
                    target_tank_kinds=("recovered",),
                    latest_readings_by_tank=inp.latest_readings_by_tank,
                    exclusion_windows=inp.recovered_exclusion_windows,
                    require_calibrated=True,
                )
            )
            prior_reused = prior_cons.measured_consumption_liters or ZERO_LITERS

    prior_reused_capped = min(prior_reused, cumulative_verified)
    stock_entering_today = max(ZERO, cumulative_verified - prior_reused_capped)

    if inp.verified_nonpotable_reused_today_override is not None:
        raw = ensure_decimal(
            inp.verified_nonpotable_reused_today_override,
            field_name="verified_nonpotable_reused_today_override",
        )
        reused_today_val = min(raw, stock_entering_today)
    elif effective_end_utc <= day_start_utc:
        reused_today_val = ZERO_LITERS
    else:
        today_readings = (
            inp.recovered_tank_readings_today
            if inp.recovered_tank_readings_today
            else inp.recovered_tank_readings_history
        )
        consumption = calculate_consumption(
            ConsumptionInput(
                site_id=inp.site.id,
                site_mode=inp.site.mode,
                tanks=inp.tanks,
                readings=today_readings,
                window_start_utc=day_start_utc,
                window_end_utc=effective_end_utc,
                now_utc=now_utc,
                refill_noise_epsilon_liters=inp.site.refill_noise_epsilon_liters,
                stale_threshold_seconds=inp.site.stale_threshold_seconds,
                target_tank_kinds=("recovered",),
                latest_readings_by_tank=inp.latest_readings_by_tank,
                exclusion_windows=inp.recovered_exclusion_windows,
                require_calibrated=True,
            )
        )
        measured = consumption.measured_consumption_liters or ZERO_LITERS
        reused_today_val = min(measured, stock_entering_today)

    remaining_stock = max(ZERO, stock_entering_today - reused_today_val)
    return quantize_liters(reused_today_val), quantize_liters(remaining_stock)


def calculate_water_plan(inp: WaterPlanInput) -> WaterPlanResult:
    """Compute the deterministic time-phased water plan per AGENT_POLICY.md §1.3."""
    now_utc = ensure_utc(inp.now_utc, field_name="now_utc")
    horizon_hours = ensure_decimal(
        inp.horizon_hours if inp.horizon_hours is not None else inp.forecast.horizon_hours,
        field_name="horizon_hours",
        allow_zero=False,
    )
    if horizon_hours > Decimal("168"):
        raise DomainValidationError("horizon_hours must not exceed 168 hours.")

    cumulative_verified = ensure_decimal(
        inp.cumulative_verified_recovered_liters,
        field_name="cumulative_verified_recovered_liters",
    )
    reserve_liters = quantize_liters(inp.site.reserve_liters)

    site_tanks = [t for t in inp.tanks if t.site_id == inp.site.id]
    fresh_tanks = [t for t in site_tanks if t.kind == "fresh"]
    recovered_tanks = [t for t in site_tanks if t.kind == "recovered"]
    fresh_capacity = quantize_liters(
        sum((t.capacity_liters for t in fresh_tanks), ZERO)
    )

    assumptions: list[str] = list(inp.forecast.assumptions)
    warnings: list[str] = []
    limitations: list[str] = list(inp.forecast.limitations)

    assumptions.append(
        "Available freshwater sums kind='fresh' tanks only; grey and recovered water are never treated as potable."
    )

    # 1. Inspect fresh tank state strictly (no 0 substitution for missing/faulty sensors).
    fresh_sensor_fault = False
    fresh_missing = len(fresh_tanks) == 0
    fresh_stale = False
    available_fresh_raw = ZERO
    latest_fresh_observed_at: datetime | None = None

    for tank in fresh_tanks:
        latest = inp.latest_readings_by_tank.get(tank.id)
        if sensor_fault_supersedes(tank, latest):
            fresh_sensor_fault = True
            warnings.append(
                f"Fresh tank '{tank.name}' reports sensor_health='{tank.sensor_health}' superseding last reading."
            )
            continue
        if latest is None:
            fresh_missing = True
            warnings.append(f"Fresh tank '{tank.name}' has no available reading.")
            continue
        valid, reason = is_reading_valid_for_tank(
            latest,
            tank,
            site_id=inp.site.id,
            site_mode=inp.site.mode,
            now_utc=now_utc,
        )
        if not valid:
            fresh_missing = True
            warnings.append(
                f"Fresh tank '{tank.name}' latest reading rejected ({reason})."
            )
            continue

        obs_utc = latest.observed_at.astimezone(timezone.utc)
        if latest_fresh_observed_at is None or obs_utc > latest_fresh_observed_at:
            latest_fresh_observed_at = obs_utc
        if is_tank_reading_stale(
            tank,
            latest,
            now_utc=now_utc,
            stale_threshold_seconds=inp.site.stale_threshold_seconds,
        ):
            fresh_stale = True
            warnings.append(
                f"Fresh tank '{tank.name}' reading is stale (observed_at={obs_utc.isoformat()})."
            )
        available_fresh_raw += latest.liters

    # 2. Separate incoming supply events strictly (confirmed vs scheduled vs delayed/cancelled/arrived).
    inflow_lower_bound = (
        max(now_utc, latest_fresh_observed_at)
        if latest_fresh_observed_at is not None
        else now_utc
    )
    horizon_end_utc = now_utc + hours_to_timedelta(horizon_hours)

    confirmed_events: list[SupplyEventRecord] = []
    confirmed_inflow_raw = ZERO
    unconfirmed_scheduled_raw = ZERO
    delayed_count = 0
    cancelled_count = 0

    for ev in inp.supply_events:
        if ev.site_id != inp.site.id:
            continue
        ev_at = ensure_utc(ev.expected_at, field_name="expected_at")
        if ev.status == "confirmed":
            if inflow_lower_bound < ev_at <= horizon_end_utc:
                confirmed_events.append(ev)
                confirmed_inflow_raw += ev.expected_liters
        elif ev.status == "scheduled":
            if inflow_lower_bound < ev_at <= horizon_end_utc:
                unconfirmed_scheduled_raw += ev.expected_liters
        elif ev.status == "delayed":
            if now_utc < ev_at <= horizon_end_utc or ev_at <= now_utc:
                delayed_count += 1
        elif ev.status == "cancelled":
            cancelled_count += 1
        # status == 'arrived' intentionally contributes 0 to future confirmed inflows
        # (already reflected in tank measurements).

    if unconfirmed_scheduled_raw > ZERO:
        warnings.append(
            f"Unconfirmed scheduled inflow of {quantize_liters(unconfirmed_scheduled_raw)} L excluded from confirmed supply balance."
        )
    if delayed_count > 0:
        warnings.append(
            f"{delayed_count} delayed supply event(s) contribute 0.00 L to confirmed inflow."
        )
    if cancelled_count > 0:
        warnings.append(
            f"{cancelled_count} cancelled supply event(s) contribute 0.00 L to confirmed inflow."
        )

    confirmed_inflow_liters = quantize_liters(confirmed_inflow_raw)
    unconfirmed_scheduled_inflow_liters = quantize_liters(unconfirmed_scheduled_raw)

    # 3. Compute verified recovered stock & nonpotable daily allowance (zero multi-day double counting).
    verified_reused_today, remaining_verified_stock = _compute_verified_recovered_ledger(
        inp,
        now_utc=now_utc,
        cumulative_verified=cumulative_verified,
    )
    base_remaining_daily = max(
        ZERO,
        inp.site.approved_nonpotable_daily_cap_liters - verified_reused_today,
    )
    horizon_scale = min(ONE, horizon_hours / HOURS_PER_DAY)
    remaining_approved_allowance = quantize_liters(base_remaining_daily * horizon_scale)

    recovered_available_raw = ZERO
    recovered_eligible = False
    if inp.site.nonpotable_reuse_approved and recovered_tanks:
        usable_recovered_tanks = []
        for tank in recovered_tanks:
            if not tank.is_calibrated:
                limitations.append(
                    f"Recovered tank '{tank.name}' is not calibrated; excluded from substitution."
                )
                continue
            latest = inp.latest_readings_by_tank.get(tank.id)
            if latest is None or sensor_fault_supersedes(tank, latest):
                limitations.append(
                    f"Recovered tank '{tank.name}' reading missing or faulty; excluded from substitution."
                )
                continue
            valid, _ = is_reading_valid_for_tank(
                latest,
                tank,
                site_id=inp.site.id,
                site_mode=inp.site.mode,
                now_utc=now_utc,
            )
            if not valid:
                continue
            if is_tank_reading_stale(
                tank,
                latest,
                now_utc=now_utc,
                stale_threshold_seconds=inp.site.stale_threshold_seconds,
            ):
                limitations.append(
                    f"Recovered tank '{tank.name}' reading is stale; excluded from substitution."
                )
                continue
            usable_recovered_tanks.append((tank, latest))

        if usable_recovered_tanks:
            recovered_eligible = True
            latest_recovered_sum = sum((r.liters for _, r in usable_recovered_tanks), ZERO)
            recovered_available_raw = min(latest_recovered_sum, remaining_verified_stock)
    elif not inp.site.nonpotable_reuse_approved and recovered_tanks:
        assumptions.append(
            "Non-potable reuse is not approved for this site; recovered substitution is capped at 0.00 L."
        )

    verified_recovered_available_liters = quantize_liters(recovered_available_raw)
    recoverable_greywater = _compute_recoverable_greywater(
        inp.site, site_tanks, inp.latest_readings_by_tank, now_utc=now_utc
    )
    if recoverable_greywater is not None and recoverable_greywater > ZERO:
        assumptions.append(
            f"Observed greywater ({recoverable_greywater} L) is unrecovered and contributes 0.00 L until physically recovered and verified."
        )

    # 4. Demand split (potable vs eligible nonpotable).
    demand_lph = inp.forecast.demand_liters_per_hour
    if demand_lph is not None:
        eligible_nonpotable_lph: Decimal | None = quantize_rate(
            demand_lph * inp.site.nonpotable_demand_share
        )
        potable_lph: Decimal | None = quantize_rate(demand_lph - eligible_nonpotable_lph)
    else:
        eligible_nonpotable_lph = None
        potable_lph = None

    # 5. Explicit unknown / sensor-fault exit paths.
    if fresh_sensor_fault:
        return WaterPlanResult(
            site_id=inp.site.id,
            plan_status="degraded_sensor_fault",
            demand_liters_per_hour=demand_lph,
            potable_demand_liters_per_hour=potable_lph,
            eligible_nonpotable_demand_liters_per_hour=eligible_nonpotable_lph,
            available_liters=None,
            fresh_capacity_liters=fresh_capacity,
            fresh_headroom_liters=None,
            reserve_liters=reserve_liters,
            confirmed_inflow_liters=confirmed_inflow_liters,
            unconfirmed_scheduled_inflow_liters=unconfirmed_scheduled_inflow_liters,
            approved_nonpotable_substitution_liters=None,
            verified_recovered_available_liters=verified_recovered_available_liters,
            verified_nonpotable_reused_today_liters=verified_reused_today,
            remaining_approved_daily_allowance_liters=remaining_approved_allowance,
            recoverable_greywater_liters=recoverable_greywater,
            horizon_hours=quantize_hours(horizon_hours),
            effective_fresh_drain_liters_per_hour=None,
            hours_to_reserve=None,
            horizon_shortfall_liters=None,
            peak_time_phased_shortfall_liters=None,
            shortfall_liters=None,
            minimum_projected_fresh_liters=None,
            first_reserve_breach_at=None,
            confidence=inp.forecast.confidence,
            method=inp.forecast.method,
            stale_data_warning=True,
            calculated_at=now_utc,
            timeline=(),
            assumptions=tuple(assumptions),
            warnings=tuple(warnings),
            limitations=tuple(limitations),
        )

    if fresh_missing:
        return WaterPlanResult(
            site_id=inp.site.id,
            plan_status="unknown_missing_fresh_reading",
            demand_liters_per_hour=demand_lph,
            potable_demand_liters_per_hour=potable_lph,
            eligible_nonpotable_demand_liters_per_hour=eligible_nonpotable_lph,
            available_liters=None,
            fresh_capacity_liters=fresh_capacity,
            fresh_headroom_liters=None,
            reserve_liters=reserve_liters,
            confirmed_inflow_liters=confirmed_inflow_liters,
            unconfirmed_scheduled_inflow_liters=unconfirmed_scheduled_inflow_liters,
            approved_nonpotable_substitution_liters=None,
            verified_recovered_available_liters=verified_recovered_available_liters,
            verified_nonpotable_reused_today_liters=verified_reused_today,
            remaining_approved_daily_allowance_liters=remaining_approved_allowance,
            recoverable_greywater_liters=recoverable_greywater,
            horizon_hours=quantize_hours(horizon_hours),
            effective_fresh_drain_liters_per_hour=None,
            hours_to_reserve=None,
            horizon_shortfall_liters=None,
            peak_time_phased_shortfall_liters=None,
            shortfall_liters=None,
            minimum_projected_fresh_liters=None,
            first_reserve_breach_at=None,
            confidence=inp.forecast.confidence,
            method=inp.forecast.method,
            stale_data_warning=True,
            calculated_at=now_utc,
            timeline=(),
            assumptions=tuple(assumptions),
            warnings=tuple(warnings),
            limitations=tuple(limitations),
        )

    available_liters = quantize_liters(available_fresh_raw)
    fresh_headroom = quantize_liters(max(ZERO, fresh_capacity - available_fresh_raw))

    if demand_lph is None:
        return WaterPlanResult(
            site_id=inp.site.id,
            plan_status="unknown_missing_demand",
            demand_liters_per_hour=None,
            potable_demand_liters_per_hour=None,
            eligible_nonpotable_demand_liters_per_hour=None,
            available_liters=available_liters,
            fresh_capacity_liters=fresh_capacity,
            fresh_headroom_liters=fresh_headroom,
            reserve_liters=reserve_liters,
            confirmed_inflow_liters=confirmed_inflow_liters,
            unconfirmed_scheduled_inflow_liters=unconfirmed_scheduled_inflow_liters,
            approved_nonpotable_substitution_liters=None,
            verified_recovered_available_liters=verified_recovered_available_liters,
            verified_nonpotable_reused_today_liters=verified_reused_today,
            remaining_approved_daily_allowance_liters=remaining_approved_allowance,
            recoverable_greywater_liters=recoverable_greywater,
            horizon_hours=quantize_hours(horizon_hours),
            effective_fresh_drain_liters_per_hour=None,
            hours_to_reserve=None,
            horizon_shortfall_liters=None,
            peak_time_phased_shortfall_liters=None,
            shortfall_liters=None,
            minimum_projected_fresh_liters=None,
            first_reserve_breach_at=None,
            confidence=inp.forecast.confidence,
            method=inp.forecast.method,
            stale_data_warning=fresh_stale or inp.forecast.stale_data_warning,
            calculated_at=now_utc,
            timeline=(),
            assumptions=tuple(assumptions),
            warnings=tuple(warnings),
            limitations=tuple(limitations),
        )

    # 6. Exact 4-way cap on approved nonpotable substitution.
    assert eligible_nonpotable_lph is not None
    if not inp.site.nonpotable_reuse_approved or not recovered_eligible:
        substitution_raw = ZERO
    else:
        substitution_raw = min(
            recovered_available_raw,
            eligible_nonpotable_lph * horizon_hours,
            base_remaining_daily * horizon_scale,
            demand_lph * horizon_hours,
        )
        substitution_raw = max(ZERO, substitution_raw)

    approved_substitution = quantize_liters(substitution_raw)

    # 7. Effective fresh drain rate & hours to reserve.
    effective_drain_raw = max(ZERO, demand_lph - (approved_substitution / horizon_hours))
    effective_drain_quantized = quantize_rate(effective_drain_raw)

    if effective_drain_raw > ZERO:
        hours_to_reserve: Decimal | None = quantize_hours(
            max(ZERO, available_fresh_raw - inp.site.reserve_liters) / effective_drain_raw
        )
    else:
        hours_to_reserve = None

    horizon_shortfall_raw = max(
        ZERO,
        demand_lph * horizon_hours
        + inp.site.reserve_liters
        - available_fresh_raw
        - confirmed_inflow_raw
        - approved_substitution,
    )

    # 8. Deterministic Piecewise Time-Phased Balance across sorted confirmed inflows.
    inflows_by_ts: dict[datetime, Decimal] = {}
    for ev in confirmed_events:
        ts = ensure_utc(ev.expected_at, field_name="expected_at")
        inflows_by_ts[ts] = inflows_by_ts.get(ts, ZERO) + ev.expected_liters

    sorted_event_times = sorted(inflows_by_ts.keys())
    if not sorted_event_times or sorted_event_times[-1] < horizon_end_utc:
        walk_times = [*sorted_event_times, horizon_end_utc]
    else:
        walk_times = sorted_event_times

    projected = available_fresh_raw
    min_projected = projected
    first_breach_at: datetime | None = None
    if projected < inp.site.reserve_liters or (
        projected == inp.site.reserve_liters and effective_drain_raw > ZERO
    ):
        first_breach_at = now_utc

    timeline: list[WaterBalanceCheckpoint] = [
        WaterBalanceCheckpoint(
            timestamp_utc=now_utc,
            event="start",
            projected_before_inflow_liters=quantize_liters(projected),
            confirmed_inflow_liters=ZERO_LITERS,
            projected_after_inflow_liters=quantize_liters(projected),
            reserve_breached=projected < inp.site.reserve_liters,
        )
    ]

    t_prev = now_utc
    for t_curr in walk_times:
        dt_h = timedelta_to_decimal_hours(t_curr - t_prev)
        projected_before = projected - (effective_drain_raw * dt_h)

        if (
            first_breach_at is None
            and projected_before < inp.site.reserve_liters
            and effective_drain_raw > ZERO
        ):
            hours_into_seg = max(ZERO, projected - inp.site.reserve_liters) / effective_drain_raw
            breach_seconds = int(
                (hours_into_seg * SECONDS_PER_HOUR).quantize(ONE, rounding=ROUND_HALF_UP)
            )
            first_breach_at = t_prev + timedelta(seconds=breach_seconds)

        if projected_before < min_projected:
            min_projected = projected_before

        inflow_here = inflows_by_ts.get(t_curr, ZERO)
        if inflow_here > ZERO:
            projected_after = min(fresh_capacity, projected_before + inflow_here)
            event_label = "confirmed_supply"
            if projected_before + inflow_here > fresh_capacity:
                warnings.append(
                    f"Confirmed supply at {t_curr.isoformat()} capped by fresh tank capacity ({fresh_capacity} L)."
                )
        else:
            projected_after = projected_before
            event_label = "horizon_end"

        timeline.append(
            WaterBalanceCheckpoint(
                timestamp_utc=t_curr,
                event=event_label,
                projected_before_inflow_liters=quantize_liters(projected_before),
                confirmed_inflow_liters=quantize_liters(inflow_here),
                projected_after_inflow_liters=quantize_liters(projected_after),
                reserve_breached=projected_before < inp.site.reserve_liters,
            )
        )

        projected = projected_after
        t_prev = t_curr

    peak_shortfall_raw = max(ZERO, inp.site.reserve_liters - min_projected)
    final_shortfall_raw = max(horizon_shortfall_raw, peak_shortfall_raw)

    plan_status: PlanStatus = (
        "degraded_stale_readings" if fresh_stale else "ready"
    )
    stale_warning = fresh_stale or inp.forecast.stale_data_warning

    return WaterPlanResult(
        site_id=inp.site.id,
        plan_status=plan_status,
        demand_liters_per_hour=demand_lph,
        potable_demand_liters_per_hour=potable_lph,
        eligible_nonpotable_demand_liters_per_hour=eligible_nonpotable_lph,
        available_liters=available_liters,
        fresh_capacity_liters=fresh_capacity,
        fresh_headroom_liters=fresh_headroom,
        reserve_liters=reserve_liters,
        confirmed_inflow_liters=confirmed_inflow_liters,
        unconfirmed_scheduled_inflow_liters=unconfirmed_scheduled_inflow_liters,
        approved_nonpotable_substitution_liters=approved_substitution,
        verified_recovered_available_liters=verified_recovered_available_liters,
        verified_nonpotable_reused_today_liters=verified_reused_today,
        remaining_approved_daily_allowance_liters=remaining_approved_allowance,
        recoverable_greywater_liters=recoverable_greywater,
        horizon_hours=quantize_hours(horizon_hours),
        effective_fresh_drain_liters_per_hour=effective_drain_quantized,
        hours_to_reserve=hours_to_reserve,
        horizon_shortfall_liters=quantize_liters(horizon_shortfall_raw),
        peak_time_phased_shortfall_liters=quantize_liters(peak_shortfall_raw),
        shortfall_liters=quantize_liters(final_shortfall_raw),
        minimum_projected_fresh_liters=quantize_liters(min_projected),
        first_reserve_breach_at=first_breach_at,
        confidence=inp.forecast.confidence,
        method=inp.forecast.method,
        stale_data_warning=stale_warning,
        calculated_at=now_utc,
        timeline=tuple(timeline),
        assumptions=tuple(assumptions),
        warnings=tuple(warnings),
        limitations=tuple(limitations),
    )
