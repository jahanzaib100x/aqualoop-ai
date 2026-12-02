"""Targeted Gate 2A correctness verification tests (Section 8A & 8B).

8A: Manager vs. resident forecasting and consumption consistency when pump START
    commands overlap freshwater readings (without exposing privileged command logs).
8B: Multi-day verified recovered-water accounting preventing double-counting across
    calendar days and protecting against unverified refills or pre-recovery outflows.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.db.context import AuthorizedSiteContext
from app.db.models import (
    PumpRecord,
    ReadingRecord,
    RecoveryRunRecord,
    SiteRecord,
    TankRecord,
)
from app.domain.forecasting import ForecastInput, forecast_demand
from app.domain.planning import WaterPlanInput, calculate_water_plan
from app.services.intelligence import compute_site_water_plan
from tests.test_api_endpoints import (
    _make_test_app_and_signer,
    _sample_pump,
    _sample_site,
    _sample_tank,
)

BASE_UTC = datetime(2026, 12, 2, 10, 0, 0, tzinfo=timezone.utc)


def _reading(
    site_id: UUID,
    tank_id: UUID,
    liters: str,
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
        liters=Decimal(liters),
        source=source,  # type: ignore[arg-type]
        observed_at=observed_at,
        created_at=observed_at,
    )


def _verified_run(
    site_id: UUID,
    source_tank_id: UUID,
    dest_tank_id: UUID,
    *,
    verified_liters: str,
    completed_at: datetime,
) -> RecoveryRunRecord:
    return RecoveryRunRecord(
        id=uuid4(),
        site_id=site_id,
        command_id=uuid4(),
        source_tank_id=source_tank_id,
        destination_tank_id=dest_tank_id,
        source_before_liters=Decimal("12.00"),
        source_after_liters=Decimal("12.00") - Decimal(verified_liters),
        destination_before_liters=Decimal("0.00"),
        destination_after_liters=Decimal(verified_liters),
        verified_liters=Decimal(verified_liters),
        physical_completed_at=completed_at,
        verify_after_utc=completed_at + timedelta(seconds=15),
        status="verified",
        verification_note="Verified non-potable transfer",
        verified_at=completed_at + timedelta(seconds=20),
        created_at=completed_at - timedelta(seconds=30),
    )


# ============================================================================
# 8A: Manager vs Resident Forecast & Consumption Consistency
# ============================================================================


def test_8a_manager_and_resident_receive_identical_forecast_and_consumption_with_pump_commands(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr_id = uuid4()
    res_id = uuid4()
    site_id = uuid4()
    tank_id = uuid4()
    pump_id = uuid4()
    device_id = uuid4()
    now = datetime.now(timezone.utc).replace(microsecond=0)

    site = _sample_site(site_id)
    fresh_tank = _sample_tank(site_id, tank_id, kind="fresh")
    bench_pump = _sample_pump(site_id, pump_id, device_id, tank_id)

    # Interval 1 (t-3h -> t-2h): 18.00 -> 17.00 = 1.00 L/h normal consumption
    # Interval 2 (t-2h -> t-1h): 17.00 -> 12.00 = 5.00 L drop DURING active bench pump test -> MUST BE EXCLUDED!
    # Interval 3 (t-1h -> now-15s): 12.00 -> 11.00 = 1.00 L/h normal consumption
    r1 = _reading(site_id, tank_id, "18.00", now - timedelta(hours=3))
    r2 = _reading(site_id, tank_id, "17.00", now - timedelta(hours=2))
    r3 = _reading(site_id, tank_id, "12.00", now - timedelta(hours=1))
    r4 = _reading(site_id, tank_id, "11.00", now - timedelta(seconds=15))

    # Active/completed pump START window overlapping Interval 2 [t-1h40m, t-1h39m]
    pump_start_window = (
        pump_id,
        now - timedelta(hours=1, minutes=40),
        now - timedelta(hours=1, minutes=39),
    )

    monkeypatch.setattr("app.services.intelligence.SiteRepository.get_site", staticmethod(lambda _c, **_kw: site))
    monkeypatch.setattr("app.services.intelligence.TankRepository.list_tanks", staticmethod(lambda _c: [fresh_tank]))
    monkeypatch.setattr("app.services.intelligence.TelemetryRepository.get_latest_readings_by_tank", staticmethod(lambda _c: {tank_id: r4}))
    monkeypatch.setattr("app.services.intelligence.TelemetryRepository.list_readings", staticmethod(lambda _c, **_kw: [r1, r2, r3, r4]))
    monkeypatch.setattr("app.services.intelligence.SupplyRepository.list_supply_events", staticmethod(lambda _c, **_kw: []))
    monkeypatch.setattr("app.services.intelligence.PumpRepository.list_pumps", staticmethod(lambda _c: [bench_pump]))
    monkeypatch.setattr(
        "app.services.intelligence.CommandRepository.list_start_command_windows",
        staticmethod(lambda _c, **_kw: [pump_start_window]),
    )
    monkeypatch.setattr("app.services.intelligence.RecoveryRunRepository.list_recovery_runs", staticmethod(lambda _c, **_kw: []))

    monkeypatch.setattr("app.routers.operations.SiteRepository.get_site", staticmethod(lambda _c: site))
    monkeypatch.setattr(
        "app.routers.operations.fetch_one_dict",
        lambda _conn, sql_q, _params: (
            {"verified_liters": Decimal("0.00"), "unverified_attempts": 0}
            if "recovery_runs" in sql_q
            else {"open_cnt": 0, "resolved_cnt": 0}
            if "incidents" in sql_q
            else {"approved_cnt": 0, "approved_liters": Decimal("0.00"), "approved_pkr": Decimal("0.00")}
        ),
    )
    monkeypatch.setattr(
        "app.routers.operations.TelemetryRepository.count_readings_by_source",
        staticmethod(lambda _c, **_kw: {"sensor": 4, "manual": 0, "simulated": 0}),
    )

    app, bearer, _ = _make_test_app_and_signer(
        role_map={
            (mgr_id, site_id): ("manager", "real"),
            (res_id, site_id): ("resident", "real"),
        }
    )

    with TestClient(app) as client:
        fc_mgr = client.get(f"/api/v1/sites/{site_id}/forecast", headers=bearer(mgr_id))
        fc_res = client.get(f"/api/v1/sites/{site_id}/forecast", headers=bearer(res_id))
        assert fc_mgr.status_code == 200
        assert fc_res.status_code == 200

        body_mgr = fc_mgr.json()
        body_res = fc_res.json()
        # Exclude calculated_at second-level tick if any; every computed metric MUST be identical.
        for key in (
            "plan_status",
            "demand_liters_per_hour",
            "available_liters",
            "hours_to_reserve",
            "shortfall_liters",
            "confidence",
            "method",
        ):
            assert body_mgr[key] == body_res[key], f"Mismatch on {key}: mgr={body_mgr[key]} vs res={body_res[key]}"

        # Pump test interval (5.00 L drop) MUST be excluded for BOTH roles (~1.00 L/h, NOT ~2.33 L/h)
        assert body_mgr["demand_liters_per_hour"] == pytest.approx(1.0, abs=0.02)
        assert body_res["demand_liters_per_hour"] == pytest.approx(1.0, abs=0.02)

        rep_mgr = client.get(f"/api/v1/sites/{site_id}/reports", headers=bearer(mgr_id))
        rep_res = client.get(f"/api/v1/sites/{site_id}/reports", headers=bearer(res_id))
        assert rep_mgr.status_code == 200
        assert rep_res.status_code == 200
        assert rep_mgr.json()["fresh_consumption_liters"] == 2.0
        assert rep_res.json()["fresh_consumption_liters"] == 2.0

        # Resident MUST still be denied direct access to privileged pump-commands endpoints.
        r_cmds = client.get(f"/api/v1/sites/{site_id}/pump-commands", headers=bearer(res_id))
        assert r_cmds.status_code == 403


# ============================================================================
# 8B: Multi-Day Verified Recovered-Water Accounting
# ============================================================================


def test_8b_multiday_verified_recovered_water_prevents_double_counting_across_days() -> None:
    site_id = uuid4()
    site = SiteRecord(
        id=site_id,
        name="Circular V2 Bench",
        mode="real",
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("24.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=15,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=Decimal("1.0000"),
        stale_threshold_seconds=120,
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("10.00"),
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=BASE_UTC - timedelta(days=5),
        updated_at=BASE_UTC - timedelta(days=1),
    )
    fresh = _sample_tank(site_id, uuid4(), kind="fresh")
    grey = _sample_tank(site_id, uuid4(), kind="grey")
    recovered = _sample_tank(site_id, uuid4(), kind="recovered")

    # Day 1 (yesterday): Verified recovery run credited +10.00 L at BASE_UTC - 30h.
    # Day 1 reuse: 10.00 -> 7.00 -> 4.00 L (6.00 L of verified water reused on Day 1!).
    # Day 2 (today): Someone adds 5.00 L of UNVERIFIED water (4.00 -> 9.00 L).
    # Remaining verified stock MUST be 10.00 - 6.00 = 4.00 L (NOT 9.00 L or 10.00 L!).
    day1_run = _verified_run(
        site_id,
        grey.id,
        recovered.id,
        verified_liters="10.00",
        completed_at=BASE_UTC - timedelta(hours=30),
    )
    rec_hist = [
        _reading(site_id, recovered.id, "10.00", BASE_UTC - timedelta(hours=29)),
        _reading(site_id, recovered.id, "7.00", BASE_UTC - timedelta(hours=27)),
        _reading(site_id, recovered.id, "4.00", BASE_UTC - timedelta(hours=25)),
        # Day 2 unverified refill to 9.00 L
        _reading(site_id, recovered.id, "9.00", BASE_UTC - timedelta(seconds=15)),
    ]
    fresh_latest = _reading(site_id, fresh.id, "10.00", BASE_UTC - timedelta(seconds=10))

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[fresh, grey, recovered],
            readings=[fresh_latest],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_hist[-1]},
            now_utc=BASE_UTC,
        )
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[fresh, grey, recovered],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_hist[-1]},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("10.00"),
            verified_recovery_runs=[day1_run],
            recovered_tank_readings_history=rec_hist,
            recovered_tank_readings_today=[rec_hist[-1]],
        )
    )

    assert plan.verified_nonpotable_reused_today_liters == Decimal("0.00")
    assert plan.remaining_approved_daily_allowance_liters == Decimal("10.00")
    assert plan.verified_recovered_available_liters == Decimal("4.00")
    assert plan.approved_nonpotable_substitution_liters == Decimal("4.00")


def test_8b_pre_recovery_unverified_outflow_does_not_penalize_later_verified_recovery() -> None:
    site_id = uuid4()
    site = SiteRecord(
        id=site_id,
        name="Circular V2 Bench",
        mode="real",
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("24.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=15,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=Decimal("1.0000"),
        stale_threshold_seconds=120,
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("10.00"),
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=BASE_UTC - timedelta(days=5),
        updated_at=BASE_UTC - timedelta(days=1),
    )
    fresh = _sample_tank(site_id, uuid4(), kind="fresh")
    grey = _sample_tank(site_id, uuid4(), kind="grey")
    recovered = _sample_tank(site_id, uuid4(), kind="recovered")

    # Day 1: 5.00 L unverified water drained BEFORE any verified recovery run exists.
    # Day 2: Verified recovery run adds +8.00 L at BASE_UTC - 2h; tank currently holds 8.00 L.
    day2_run = _verified_run(
        site_id,
        grey.id,
        recovered.id,
        verified_liters="8.00",
        completed_at=BASE_UTC - timedelta(hours=2),
    )
    rec_hist = [
        _reading(site_id, recovered.id, "5.00", BASE_UTC - timedelta(hours=30)),
        _reading(site_id, recovered.id, "0.00", BASE_UTC - timedelta(hours=28)),
        _reading(site_id, recovered.id, "8.00", BASE_UTC - timedelta(seconds=15)),
    ]
    fresh_latest = _reading(site_id, fresh.id, "10.00", BASE_UTC - timedelta(seconds=10))

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[fresh, grey, recovered],
            readings=[fresh_latest],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_hist[-1]},
            now_utc=BASE_UTC,
        )
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[fresh, grey, recovered],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_hist[-1]},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("8.00"),
            verified_recovery_runs=[day2_run],
            recovered_tank_readings_history=rec_hist,
            recovered_tank_readings_today=[rec_hist[-1]],
        )
    )

    assert plan.verified_recovered_available_liters == Decimal("8.00")
    assert plan.approved_nonpotable_substitution_liters == Decimal("8.00")


def test_8b_service_compute_site_water_plan_loads_multiday_verified_history(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    site_id = uuid4()
    user_id = uuid4()
    site = SiteRecord(
        id=site_id,
        name="Circular V2 Service Check",
        mode="real",
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("24.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=15,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=Decimal("1.0000"),
        stale_threshold_seconds=120,
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("10.00"),
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=BASE_UTC - timedelta(days=5),
        updated_at=BASE_UTC - timedelta(days=1),
    )
    fresh = _sample_tank(site_id, uuid4(), kind="fresh")
    grey = _sample_tank(site_id, uuid4(), kind="grey")
    recovered = _sample_tank(site_id, uuid4(), kind="recovered")

    day1_run = _verified_run(
        site_id,
        grey.id,
        recovered.id,
        verified_liters="10.00",
        completed_at=BASE_UTC - timedelta(hours=30),
    )
    rec_hist = [
        _reading(site_id, recovered.id, "10.00", BASE_UTC - timedelta(hours=29)),
        _reading(site_id, recovered.id, "0.00", BASE_UTC - timedelta(hours=27)),  # All 10 L reused Day 1!
        _reading(site_id, recovered.id, "8.00", BASE_UTC - timedelta(seconds=10)),  # Unverified Day 2 refill
    ]
    fresh_latest = _reading(site_id, fresh.id, "10.00", BASE_UTC - timedelta(seconds=10))

    monkeypatch.setattr("app.services.intelligence.SiteRepository.get_site", staticmethod(lambda _c, **_kw: site))
    monkeypatch.setattr("app.services.intelligence.TankRepository.list_tanks", staticmethod(lambda _c: [fresh, grey, recovered]))
    monkeypatch.setattr(
        "app.services.intelligence.TelemetryRepository.get_latest_readings_by_tank",
        staticmethod(lambda _c: {fresh.id: fresh_latest, recovered.id: rec_hist[-1]}),
    )
    monkeypatch.setattr(
        "app.services.intelligence.TelemetryRepository.list_readings",
        staticmethod(lambda _c, *, tank_id=None, **_kw: rec_hist if tank_id == recovered.id else [fresh_latest]),
    )
    monkeypatch.setattr("app.services.intelligence.SupplyRepository.list_supply_events", staticmethod(lambda _c, **_kw: []))
    monkeypatch.setattr("app.services.intelligence.PumpRepository.list_pumps", staticmethod(lambda _c: []))
    monkeypatch.setattr("app.services.intelligence.CommandRepository.list_start_command_windows", staticmethod(lambda _c, **_kw: []))
    monkeypatch.setattr("app.services.intelligence.RecoveryRunRepository.list_recovery_runs", staticmethod(lambda _c, **_kw: [day1_run]))
    monkeypatch.setattr("app.services.intelligence.RecoveryRunRepository.list_verified_recovery_runs", staticmethod(lambda _c, **_kw: [day1_run]))

    ctx = AuthorizedSiteContext(
        conn=None,  # type: ignore[arg-type]
        user_id=user_id,
        site_id=site_id,
        role="resident",
        site_mode="real",
        read_only=True,
    )
    _fc, plan = compute_site_water_plan(ctx, now_utc=BASE_UTC)
    assert plan.verified_recovered_available_liters == Decimal("0.00")
    assert plan.approved_nonpotable_substitution_liters == Decimal("0.00")


def test_8b_overnight_gap_over_6h_on_recovered_tank_cannot_double_count_reused_water() -> None:
    """Outflows spanning >6h on a calibrated recovered tank must still deduct verified stock."""
    site_id = uuid4()
    site = SiteRecord(
        id=site_id,
        name="Circular V2 Overnight Gap Check",
        mode="real",
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("24.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=15,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=Decimal("1.0000"),
        stale_threshold_seconds=120,
        nonpotable_reuse_approved=True,
        nonpotable_demand_share=Decimal("0.500"),
        approved_nonpotable_daily_cap_liters=Decimal("10.00"),
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=BASE_UTC - timedelta(days=5),
        updated_at=BASE_UTC - timedelta(days=1),
    )
    fresh = _sample_tank(site_id, uuid4(), kind="fresh")
    grey = _sample_tank(site_id, uuid4(), kind="grey")
    recovered = _sample_tank(site_id, uuid4(), kind="recovered")

    # Day 1: Verified recovery run adds +10.00 L.
    # Day 1 -> Day 1 evening (10-hour gap > 6h!): tank drops from 10.00 L to 2.00 L (8.00 L reused!).
    # Day 2: 8.00 L of unverified water is poured in (2.00 -> 10.00 L).
    # Remaining verified stock MUST be 2.00 L, NEVER 10.00 L!
    day1_run = _verified_run(
        site_id,
        grey.id,
        recovered.id,
        verified_liters="10.00",
        completed_at=BASE_UTC - timedelta(hours=36),
    )
    rec_hist = [
        _reading(site_id, recovered.id, "10.00", BASE_UTC - timedelta(hours=35)),
        _reading(site_id, recovered.id, "2.00", BASE_UTC - timedelta(hours=25)),  # 10h gap!
        _reading(site_id, recovered.id, "10.00", BASE_UTC - timedelta(seconds=15)),  # Unverified refill
    ]
    fresh_latest = _reading(site_id, fresh.id, "10.00", BASE_UTC - timedelta(seconds=10))

    fc = forecast_demand(
        ForecastInput(
            site=site,
            tanks=[fresh, grey, recovered],
            readings=[fresh_latest],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_hist[-1]},
            now_utc=BASE_UTC,
        )
    )
    plan = calculate_water_plan(
        WaterPlanInput(
            site=site,
            tanks=[fresh, grey, recovered],
            latest_readings_by_tank={fresh.id: fresh_latest, recovered.id: rec_hist[-1]},
            forecast=fc,
            supply_events=[],
            now_utc=BASE_UTC,
            cumulative_verified_recovered_liters=Decimal("10.00"),
            verified_recovery_runs=[day1_run],
            recovered_tank_readings_history=rec_hist,
            recovered_tank_readings_today=[rec_hist[-1]],
        )
    )

    assert plan.verified_nonpotable_reused_today_liters == Decimal("0.00")
    assert plan.verified_recovered_available_liters == Decimal("2.00")
    assert plan.approved_nonpotable_substitution_liters == Decimal("2.00")
