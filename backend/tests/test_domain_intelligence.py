"""Deterministic domain tests for consumption, forecasting, planning, suppliers, and procurement.

Covers Phase 8 scenarios 1–18 plus domain-level tenant and real/simulation isolation (21–22).
Uses purely synthetic, deterministic fixtures with zero database or network calls.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID, uuid4

import pytest

from app.db.models import (
    ProcurementRecord,
    ReadingRecord,
    SiteRecord,
    SupplierRecord,
    SupplyEventRecord,
    TankRecord,
)
from app.domain.common import TimeExclusionWindow
from app.domain.consumption import ConsumptionInput, calculate_consumption
from app.domain.forecasting import ForecastInput, forecast_demand
from app.domain.planning import WaterPlanInput, calculate_water_plan
from app.domain.procurement import (
    compute_shortage_fingerprint,
    should_supersede_active_draft,
    validate_procurement_decision,
)
from app.domain.suppliers import SupplierComparisonInput, compare_suppliers
from app.errors import DomainValidationError

BASE_UTC = datetime(2026, 11, 29, 10, 0, 0, tzinfo=timezone.utc)


def _make_site(
    *,
    site_id: UUID | None = None,
    mode: str = "real",
    reserve_liters: Decimal = Decimal("5.00"),
    forecast_horizon_hours: Decimal = Decimal("24.00"),
    forecast_lookback_hours: Decimal = Decimal("24.00"),
    forecast_min_coverage_minutes: int = 15,
    refill_noise_epsilon_liters: Decimal = Decimal("0.050"),
    fallback_demand_liters_per_hour: Decimal | None = None,
    stale_threshold_seconds: int = 120,
    nonpotable_reuse_approved: bool = False,
    nonpotable_demand_share: Decimal = Decimal("0.000"),
    approved_nonpotable_daily_cap_liters: Decimal = Decimal("0.00"),
) -> SiteRecord:
    return SiteRecord(
        id=site_id or uuid4(),
        name="Synthetic Bench Site",
        mode=mode,  # type: ignore[arg-type]
        reserve_liters=reserve_liters,
        forecast_horizon_hours=forecast_horizon_hours,
        forecast_lookback_hours=forecast_lookback_hours,
        forecast_min_coverage_minutes=forecast_min_coverage_minutes,
        refill_noise_epsilon_liters=refill_noise_epsilon_liters,
        fallback_demand_liters_per_hour=fallback_demand_liters_per_hour,
        stale_threshold_seconds=stale_threshold_seconds,
        nonpotable_reuse_approved=nonpotable_reuse_approved,
        nonpotable_demand_share=nonpotable_demand_share,
        approved_nonpotable_daily_cap_liters=approved_nonpotable_daily_cap_liters,
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=BASE_UTC - timedelta(days=2),
        updated_at=BASE_UTC - timedelta(days=1),
    )


def _make_tank(
    site_id: UUID,
    *,
    tank_id: UUID | None = None,
    name: str = "Fresh Tank",
    kind: str = "fresh",
    capacity_liters: Decimal = Decimal("20.00"),
    is_calibrated: bool = True,
    sensor_health: str = "ok",
    sensor_health_observed_at: datetime | None = None,
    sensor_fault_reason: str | None = None,
) -> TankRecord:
    return TankRecord(
        id=tank_id or uuid4(),
        site_id=site_id,
        name=name,
        kind=kind,  # type: ignore[arg-type]
        capacity_liters=capacity_liters,
        is_calibrated=is_calibrated,
        calibration_metadata={},
        sensor_health=sensor_health,  # type: ignore[arg-type]
        sensor_health_observed_at=sensor_health_observed_at,
        sensor_fault_reason=sensor_fault_reason,
        created_at=BASE_UTC - timedelta(days=2),
        updated_at=BASE_UTC - timedelta(days=1),
    )


def _make_reading(
    site_id: UUID,
    tank_id: UUID,
    *,
    liters: Decimal,
    observed_at: datetime,
    source: str = "sensor",
) -> ReadingRecord:
    return ReadingRecord(
        id=uuid4(),
        site_id=site_id,
        tank_id=tank_id,
        device_id=uuid4() if source == "sensor" else None,
        event_id=f"ev-{uuid4().hex[:8]}" if source == "sensor" else None,
        entered_by=uuid4() if source == "manual" else None,
        liters=liters,
        source=source,  # type: ignore[arg-type]
        observed_at=observed_at,
        created_at=observed_at,
    )


def _make_supply(
    site_id: UUID,
    *,
    expected_at: datetime,
    expected_liters: Decimal,
    status: str = "confirmed",
    note: str | None = None,
) -> SupplyEventRecord:
    return SupplyEventRecord(
        id=uuid4(),
        site_id=site_id,
        expected_at=expected_at,
        expected_liters=expected_liters,
        status=status,  # type: ignore[arg-type]
        note=note,
        created_by=uuid4(),
        updated_by=uuid4(),
        created_at=BASE_UTC - timedelta(hours=1),
        updated_at=BASE_UTC - timedelta(hours=1),
    )


def _make_supplier(
    site_id: UUID,
    *,
    supplier_id: UUID | None = None,
    name: str = "Fictional Tanker Co",
    price_pkr_per_liter: Decimal = Decimal("10.0000"),
    min_liters: Decimal = Decimal("10.00"),
    max_liters: Decimal = Decimal("100.00"),
    lead_hours: Decimal = Decimal("4.00"),
    delivery_fee_pkr: Decimal = Decimal("50.00"),
    is_fictional: bool = True,
    is_active: bool = True,
) -> SupplierRecord:
    return SupplierRecord(
        id=supplier_id or uuid4(),
        site_id=site_id,
        name=name,
        price_pkr_per_liter=price_pkr_per_liter,
        min_liters=min_liters,
        max_liters=max_liters,
        lead_hours=lead_hours,
        delivery_fee_pkr=delivery_fee_pkr,
        is_fictional=is_fictional,
        is_active=is_active,
        created_at=BASE_UTC - timedelta(days=1),
        updated_at=BASE_UTC - timedelta(days=1),
    )


# ============================================================================
# Scenarios 1–3: Consumption Analytics (Normal, Refill Exclusion, Noise Clamp)
# ============================================================================


def test_scenario_1_normal_historical_consumption_chronological_and_reproducible() -> None:
    site = _make_site()
    tank = _make_tank(site.id, capacity_liters=Decimal("30.00"))
    # Deliberately unsorted input readings spanning 3 hours at exactly 1.25 L/h.
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("12.40"), observed_at=BASE_UTC - timedelta(seconds=20)),
        _make_reading(site.id, tank.id, liters=Decimal("16.15"), observed_at=BASE_UTC - timedelta(hours=3, seconds=20)),
        _make_reading(site.id, tank.id, liters=Decimal("13.65"), observed_at=BASE_UTC - timedelta(hours=1, seconds=20)),
        _make_reading(site.id, tank.id, liters=Decimal("14.90"), observed_at=BASE_UTC - timedelta(hours=2, seconds=20)),
    ]

    inp = ConsumptionInput(
        site_id=site.id,
        site_mode="real",
        tanks=[tank],
        readings=readings,
        window_start_utc=BASE_UTC - timedelta(hours=24),
        window_end_utc=BASE_UTC,
        now_utc=BASE_UTC,
        refill_noise_epsilon_liters=site.refill_noise_epsilon_liters,
        stale_threshold_seconds=site.stale_threshold_seconds,
    )
    res1 = calculate_consumption(inp)
    res2 = calculate_consumption(inp)

    assert res1 == res2  # Reproducible
    assert res1.has_sufficient_data is True
    assert res1.measured_consumption_liters == Decimal("3.75")
    assert res1.average_rate_liters_per_hour == Decimal("1.2500")
    assert res1.valid_intervals == 3
    assert res1.covered_hours == Decimal("3.00")
    assert res1.provenance_counts == {"sensor": 4, "manual": 0, "simulated": 0}
    assert res1.stale_data_warning is False


def test_high_confidence_forecast_tier_requires_six_intervals_and_half_lookback() -> None:
    site = _make_site(
        forecast_lookback_hours=Decimal("12.00"),
        forecast_min_coverage_minutes=15,
    )
    tank = _make_tank(site.id, capacity_liters=Decimal("30.00"))
    # 7 readings = 6 hourly intervals spanning 6 hours (50% of 12h lookback >= 60 min)
    readings = [
        _make_reading(
            site.id,
            tank.id,
            liters=Decimal("20.00") - Decimal(i),
            observed_at=BASE_UTC - timedelta(hours=6 - i),
        )
        for i in range(7)
    ]
    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[tank],
            readings=readings,
            latest_readings_by_tank={tank.id: readings[-1]},
            now_utc=BASE_UTC,
        )
    )
    assert fc.method == "measured_consumption"
    assert fc.confidence == "high"
    assert fc.valid_intervals == 6
    assert fc.covered_minutes == Decimal("360.00")
    assert fc.demand_liters_per_hour == Decimal("1.0000")
    assert fc.stale_data_warning is False


def test_scenario_2_freshwater_refill_and_supply_overlap_exclusion() -> None:
    site = _make_site(refill_noise_epsilon_liters=Decimal("0.050"))
    tank = _make_tank(site.id, capacity_liters=Decimal("30.00"))

    # Interval 1 (t-4h -> t-3h): 10.00 -> 8.00 = 2.00 L consumed
    # Interval 2 (t-3h -> t-2h): 8.00 -> 20.00 = +12.00 L unrecorded refill -> EXCLUDED
    # Interval 3 (t-2h -> t-1h): 20.00 -> 18.50, overlaps arrived supply at t-1h30m -> EXCLUDED
    # Interval 4 (t-1h -> t-0h): 18.50 -> 16.50 = 2.00 L consumed
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("10.00"), observed_at=BASE_UTC - timedelta(hours=4)),
        _make_reading(site.id, tank.id, liters=Decimal("8.00"), observed_at=BASE_UTC - timedelta(hours=3)),
        _make_reading(site.id, tank.id, liters=Decimal("20.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("18.50"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("16.50"), observed_at=BASE_UTC),
    ]
    arrived_supply = _make_supply(
        site.id,
        expected_at=BASE_UTC - timedelta(hours=1, minutes=30),
        expected_liters=Decimal("5.00"),
        status="arrived",
    )

    res = calculate_consumption(
        ConsumptionInput(
            site_id=site.id,
            site_mode="real",
            tanks=[tank],
            readings=readings,
            window_start_utc=BASE_UTC - timedelta(hours=6),
            window_end_utc=BASE_UTC,
            now_utc=BASE_UTC,
            refill_noise_epsilon_liters=site.refill_noise_epsilon_liters,
            stale_threshold_seconds=site.stale_threshold_seconds,
            supply_events=[arrived_supply],
        )
    )

    assert res.measured_consumption_liters == Decimal("4.00")
    assert res.average_rate_liters_per_hour == Decimal("2.0000")
    assert res.valid_intervals == 2
    assert res.exclusions.refill_excluded_intervals == 1
    assert res.exclusions.overlap_excluded_intervals == 1


def test_scenario_3_sensor_noise_clamped_to_zero_no_negative_consumption() -> None:
    site = _make_site(refill_noise_epsilon_liters=Decimal("0.050"))
    tank = _make_tank(site.id, capacity_liters=Decimal("20.00"))
    # t-2h -> t-1h: 10.00 -> 10.04 (+0.04 <= 0.050 epsilon -> clamped to 0.00)
    # t-1h -> t-0h: 10.04 -> 8.04 (-2.00 L consumed)
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("10.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("10.04"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("8.04"), observed_at=BASE_UTC),
    ]
    res = calculate_consumption(
        ConsumptionInput(
            site_id=site.id,
            site_mode="real",
            tanks=[tank],
            readings=readings,
            window_start_utc=BASE_UTC - timedelta(hours=4),
            window_end_utc=BASE_UTC,
            now_utc=BASE_UTC,
            refill_noise_epsilon_liters=site.refill_noise_epsilon_liters,
            stale_threshold_seconds=site.stale_threshold_seconds,
        )
    )

    assert res.measured_consumption_liters == Decimal("2.00")
    assert res.average_rate_liters_per_hour == Decimal("1.0000")
    assert res.valid_intervals == 2
    assert res.exclusions.noise_clamped_intervals == 1


# ============================================================================
# Scenarios 4–6: Insufficient History, Missing Demand Config, Stale/Invalid
# ============================================================================


def test_scenario_4_insufficient_historical_data_uses_configured_fallback() -> None:
    site = _make_site(fallback_demand_liters_per_hour=Decimal("1.5000"))
    tank = _make_tank(site.id)
    # Only 1 reading -> 0 valid intervals
    only_reading = _make_reading(site.id, tank.id, liters=Decimal("12.00"), observed_at=BASE_UTC - timedelta(seconds=30))

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[tank],
            readings=[only_reading],
            latest_readings_by_tank={tank.id: only_reading},
            now_utc=BASE_UTC,
        )
    )

    assert fc.method == "manager_fallback"
    assert fc.confidence == "low"
    assert fc.demand_liters_per_hour == Decimal("1.5000")
    assert fc.estimated_daily_demand_liters == Decimal("36.00")
    assert fc.forecast_horizon_demand_liters == Decimal("36.00")
    assert fc.historical_consumption_liters is None
    assert fc.stale_data_warning is False


def test_scenario_5_missing_demand_configuration_returns_honest_unknown() -> None:
    site = _make_site(fallback_demand_liters_per_hour=None)
    tank = _make_tank(site.id)
    latest = _make_reading(site.id, tank.id, liters=Decimal("12.00"), observed_at=BASE_UTC - timedelta(seconds=15))

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[tank],
            readings=[latest],
            latest_readings_by_tank={tank.id: latest},
            now_utc=BASE_UTC,
        )
    )
    assert fc.method == "unavailable"
    assert fc.confidence == "none"
    assert fc.demand_liters_per_hour is None
    assert fc.estimated_daily_demand_liters is None
    assert fc.forecast_horizon_demand_liters is None

    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[tank],
            latest_readings_by_tank={tank.id: latest},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
        )
    )
    assert plan.plan_status == "unknown_missing_demand"
    assert plan.available_liters == Decimal("12.00")
    assert plan.hours_to_reserve is None
    assert plan.shortfall_liters is None
    assert plan.first_reserve_breach_at is None


def test_scenario_6_stale_invalid_disconnected_and_duplicate_readings() -> None:
    site = _make_site(stale_threshold_seconds=120)
    # Part A: Disconnected sensor supersedes prior valid reading -> degraded_sensor_fault
    faulty_tank = _make_tank(
        site.id,
        sensor_health="disconnected",
        sensor_health_observed_at=BASE_UTC - timedelta(seconds=10),
        sensor_fault_reason="sensor_disconnected",
    )
    prior_reading = _make_reading(
        site.id,
        faulty_tank.id,
        liters=Decimal("14.00"),
        observed_at=BASE_UTC - timedelta(seconds=30),
    )
    fc_fault = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[faulty_tank],
            readings=[prior_reading],
            latest_readings_by_tank={faulty_tank.id: prior_reading},
            now_utc=BASE_UTC,
        )
    )
    plan_fault = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[faulty_tank],
            latest_readings_by_tank={faulty_tank.id: prior_reading},
            forecast=fc_fault,
            supply_events=[],
            now_utc=BASE_UTC,
        )
    )
    assert plan_fault.plan_status == "degraded_sensor_fault"
    assert plan_fault.available_liters is None
    assert plan_fault.shortfall_liters is None
    assert plan_fault.stale_data_warning is True

    # Part B: Stale valid reading + duplicate timestamp + out-of-range + future reading
    ok_tank = _make_tank(site.id, capacity_liters=Decimal("20.00"))
    r1 = _make_reading(site.id, ok_tank.id, liters=Decimal("18.00"), observed_at=BASE_UTC - timedelta(hours=3))
    r1_dup = _make_reading(site.id, ok_tank.id, liters=Decimal("18.00"), observed_at=BASE_UTC - timedelta(hours=3))
    r2 = _make_reading(site.id, ok_tank.id, liters=Decimal("16.00"), observed_at=BASE_UTC - timedelta(hours=2))
    r3 = _make_reading(site.id, ok_tank.id, liters=Decimal("14.00"), observed_at=BASE_UTC - timedelta(hours=1))  # stale (>120s)
    r_over = _make_reading(site.id, ok_tank.id, liters=Decimal("25.00"), observed_at=BASE_UTC - timedelta(minutes=30))
    r_future = _make_reading(site.id, ok_tank.id, liters=Decimal("12.00"), observed_at=BASE_UTC + timedelta(minutes=5))

    fc_stale = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[ok_tank],
            readings=[r1, r1_dup, r2, r3, r_over, r_future],
            latest_readings_by_tank={ok_tank.id: r3},
            now_utc=BASE_UTC,
        )
    )
    assert fc_stale.method == "measured_consumption"
    assert fc_stale.confidence == "low"
    assert fc_stale.stale_data_warning is True
    assert fc_stale.demand_liters_per_hour == Decimal("2.0000")
    assert fc_stale.exclusions.duplicate_timestamp_intervals == 1
    assert fc_stale.exclusions.invalid_readings == 2

    plan_stale = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[ok_tank],
            latest_readings_by_tank={ok_tank.id: r3},
            forecast=fc_stale,
            supply_events=[],
            now_utc=BASE_UTC,
        )
    )
    assert plan_stale.plan_status == "degraded_stale_readings"
    assert plan_stale.stale_data_warning is True


# ============================================================================
# Scenarios 7–11: Time-Phased Planning, Supply Timing, Delays, No Shortage
# ============================================================================


def test_scenario_7_predicted_reserve_breach_matches_api_contract_example() -> None:
    """Exact verification against docs/API_CONTRACT.md §4.3 worked example."""
    site = _make_site(reserve_liters=Decimal("5.00"), forecast_horizon_hours=Decimal("24.00"))
    tank = _make_tank(site.id, capacity_liters=Decimal("20.00"))
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("14.90"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("13.65"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("12.40"), observed_at=BASE_UTC),
    ]
    unconfirmed = _make_supply(
        site.id,
        expected_at=BASE_UTC + timedelta(hours=8),
        expected_liters=Decimal("10.00"),
        status="scheduled",
    )
    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[tank],
            readings=readings,
            latest_readings_by_tank={tank.id: readings[-1]},
            now_utc=BASE_UTC,
        )
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[tank],
            latest_readings_by_tank={tank.id: readings[-1]},
            forecast=fc,
            supply_events=[unconfirmed],
            now_utc=BASE_UTC,
        )
    )

    assert plan.plan_status == "ready"
    assert plan.demand_liters_per_hour == Decimal("1.2500")
    assert plan.available_liters == Decimal("12.40")
    assert plan.confirmed_inflow_liters == Decimal("0.00")
    assert plan.unconfirmed_scheduled_inflow_liters == Decimal("10.00")
    assert plan.hours_to_reserve == Decimal("5.92")
    assert plan.horizon_shortfall_liters == Decimal("22.60")
    assert plan.peak_time_phased_shortfall_liters == Decimal("22.60")
    assert plan.shortfall_liters == Decimal("22.60")
    assert plan.minimum_projected_fresh_liters == Decimal("-17.60")
    assert plan.first_reserve_breach_at == datetime(2026, 11, 29, 15, 55, 12, tzinfo=timezone.utc)
    assert plan.confidence == "medium"


def test_scenario_8_confirmed_supply_arriving_before_shortage_prevents_breach() -> None:
    site = _make_site(reserve_liters=Decimal("5.00"), forecast_horizon_hours=Decimal("12.00"))
    tank = _make_tank(site.id, capacity_liters=Decimal("25.00"))
    # Demand = 1.00 L/h, available = 12.00 L -> breach would be at t+7h without supply.
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("14.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("13.00"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("12.00"), observed_at=BASE_UTC),
    ]
    # Confirmed 15 L arrives at t+4h (BEFORE t+7h breach): 12 - 4 = 8 L >= 5 L -> +15 L = 23 L -> at t+12h: 15 L
    early_supply = _make_supply(
        site.id,
        expected_at=BASE_UTC + timedelta(hours=4),
        expected_liters=Decimal("15.00"),
        status="confirmed",
    )
    fc = forecast_demand(
        ForecastInput(site=site, tanks=[tank], readings=readings, latest_readings_by_tank={tank.id: readings[-1]}, now_utc=BASE_UTC)
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[tank],
            latest_readings_by_tank={tank.id: readings[-1]},
            forecast=fc,
            supply_events=[early_supply],
            now_utc=BASE_UTC,
        )
    )

    assert plan.confirmed_inflow_liters == Decimal("15.00")
    assert plan.minimum_projected_fresh_liters == Decimal("8.00")
    assert plan.first_reserve_breach_at is None
    assert plan.peak_time_phased_shortfall_liters == Decimal("0.00")
    assert plan.horizon_shortfall_liters == Decimal("0.00")
    assert plan.shortfall_liters == Decimal("0.00")


def test_scenario_9_confirmed_supply_arriving_after_shortage_does_not_conceal_breach() -> None:
    site = _make_site(reserve_liters=Decimal("5.00"), forecast_horizon_hours=Decimal("12.00"))
    tank = _make_tank(site.id, capacity_liters=Decimal("25.00"))
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("14.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("13.00"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("12.00"), observed_at=BASE_UTC),
    ]
    # Confirmed 15 L arrives at t+10h (AFTER t+7h breach): at t+10h tank drops to 2.00 L (< 5.00 reserve)!
    late_supply = _make_supply(
        site.id,
        expected_at=BASE_UTC + timedelta(hours=10),
        expected_liters=Decimal("15.00"),
        status="confirmed",
    )
    fc = forecast_demand(
        ForecastInput(site=site, tanks=[tank], readings=readings, latest_readings_by_tank={tank.id: readings[-1]}, now_utc=BASE_UTC)
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[tank],
            latest_readings_by_tank={tank.id: readings[-1]},
            forecast=fc,
            supply_events=[late_supply],
            now_utc=BASE_UTC,
        )
    )

    assert plan.horizon_shortfall_liters == Decimal("0.00")
    assert plan.minimum_projected_fresh_liters == Decimal("2.00")
    assert plan.peak_time_phased_shortfall_liters == Decimal("3.00")
    assert plan.shortfall_liters == Decimal("3.00")
    assert plan.first_reserve_breach_at == BASE_UTC + timedelta(hours=7)


def test_scenario_10_delayed_cancelled_and_arrived_supply_contribute_zero_confirmed() -> None:
    site = _make_site(reserve_liters=Decimal("5.00"), forecast_horizon_hours=Decimal("10.00"))
    tank = _make_tank(site.id, capacity_liters=Decimal("20.00"))
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("12.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("11.00"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("10.00"), observed_at=BASE_UTC),
    ]
    events = [
        _make_supply(site.id, expected_at=BASE_UTC + timedelta(hours=2), expected_liters=Decimal("10.00"), status="delayed"),
        _make_supply(site.id, expected_at=BASE_UTC + timedelta(hours=3), expected_liters=Decimal("10.00"), status="cancelled"),
        _make_supply(site.id, expected_at=BASE_UTC + timedelta(hours=4), expected_liters=Decimal("8.00"), status="scheduled"),
        _make_supply(site.id, expected_at=BASE_UTC + timedelta(hours=1), expected_liters=Decimal("5.00"), status="arrived"),
    ]
    fc = forecast_demand(
        ForecastInput(site=site, tanks=[tank], readings=readings, latest_readings_by_tank={tank.id: readings[-1]}, now_utc=BASE_UTC)
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[tank],
            latest_readings_by_tank={tank.id: readings[-1]},
            forecast=fc,
            supply_events=events,
            now_utc=BASE_UTC,
        )
    )

    assert plan.confirmed_inflow_liters == Decimal("0.00")
    assert plan.unconfirmed_scheduled_inflow_liters == Decimal("8.00")
    assert plan.shortfall_liters == Decimal("5.00")  # 10*1 + 5 - 10 = 5.00


def test_scenario_11_no_shortage_rejects_unjustified_procurement() -> None:
    site = _make_site(reserve_liters=Decimal("5.00"), forecast_horizon_hours=Decimal("6.00"))
    tank = _make_tank(site.id, capacity_liters=Decimal("30.00"))
    readings = [
        _make_reading(site.id, tank.id, liters=Decimal("22.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, tank.id, liters=Decimal("21.00"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, tank.id, liters=Decimal("20.00"), observed_at=BASE_UTC),
    ]
    fc = forecast_demand(
        ForecastInput(site=site, tanks=[tank], readings=readings, latest_readings_by_tank={tank.id: readings[-1]}, now_utc=BASE_UTC)
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[tank],
            latest_readings_by_tank={tank.id: readings[-1]},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
        )
    )
    assert plan.shortfall_liters == Decimal("0.00")
    assert plan.first_reserve_breach_at is None

    supplier = _make_supplier(site.id)
    with pytest.raises(DomainValidationError) as exc_info:
        validate_procurement_decision(
            plan=plan,
            supplier=supplier,
            requested_liters=Decimal("10.00"),
            rationale="Attempted unnecessary order",
            now_utc=BASE_UTC,
        )
    assert exc_info.value.code == "UNJUSTIFIED_PROCUREMENT"


# ============================================================================
# Scenarios 12–14: Recovered Water Substitution, Restrictions & No Double Count
# ============================================================================


def test_scenario_12_recovered_water_substitution_reduces_freshwater_shortfall() -> None:
    site = _make_site(
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("10.00"),
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.400"),  # 40% nonpotable eligible
        approved_nonpotable_daily_cap_liters=Decimal("12.00"),
    )
    fresh = _make_tank(site.id, name="Fresh Tank", kind="fresh", capacity_liters=Decimal("20.00"))
    grey = _make_tank(site.id, name="Grey Tank", kind="grey", capacity_liters=Decimal("15.00"))
    recovered = _make_tank(site.id, name="Recovered Tank", kind="recovered", capacity_liters=Decimal("15.00"), is_calibrated=True)

    # Fresh demand = 2.00 L/h over 10h = 20.00 L total (8.00 L eligible nonpotable, 12.00 L potable)
    # Daily cap scaled by 10/24 = 12 * 10/24 = 5.00 L
    # Verified recovered available = min(6.00 tank, 4.50 cumulative verified) = 4.50 L
    # 4-way cap = min(4.50, 8.00, 5.00, 20.00) = 4.50 L
    # Without substitution shortfall = 20 + 5 - 10 = 15.00 L
    # With substitution shortfall = 20 + 5 - 10 - 4.50 = 10.50 L
    fresh_readings = [
        _make_reading(site.id, fresh.id, liters=Decimal("14.00"), observed_at=BASE_UTC - timedelta(hours=2)),
        _make_reading(site.id, fresh.id, liters=Decimal("12.00"), observed_at=BASE_UTC - timedelta(hours=1)),
        _make_reading(site.id, fresh.id, liters=Decimal("10.00"), observed_at=BASE_UTC),
    ]
    grey_latest = _make_reading(site.id, grey.id, liters=Decimal("9.00"), observed_at=BASE_UTC)
    rec_latest = _make_reading(site.id, recovered.id, liters=Decimal("6.00"), observed_at=BASE_UTC)

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[fresh, grey, recovered],
            readings=fresh_readings,
            latest_readings_by_tank={fresh.id: fresh_readings[-1], grey.id: grey_latest, recovered.id: rec_latest},
            now_utc=BASE_UTC,
        )
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[fresh, grey, recovered],
            latest_readings_by_tank={fresh.id: fresh_readings[-1], grey.id: grey_latest, recovered.id: rec_latest},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("4.50"),
        )
    )

    assert plan.available_liters == Decimal("10.00")  # Fresh ONLY (never includes grey or recovered)
    assert plan.recoverable_greywater_liters == Decimal("9.00")
    assert plan.potable_demand_liters_per_hour == Decimal("1.2000")
    assert plan.eligible_nonpotable_demand_liters_per_hour == Decimal("0.8000")
    assert plan.verified_recovered_available_liters == Decimal("4.50")
    assert plan.remaining_approved_daily_allowance_liters == Decimal("5.00")
    assert plan.approved_nonpotable_substitution_liters == Decimal("4.50")
    assert plan.shortfall_liters == Decimal("10.50")


def test_scenario_13_nonpotable_allocation_restrictions_enforced() -> None:
    # Unapproved reuse -> substitution MUST be 0 even with abundant verified recovered water.
    site_unapproved = _make_site(
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("10.00"),
        nonpotable_reuse_approved=False,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("20.00"),
        fallback_demand_liters_per_hour=Decimal("2.0000"),
    )
    fresh = _make_tank(site_unapproved.id, kind="fresh")
    rec_cal = _make_tank(site_unapproved.id, name="Recovered", kind="recovered", is_calibrated=True)
    fresh_latest = _make_reading(site_unapproved.id, fresh.id, liters=Decimal("10.00"), observed_at=BASE_UTC)
    rec_latest = _make_reading(site_unapproved.id, rec_cal.id, liters=Decimal("8.00"), observed_at=BASE_UTC)
    fc = forecast_demand(
        ForecastInput(
            site=site_unapproved,
            tanks=[fresh, rec_cal],
            readings=[fresh_latest],
            latest_readings_by_tank={fresh.id: fresh_latest, rec_cal.id: rec_latest},
            now_utc=BASE_UTC,
        )
    )
    plan_unapproved = calculate_water_plan(
        WaterPlanInput(
            site=site_unapproved,
            tanks=[fresh, rec_cal],
            latest_readings_by_tank={fresh.id: fresh_latest, rec_cal.id: rec_latest},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("8.00"),
        )
    )
    assert plan_unapproved.approved_nonpotable_substitution_liters == Decimal("0.00")
    assert plan_unapproved.shortfall_liters == Decimal("15.00")

    # Approved reuse but UNCALIBRATED recovered tank -> substitution MUST be 0.
    site_approved = _make_site(
        site_id=site_unapproved.id,
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("10.00"),
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("20.00"),
        fallback_demand_liters_per_hour=Decimal("2.0000"),
    )
    rec_uncal = _make_tank(site_approved.id, name="Uncalibrated Rec", kind="recovered", is_calibrated=False)
    rec_uncal_latest = _make_reading(site_approved.id, rec_uncal.id, liters=Decimal("8.00"), observed_at=BASE_UTC)
    plan_uncal = calculate_water_plan(
        WaterPlanInput(
            site=site_approved,
            tanks=[fresh, rec_uncal],
            latest_readings_by_tank={fresh.id: fresh_latest, rec_uncal.id: rec_uncal_latest},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("8.00"),
        )
    )
    assert plan_uncal.approved_nonpotable_substitution_liters == Decimal("0.00")


def test_scenario_14_prevents_double_counted_recovered_water() -> None:
    site = _make_site(
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("24.00"),
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("10.00"),
        fallback_demand_liters_per_hour=Decimal("1.0000"),
    )
    fresh = _make_tank(site.id, kind="fresh")
    recovered = _make_tank(site.id, name="Recovered", kind="recovered", is_calibrated=True)
    fresh_latest = _make_reading(site.id, fresh.id, liters=Decimal("10.00"), observed_at=BASE_UTC)

    # Earlier today (PKT), 5.00 L was verified recovered.
    # Then 2.00 L was already reused (5.00 -> 3.00), then 4.00 L of UNVERIFIED water was poured in (3.00 -> 7.00).
    # Remaining verified stock MUST be 5.00 - 2.00 = 3.00 L (NOT 5.00 L and NOT 7.00 L!).
    rec_r1 = _make_reading(site.id, recovered.id, liters=Decimal("5.00"), observed_at=BASE_UTC - timedelta(hours=3))
    rec_r2 = _make_reading(site.id, recovered.id, liters=Decimal("3.00"), observed_at=BASE_UTC - timedelta(hours=2))
    rec_r3 = _make_reading(site.id, recovered.id, liters=Decimal("7.00"), observed_at=BASE_UTC - timedelta(seconds=10))

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[fresh, recovered],
            readings=[fresh_latest],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_r3},
            now_utc=BASE_UTC,
        )
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[fresh, recovered],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_r3},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("5.00"),
            recovered_tank_readings_today=[rec_r1, rec_r2, rec_r3],
        )
    )

    assert plan.verified_nonpotable_reused_today_liters == Decimal("2.00")
    assert plan.remaining_approved_daily_allowance_liters == Decimal("8.00")
    assert plan.verified_recovered_available_liters == Decimal("3.00")
    assert plan.approved_nonpotable_substitution_liters == Decimal("3.00")


# ============================================================================
# Scenarios 15–18: Suppliers (Capacity, Unavailable/Invalid, Ranking, Decimal)
# ============================================================================


def test_scenario_15_16_17_18_supplier_comparison_ranking_and_exact_decimal() -> None:
    site_id = uuid4()
    other_site_id = uuid4()

    # Exact Decimal financial check: 15.00 * 1.3333 + 100.00 = 19.9995 + 100.00 = 119.9995 -> 120.00 PKR
    sup_feasible_b = _make_supplier(
        site_id,
        supplier_id=UUID("00000000-0000-4000-8000-000000000002"),
        name="Fictional Tanker Beta",
        price_pkr_per_liter=Decimal("1.3333"),
        min_liters=Decimal("15.00"),
        max_liters=Decimal("100.00"),
        lead_hours=Decimal("3.00"),
        delivery_fee_pkr=Decimal("100.00"),
    )
    # Exact tie on cost (120.00 PKR) and lead_hours (3.00) -> lower UUID wins deterministically!
    sup_feasible_a = _make_supplier(
        site_id,
        supplier_id=UUID("00000000-0000-4000-8000-000000000001"),
        name="Fictional Tanker Alpha",
        price_pkr_per_liter=Decimal("1.3333"),
        min_liters=Decimal("15.00"),
        max_liters=Decimal("100.00"),
        lead_hours=Decimal("3.00"),
        delivery_fee_pkr=Decimal("100.00"),
    )
    # Cheaper cost (80.00 PKR) but arrives TOO LATE (lead 8h > hours_to_reserve 5h) -> Tier 2
    sup_too_late = _make_supplier(
        site_id,
        supplier_id=UUID("00000000-0000-4000-8000-000000000003"),
        name="Fictional Slow Cheap",
        price_pkr_per_liter=Decimal("4.0000"),
        min_liters=Decimal("10.00"),
        max_liters=Decimal("100.00"),
        lead_hours=Decimal("8.00"),
        delivery_fee_pkr=Decimal("32.00"),
    )
    # Insufficient capacity (max 10 L < required 12 L) -> Tier 3
    sup_small = _make_supplier(
        site_id,
        supplier_id=UUID("00000000-0000-4000-8000-000000000004"),
        name="Fictional Mini Tanker",
        price_pkr_per_liter=Decimal("1.0000"),
        min_liters=Decimal("5.00"),
        max_liters=Decimal("10.00"),
        lead_hours=Decimal("1.00"),
        delivery_fee_pkr=Decimal("10.00"),
    )
    # Unavailable (inactive) -> EXCLUDED completely
    sup_inactive = _make_supplier(site_id, name="Fictional Inactive", is_active=False)
    # Invalid negative price -> EXCLUDED completely
    sup_invalid = _make_supplier(site_id, name="Fictional Corrupted", price_pkr_per_liter=Decimal("-5.0000"))
    # Cross-tenant supplier -> EXCLUDED completely
    sup_other_tenant = _make_supplier(other_site_id, name="Other Tenant Supplier")

    ranked = compare_suppliers(
        SupplierComparisonInput(
            site_id=site_id,
            required_liters=Decimal("12.00"),
            suppliers=[
                sup_small,
                sup_too_late,
                sup_feasible_b,
                sup_feasible_a,
                sup_inactive,
                sup_invalid,
                sup_other_tenant,
            ],
            hours_to_reserve=Decimal("5.00"),
        )
    )

    # Inactive, invalid, and cross-tenant suppliers are completely excluded
    assert len(ranked) == 4
    assert [r.supplier_id for r in ranked] == [
        sup_feasible_a.id,  # Tier 0, PKR 120.00, 3h, lower UUID
        sup_feasible_b.id,  # Tier 0, PKR 120.00, 3h, higher UUID
        sup_too_late.id,    # Tier 2, PKR 80.00, 8h (too_late)
        sup_small.id,       # Tier 3, capacity_feasible=False
    ]
    assert ranked[0].order_liters == Decimal("15.00")  # min_liters applied
    assert ranked[0].estimated_cost_pkr == Decimal("120.00")
    assert ranked[0].currency == "PKR"
    assert ranked[0].is_fictional is True
    assert ranked[0].arrival_feasibility == "feasible"
    assert ranked[2].arrival_feasibility == "too_late"
    assert ranked[3].capacity_feasible is False
    assert ranked[3].eligible_for_procurement is False

    # Unknown hours_to_reserve -> arrival_feasibility MUST be "unknown" (never "feasible")
    ranked_unknown = compare_suppliers(
        SupplierComparisonInput(
            site_id=site_id,
            required_liters=Decimal("12.00"),
            suppliers=[sup_feasible_a, sup_small],
            hours_to_reserve=None,
        )
    )
    assert ranked_unknown[0].arrival_feasibility == "unknown"
    assert ranked_unknown[0].ranking_tier == 1


# ============================================================================
# Scenarios 21–22 (Domain Level): Tenant Isolation & Real vs Simulation Isolation
# ============================================================================


def test_scenario_21_22_domain_tenant_and_real_vs_simulation_isolation() -> None:
    real_site = _make_site(mode="real")
    other_site_id = uuid4()
    fresh_tank = _make_tank(real_site.id, kind="fresh", capacity_liters=Decimal("20.00"))
    other_tank = _make_tank(other_site_id, kind="fresh", capacity_liters=Decimal("20.00"))

    valid_r1 = _make_reading(real_site.id, fresh_tank.id, liters=Decimal("15.00"), observed_at=BASE_UTC - timedelta(hours=2), source="sensor")
    valid_r2 = _make_reading(real_site.id, fresh_tank.id, liters=Decimal("13.00"), observed_at=BASE_UTC - timedelta(hours=1), source="sensor")
    # Simulated reading illegally injected into a REAL site -> MUST be excluded!
    sim_injected = _make_reading(real_site.id, fresh_tank.id, liters=Decimal("1.00"), observed_at=BASE_UTC, source="simulated")
    # Cross-tenant reading -> MUST be excluded!
    other_tenant_r = _make_reading(other_site_id, other_tank.id, liters=Decimal("2.00"), observed_at=BASE_UTC, source="sensor")

    res = calculate_consumption(
        ConsumptionInput(
            site_id=real_site.id,
            site_mode="real",
            tanks=[fresh_tank, other_tank],
            readings=[valid_r1, valid_r2, sim_injected, other_tenant_r],
            window_start_utc=BASE_UTC - timedelta(hours=4),
            window_end_utc=BASE_UTC,
            now_utc=BASE_UTC,
            refill_noise_epsilon_liters=real_site.refill_noise_epsilon_liters,
            stale_threshold_seconds=real_site.stale_threshold_seconds,
        )
    )

    assert res.measured_consumption_liters == Decimal("2.00")
    assert res.exclusions.mode_mismatch_readings == 1
    assert res.exclusions.cross_tenant_readings == 1
    assert res.provenance_counts == {"sensor": 2, "manual": 0, "simulated": 0}


def test_procurement_materiality_and_fingerprint_rules() -> None:
    site_id = uuid4()
    sup_a = uuid4()
    sup_b = uuid4()
    fp1 = compute_shortage_fingerprint(
        supplier_id=sup_a,
        shortfall_liters=Decimal("20.00"),
        horizon_hours=Decimal("24.00"),
        arrival_feasibility="feasible",
    )
    active = ProcurementRecord(
        id=uuid4(),
        site_id=site_id,
        supplier_id=sup_a,
        run_id=None,
        liters=Decimal("20.00"),
        estimated_cost_pkr=Decimal("250.00"),
        shortfall_snapshot_liters=Decimal("20.00"),
        shortage_fingerprint=fp1,
        arrival_feasibility="feasible",
        status="draft",
        supersedes_id=None,
        rationale="Initial draft",
        approved_by=None,
        approved_at=None,
        decision_note=None,
        idempotency_key="k1",
        request_payload_hash="a" * 64,
        created_at=BASE_UTC,
        supplier_name="Fictional A",
        supplier_is_fictional=True,
    )

    # 4% shortfall change (< 5%), same supplier, same feasibility -> DO NOT supersede
    assert not should_supersede_active_draft(
        active,
        new_supplier_id=sup_a,
        new_shortfall_liters=Decimal("20.80"),
        new_arrival_feasibility="feasible",
    )
    # 5% shortfall change (>= 5%) -> SUPERSEDE
    assert should_supersede_active_draft(
        active,
        new_supplier_id=sup_a,
        new_shortfall_liters=Decimal("21.00"),
        new_arrival_feasibility="feasible",
    )
    # Supplier changed -> SUPERSEDE
    assert should_supersede_active_draft(
        active,
        new_supplier_id=sup_b,
        new_shortfall_liters=Decimal("20.00"),
        new_arrival_feasibility="feasible",
    )
    # Arrival feasibility changed -> SUPERSEDE
    assert should_supersede_active_draft(
        active,
        new_supplier_id=sup_a,
        new_shortfall_liters=Decimal("20.00"),
        new_arrival_feasibility="too_late",
    )
