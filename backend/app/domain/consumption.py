"""Deterministic water consumption analytics engine (Phase 2).

Computes chronological tank outflow consumption strictly in `decimal.Decimal`:
- Enforces tenant isolation (`site_id`) and strict `real` vs `simulation` reading provenance.
- Excludes invalid, future (> now + 60s), out-of-range, and duplicate-timestamp readings.
- Excludes intervals exceeding `max_interval_gap_hours`.
- Excludes intervals overlapping arrived supply windows or active pump/recovery operations.
- Excludes unrecorded refill/transfer rises (`r_{i+1} > r_i + refill_noise_epsilon_liters`).
- Clamps small upward sensor noise (`0 < rise <= refill_noise_epsilon_liters`) to `0` so
  consumption is never negative.
- Returns `None` (never fabricated `0`) when insufficient valid consumption intervals exist.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
from typing import Mapping, Sequence
from uuid import UUID

from app.db.context import SiteMode
from app.db.models import (
    ReadingRecord,
    SupplyEventRecord,
    TankKind,
    TankRecord,
    ensure_decimal,
    ensure_utc,
)
from app.domain.common import (
    DEFAULT_MAX_INTERVAL_GAP_HOURS,
    SIXTY,
    ZERO,
    ZERO_HOURS,
    ZERO_LITERS,
    TimeExclusionWindow,
    build_exclusion_windows,
    interval_overlaps_window,
    is_reading_valid_for_tank,
    is_tank_reading_stale,
    quantize_hours,
    quantize_liters,
    quantize_rate,
    sensor_fault_supersedes,
    timedelta_to_decimal_hours,
)
from app.errors import DomainValidationError


@dataclass(frozen=True, slots=True)
class ConsumptionExclusionStats:
    """Audit counters for readings and intervals excluded by data-hygiene and refill rules."""

    invalid_readings: int = 0
    cross_tenant_readings: int = 0
    mode_mismatch_readings: int = 0
    out_of_window_readings: int = 0
    duplicate_timestamp_intervals: int = 0
    gap_exceeded_intervals: int = 0
    overlap_excluded_intervals: int = 0
    refill_excluded_intervals: int = 0
    noise_clamped_intervals: int = 0


@dataclass(frozen=True, slots=True)
class TankConsumptionBreakdown:
    """Per-tank deterministic consumption summary."""

    tank_id: UUID
    tank_name: str
    tank_kind: TankKind
    valid_readings_used: int
    valid_intervals: int
    covered_hours: Decimal
    covered_minutes: Decimal
    consumption_liters: Decimal | None
    rate_liters_per_hour: Decimal | None
    latest_observed_at: datetime | None
    stale: bool
    sensor_fault: bool


@dataclass(frozen=True, slots=True)
class ConsumptionInput:
    """Inputs for deterministic historical water consumption analytics."""

    site_id: UUID
    site_mode: SiteMode
    tanks: Sequence[TankRecord]
    readings: Sequence[ReadingRecord]
    window_start_utc: datetime
    window_end_utc: datetime
    now_utc: datetime
    refill_noise_epsilon_liters: Decimal
    stale_threshold_seconds: int
    target_tank_kinds: tuple[TankKind, ...] = ("fresh",)
    max_interval_gap_hours: Decimal = DEFAULT_MAX_INTERVAL_GAP_HOURS
    latest_readings_by_tank: Mapping[UUID, ReadingRecord] | None = None
    supply_events: Sequence[SupplyEventRecord] = ()
    exclusion_windows: Sequence[TimeExclusionWindow] = ()
    require_calibrated: bool = False


@dataclass(frozen=True, slots=True)
class ConsumptionResult:
    """Explainable deterministic consumption analytics result."""

    site_id: UUID
    site_mode: SiteMode
    target_tank_kinds: tuple[TankKind, ...]
    window_start_utc: datetime
    window_end_utc: datetime
    measured_consumption_liters: Decimal | None
    average_rate_liters_per_hour: Decimal | None
    valid_intervals: int
    covered_hours: Decimal
    covered_minutes: Decimal
    has_sufficient_data: bool
    provenance_counts: dict[str, int]
    latest_observed_at: datetime | None
    stale_data_warning: bool
    has_sensor_fault: bool
    tank_breakdowns: tuple[TankConsumptionBreakdown, ...]
    exclusions: ConsumptionExclusionStats
    limitations: tuple[str, ...] = field(default_factory=tuple)


def calculate_consumption(inp: ConsumptionInput) -> ConsumptionResult:
    """Compute chronological, refill- and noise-excluding water consumption."""
    window_start = ensure_utc(inp.window_start_utc, field_name="window_start_utc")
    window_end = ensure_utc(inp.window_end_utc, field_name="window_end_utc")
    now_utc = ensure_utc(inp.now_utc, field_name="now_utc")
    if window_start > window_end:
        raise DomainValidationError("window_start_utc must not be after window_end_utc.")
    epsilon = ensure_decimal(
        inp.refill_noise_epsilon_liters,
        field_name="refill_noise_epsilon_liters",
        allow_zero=True,
    )
    max_gap = ensure_decimal(
        inp.max_interval_gap_hours,
        field_name="max_interval_gap_hours",
        allow_zero=False,
    )

    target_kinds = tuple(inp.target_tank_kinds)
    eligible_tanks: dict[UUID, TankRecord] = {}
    limitations: list[str] = []

    for tank in inp.tanks:
        if tank.site_id != inp.site_id:
            continue
        if tank.kind not in target_kinds:
            continue
        if inp.require_calibrated and not tank.is_calibrated:
            limitations.append(
                f"Tank '{tank.name}' ({tank.kind}) excluded because is_calibrated is false."
            )
            continue
        eligible_tanks[tank.id] = tank

    if not eligible_tanks:
        limitations.append(
            f"No eligible tanks found for kinds {list(target_kinds)}."
        )
        return ConsumptionResult(
            site_id=inp.site_id,
            site_mode=inp.site_mode,
            target_tank_kinds=target_kinds,
            window_start_utc=window_start,
            window_end_utc=window_end,
            measured_consumption_liters=None,
            average_rate_liters_per_hour=None,
            valid_intervals=0,
            covered_hours=ZERO_HOURS,
            covered_minutes=ZERO_HOURS,
            has_sufficient_data=False,
            provenance_counts={"sensor": 0, "manual": 0, "simulated": 0},
            latest_observed_at=None,
            stale_data_warning=True,
            has_sensor_fault=False,
            tank_breakdowns=(),
            exclusions=ConsumptionExclusionStats(),
            limitations=tuple(limitations),
        )

    include_supplies = "fresh" in target_kinds
    derived_windows = build_exclusion_windows(
        site_id=inp.site_id,
        supply_events=inp.supply_events,
        include_arrived_supplies=include_supplies,
    )
    all_windows = tuple(derived_windows) + tuple(inp.exclusion_windows)

    # Validate and bucket readings per eligible tank.
    invalid_readings = 0
    cross_tenant_readings = 0
    mode_mismatch_readings = 0
    out_of_window_readings = 0
    readings_by_tank: dict[UUID, list[ReadingRecord]] = {tid: [] for tid in eligible_tanks}
    seen_reading_ids: set[UUID] = set()

    for reading in inp.readings:
        if reading.id in seen_reading_ids:
            continue
        if reading.site_id != inp.site_id:
            cross_tenant_readings += 1
            continue
        tank = eligible_tanks.get(reading.tank_id)
        if tank is None:
            continue

        valid, reason = is_reading_valid_for_tank(
            reading,
            tank,
            site_id=inp.site_id,
            site_mode=inp.site_mode,
            now_utc=now_utc,
        )
        if not valid:
            if reason == "cross_tenant":
                cross_tenant_readings += 1
            elif reason == "mode_mismatch":
                mode_mismatch_readings += 1
            else:
                invalid_readings += 1
            continue

        obs_utc = reading.observed_at.astimezone(timezone.utc)
        if obs_utc < window_start or obs_utc > window_end:
            out_of_window_readings += 1
            continue

        seen_reading_ids.add(reading.id)
        readings_by_tank[tank.id].append(reading)

    if cross_tenant_readings > 0:
        limitations.append(
            f"Excluded {cross_tenant_readings} cross-tenant reading(s)."
        )
    if mode_mismatch_readings > 0:
        limitations.append(
            f"Excluded {mode_mismatch_readings} reading(s) incompatible with site mode '{inp.site_mode}'."
        )
    if invalid_readings > 0:
        limitations.append(
            f"Excluded {invalid_readings} invalid, non-finite, future, or out-of-range reading(s)."
        )

    dup_intervals = 0
    gap_intervals = 0
    overlap_intervals = 0
    refill_intervals = 0
    noise_clamped = 0

    provenance_counts: dict[str, int] = {"sensor": 0, "manual": 0, "simulated": 0}
    used_reading_ids_for_provenance: set[UUID] = set()
    breakdowns: list[TankConsumptionBreakdown] = []

    total_consumption = ZERO
    total_valid_intervals = 0
    total_rate = ZERO
    tanks_with_intervals = 0
    max_covered_hours = ZERO
    sum_covered_hours = ZERO
    any_stale = False
    any_sensor_fault = False
    latest_overall_observed: datetime | None = None

    for tank_id in sorted(eligible_tanks.keys(), key=str):
        tank = eligible_tanks[tank_id]
        tank_readings = sorted(
            readings_by_tank[tank_id],
            key=lambda r: (
                r.observed_at.astimezone(timezone.utc),
                r.created_at.astimezone(timezone.utc),
                str(r.id),
            ),
        )

        # Determine latest known reading for staleness/sensor_health inspection.
        latest_for_tank: ReadingRecord | None = None
        if inp.latest_readings_by_tank is not None:
            candidate = inp.latest_readings_by_tank.get(tank_id)
            if candidate is not None:
                ok, _ = is_reading_valid_for_tank(
                    candidate,
                    tank,
                    site_id=inp.site_id,
                    site_mode=inp.site_mode,
                    now_utc=now_utc,
                )
                if ok:
                    latest_for_tank = candidate
        if latest_for_tank is None and tank_readings:
            latest_for_tank = tank_readings[-1]

        t_fault = sensor_fault_supersedes(tank, latest_for_tank)
        t_stale = is_tank_reading_stale(
            tank,
            latest_for_tank,
            now_utc=now_utc,
            stale_threshold_seconds=inp.stale_threshold_seconds,
        )
        if t_fault:
            any_sensor_fault = True
        if t_stale:
            any_stale = True
        if latest_for_tank is not None and not t_fault:
            obs = latest_for_tank.observed_at.astimezone(timezone.utc)
            if latest_overall_observed is None or obs > latest_overall_observed:
                latest_overall_observed = obs

        tank_delta_sum = ZERO
        tank_hours_sum = ZERO
        tank_valid_intervals = 0
        tank_used_ids: set[UUID] = set()

        for i in range(len(tank_readings) - 1):
            r_prev = tank_readings[i]
            r_next = tank_readings[i + 1]
            t_prev = r_prev.observed_at.astimezone(timezone.utc)
            t_next = r_next.observed_at.astimezone(timezone.utc)

            dt_hours = timedelta_to_decimal_hours(t_next - t_prev)
            if dt_hours <= ZERO:
                dup_intervals += 1
                continue
            if dt_hours > max_gap:
                gap_intervals += 1
                continue

            overlapped = any(
                interval_overlaps_window(t_prev, t_next, w, tank_id=tank.id)
                for w in all_windows
            )
            if overlapped:
                overlap_intervals += 1
                continue

            rise = r_next.liters - r_prev.liters
            if rise > epsilon:
                refill_intervals += 1
                continue
            if ZERO < rise <= epsilon:
                delta = ZERO
                noise_clamped += 1
            else:
                delta = r_prev.liters - r_next.liters

            tank_delta_sum += delta
            tank_hours_sum += dt_hours
            tank_valid_intervals += 1
            tank_used_ids.add(r_prev.id)
            tank_used_ids.add(r_next.id)

            for r in (r_prev, r_next):
                if r.id not in used_reading_ids_for_provenance:
                    used_reading_ids_for_provenance.add(r.id)
                    if r.source in provenance_counts:
                        provenance_counts[r.source] += 1

        if tank_valid_intervals > 0 and tank_hours_sum > ZERO:
            t_consumption: Decimal | None = quantize_liters(tank_delta_sum)
            t_rate: Decimal | None = quantize_rate(tank_delta_sum / tank_hours_sum)
            total_consumption += tank_delta_sum
            total_rate += tank_delta_sum / tank_hours_sum
            total_valid_intervals += tank_valid_intervals
            tanks_with_intervals += 1
            sum_covered_hours += tank_hours_sum
            if tank_hours_sum > max_covered_hours:
                max_covered_hours = tank_hours_sum
        else:
            t_consumption = None
            t_rate = None

        breakdowns.append(
            TankConsumptionBreakdown(
                tank_id=tank.id,
                tank_name=tank.name,
                tank_kind=tank.kind,
                valid_readings_used=len(tank_used_ids),
                valid_intervals=tank_valid_intervals,
                covered_hours=quantize_hours(tank_hours_sum),
                covered_minutes=quantize_hours(tank_hours_sum * SIXTY),
                consumption_liters=t_consumption,
                rate_liters_per_hour=t_rate,
                latest_observed_at=(
                    latest_for_tank.observed_at.astimezone(timezone.utc)
                    if latest_for_tank is not None and not t_fault
                    else None
                ),
                stale=t_stale,
                sensor_fault=t_fault,
            )
        )

    # For single-tank sites (standard AquaLoop topology), effective covered_hours == sum_covered_hours.
    # For multi-tank sites, effective covered span is the maximum covered span across parallel tanks.
    effective_covered_hours = (
        sum_covered_hours if len(eligible_tanks) == 1 else max_covered_hours
    )

    if tanks_with_intervals > 0:
        measured_liters: Decimal | None = quantize_liters(total_consumption)
        avg_rate: Decimal | None = quantize_rate(total_rate)
        has_sufficient = True
    else:
        measured_liters = None
        avg_rate = None
        has_sufficient = False
        limitations.append(
            "Insufficient valid chronological intervals to measure historical consumption."
        )

    if refill_intervals > 0:
        limitations.append(
            f"Excluded {refill_intervals} interval(s) with level rise exceeding refill epsilon ({epsilon} L)."
        )
    if overlap_intervals > 0:
        limitations.append(
            f"Excluded {overlap_intervals} interval(s) overlapping arrived supply or active pump/recovery operations."
        )
    if gap_intervals > 0:
        limitations.append(
            f"Excluded {gap_intervals} interval(s) exceeding max interval gap ({max_gap} h)."
        )
    if noise_clamped > 0:
        limitations.append(
            f"Clamped {noise_clamped} minor upward sensor jitter interval(s) (<= {epsilon} L) to 0.00 L."
        )
    if any_sensor_fault:
        limitations.append(
            "One or more target tanks currently report invalid or disconnected sensor health."
        )
    elif any_stale:
        limitations.append(
            "Latest reading for one or more target tanks is stale or missing."
        )

    return ConsumptionResult(
        site_id=inp.site_id,
        site_mode=inp.site_mode,
        target_tank_kinds=target_kinds,
        window_start_utc=window_start,
        window_end_utc=window_end,
        measured_consumption_liters=measured_liters,
        average_rate_liters_per_hour=avg_rate,
        valid_intervals=total_valid_intervals,
        covered_hours=quantize_hours(effective_covered_hours),
        covered_minutes=quantize_hours(effective_covered_hours * SIXTY),
        has_sufficient_data=has_sufficient,
        provenance_counts=provenance_counts,
        latest_observed_at=latest_overall_observed,
        stale_data_warning=any_stale,
        has_sensor_fault=any_sensor_fault,
        tank_breakdowns=tuple(breakdowns),
        exclusions=ConsumptionExclusionStats(
            invalid_readings=invalid_readings,
            cross_tenant_readings=cross_tenant_readings,
            mode_mismatch_readings=mode_mismatch_readings,
            out_of_window_readings=out_of_window_readings,
            duplicate_timestamp_intervals=dup_intervals,
            gap_exceeded_intervals=gap_intervals,
            overlap_excluded_intervals=overlap_intervals,
            refill_excluded_intervals=refill_intervals,
            noise_clamped_intervals=noise_clamped,
        ),
        limitations=tuple(limitations),
    )
