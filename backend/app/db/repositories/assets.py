"""Repositories for tanks, device-tank assignments, devices, and pumps."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Mapping, Sequence
from uuid import UUID

from psycopg import sql
from psycopg.types.json import Jsonb

from app.db.context import (
    AuthorizedSiteContext,
    DeviceKind,
    DeviceLookupContext,
    DeviceSiteContext,
    SiteScopedContext,
    coerce_uuid,
)
from app.db.models import (
    LITERS_QUANT,
    DeviceAuthRecord,
    DeviceRecord,
    DeviceTankAssignmentRecord,
    PumpRecord,
    PumpReportedStatus,
    PumpRole,
    TankKind,
    TankRecord,
    TankSensorHealth,
    ensure_decimal,
    ensure_utc,
)
from app.db.repositories.base import (
    build_allowlisted_set_clause,
    execute_rowcount,
    fetch_all_dicts,
    fetch_one_dict,
)
from app.errors import DomainValidationError

_TANK_COLUMNS = """
    id, site_id, name, kind, capacity_liters, is_calibrated,
    calibration_metadata, sensor_health, sensor_health_observed_at,
    sensor_fault_reason, created_at, updated_at
"""

_TANK_MUTABLE_COLUMNS: frozenset[str] = frozenset(
    {"name", "capacity_liters", "is_calibrated", "calibration_metadata"}
)
_TANK_REJECTED_COLUMNS: dict[str, str] = {
    "kind": "Tank kind is immutable and cannot be changed.",
    "site_id": "Tank site assignment cannot be changed.",
}

_VALID_TANK_KINDS: frozenset[str] = frozenset({"fresh", "grey", "recovered"})
_VALID_SENSOR_HEALTH: frozenset[str] = frozenset({"ok", "invalid", "disconnected", "unknown"})
_VALID_DEVICE_KINDS: frozenset[str] = frozenset({"esp32", "virtual"})
_VALID_PUMP_ROLES: frozenset[str] = frozenset({"bench_test", "transfer", "recovery"})
_VALID_PUMP_REPORTED_STATUS: frozenset[str] = frozenset({"off", "on", "unknown"})

_DEVICE_SAFE_COLUMNS = """
    d.id, d.site_id, d.name, d.device_kind, d.status, d.firmware_version,
    d.last_boot_id, d.last_boot_session_id, d.last_sequence,
    d.last_state_observed_at, d.last_seen_at, d.safety_flags, d.last_faults,
    d.created_at, d.updated_at
"""

_PUMP_COLUMNS = """
    id, site_id, device_id, name, pump_role, source_tank_id, destination_tank_id,
    max_runtime_seconds, required_safety_sensors, safety_sensors_verified,
    autonomous_allowed, commissioned_at, commissioned_by, commissioning_evidence,
    reported_status, locked, lock_reason, fault_flags, stop_barrier_seq,
    last_status_observed_at, created_at, updated_at
