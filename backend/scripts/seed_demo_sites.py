"""Idempotent operator seed utility for AquaLoop AI demonstration environments.

Creates or reuses two strictly isolated environments using DATABASE_MIGRATION_URL:
  1. "AquaLoop Digital Twin" (`mode = 'simulation'`):
     - 3 calibrated tanks (Fresh 1000 L, Grey 500 L, Recovered 500 L)
     - Baseline simulated consumption history (~40 L/h over 6h, 320 L current vs 250 L reserve)
     - Municipal supply schedule (scheduled unconfirmed + delayed)
     - Explicitly fictional demonstration tanker suppliers
     - Virtual device + commissioned virtual recovery pump (`grey -> recovered`)
  2. "AquaLoop Physical Prototype" (`mode = 'real'`):
     - 1 bench container tank (`fresh`, 20 L, `is_calibrated = false`, `sensor_health = 'unknown'`)
     - Real ESP32 device registration (no ultrasonic `device_tanks` bindings, zero fabricated sensor telemetry)
     - Supervised `bench_test` pump (`autonomous_allowed = false`, `max_runtime_seconds = 30`, `leak_probe` required)
     - Optional initial manager-entered `source = 'manual'` reading (no fake sensor/recovery data)

Usage:
  # Safe preview (executes all SQL invariants inside a transaction, then rolls back):
  python backend/scripts/seed_demo_sites.py --manager-user-id <MANAGER_UUID> --dry-run

  # Commit idempotently to hosted database:
  python backend/scripts/seed_demo_sites.py --manager-user-id <MANAGER_UUID> --commit --confirm-commit

  # Optionally attach a resident user and/or reset ONLY the simulation digital twin baseline:
  python backend/scripts/seed_demo_sites.py --manager-user-id <MANAGER_UUID> \
      --resident-user-id <RESIDENT_UUID> --reset-digital-twin --commit --confirm-commit
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any, Sequence
from uuid import UUID

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.auth.device import generate_device_secret, hash_device_secret
from app.db.admin import (
    AdminCliError,
    admin_connection,
    validate_commission_request,
)
from app.db.context import coerce_uuid
from app.db.models import EPSILON_QUANT, LITERS_QUANT, RATE_QUANT, ensure_decimal

DIGITAL_TWIN_SITE_NAME = "AquaLoop Digital Twin"
PHYSICAL_PROTOTYPE_SITE_NAME = "AquaLoop Physical Prototype"
DEFAULT_PHYSICAL_TANK_CAPACITY_LITERS = Decimal("20.00")

_PEPPER_PLACEHOLDERS = ("replace-with-", "replace_me")


def parse_physical_tank_capacity_liters(raw_value: Decimal | int | str) -> Decimal:
    """Validate a positive finite Decimal capacity in liters quantized to 0.01 L."""
    capacity = ensure_decimal(
        raw_value,
        field_name="physical_tank_capacity_liters",
        quant=LITERS_QUANT,
        allow_negative=False,
        allow_zero=False,
    )
    if capacity <= Decimal("0.00"):
        raise ValueError("physical_tank_capacity_liters must be at least 0.01 L.")
    return capacity


def _derive_physical_prototype_parameters(capacity_liters: Decimal) -> dict[str, Decimal]:
    """Derive valid reserve, fallback demand, noise epsilon, and optional manual baseline."""
    reserve_liters = (capacity_liters * Decimal("0.25")).quantize(
        LITERS_QUANT, rounding=ROUND_HALF_UP
    )
    if reserve_liters >= capacity_liters:
        reserve_liters = Decimal("0.00")

    initial_manual_liters = (capacity_liters * Decimal("0.60")).quantize(
        LITERS_QUANT, rounding=ROUND_HALF_UP
    )
    if initial_manual_liters > capacity_liters:
        initial_manual_liters = capacity_liters

    if capacity_liters >= Decimal("5.00"):
        fallback_demand_lph = Decimal("1.5000")
        refill_noise_epsilon = Decimal("0.050")
    else:
        fallback_demand_lph = min(
            Decimal("1.5000"),
            max(
                Decimal("0.0500"),
                (capacity_liters * Decimal("0.10")).quantize(
                    RATE_QUANT, rounding=ROUND_HALF_UP
                ),
            ),
        )
        refill_noise_epsilon = min(
            Decimal("0.050"),
            max(
                Decimal("0.010"),
                (capacity_liters * Decimal("0.01")).quantize(
                    EPSILON_QUANT, rounding=ROUND_HALF_UP
                ),
            ),
        )

    return {
        "reserve_liters": reserve_liters,
        "initial_manual_liters": initial_manual_liters,
        "fallback_demand_liters_per_hour": fallback_demand_lph,
        "refill_noise_epsilon_liters": refill_noise_epsilon,
    }


@dataclass(frozen=True, slots=True)
class SeedOptions:
    manager_user_id: UUID
    resident_user_id: UUID | None = None
    reset_digital_twin: bool = False
    include_initial_manual_reading: bool = True
    physical_tank_capacity_liters: Decimal = DEFAULT_PHYSICAL_TANK_CAPACITY_LITERS
    now_utc: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


def _json_default(obj: Any) -> Any:
    if isinstance(obj, UUID):
        return str(obj)
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, datetime):
        return obj.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def load_device_secret_pepper(*, env_path: Path | None = REPO_ROOT / ".env") -> str:
    """Load DEVICE_SECRET_PEPPER without ever logging or returning it in summary output."""
    if env_path is not None and env_path.is_file():
        load_dotenv(dotenv_path=env_path, override=False)
    pepper = os.getenv("DEVICE_SECRET_PEPPER", "").strip()
    lowered = pepper.lower()
    if not pepper or any(marker in lowered for marker in _PEPPER_PLACEHOLDERS):
        raise AdminCliError(
            "DEVICE_SECRET_PEPPER is missing or still contains a placeholder value."
        )
    return pepper


def _assert_user_exists(conn: psycopg.Connection[Any], user_id: UUID, *, label: str) -> None:
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM auth.users WHERE id = %s", (user_id,))
        if cur.fetchone() is None:
            raise AdminCliError(f"{label} {user_id} does not exist in auth.users.")


def _ensure_site(
    conn: psycopg.Connection[Any],
    *,
    name: str,
    mode: str,
    settings: dict[str, Any],
) -> tuple[UUID, bool]:
    """Find an existing site by (name, mode) or create it; returns `(site_id, created)`."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id
            FROM public.sites
            WHERE name = %s
              AND mode = %s
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (name, mode),
        )
        existing = cur.fetchone()
        if existing is not None:
            return UUID(str(existing["id"])), False

        cur.execute(
            """
            INSERT INTO public.sites (
                name, mode, reserve_liters, forecast_horizon_hours,
                forecast_lookback_hours, forecast_min_coverage_minutes,
                refill_noise_epsilon_liters, fallback_demand_liters_per_hour,
                stale_threshold_seconds, nonpotable_reuse_approved,
                nonpotable_demand_share, approved_nonpotable_daily_cap_liters,
                demo_scale_label, timezone
            )
            VALUES (
                %s, %s, %s, %s,
                %s, %s,
                %s, %s,
                %s, %s,
                %s, %s,
                %s, %s
            )
            RETURNING id
            """,
            (
                name,
                mode,
                settings["reserve_liters"],
                settings["forecast_horizon_hours"],
                settings["forecast_lookback_hours"],
                settings["forecast_min_coverage_minutes"],
                settings["refill_noise_epsilon_liters"],
                settings["fallback_demand_liters_per_hour"],
                settings["stale_threshold_seconds"],
                settings["nonpotable_reuse_approved"],
                settings["nonpotable_demand_share"],
                settings["approved_nonpotable_daily_cap_liters"],
                settings["demo_scale_label"],
                settings["timezone"],
            ),
        )
        created = cur.fetchone()
        assert created is not None
        return UUID(str(created["id"])), True


