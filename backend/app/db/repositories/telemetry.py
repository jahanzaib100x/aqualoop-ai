"""Repositories for device_events, readings, supply_events, and suppliers."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Mapping
from uuid import UUID

from psycopg import sql
from psycopg.types.json import Jsonb

from app.db.context import (
    AuthorizedSiteContext,
    DeviceSiteContext,
    SiteScopedContext,
    coerce_uuid,
)
from app.db.models import (
    HOURS_QUANT,
    LITERS_QUANT,
    PKR_QUANT,
    RATE_QUANT,
    DeviceEventRecord,
    ReadingRecord,
    ReadingSource,
    SupplierRecord,
    SupplyEventRecord,
    SupplyStatus,
    ensure_decimal,
    ensure_optional_utc,
    ensure_utc,
    normalize_pagination,
)
from app.db.repositories.base import (
    build_allowlisted_set_clause,
    fetch_all_dicts,
    fetch_one_dict,
)
from app.errors import DomainValidationError

_READING_COLUMNS = """
    id, site_id, tank_id, device_id, event_id, entered_by,
    liters, source, observed_at, created_at
"""

_DEVICE_EVENT_COLUMNS = """
    id, site_id, device_id, event_id, boot_id, boot_session_id,
    sequence, payload, observed_at, received_at
"""

_SUPPLY_EVENT_COLUMNS = """
    id, site_id, expected_at, expected_liters, status, note,
    created_by, updated_by, created_at, updated_at
"""

_SUPPLIER_COLUMNS = """
    id, site_id, name, price_pkr_per_liter, min_liters, max_liters,
    lead_hours, delivery_fee_pkr, is_fictional, is_active, created_at, updated_at