"""

_PUMP_MUTABLE_COLUMNS: frozenset[str] = frozenset(
    {
        "name",
        "device_id",
        "pump_role",
        "source_tank_id",
        "destination_tank_id",
        "max_runtime_seconds",
        "required_safety_sensors",
    }
)
_PUMP_REJECTED_COLUMNS: dict[str, str] = {
    "autonomous_allowed": "autonomous_allowed cannot be set via runtime API; use admin commissioning CLI.",
    "safety_sensors_verified": "safety_sensors_verified cannot be set via runtime API; use admin commissioning CLI.",
    "commissioned_at": "Commissioning metadata cannot be set via runtime API.",
    "commissioned_by": "Commissioning metadata cannot be set via runtime API.",
    "commissioning_evidence": "Commissioning metadata cannot be set via runtime API.",
    "site_id": "Pump site assignment cannot be changed.",
}


class TankRepository:
    """Typed repository for `tanks` and `device_tanks`."""

    @staticmethod
    def list_tanks(ctx: SiteScopedContext) -> list[TankRecord]:
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_TANK_COLUMNS}
            FROM public.tanks
            WHERE site_id = %s
            ORDER BY created_at ASC, id ASC
            """,
            (ctx.site_id,),
        )
        return [TankRecord.from_row(row) for row in rows]

    @staticmethod
    def get_tank(
        ctx: SiteScopedContext,
        *,
        tank_id: UUID | str,
        for_update: bool = False,
    ) -> TankRecord | None:
        target_id = coerce_uuid(tank_id, field_name="tank_id")
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_TANK_COLUMNS}
            FROM public.tanks
            WHERE site_id = %s
              AND id = %s{lock_clause}
            """,
            (ctx.site_id, target_id),
        )
        return TankRecord.from_row(row) if row is not None else None

    @staticmethod
    def create_tank(
        ctx: AuthorizedSiteContext,
        *,
        name: str,
        kind: TankKind,
        capacity_liters: Decimal | int | str,
        is_calibrated: bool = False,
        calibration_metadata: Mapping[str, Any] | None = None,
    ) -> TankRecord:
        ctx.require_writable_manager()
        cleaned_name = name.strip() if isinstance(name, str) else ""
        if not (1 <= len(cleaned_name) <= 80):
            raise DomainValidationError("Tank name must be between 1 and 80 characters.")
        if kind not in _VALID_TANK_KINDS:
            raise DomainValidationError("Tank kind must be 'fresh', 'grey', or 'recovered'.")
        cap = ensure_decimal(
            capacity_liters,
            field_name="capacity_liters",
            quant=LITERS_QUANT,
            allow_zero=False,
        )
        meta = dict(calibration_metadata) if calibration_metadata is not None else {}
        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.tanks (
                site_id, name, kind, capacity_liters, is_calibrated, calibration_metadata
            )
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING {_TANK_COLUMNS}
            """,
            (ctx.site_id, cleaned_name, kind, cap, bool(is_calibrated), Jsonb(meta)),
        )
        assert row is not None
        return TankRecord.from_row(row)

    @staticmethod
    def update_tank(
        ctx: AuthorizedSiteContext,
        *,
        tank_id: UUID | str,
        updates: Mapping[str, Any],
    ) -> TankRecord | None:
        ctx.require_writable_manager()
        target_id = coerce_uuid(tank_id, field_name="tank_id")
        normalized: dict[str, Any] = {}
        for key, value in updates.items():
            if key == "name":
                if not isinstance(value, str) or not (1 <= len(value.strip()) <= 80):
                    raise DomainValidationError("Tank name must be between 1 and 80 characters.")
                normalized[key] = value.strip()
            elif key == "capacity_liters":
                normalized[key] = ensure_decimal(
                    value,
                    field_name="capacity_liters",
                    quant=LITERS_QUANT,
                    allow_zero=False,
                )
            elif key == "is_calibrated":
                if not isinstance(value, bool):
                    raise DomainValidationError("is_calibrated must be a boolean.")
                normalized[key] = value
            elif key == "calibration_metadata":
                if not isinstance(value, Mapping):
                    raise DomainValidationError("calibration_metadata must be a JSON object.")
                normalized[key] = Jsonb(dict(value))
            else:
                normalized[key] = value

        set_clause, values = build_allowlisted_set_clause(
            normalized,
            allowed_columns=_TANK_MUTABLE_COLUMNS,
            rejected_columns=_TANK_REJECTED_COLUMNS,
        )
        query = sql.SQL(
            f"UPDATE public.tanks SET {{set_clause}} WHERE site_id = %s AND id = %s RETURNING {_TANK_COLUMNS}"
        ).format(set_clause=set_clause)
        row = fetch_one_dict(ctx.conn, query, [*values, ctx.site_id, target_id])
        return TankRecord.from_row(row) if row is not None else None

    @staticmethod
    def update_tank_sensor_health(
        ctx: SiteScopedContext,
        *,
        tank_id: UUID | str,
        sensor_health: TankSensorHealth,
        observed_at: datetime,
        sensor_fault_reason: str | None = None,
    ) -> TankRecord | None:
        """Update tank sensor health monotonically by UTC observation timestamp."""
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_writable_manager()
        else:
            ctx.require_writable()
        target_id = coerce_uuid(tank_id, field_name="tank_id")
        if sensor_health not in _VALID_SENSOR_HEALTH:
            raise DomainValidationError("Invalid sensor_health status.")
        obs_utc = ensure_utc(observed_at, field_name="observed_at")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.tanks
            SET sensor_health = %s,
                sensor_health_observed_at = %s,
                sensor_fault_reason = %s
            WHERE site_id = %s
              AND id = %s
              AND (
                  sensor_health_observed_at IS NULL
                  OR sensor_health_observed_at <= %s
              )
            RETURNING {_TANK_COLUMNS}
            """,
            (
                sensor_health,
                obs_utc,
                sensor_fault_reason,
                ctx.site_id,
                target_id,
                obs_utc,
            ),
        )
        return TankRecord.from_row(row) if row is not None else None

    @staticmethod
    def assign_device_tank(
        ctx: AuthorizedSiteContext,
        *,
        device_id: UUID | str,
        tank_id: UUID | str,
        sensor_channel: str | None = None,
    ) -> DeviceTankAssignmentRecord:
        ctx.require_writable_manager()
        dev_id = coerce_uuid(device_id, field_name="device_id")
        tnk_id = coerce_uuid(tank_id, field_name="tank_id")
        cleaned_channel: str | None = None
        if sensor_channel is not None:
            cleaned_channel = sensor_channel.strip()
            if not (1 <= len(cleaned_channel) <= 40):
                raise DomainValidationError(
                    "sensor_channel must be between 1 and 40 characters when provided."
                )
        row = fetch_one_dict(
            ctx.conn,
            """
            INSERT INTO public.device_tanks (site_id, device_id, tank_id, sensor_channel)
            VALUES (%s, %s, %s, %s)
            RETURNING site_id, device_id, tank_id, sensor_channel, created_at
            """,
            (ctx.site_id, dev_id, tnk_id, cleaned_channel),
        )
        assert row is not None
        return DeviceTankAssignmentRecord.from_row(row)

    @staticmethod
    def unassign_device_tank(
        ctx: AuthorizedSiteContext,
        *,
        device_id: UUID | str,
        tank_id: UUID | str,
    ) -> bool:
        ctx.require_writable_manager()
        dev_id = coerce_uuid(device_id, field_name="device_id")
        tnk_id = coerce_uuid(tank_id, field_name="tank_id")
        deleted = execute_rowcount(
            ctx.conn,
            """
            DELETE FROM public.device_tanks
            WHERE site_id = %s
              AND device_id = %s
              AND tank_id = %s
            """,
            (ctx.site_id, dev_id, tnk_id),
        )
        return deleted > 0

    @staticmethod
    def list_device_tank_assignments(
        ctx: SiteScopedContext,
        *,
        device_id: UUID | str | None = None,
    ) -> list[DeviceTankAssignmentRecord]:
        if device_id is not None:
            dev_id = coerce_uuid(device_id, field_name="device_id")
            rows = fetch_all_dicts(
                ctx.conn,
                """
                SELECT site_id, device_id, tank_id, sensor_channel, created_at
                FROM public.device_tanks
                WHERE site_id = %s
                  AND device_id = %s
                ORDER BY device_id ASC, tank_id ASC
                """,
                (ctx.site_id, dev_id),
            )
        else:
            rows = fetch_all_dicts(
                ctx.conn,
                """
                SELECT site_id, device_id, tank_id, sensor_channel, created_at
                FROM public.device_tanks
                WHERE site_id = %s
                ORDER BY device_id ASC, tank_id ASC
                """,
                (ctx.site_id,),
            )
        return [DeviceTankAssignmentRecord.from_row(row) for row in rows]


class DeviceRepository:
    """Typed repository for `devices` (never leaks `secret_hash` outside auth lookup)."""

    @staticmethod
    def get_device_for_auth(ctx: DeviceLookupContext) -> DeviceAuthRecord | None:
        """Single-device pre-authentication lookup scoped strictly to `ctx.device_id`."""
        row = fetch_one_dict(
            ctx.conn,
            """
            SELECT id, site_id, device_kind, secret_hash, status
            FROM public.devices
            WHERE id = %s
            """,
            (ctx.device_id,),
        )
        return DeviceAuthRecord.from_row(row) if row is not None else None

    @staticmethod
    def list_devices(ctx: AuthorizedSiteContext) -> list[DeviceRecord]:
        """List site devices with assigned tank IDs (manager-only; omits `secret_hash`)."""
        ctx.require_manager()
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_DEVICE_SAFE_COLUMNS},
                   COALESCE(
                       array_agg(dt.tank_id ORDER BY dt.tank_id)
                           FILTER (WHERE dt.tank_id IS NOT NULL),
                       ARRAY[]::uuid[]
                   ) AS assigned_tank_ids
            FROM public.devices AS d
            LEFT JOIN public.device_tanks AS dt
              ON dt.site_id = d.site_id
             AND dt.device_id = d.id
            WHERE d.site_id = %s
            GROUP BY d.id
            ORDER BY d.created_at ASC, d.id ASC
            """,
            (ctx.site_id,),
        )
        return [DeviceRecord.from_row(row) for row in rows]

    @staticmethod
    def get_device(
        ctx: SiteScopedContext,
        *,
        device_id: UUID | str,
        for_update: bool = False,
    ) -> DeviceRecord | None:
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_manager()
        target_id = coerce_uuid(device_id, field_name="device_id")
        lock_clause = " FOR UPDATE OF d" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_DEVICE_SAFE_COLUMNS}
            FROM public.devices AS d
            WHERE d.site_id = %s
              AND d.id = %s{lock_clause}
            """,
            (ctx.site_id, target_id),
        )
        if row is None:
            return None
        tank_rows = fetch_all_dicts(
            ctx.conn,
            """
            SELECT tank_id
            FROM public.device_tanks
            WHERE site_id = %s
              AND device_id = %s
            ORDER BY tank_id ASC
            """,
            (ctx.site_id, target_id),
        )
        row["assigned_tank_ids"] = [r["tank_id"] for r in tank_rows]
        return DeviceRecord.from_row(row)

    @staticmethod
    def create_device(
        ctx: AuthorizedSiteContext,
        *,
        name: str,
        device_kind: DeviceKind,
        secret_hash: str,
        firmware_version: str | None = None,
    ) -> DeviceRecord:
        """Register a device enforcing strict real<->esp32 and simulation<->virtual isolation."""
        ctx.require_writable_manager()
        cleaned_name = name.strip() if isinstance(name, str) else ""
        if not (1 <= len(cleaned_name) <= 80):
            raise DomainValidationError("Device name must be between 1 and 80 characters.")
        if device_kind not in _VALID_DEVICE_KINDS:
            raise DomainValidationError("device_kind must be 'esp32' or 'virtual'.")
        if (ctx.site_mode == "real" and device_kind != "esp32") or (
            ctx.site_mode == "simulation" and device_kind != "virtual"
        ):
            raise DomainValidationError(
                f"Device kind {device_kind!r} is incompatible with {ctx.site_mode!r} site mode."
            )
        if not isinstance(secret_hash, str) or len(secret_hash) != 64:
            raise DomainValidationError("secret_hash must be a 64-character hex digest.")

        row = fetch_one_dict(
            ctx.conn,
            """
            INSERT INTO public.devices (site_id, name, device_kind, secret_hash, firmware_version)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING id, site_id, name, device_kind, status, firmware_version,
                      last_boot_id, last_boot_session_id, last_sequence,
                      last_state_observed_at, last_seen_at, safety_flags,
                      last_faults, created_at, updated_at
            """,
            (ctx.site_id, cleaned_name, device_kind, secret_hash, firmware_version),
        )
        assert row is not None
        row["assigned_tank_ids"] = []
        return DeviceRecord.from_row(row)

    @staticmethod
    def rotate_device_secret(
        ctx: AuthorizedSiteContext,
        *,
        device_id: UUID | str,
        secret_hash: str,
    ) -> DeviceRecord | None:
        ctx.require_writable_manager()
        target_id = coerce_uuid(device_id, field_name="device_id")
        if not isinstance(secret_hash, str) or len(secret_hash) != 64:
            raise DomainValidationError("secret_hash must be a 64-character hex digest.")
        row = fetch_one_dict(
            ctx.conn,
            """
            UPDATE public.devices
            SET secret_hash = %s
            WHERE site_id = %s
              AND id = %s
            RETURNING id, site_id, name, device_kind, status, firmware_version,
                      last_boot_id, last_boot_session_id, last_sequence,
                      last_state_observed_at, last_seen_at, safety_flags,
                      last_faults, created_at, updated_at
            """,
            (secret_hash, ctx.site_id, target_id),
        )
        return DeviceRecord.from_row(row) if row is not None else None

    @staticmethod
    def revoke_device(
        ctx: AuthorizedSiteContext,
        *,
        device_id: UUID | str,
    ) -> DeviceRecord | None:
        """Revoke a device (DB trigger automatically invalidates linked commissioned pumps)."""
        ctx.require_writable_manager()
        target_id = coerce_uuid(device_id, field_name="device_id")
        row = fetch_one_dict(
            ctx.conn,
            """
            UPDATE public.devices
            SET status = 'revoked'
            WHERE site_id = %s
              AND id = %s
            RETURNING id, site_id, name, device_kind, status, firmware_version,
                      last_boot_id, last_boot_session_id, last_sequence,
                      last_state_observed_at, last_seen_at, safety_flags,
                      last_faults, created_at, updated_at
            """,
            (ctx.site_id, target_id),
        )
        return DeviceRecord.from_row(row) if row is not None else None

    @staticmethod
    def update_device_telemetry_state(
        ctx: DeviceSiteContext,
        *,
        observed_at: datetime,
        boot_id: int,
        boot_session_id: str,
        sequence: int,
        firmware_version: str | None,
        safety_flags: Mapping[str, Any],
        last_faults: Sequence[Any],
    ) -> bool:
        """Update device projected telemetry state only if `(observed_at, boot_id, sequence)` is newer."""
        ctx.require_writable()
        obs_utc = ensure_utc(observed_at, field_name="observed_at")
        if boot_id < 0 or sequence < 0:
            raise DomainValidationError("boot_id and sequence must be non-negative integers.")

        # Always refresh last_seen_at monotonically when an authenticated packet arrives.
        execute_rowcount(
            ctx.conn,
            """
            UPDATE public.devices
            SET last_seen_at = GREATEST(COALESCE(last_seen_at, %s), %s)
            WHERE site_id = %s
              AND id = %s
            """,
            (obs_utc, obs_utc, ctx.site_id, ctx.device_id),
        )

        updated = execute_rowcount(
            ctx.conn,
            """
            UPDATE public.devices
            SET firmware_version = COALESCE(%s, firmware_version),
                last_boot_id = %s,
                last_boot_session_id = %s,
                last_sequence = %s,
                last_state_observed_at = %s,
                safety_flags = %s,
                last_faults = %s
            WHERE site_id = %s
              AND id = %s
              AND (
                  last_state_observed_at IS NULL
                  OR (%s, %s, %s) > (last_state_observed_at, last_boot_id, last_sequence)
              )
            """,
            (
                firmware_version,
                boot_id,
                boot_session_id,
                sequence,
                obs_utc,
                Jsonb(dict(safety_flags)),
                Jsonb(list(last_faults)),
                ctx.site_id,
                ctx.device_id,
                obs_utc,
                boot_id,
                sequence,
            ),
        )
        return updated > 0


class PumpRepository:
    """Typed repository for `pumps`."""

    @staticmethod
    def list_pumps(ctx: SiteScopedContext) -> list[PumpRecord]:
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_PUMP_COLUMNS}
            FROM public.pumps
            WHERE site_id = %s
            ORDER BY created_at ASC, id ASC
            """,
            (ctx.site_id,),
        )
        return [PumpRecord.from_row(row) for row in rows]

    @staticmethod
    def list_pumps_for_device(ctx: DeviceSiteContext) -> list[PumpRecord]:
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_PUMP_COLUMNS}
            FROM public.pumps
            WHERE site_id = %s
              AND device_id = %s
            ORDER BY created_at ASC, id ASC
            """,
            (ctx.site_id, ctx.device_id),
        )
        return [PumpRecord.from_row(row) for row in rows]

    @staticmethod
    def get_pump(
        ctx: SiteScopedContext,
        *,
        pump_id: UUID | str,
        for_update: bool = False,
    ) -> PumpRecord | None:
        target_id = coerce_uuid(pump_id, field_name="pump_id")
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_PUMP_COLUMNS}
            FROM public.pumps
            WHERE site_id = %s
              AND id = %s{lock_clause}
            """,
            (ctx.site_id, target_id),
        )
        return PumpRecord.from_row(row) if row is not None else None

    @staticmethod
    def create_pump(
        ctx: AuthorizedSiteContext,
        *,
        device_id: UUID | str,
        name: str,
        pump_role: PumpRole,
        source_tank_id: UUID | str | None = None,
        destination_tank_id: UUID | str | None = None,
        max_runtime_seconds: int = 30,
        required_safety_sensors: Sequence[str] | None = None,
    ) -> PumpRecord:
        """Create a pump (always uncommissioned and disarmed per safety contract)."""
        ctx.require_writable_manager()
        dev_id = coerce_uuid(device_id, field_name="device_id")
        src_id = (
            coerce_uuid(source_tank_id, field_name="source_tank_id")
            if source_tank_id is not None
            else None
        )
        dst_id = (
            coerce_uuid(destination_tank_id, field_name="destination_tank_id")
            if destination_tank_id is not None
            else None
        )
        if src_id is None and dst_id is None:
            raise DomainValidationError(
                "At least one of source_tank_id or destination_tank_id must be specified."
            )
        if src_id is not None and src_id == dst_id:
            raise DomainValidationError("source_tank_id and destination_tank_id must be distinct.")
        cleaned_name = name.strip() if isinstance(name, str) else ""
        if not (1 <= len(cleaned_name) <= 80):
            raise DomainValidationError("Pump name must be between 1 and 80 characters.")
        if pump_role not in _VALID_PUMP_ROLES:
            raise DomainValidationError("Invalid pump_role.")
        if (
            isinstance(max_runtime_seconds, bool)
            or not isinstance(max_runtime_seconds, int)
            or not (1 <= max_runtime_seconds <= 600)
        ):
            raise DomainValidationError("max_runtime_seconds must be between 1 and 600.")

        sensors = (
            list(required_safety_sensors)
            if required_safety_sensors is not None
            else ["leak_probe"]
        )
        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.pumps (
                site_id, device_id, name, pump_role, source_tank_id,
                destination_tank_id, max_runtime_seconds, required_safety_sensors,
                safety_sensors_verified, autonomous_allowed
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, false, false)
            RETURNING {_PUMP_COLUMNS}
            """,
            (
                ctx.site_id,
                dev_id,
                cleaned_name,
                pump_role,
                src_id,
                dst_id,
                max_runtime_seconds,
                Jsonb(sensors),
            ),
        )
        assert row is not None
        return PumpRecord.from_row(row)

    @staticmethod
    def update_pump(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
        updates: Mapping[str, Any],
    ) -> PumpRecord | None:
        """Update non-commissioning pump settings (triggers auto-disarm on topology changes)."""
        ctx.require_writable_manager()
        target_id = coerce_uuid(pump_id, field_name="pump_id")
        normalized: dict[str, Any] = {}
        for key, value in updates.items():
            if key == "name":
                if not isinstance(value, str) or not (1 <= len(value.strip()) <= 80):
                    raise DomainValidationError("Pump name must be between 1 and 80 characters.")
                normalized[key] = value.strip()
            elif key == "device_id":
                normalized[key] = coerce_uuid(value, field_name="device_id")
            elif key == "pump_role":
                if value not in _VALID_PUMP_ROLES:
                    raise DomainValidationError("Invalid pump_role.")
                normalized[key] = value
            elif key in ("source_tank_id", "destination_tank_id"):
                normalized[key] = coerce_uuid(value, field_name=key) if value is not None else None
            elif key == "max_runtime_seconds":
                if isinstance(value, bool) or not isinstance(value, int) or not (1 <= value <= 600):
                    raise DomainValidationError("max_runtime_seconds must be between 1 and 600.")
                normalized[key] = value
            elif key == "required_safety_sensors":
                if not isinstance(value, Sequence) or isinstance(value, (str, bytes)):
                    raise DomainValidationError("required_safety_sensors must be a list.")
                normalized[key] = Jsonb(list(value))
            else:
                normalized[key] = value

        set_clause, values = build_allowlisted_set_clause(
            normalized,
            allowed_columns=_PUMP_MUTABLE_COLUMNS,
            rejected_columns=_PUMP_REJECTED_COLUMNS,
        )
        query = sql.SQL(
            f"UPDATE public.pumps SET {{set_clause}} WHERE site_id = %s AND id = %s RETURNING {_PUMP_COLUMNS}"
        ).format(set_clause=set_clause)
        row = fetch_one_dict(ctx.conn, query, [*values, ctx.site_id, target_id])
        return PumpRecord.from_row(row) if row is not None else None

    @staticmethod
    def disarm_pump(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
    ) -> PumpRecord | None:
        """Immediately disarm autonomous pump operation (re-arming requires admin CLI)."""
        ctx.require_writable_manager()
        target_id = coerce_uuid(pump_id, field_name="pump_id")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.pumps
            SET autonomous_allowed = false
            WHERE site_id = %s
              AND id = %s
            RETURNING {_PUMP_COLUMNS}
            """,
            (ctx.site_id, target_id),
        )
        return PumpRecord.from_row(row) if row is not None else None

    @staticmethod
    def update_pump_reported_state(
        ctx: DeviceSiteContext,
        *,
        pump_id: UUID | str,
        reported_status: PumpReportedStatus,
        locked: bool,
        lock_reason: str | None,
        fault_flags: Sequence[Any],
        observed_at: datetime,
    ) -> bool:
        """Update device-reported pump state monotonically for pumps owned by `ctx.device_id`."""
        ctx.require_writable()
        target_id = coerce_uuid(pump_id, field_name="pump_id")
        if reported_status not in _VALID_PUMP_REPORTED_STATUS:
            raise DomainValidationError("Invalid reported pump status.")
        obs_utc = ensure_utc(observed_at, field_name="observed_at")
        updated = execute_rowcount(
            ctx.conn,
            """
            UPDATE public.pumps
            SET reported_status = %s,
                locked = %s,
                lock_reason = %s,
                fault_flags = %s,
                last_status_observed_at = %s
            WHERE site_id = %s
              AND id = %s
              AND device_id = %s
              AND (
                  last_status_observed_at IS NULL
                  OR last_status_observed_at < %s
              )
            """,
            (
                reported_status,
                bool(locked),
                lock_reason,
                Jsonb(list(fault_flags)),
                obs_utc,
                ctx.site_id,
                target_id,
                ctx.device_id,
                obs_utc,
            ),
        )
        return updated > 0

    @staticmethod
    def update_pump_simulated_state(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
        reported_status: PumpReportedStatus,
        locked: bool | None = None,
        lock_reason: str | None = None,
        clear_fault_flags: bool = False,
        observed_at: datetime,
    ) -> bool:
        """Update simulated pump state strictly on `simulation` sites (never real hardware)."""
        ctx.require_writable_manager()
        ctx.require_simulation_mode()
        target_id = coerce_uuid(pump_id, field_name="pump_id")
        if reported_status not in _VALID_PUMP_REPORTED_STATUS:
            raise DomainValidationError("Invalid reported pump status.")
        obs_utc = ensure_utc(observed_at, field_name="observed_at")

        if locked is None:
            updated = execute_rowcount(
                ctx.conn,
                """
                UPDATE public.pumps
                SET reported_status = %s,
                    last_status_observed_at = %s
                WHERE site_id = %s
                  AND id = %s
                """,
                (reported_status, obs_utc, ctx.site_id, target_id),
            )
            return updated > 0

        if clear_fault_flags:
            updated = execute_rowcount(
                ctx.conn,
                """
                UPDATE public.pumps
                SET reported_status = %s,
                    locked = %s,
                    lock_reason = %s,
                    fault_flags = '[]'::jsonb,
                    last_status_observed_at = %s
                WHERE site_id = %s
                  AND id = %s
                """,
                (reported_status, bool(locked), lock_reason, obs_utc, ctx.site_id, target_id),
            )
            return updated > 0

        updated = execute_rowcount(
            ctx.conn,
            """
            UPDATE public.pumps
            SET reported_status = %s,
                locked = %s,
                lock_reason = %s,
                last_status_observed_at = %s
            WHERE site_id = %s
              AND id = %s
            """,
            (reported_status, bool(locked), lock_reason, obs_utc, ctx.site_id, target_id),
        )
        return updated > 0