def _ensure_membership(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    user_id: UUID,
    role: str,
) -> bool:
    """Ensure user has membership on site; returns True if newly inserted."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id, role
            FROM public.memberships
            WHERE site_id = %s
              AND user_id = %s
            """,
            (site_id, user_id),
        )
        existing = cur.fetchone()
        if existing is not None:
            return False
        cur.execute(
            """
            INSERT INTO public.memberships (site_id, user_id, role)
            VALUES (%s, %s, %s)
            """,
            (site_id, user_id, role),
        )
        return True


def _ensure_tank(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    name: str,
    kind: str,
    capacity_liters: Decimal,
    is_calibrated: bool,
    sensor_health: str,
    calibration_metadata: dict[str, Any],
    observed_at: datetime | None,
) -> tuple[UUID, bool, Decimal]:
    """Find an existing tank without overwriting its configuration, or create it."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id, capacity_liters
            FROM public.tanks
            WHERE site_id = %s
              AND name = %s
              AND kind = %s
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (site_id, name, kind),
        )
        existing = cur.fetchone()
        if existing is not None:
            existing_capacity = ensure_decimal(
                existing["capacity_liters"],
                field_name="capacity_liters",
                quant=LITERS_QUANT,
                allow_negative=False,
                allow_zero=False,
            )
            return UUID(str(existing["id"])), False, existing_capacity

        cur.execute(
            """
            INSERT INTO public.tanks (
                site_id, name, kind, capacity_liters,
                is_calibrated, calibration_metadata,
                sensor_health, sensor_health_observed_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, capacity_liters
            """,
            (
                site_id,
                name,
                kind,
                capacity_liters,
                is_calibrated,
                Jsonb(calibration_metadata),
                sensor_health,
                observed_at if sensor_health == "ok" else None,
            ),
        )
        created = cur.fetchone()
        assert created is not None
        return UUID(str(created["id"])), True, capacity_liters


def _ensure_device(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    name: str,
    device_kind: str,
    firmware_version: str,
    pepper: str,
    last_seen_at: datetime | None,
    safety_flags: dict[str, Any],
    commit: bool,
) -> tuple[UUID, bool, str | None]:
    """Ensure device exists; returns `(device_id, created, one_time_secret_or_placeholder)`."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id
            FROM public.devices
            WHERE site_id = %s
              AND name = %s
              AND device_kind = %s
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (site_id, name, device_kind),
        )
        existing = cur.fetchone()
        if existing is not None:
            return UUID(str(existing["id"])), False, None

        raw_secret = generate_device_secret()
        secret_hash = hash_device_secret(raw_secret, pepper)
        cur.execute(
            """
            INSERT INTO public.devices (
                site_id, name, device_kind, secret_hash,
                status, firmware_version, last_seen_at, safety_flags
            )
            VALUES (%s, %s, %s, %s, 'active', %s, %s, %s)
            RETURNING id
            """,
            (
                site_id,
                name,
                device_kind,
                secret_hash,
                firmware_version,
                last_seen_at,
                Jsonb(safety_flags),
            ),
        )
        created = cur.fetchone()
        assert created is not None
        exposed = raw_secret if commit else "<generated-on-commit>"
        return UUID(str(created["id"])), True, exposed