"""

_VALID_READING_SOURCES: frozenset[str] = frozenset({"sensor", "manual", "simulated"})
_VALID_SUPPLY_STATUSES: frozenset[str] = frozenset(
    {"scheduled", "confirmed", "delayed", "arrived", "cancelled"}
)

_SUPPLY_EVENT_MUTABLE_COLUMNS: frozenset[str] = frozenset(
    {"expected_at", "expected_liters", "status", "note"}
)


class TelemetryRepository:
    """Typed repository for append-only `device_events` and `readings` ledgers."""

    @staticmethod
    def insert_device_event(
        ctx: DeviceSiteContext,
        *,
        event_id: str,
        boot_id: int,
        boot_session_id: str,
        sequence: int,
        payload: Mapping[str, Any],
        observed_at: datetime,
    ) -> tuple[DeviceEventRecord | None, bool]:
        """Append a raw telemetry packet with `(device_id, event_id)` deduplication.

        Returns `(record, deduplicated)`. When `deduplicated=True`, `record` is `None`.
        """
        ctx.require_writable()
        cleaned_event_id = event_id.strip() if isinstance(event_id, str) else ""
        cleaned_boot_session = (
            boot_session_id.strip() if isinstance(boot_session_id, str) else ""
        )
        if not (1 <= len(cleaned_event_id) <= 128):
            raise DomainValidationError("event_id must be between 1 and 128 characters.")
        if not (1 <= len(cleaned_boot_session) <= 64):
            raise DomainValidationError("boot_session_id must be between 1 and 64 characters.")
        if boot_id < 0 or sequence < 0:
            raise DomainValidationError("boot_id and sequence must be non-negative.")
        obs_utc = ensure_utc(observed_at, field_name="observed_at")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.device_events (
                site_id, device_id, event_id, boot_id, boot_session_id,
                sequence, payload, observed_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (device_id, event_id) DO NOTHING
            RETURNING {_DEVICE_EVENT_COLUMNS}
            """,
            (
                ctx.site_id,
                ctx.device_id,
                cleaned_event_id,
                boot_id,
                cleaned_boot_session,
                sequence,
                Jsonb(dict(payload)),
                obs_utc,
            ),
        )
        if row is None:
            return None, True
        return DeviceEventRecord.from_row(row), False

    @staticmethod
    def insert_reading(
        ctx: SiteScopedContext,
        *,
        tank_id: UUID | str,
        liters: Decimal | int | str,
        source: ReadingSource,
        observed_at: datetime,
        device_id: UUID | str | None = None,
        event_id: str | None = None,
        entered_by: UUID | str | None = None,
    ) -> ReadingRecord:
        """Append a validated water level reading preserving strict source & mode semantics."""
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_writable_manager()
        else:
            ctx.require_writable()

        tnk_id = coerce_uuid(tank_id, field_name="tank_id")
        if source not in _VALID_READING_SOURCES:
            raise DomainValidationError("Reading source must be 'sensor', 'manual', or 'simulated'.")
        qty = ensure_decimal(liters, field_name="liters", quant=LITERS_QUANT, allow_zero=True)
        obs_utc = ensure_utc(observed_at, field_name="observed_at")

        dev_id = coerce_uuid(device_id, field_name="device_id") if device_id is not None else None
        actor_id = (
            coerce_uuid(entered_by, field_name="entered_by") if entered_by is not None else None
        )
        cleaned_event_id = event_id.strip() if isinstance(event_id, str) and event_id.strip() else None

        if source == "sensor":
            if ctx.site_mode != "real":
                raise DomainValidationError("Sensor readings are only permitted on real sites.")
            if dev_id is None or cleaned_event_id is None or actor_id is not None:
                raise DomainValidationError(
                    "Sensor readings require device_id and event_id with entered_by=None."
                )
        elif source == "manual":
            if actor_id is None or dev_id is not None or cleaned_event_id is not None:
                raise DomainValidationError(
                    "Manual readings require entered_by with device_id=None and event_id=None."
                )
        elif source == "simulated":
            if ctx.site_mode != "simulation":
                raise DomainValidationError(
                    "Simulated readings are only permitted on simulation sites."
                )
            if cleaned_event_id is not None:
                raise DomainValidationError("Simulated readings must not include event_id.")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.readings (
                site_id, tank_id, device_id, event_id, entered_by,
                liters, source, observed_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING {_READING_COLUMNS}
            """,
            (
                ctx.site_id,
                tnk_id,
                dev_id,
                cleaned_event_id,
                actor_id,
                qty,
                source,
                obs_utc,
            ),
        )
        assert row is not None
        return ReadingRecord.from_row(row)

    @staticmethod
    def get_latest_readings_by_tank(ctx: SiteScopedContext) -> dict[UUID, ReadingRecord]:
        """Return the latest valid reading per tank using deterministic ordering."""
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT DISTINCT ON (tank_id) {_READING_COLUMNS}
            FROM public.readings
            WHERE site_id = %s
            ORDER BY tank_id ASC, observed_at DESC, created_at DESC, id DESC
            """,
            (ctx.site_id,),
        )
        result: dict[UUID, ReadingRecord] = {}
        for row in rows:
            record = ReadingRecord.from_row(row)
            result[record.tank_id] = record
        return result

    @staticmethod
    def list_readings(
        ctx: SiteScopedContext,
        *,
        tank_id: UUID | str | None = None,
        since_utc: datetime | None = None,
        until_utc: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
        ascending: bool = False,
    ) -> list[ReadingRecord]:
        """List readings for a site (optionally scoped by tank and UTC window)."""
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=500
        )
        conditions: list[str] = ["site_id = %s"]
        params: list[Any] = [ctx.site_id]

        if tank_id is not None:
            conditions.append("tank_id = %s")
            params.append(coerce_uuid(tank_id, field_name="tank_id"))
        if since_utc is not None:
            conditions.append("observed_at >= %s")
            params.append(ensure_utc(since_utc, field_name="since_utc"))
        if until_utc is not None:
            conditions.append("observed_at <= %s")
            params.append(ensure_utc(until_utc, field_name="until_utc"))

        direction = "ASC" if ascending else "DESC"
        where_sql = " AND ".join(conditions)
        params.extend([bounded_limit, bounded_offset])
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_READING_COLUMNS}
            FROM public.readings
            WHERE {where_sql}
            ORDER BY observed_at {direction}, created_at {direction}, id {direction}
            LIMIT %s OFFSET %s
            """,
            params,
        )
        return [ReadingRecord.from_row(row) for row in rows]

    @staticmethod
    def count_readings_by_source(
        ctx: SiteScopedContext,
        *,
        from_utc: datetime,
        to_utc: datetime,
    ) -> dict[str, int]:
        """Count readings grouped by provenance source over an explicit UTC range."""
        start = ensure_utc(from_utc, field_name="from_utc")
        end = ensure_utc(to_utc, field_name="to_utc")
        rows = fetch_all_dicts(
            ctx.conn,
            """
            SELECT source, COUNT(*)::int AS cnt
            FROM public.readings
            WHERE site_id = %s
              AND observed_at >= %s
              AND observed_at <= %s
            GROUP BY source
            """,
            (ctx.site_id, start, end),
        )
        counts = {"sensor": 0, "manual": 0, "simulated": 0}
        for row in rows:
            src = str(row["source"])
            if src in counts:
                counts[src] = int(row["cnt"])
        return counts


class SupplyRepository:
    """Typed repository for `supply_events` and `suppliers`."""

    @staticmethod
    def list_supply_events(
        ctx: SiteScopedContext,
        *,
        status: SupplyStatus | None = None,
        from_utc: datetime | None = None,
        to_utc: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[SupplyEventRecord]:
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=200
        )
        conditions: list[str] = ["site_id = %s"]
        params: list[Any] = [ctx.site_id]

        if status is not None:
            if status not in _VALID_SUPPLY_STATUSES:
                raise DomainValidationError("Invalid supply_events status filter.")
            conditions.append("status = %s")
            params.append(status)
        if from_utc is not None:
            conditions.append("expected_at >= %s")
            params.append(ensure_utc(from_utc, field_name="from_utc"))
        if to_utc is not None:
            conditions.append("expected_at <= %s")
            params.append(ensure_utc(to_utc, field_name="to_utc"))

        where_sql = " AND ".join(conditions)
        params.extend([bounded_limit, bounded_offset])
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_SUPPLY_EVENT_COLUMNS}
            FROM public.supply_events
            WHERE {where_sql}
            ORDER BY expected_at ASC, id ASC
            LIMIT %s OFFSET %s
            """,
            params,
        )
        return [SupplyEventRecord.from_row(row) for row in rows]

    @staticmethod
    def create_supply_event(
        ctx: AuthorizedSiteContext,
        *,
        expected_at: datetime,
        expected_liters: Decimal | int | str,
        status: SupplyStatus,
        note: str | None = None,
    ) -> SupplyEventRecord:
        ctx.require_writable_manager()
        exp_utc = ensure_utc(expected_at, field_name="expected_at")
        liters = ensure_decimal(
            expected_liters,
            field_name="expected_liters",
            quant=LITERS_QUANT,
            allow_zero=False,
        )
        if status not in _VALID_SUPPLY_STATUSES:
            raise DomainValidationError("Invalid supply event status.")
        if note is not None and len(note) > 500:
            raise DomainValidationError("Supply event note must not exceed 500 characters.")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.supply_events (
                site_id, expected_at, expected_liters, status, note, created_by, updated_by
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING {_SUPPLY_EVENT_COLUMNS}
            """,
            (ctx.site_id, exp_utc, liters, status, note, ctx.user_id, ctx.user_id),
        )
        assert row is not None
        return SupplyEventRecord.from_row(row)

    @staticmethod
    def update_supply_event(
        ctx: AuthorizedSiteContext,
        *,
        event_id: UUID | str,
        updates: Mapping[str, Any],
    ) -> SupplyEventRecord | None:
        ctx.require_writable_manager()
        target_id = coerce_uuid(event_id, field_name="event_id")
        normalized: dict[str, Any] = {}
        for key, value in updates.items():
            if key == "expected_at":
                normalized[key] = ensure_utc(value, field_name="expected_at")
            elif key == "expected_liters":
                normalized[key] = ensure_decimal(
                    value,
                    field_name="expected_liters",
                    quant=LITERS_QUANT,
                    allow_zero=False,
                )
            elif key == "status":
                if value not in _VALID_SUPPLY_STATUSES:
                    raise DomainValidationError("Invalid supply event status.")
                normalized[key] = value
            elif key == "note":
                if value is not None and (not isinstance(value, str) or len(value) > 500):
                    raise DomainValidationError("note must be None or up to 500 characters.")
                normalized[key] = value
            else:
                normalized[key] = value

        set_clause, values = build_allowlisted_set_clause(
            normalized,
            allowed_columns=_SUPPLY_EVENT_MUTABLE_COLUMNS,
        )
        query = sql.SQL(
            f"UPDATE public.supply_events SET {{set_clause}}, updated_by = %s "
            f"WHERE site_id = %s AND id = %s RETURNING {_SUPPLY_EVENT_COLUMNS}"
        ).format(set_clause=set_clause)
        row = fetch_one_dict(ctx.conn, query, [*values, ctx.user_id, ctx.site_id, target_id])
        return SupplyEventRecord.from_row(row) if row is not None else None

    @staticmethod
    def list_suppliers(
        ctx: AuthorizedSiteContext,
        *,
        active_only: bool = False,
    ) -> list[SupplierRecord]:
        """List site tanker suppliers (manager-only per API_CONTRACT.md §2)."""
        ctx.require_manager()
        active_clause = " AND is_active = true" if active_only else ""
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_SUPPLIER_COLUMNS}
            FROM public.suppliers
            WHERE site_id = %s{active_clause}
            ORDER BY created_at ASC, id ASC
            """,
            (ctx.site_id,),
        )
        return [SupplierRecord.from_row(row) for row in rows]

    @staticmethod
    def get_supplier(
        ctx: AuthorizedSiteContext,
        *,
        supplier_id: UUID | str,
    ) -> SupplierRecord | None:
        ctx.require_manager()
        target_id = coerce_uuid(supplier_id, field_name="supplier_id")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_SUPPLIER_COLUMNS}
            FROM public.suppliers
            WHERE site_id = %s
              AND id = %s
            """,
            (ctx.site_id, target_id),
        )
        return SupplierRecord.from_row(row) if row is not None else None

    @staticmethod
    def create_supplier(
        ctx: AuthorizedSiteContext,
        *,
        name: str,
        price_pkr_per_liter: Decimal | int | str,
        min_liters: Decimal | int | str,
        max_liters: Decimal | int | str,
        lead_hours: Decimal | int | str,
        delivery_fee_pkr: Decimal | int | str = Decimal("0.00"),
        is_fictional: bool = True,
        is_active: bool = True,
    ) -> SupplierRecord:
        ctx.require_writable_manager()
        cleaned_name = name.strip() if isinstance(name, str) else ""
        if not (1 <= len(cleaned_name) <= 120):
            raise DomainValidationError("Supplier name must be between 1 and 120 characters.")
        price = ensure_decimal(
            price_pkr_per_liter,
            field_name="price_pkr_per_liter",
            quant=RATE_QUANT,
            allow_zero=False,
        )
        min_l = ensure_decimal(
            min_liters, field_name="min_liters", quant=LITERS_QUANT, allow_zero=False
        )
        max_l = ensure_decimal(
            max_liters, field_name="max_liters", quant=LITERS_QUANT, allow_zero=False
        )
        if max_l < min_l:
            raise DomainValidationError("max_liters must be greater than or equal to min_liters.")
        lead = ensure_decimal(lead_hours, field_name="lead_hours", quant=HOURS_QUANT)
        fee = ensure_decimal(delivery_fee_pkr, field_name="delivery_fee_pkr", quant=PKR_QUANT)

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.suppliers (
                site_id, name, price_pkr_per_liter, min_liters, max_liters,
                lead_hours, delivery_fee_pkr, is_fictional, is_active
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING {_SUPPLIER_COLUMNS}
            """,
            (
                ctx.site_id,
                cleaned_name,
                price,
                min_l,
                max_l,
                lead,
                fee,
                bool(is_fictional),
                bool(is_active),
            ),
        )
        assert row is not None
        return SupplierRecord.from_row(row)
