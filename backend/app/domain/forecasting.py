"""Deterministic Decimal demand forecasting engine (Phase 3 / AGENT_POLICY.md §1.2).

Reproducible for identical inputs. Uses measured historical consumption when
sufficient, falls back ONLY to explicitly configured `site.fallback_demand_liters_per_hour`,
and otherwise returns an honest `method='unavailable', confidence='none'` result.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Literal, Mapping, Sequence
from uuid import UUID

from app.db.models import (
    ReadingRecord,
    SiteRecord,
    SupplyEventRecord,
    TankRecord,
    ensure_decimal,
    ensure_utc,
)
from app.domain.common import (
    DEFAULT_MAX_INTERVAL_GAP_HOURS,
    DEFAULT_MIN_VALID_INTERVALS,
    HOURS_PER_DAY,
    SIXTY,
    ZERO,
    TimeExclusionWindow,
    hours_to_timedelta,
    quantize_hours,
    quantize_liters,
    quantize_rate,
)
from app.domain.consumption import (
    ConsumptionExclusionStats,
    ConsumptionInput,
    calculate_consumption,
)
from app.errors import DomainValidationError

ForecastConfidence = Literal["high", "medium", "low", "none"]
ForecastMethod = Literal["measured_consumption", "manager_fallback", "unavailable"]

HIGH_CONFIDENCE_MIN_INTERVALS = 6
HIGH_CONFIDENCE_COVERAGE_MULTIPLIER = Decimal("4")
HIGH_CONFIDENCE_LOOKBACK_RATIO = Decimal("0.5")


@dataclass(frozen=True, slots=True)
class ForecastInput:
    """Deterministic inputs for `forecast_demand`."""

    site: SiteRecord
    tanks: Sequence[TankRecord]
    readings: Sequence[ReadingRecord]
    now_utc: datetime
    latest_readings_by_tank: Mapping[UUID, ReadingRecord] | None = None
    horizon_hours: Decimal | None = None
    lookback_hours: Decimal | None = None
    min_valid_intervals: int = DEFAULT_MIN_VALID_INTERVALS
    min_coverage_minutes: int | None = None
    max_interval_gap_hours: Decimal = DEFAULT_MAX_INTERVAL_GAP_HOURS
    refill_noise_epsilon_liters: Decimal | None = None
    supply_events: Sequence[SupplyEventRecord] = ()
    exclusion_windows: Sequence[TimeExclusionWindow] = ()


@dataclass(frozen=True, slots=True)
class ForecastResult:
    """Reproducible, explainable demand forecast output."""

    site_id: UUID
    demand_liters_per_hour: Decimal | None
    estimated_daily_demand_liters: Decimal | None
    horizon_hours: Decimal
    forecast_horizon_demand_liters: Decimal | None
    historical_consumption_liters: Decimal | None
    lookback_hours: Decimal
    valid_intervals: int
    covered_minutes: Decimal
    confidence: ForecastConfidence
    method: ForecastMethod
    stale_data_warning: bool
    has_sensor_fault: bool
    latest_fresh_observed_at: datetime | None
    provenance_counts: dict[str, int]
    exclusions: ConsumptionExclusionStats
    assumptions: tuple[str, ...] = field(default_factory=tuple)
    limitations: tuple[str, ...] = field(default_factory=tuple)
    calculated_at: datetime = field(default_factory=lambda: datetime.now().astimezone())


def forecast_demand(inp: ForecastInput) -> ForecastResult:
    """Compute deterministic demand forecast using exact AGENT_POLICY.md §1.2 rules."""
    now_utc = ensure_utc(inp.now_utc, field_name="now_utc")
    horizon_hours = ensure_decimal(
        inp.horizon_hours if inp.horizon_hours is not None else inp.site.forecast_horizon_hours,
        field_name="horizon_hours",
        allow_zero=False,
    )
    if horizon_hours > Decimal("168"):
        raise DomainValidationError("horizon_hours must not exceed 168 hours.")

    lookback_hours = ensure_decimal(
        inp.lookback_hours if inp.lookback_hours is not None else inp.site.forecast_lookback_hours,
        field_name="lookback_hours",
        allow_zero=False,
    )
    if lookback_hours > Decimal("168"):
        raise DomainValidationError("lookback_hours must not exceed 168 hours.")

    min_valid_intervals = inp.min_valid_intervals
    if isinstance(min_valid_intervals, bool) or not isinstance(min_valid_intervals, int) or min_valid_intervals < 1:
        raise DomainValidationError("min_valid_intervals must be a positive integer.")

    min_coverage_minutes = (
        inp.min_coverage_minutes
        if inp.min_coverage_minutes is not None
        else inp.site.forecast_min_coverage_minutes
    )
    if isinstance(min_coverage_minutes, bool) or not isinstance(min_coverage_minutes, int) or min_coverage_minutes < 1:
        raise DomainValidationError("min_coverage_minutes must be a positive integer.")

    epsilon = (
        inp.refill_noise_epsilon_liters
        if inp.refill_noise_epsilon_liters is not None
        else inp.site.refill_noise_epsilon_liters
    )
    window_start_utc = now_utc - hours_to_timedelta(lookback_hours)

    consumption = calculate_consumption(
        ConsumptionInput(
            site_id=inp.site.id,
            site_mode=inp.site.mode,
            tanks=inp.tanks,
            readings=inp.readings,
            window_start_utc=window_start_utc,
            window_end_utc=now_utc,
            now_utc=now_utc,
            refill_noise_epsilon_liters=epsilon,
            stale_threshold_seconds=inp.site.stale_threshold_seconds,
            target_tank_kinds=("fresh",),
            max_interval_gap_hours=inp.max_interval_gap_hours,
            latest_readings_by_tank=inp.latest_readings_by_tank,
            supply_events=inp.supply_events,
            exclusion_windows=inp.exclusion_windows,
        )
    )

    assumptions: list[str] = [
        f"Lookback window: {quantize_hours(lookback_hours)} hours ending at UTC calculation time.",
        f"Forecast horizon: {quantize_hours(horizon_hours)} hours.",
        f"Refill/noise epsilon: {epsilon} L; max interval gap: {inp.max_interval_gap_hours} hours.",
    ]
    limitations: list[str] = list(consumption.limitations)

    min_coverage_dec = Decimal(min_coverage_minutes)
    high_span_minutes = max(
        min_coverage_dec * HIGH_CONFIDENCE_COVERAGE_MULTIPLIER,
        lookback_hours * SIXTY * HIGH_CONFIDENCE_LOOKBACK_RATIO,
    )

    measured_sufficient = (
        consumption.valid_intervals >= min_valid_intervals
        and consumption.covered_minutes >= min_coverage_dec
        and consumption.average_rate_liters_per_hour is not None
        and consumption.average_rate_liters_per_hour > ZERO
    )

    fallback_rate = inp.site.fallback_demand_liters_per_hour

    if measured_sufficient:
        assert consumption.average_rate_liters_per_hour is not None
        method: ForecastMethod = "measured_consumption"
        demand_lph: Decimal | None = quantize_rate(consumption.average_rate_liters_per_hour)
        stale_warning = consumption.stale_data_warning

        if stale_warning:
            confidence: ForecastConfidence = "low"
            limitations.append(
                "Forecast confidence downgraded to 'low' because latest fresh tank telemetry is stale or faulty."
            )
        elif (
            consumption.valid_intervals >= HIGH_CONFIDENCE_MIN_INTERVALS
            and consumption.covered_minutes >= high_span_minutes
        ):
            confidence = "high"
        else:
            confidence = "medium"

        assumptions.append(
            "Demand rate derived from measured non-refill historical fresh tank outflows."
        )
    elif fallback_rate is not None and fallback_rate > ZERO:
        method = "manager_fallback"
        demand_lph = quantize_rate(fallback_rate)
        confidence = "low"
        stale_warning = consumption.stale_data_warning

        if (
            consumption.valid_intervals >= min_valid_intervals
            and consumption.covered_minutes >= min_coverage_dec
            and consumption.average_rate_liters_per_hour == ZERO
        ):
            limitations.append(
                "Measured historical consumption over lookback window was 0.00 L; used configured manager fallback demand."
            )
        else:
            limitations.append(
                f"Insufficient measured history (valid_intervals={consumption.valid_intervals}/{min_valid_intervals}, "
                f"covered_minutes={consumption.covered_minutes}/{min_coverage_dec}); used configured manager fallback demand."
            )
        assumptions.append(
            f"Using explicitly configured site fallback_demand_liters_per_hour ({demand_lph} L/h)."
        )
    else:
        method = "unavailable"
        demand_lph = None
        confidence = "none"
        stale_warning = consumption.stale_data_warning
        limitations.append(
            "Insufficient historical freshwater consumption data and no configured fallback_demand_liters_per_hour."
        )

    estimated_daily = (
        quantize_liters(demand_lph * HOURS_PER_DAY) if demand_lph is not None else None
    )
    horizon_demand = (
        quantize_liters(demand_lph * horizon_hours) if demand_lph is not None else None
    )

    return ForecastResult(
        site_id=inp.site.id,
        demand_liters_per_hour=demand_lph,
        estimated_daily_demand_liters=estimated_daily,
        horizon_hours=quantize_hours(horizon_hours),
        forecast_horizon_demand_liters=horizon_demand,
        historical_consumption_liters=consumption.measured_consumption_liters,
        lookback_hours=quantize_hours(lookback_hours),
        valid_intervals=consumption.valid_intervals,
        covered_minutes=consumption.covered_minutes,
        confidence=confidence,
        method=method,
        stale_data_warning=stale_warning,
        has_sensor_fault=consumption.has_sensor_fault,
        latest_fresh_observed_at=consumption.latest_observed_at,
        provenance_counts=dict(consumption.provenance_counts),
        exclusions=consumption.exclusions,
        assumptions=tuple(assumptions),
        limitations=tuple(limitations),
        calculated_at=now_utc,
    )