def _ensure_device_tank(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    device_id: UUID,
    tank_id: UUID,
    sensor_channel: str,
) -> bool:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO public.device_tanks (site_id, device_id, tank_id, sensor_channel)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (site_id, device_id, tank_id) DO NOTHING
            """,
            (site_id, device_id, tank_id, sensor_channel),
        )
        return cur.rowcount > 0


def _ensure_pump(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    device_id: UUID,
    name: str,
    pump_role: str,
    source_tank_id: UUID | None,
    destination_tank_id: UUID | None,
    max_runtime_seconds: int,
    required_safety_sensors: list[str],
    reported_status: str,
    last_status_observed_at: datetime | None,
) -> tuple[UUID, bool, bool]:
    """Ensure pump exists; returns `(pump_id, created, already_commissioned)`."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id, autonomous_allowed, safety_sensors_verified, commissioned_at
            FROM public.pumps
            WHERE site_id = %s
              AND name = %s
              AND pump_role = %s
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (site_id, name, pump_role),
        )
        existing = cur.fetchone()
        if existing is not None:
            commissioned = bool(
                existing["autonomous_allowed"]
                and existing["safety_sensors_verified"]
                and existing["commissioned_at"] is not None
            )
            return UUID(str(existing["id"])), False, commissioned

        cur.execute(
            """
            INSERT INTO public.pumps (
                site_id, device_id, name, pump_role,
                source_tank_id, destination_tank_id,
                max_runtime_seconds, required_safety_sensors,
                safety_sensors_verified, autonomous_allowed,
                reported_status, locked, last_status_observed_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, false, false, %s, false, %s)
            RETURNING id
            """,
            (
                site_id,
                device_id,
                name,
                pump_role,
                source_tank_id,
                destination_tank_id,
                max_runtime_seconds,
                Jsonb(required_safety_sensors),
                reported_status,
                last_status_observed_at,
            ),
        )
        created = cur.fetchone()
        assert created is not None
        return UUID(str(created["id"])), True, False


def _ensure_supplier(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    name: str,
    price_pkr_per_liter: Decimal,
    min_liters: Decimal,
    max_liters: Decimal,
    lead_hours: Decimal,
    delivery_fee_pkr: Decimal,
) -> bool:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT 1
            FROM public.suppliers
            WHERE site_id = %s
              AND name = %s
            LIMIT 1
            """,
            (site_id, name),
        )
        if cur.fetchone() is not None:
            return False
        cur.execute(
            """
            INSERT INTO public.suppliers (
                site_id, name, price_pkr_per_liter, min_liters, max_liters,
                lead_hours, delivery_fee_pkr, is_fictional, is_active
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, true, true)
            """,
            (
                site_id,
                name,
                price_pkr_per_liter,
                min_liters,
                max_liters,
                lead_hours,
                delivery_fee_pkr,
            ),
        )
        return True


def _reset_digital_twin_operational_state(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    now_utc: datetime,
) -> dict[str, int]:
    """Reset ONLY operational simulation rows for AquaLoop Digital Twin (never real sites)."""
    counts: dict[str, int] = {}
    with conn.cursor() as cur:
        # Delete in strict FK dependency order for this simulation site ONLY.
        for table in (
            "recovery_runs",
            "commands",
            "incidents",
            "procurements",
            "agent_actions",
            "agent_runs",
            "supply_events",
            "readings",
            "device_events",
        ):
            cur.execute(f"DELETE FROM public.{table} WHERE site_id = %s", (site_id,))
            counts[table] = int(cur.rowcount or 0)

        cur.execute(
            """
            UPDATE public.pumps
            SET reported_status = 'off',
                locked = false,
                lock_reason = NULL,
                fault_flags = '[]'::jsonb,
                last_status_observed_at = %s
            WHERE site_id = %s
            """,
            (now_utc, site_id),
        )
        cur.execute(
            """
            UPDATE public.tanks
            SET sensor_health = 'ok',
                sensor_health_observed_at = %s,
                sensor_fault_reason = NULL
            WHERE site_id = %s
            """,
            (now_utc, site_id),
        )
        cur.execute(
            """
            UPDATE public.devices
            SET last_seen_at = %s,
                safety_flags = '{"leak_detected": false, "source_low": false, "destination_full": false}'::jsonb,
                last_faults = '[]'::jsonb
            WHERE site_id = %s
            """,
            (now_utc, site_id),
        )
    return counts


def _count_recent_readings(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID,
    tank_id: UUID,
    since_utc: datetime,
) -> int:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT COUNT(*)::int
            FROM public.readings
            WHERE site_id = %s
              AND tank_id = %s
              AND observed_at >= %s
            """,
            (site_id, tank_id, since_utc),
        )
        row = cur.fetchone()
        return int(row[0]) if row is not None else 0


def _count_supply_events(conn: psycopg.Connection[Any], *, site_id: UUID) -> int:
    with conn.cursor() as cur:
        cur.execute(
            "SELECT COUNT(*)::int FROM public.supply_events WHERE site_id = %s",
            (site_id,),
        )
        row = cur.fetchone()
        return int(row[0]) if row is not None else 0


def seed_demo_environments(
    conn: psycopg.Connection[Any],
    options: SeedOptions,
    *,
    pepper: str,
    commit: bool = False,
) -> dict[str, Any]:
    """Execute idempotent demo seeding inside the provided admin connection."""
    now_utc = options.now_utc.astimezone(timezone.utc)
    _assert_user_exists(conn, options.manager_user_id, label="manager_user_id")
    if options.resident_user_id is not None:
        _assert_user_exists(conn, options.resident_user_id, label="resident_user_id")

    # =========================================================================
    # Environment 1: AquaLoop Digital Twin (mode = 'simulation')
    # =========================================================================
    dt_site_id, dt_site_created = _ensure_site(
        conn,
        name=DIGITAL_TWIN_SITE_NAME,
        mode="simulation",
        settings={
            "reserve_liters": Decimal("250.00"),
            "forecast_horizon_hours": Decimal("12.00"),
            "forecast_lookback_hours": Decimal("24.00"),
            "forecast_min_coverage_minutes": 30,
            "refill_noise_epsilon_liters": Decimal("1.000"),
            "fallback_demand_liters_per_hour": Decimal("35.0000"),
            "stale_threshold_seconds": 3600,
            "nonpotable_reuse_approved": True,
            "nonpotable_demand_share": Decimal("0.250"),
            "approved_nonpotable_daily_cap_liters": Decimal("200.00"),
            "demo_scale_label": "hostel_digital_twin",
            "timezone": "Asia/Karachi",
        },
    )
    _ensure_membership(conn, site_id=dt_site_id, user_id=options.manager_user_id, role="manager")
    if options.resident_user_id is not None:
        _ensure_membership(
            conn, site_id=dt_site_id, user_id=options.resident_user_id, role="resident"
        )

    dt_reset_counts: dict[str, int] | None = None
    if options.reset_digital_twin and not dt_site_created:
        dt_reset_counts = _reset_digital_twin_operational_state(
            conn, site_id=dt_site_id, now_utc=now_utc
        )

    fresh_tank_id, fresh_created, _ = _ensure_tank(
        conn,
        site_id=dt_site_id,
        name="Freshwater Main Tank",
        kind="fresh",
        capacity_liters=Decimal("1000.00"),
        is_calibrated=True,
        sensor_health="ok",
        calibration_metadata={"simulated": True, "profile": "hostel_overhead_1000L"},
        observed_at=now_utc,
    )
    grey_tank_id, grey_created, _ = _ensure_tank(
        conn,
        site_id=dt_site_id,
        name="Greywater Collection Tank",
        kind="grey",
        capacity_liters=Decimal("500.00"),
        is_calibrated=True,
        sensor_health="ok",
        calibration_metadata={"simulated": True, "profile": "hostel_grey_500L"},
        observed_at=now_utc,
    )
    recovered_tank_id, recovered_created, _ = _ensure_tank(
        conn,
        site_id=dt_site_id,
        name="Recovered Non-Potable Tank",
        kind="recovered",
        capacity_liters=Decimal("500.00"),
        is_calibrated=True,
        sensor_health="ok",
        calibration_metadata={"simulated": True, "profile": "hostel_recovered_500L"},
        observed_at=now_utc,
    )

    virtual_device_id, vdev_created, vdev_secret = _ensure_device(
        conn,
        site_id=dt_site_id,
        name="Virtual Digital Twin Controller",
        device_kind="virtual",
        firmware_version="virtual-twin-1.0",
        pepper=pepper,
        last_seen_at=now_utc,
        safety_flags={
            "leak_detected": False,
            "source_low": False,
            "destination_full": False,
        },
        commit=commit,
    )
    _ensure_device_tank(
        conn,
        site_id=dt_site_id,
        device_id=virtual_device_id,
        tank_id=fresh_tank_id,
        sensor_channel="virtual_us_fresh",
    )
    _ensure_device_tank(
        conn,
        site_id=dt_site_id,
        device_id=virtual_device_id,
        tank_id=grey_tank_id,
        sensor_channel="virtual_us_grey",
    )
    _ensure_device_tank(
        conn,
        site_id=dt_site_id,
        device_id=virtual_device_id,
        tank_id=recovered_tank_id,
        sensor_channel="virtual_us_recovered",
    )

    recovery_pump_id, rec_pump_created, rec_pump_commissioned = _ensure_pump(
        conn,
        site_id=dt_site_id,
        device_id=virtual_device_id,
        name="Virtual Circular Recovery Pump",
        pump_role="recovery",
        source_tank_id=grey_tank_id,
        destination_tank_id=recovered_tank_id,
        max_runtime_seconds=120,
        required_safety_sensors=[
            "leak_probe",
            "source_low_float",
            "destination_full_float",
            "calibrated_level_sensors",
        ],
        reported_status="off",
        last_status_observed_at=now_utc,
    )
    if not rec_pump_commissioned:
        comm_req = validate_commission_request(
            site_id=dt_site_id,
            pump_id=recovery_pump_id,
            commissioned_by=options.manager_user_id,
            evidence_json={
                "environment": "simulation_digital_twin",
                "simulated": True,
                "virtual_interlocks_verified": True,
                "nonpotable_only_acknowledged": True,
            },
        )
        # Keep inside outer transaction (commit=False here; outer transaction commits atomically).
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                UPDATE public.pumps
                SET safety_sensors_verified = true,
                    autonomous_allowed = true,
                    commissioned_at = %s,
                    commissioned_by = %s,
                    commissioning_evidence = %s
                WHERE site_id = %s
                  AND id = %s
                """,
                (
                    now_utc,
                    comm_req.commissioned_by,
                    Jsonb(comm_req.commissioning_evidence),
                    dt_site_id,
                    recovery_pump_id,
                ),
            )
        rec_pump_commissioned = True

    # Seed baseline simulated readings only if no recent readings exist (idempotent).
    dt_readings_inserted = 0
    recent_cutoff = now_utc - timedelta(hours=12)
    if _count_recent_readings(conn, site_id=dt_site_id, tank_id=fresh_tank_id, since_utc=recent_cutoff) == 0:
        # 7 hourly simulated points dropping 40 L/h: 560 -> 320 L (1.75h to 250 L reserve).
        fresh_series = [
            (6, Decimal("560.00")),
            (5, Decimal("520.00")),
            (4, Decimal("480.00")),
            (3, Decimal("440.00")),
            (2, Decimal("400.00")),
            (1, Decimal("360.00")),
            (0, Decimal("320.00")),
        ]
        with conn.cursor() as cur:
            for hours_ago, liters in fresh_series:
                obs_at = now_utc - timedelta(hours=hours_ago, minutes=2)
                cur.execute(
                    """
                    INSERT INTO public.readings (site_id, tank_id, liters, source, observed_at)
                    VALUES (%s, %s, %s, 'simulated', %s)
                    """,
                    (dt_site_id, fresh_tank_id, liters, obs_at),
                )
                dt_readings_inserted += 1

    if _count_recent_readings(conn, site_id=dt_site_id, tank_id=grey_tank_id, since_utc=recent_cutoff) == 0:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.readings (site_id, tank_id, liters, source, observed_at)
                VALUES (%s, %s, %s, 'simulated', %s)
                """,
                (dt_site_id, grey_tank_id, Decimal("260.00"), now_utc - timedelta(minutes=2)),
            )
            dt_readings_inserted += 1

    if _count_recent_readings(conn, site_id=dt_site_id, tank_id=recovered_tank_id, since_utc=recent_cutoff) == 0:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.readings (site_id, tank_id, liters, source, observed_at)
                VALUES (%s, %s, %s, 'simulated', %s)
                """,
                (dt_site_id, recovered_tank_id, Decimal("80.00"), now_utc - timedelta(minutes=2)),
            )
            dt_readings_inserted += 1

    dt_supply_events_inserted = 0
    if _count_supply_events(conn, site_id=dt_site_id) == 0:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.supply_events (
                    site_id, expected_at, expected_liters, status, note, created_by, updated_by
                )
                VALUES
                    (%s, %s, %s, 'scheduled', %s, %s, %s),
                    (%s, %s, %s, 'delayed', %s, %s, %s)
                """,
                (
                    dt_site_id,
                    now_utc + timedelta(hours=6),
                    Decimal("400.00"),
                    "Simulated municipal line schedule (unconfirmed).",
                    options.manager_user_id,
                    options.manager_user_id,
                    dt_site_id,
                    now_utc + timedelta(hours=1),
                    Decimal("300.00"),
                    "Simulated morning municipal supply delayed by pressure drop.",
                    options.manager_user_id,
                    options.manager_user_id,
                ),
            )
            dt_supply_events_inserted = 2

    dt_suppliers_added = 0
    for supplier in (
        {
            "name": "Fictional Karachi Rapid Tankers (Demo)",
            "price_pkr_per_liter": Decimal("2.40"),
            "min_liters": Decimal("200.00"),
            "max_liters": Decimal("1500.00"),
            "lead_hours": Decimal("1.25"),
            "delivery_fee_pkr": Decimal("450.00"),
        },
        {
            "name": "Fictional Clifton Standard Tankers (Demo)",
            "price_pkr_per_liter": Decimal("1.85"),
            "min_liters": Decimal("300.00"),
            "max_liters": Decimal("2000.00"),
            "lead_hours": Decimal("3.50"),
            "delivery_fee_pkr": Decimal("300.00"),
        },
        {
            "name": "Fictional Economy Bulk Water (Demo)",
            "price_pkr_per_liter": Decimal("1.60"),
            "min_liters": Decimal("1000.00"),
            "max_liters": Decimal("5000.00"),
            "lead_hours": Decimal("5.00"),
            "delivery_fee_pkr": Decimal("250.00"),
        },
    ):
        if _ensure_supplier(conn, site_id=dt_site_id, **supplier):
            dt_suppliers_added += 1

    # =========================================================================
    # Environment 2: AquaLoop Physical Prototype (mode = 'real')
    # =========================================================================
    requested_physical_capacity = parse_physical_tank_capacity_liters(
        options.physical_tank_capacity_liters
    )
    physical_params = _derive_physical_prototype_parameters(requested_physical_capacity)

    real_site_id, real_site_created = _ensure_site(
        conn,
        name=PHYSICAL_PROTOTYPE_SITE_NAME,
        mode="real",
        settings={
            "reserve_liters": physical_params["reserve_liters"],
            "forecast_horizon_hours": Decimal("12.00"),
            "forecast_lookback_hours": Decimal("24.00"),
            "forecast_min_coverage_minutes": 30,
            "refill_noise_epsilon_liters": physical_params["refill_noise_epsilon_liters"],
            "fallback_demand_liters_per_hour": physical_params["fallback_demand_liters_per_hour"],
            "stale_threshold_seconds": 14400,
            "nonpotable_reuse_approved": False,
            "nonpotable_demand_share": Decimal("0.000"),
            "approved_nonpotable_daily_cap_liters": Decimal("0.00"),
            "demo_scale_label": "bench_demo",
            "timezone": "Asia/Karachi",
        },
    )
    _ensure_membership(conn, site_id=real_site_id, user_id=options.manager_user_id, role="manager")
    if options.resident_user_id is not None:
        _ensure_membership(
            conn, site_id=real_site_id, user_id=options.resident_user_id, role="resident"
        )

    bench_tank_id, bench_tank_created, actual_bench_capacity = _ensure_tank(
        conn,
        site_id=real_site_id,
        name="Bench Fresh Container (Manual Level)",
        kind="fresh",
        capacity_liters=requested_physical_capacity,
        is_calibrated=False,
        sensor_health="unknown",
        calibration_metadata={
            "measurement_mode": "manual_container_scale",
            "ultrasonic_installed": False,
        },
        observed_at=None,
    )
    effective_physical_params = _derive_physical_prototype_parameters(actual_bench_capacity)
    capacity_differs_from_existing = (
        not bench_tank_created and actual_bench_capacity != requested_physical_capacity
    )

    # Register physical ESP32 with NO ultrasonic device_tanks binding and NO fabricated sensor telemetry.
    esp32_device_id, esp32_created, esp32_secret = _ensure_device(
        conn,
        site_id=real_site_id,
        name="ESP32 Bench Safety Node",
        device_kind="esp32",
        firmware_version="0.1.0-smart-v1",
        pepper=pepper,
        last_seen_at=None,
        safety_flags={},
        commit=commit,
    )

    # DB constraint chk_pumps_tank_attached requires source_tank_id OR destination_tank_id.
    # Attach source_tank_id to bench container (destination_tank_id=NULL -> no recovery link),
    # keep autonomous_allowed=false and required_safety_sensors=['leak_probe'] (no floats/ultrasonic).
    bench_pump_id, bench_pump_created, _ = _ensure_pump(
        conn,
        site_id=real_site_id,
        device_id=esp32_device_id,
        name="Smart V1 Supervised Bench Pump",
        pump_role="bench_test",
        source_tank_id=bench_tank_id,
        destination_tank_id=None,
        max_runtime_seconds=30,
        required_safety_sensors=["leak_probe"],
        reported_status="unknown",
        last_status_observed_at=None,
    )

    real_manual_readings_inserted = 0
    initial_manual_liters_inserted: Decimal | None = None
    if options.include_initial_manual_reading:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT COUNT(*)::int FROM public.readings WHERE site_id = %s AND tank_id = %s",
                (real_site_id, bench_tank_id),
            )
            existing_count = int(cur.fetchone()[0])
            if existing_count == 0:
                initial_manual_liters = effective_physical_params["initial_manual_liters"]
                cur.execute(
                    """
                    INSERT INTO public.readings (
                        site_id, tank_id, liters, source, observed_at, entered_by
                    )
                    VALUES (%s, %s, %s, 'manual', %s, %s)
                    """,
                    (
                        real_site_id,
                        bench_tank_id,
                        initial_manual_liters,
                        now_utc,
                        options.manager_user_id,
                    ),
                )
                real_manual_readings_inserted = 1
                initial_manual_liters_inserted = initial_manual_liters

    real_suppliers_added = 0
    for supplier in (
        {
            "name": "Fictional Bench Express Tankers (Demo)",
            "price_pkr_per_liter": Decimal("3.00"),
            "min_liters": Decimal("10.00"),
            "max_liters": Decimal("100.00"),
            "lead_hours": Decimal("1.50"),
            "delivery_fee_pkr": Decimal("150.00"),
        },
        {
            "name": "Fictional Bench Standard Tankers (Demo)",
            "price_pkr_per_liter": Decimal("2.20"),
            "min_liters": Decimal("15.00"),
            "max_liters": Decimal("100.00"),
            "lead_hours": Decimal("4.00"),
            "delivery_fee_pkr": Decimal("100.00"),
        },
    ):
        if _ensure_supplier(conn, site_id=real_site_id, **supplier):
            real_suppliers_added += 1

    if commit:
        conn.commit()
    else:
        conn.rollback()

    return {
        "committed": commit,
        "digital_twin": {
            "site_id": dt_site_id,
            "name": DIGITAL_TWIN_SITE_NAME,
            "mode": "simulation",
            "created": dt_site_created,
            "reset_deleted_counts": dt_reset_counts,
            "tanks": {
                "fresh_id": fresh_tank_id,
                "grey_id": grey_tank_id,
                "recovered_id": recovered_tank_id,
                "created_flags": {
                    "fresh": fresh_created,
                    "grey": grey_created,
                    "recovered": recovered_created,
                },
            },
            "virtual_device_id": virtual_device_id,
            "virtual_device_created": vdev_created,
            "virtual_device_secret_notice": (
                "Generated (not printed in JSON; simulation events run server-side)."
                if vdev_secret is not None
                else "Reused existing virtual device."
            ),
            "recovery_pump_id": recovery_pump_id,
            "recovery_pump_created": rec_pump_created,
            "recovery_pump_commissioned": rec_pump_commissioned,
            "simulated_readings_inserted": dt_readings_inserted,
            "supply_events_inserted": dt_supply_events_inserted,
            "fictional_suppliers_added": dt_suppliers_added,
        },
        "physical_prototype": {
            "site_id": real_site_id,
            "name": PHYSICAL_PROTOTYPE_SITE_NAME,
            "mode": "real",
            "created": real_site_created,
            "bench_tank_id": bench_tank_id,
            "bench_tank_created": bench_tank_created,
            "bench_tank_capacity_liters": actual_bench_capacity,
            "bench_reserve_liters": effective_physical_params["reserve_liters"],
            "requested_capacity_differs_from_existing": capacity_differs_from_existing,
            "esp32_device_id": esp32_device_id,
            "esp32_device_created": esp32_created,
            "esp32_device_secret": esp32_secret,
            "bench_pump_id": bench_pump_id,
            "bench_pump_created": bench_pump_created,
            "autonomous_allowed": False,
            "ultrasonic_bindings_count": 0,
            "sensor_readings_fabricated": 0,
            "manual_readings_inserted": real_manual_readings_inserted,
            "initial_manual_reading_liters": initial_manual_liters_inserted,
            "fictional_suppliers_added": real_suppliers_added,
        },
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python backend/scripts/seed_demo_sites.py",
        description="Idempotent operator utility to seed AquaLoop Digital Twin and Physical Prototype sites.",
    )
    parser.add_argument(
        "--manager-user-id",
        required=True,
        help="UUID of an existing auth.users manager account.",
    )
    parser.add_argument(
        "--resident-user-id",
        default=None,
        help="Optional UUID of an existing auth.users resident account to attach as read-only resident.",
    )
    parser.add_argument(
        "--reset-digital-twin",
        action="store_true",
        help="Reset ONLY AquaLoop Digital Twin operational rows to a clean baseline (never touches real sites).",
    )
    parser.add_argument(
        "--skip-initial-manual-reading",
        action="store_true",
        help="Skip inserting the initial manager-entered manual reading on AquaLoop Physical Prototype.",
    )
    parser.add_argument(
        "--physical-tank-capacity-liters",
        default=str(DEFAULT_PHYSICAL_TANK_CAPACITY_LITERS),
        help=(
            "Capacity in liters for the newly created AquaLoop Physical Prototype bench tank "
            f"(positive finite decimal, default: {DEFAULT_PHYSICAL_TANK_CAPACITY_LITERS}). "
            "Never overwrites an existing physical tank."
        ),
    )
    mode_group = parser.add_mutually_exclusive_group(required=True)
    mode_group.add_argument(
        "--dry-run",
        action="store_true",
        help="Run all checks inside a transaction and ROLLBACK (zero persistent DB changes).",
    )
    mode_group.add_argument(
        "--commit",
        action="store_true",
        help="Commit changes permanently (requires --confirm-commit).",
    )
    parser.add_argument(
        "--confirm-commit",
        action="store_true",
        help="Explicit operator acknowledgement required alongside --commit.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    if args.commit and not args.confirm_commit:
        print(
            "REFUSED: --commit requires explicit --confirm-commit safety flag.",
            file=sys.stderr,
        )
        return 2

    try:
        manager_id = coerce_uuid(args.manager_user_id, field_name="manager_user_id")
        resident_id = (
            coerce_uuid(args.resident_user_id, field_name="resident_user_id")
            if args.resident_user_id
            else None
        )
        physical_capacity = parse_physical_tank_capacity_liters(
            args.physical_tank_capacity_liters
        )
    except Exception as exc:
        print(f"SEED_VALIDATION_ERROR: {exc}", file=sys.stderr)
        return 2

    should_commit = bool(args.commit and args.confirm_commit)
    options = SeedOptions(
        manager_user_id=manager_id,
        resident_user_id=resident_id,
        reset_digital_twin=bool(args.reset_digital_twin),
        include_initial_manual_reading=not bool(args.skip_initial_manual_reading),
        physical_tank_capacity_liters=physical_capacity,
    )

    try:
        pepper = load_device_secret_pepper()
        with admin_connection() as conn:
            summary = seed_demo_environments(conn, options, pepper=pepper, commit=should_commit)
        print(json.dumps(summary, default=_json_default, indent=2))
        return 0
    except AdminCliError as exc:
        print(f"SEED_ADMIN_ERROR: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"SEED_FAILED ({type(exc).__name__})", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
