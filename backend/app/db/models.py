"""Typed database record models and Decimal/UTC/pagination validation helpers.

Preserves AquaLoop data hygiene invariants:
- Water volumes, rates, and PKR financial values use `decimal.Decimal` internally
  (rejecting binary `float`, `NaN`, and `Infinity`).
- Timestamps are strictly timezone-aware UTC `datetime` objects (rejecting naive).
- Identifiers are `uuid.UUID`.
- Explicit site modes (`real` | `simulation`) and reading sources (`sensor` | `manual` | `simulated`).
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Literal, Mapping
from uuid import UUID

from app.db.context import DeviceKind, MemberRole, SiteMode
from app.errors import DomainValidationError

TankKind = Literal["fresh", "grey", "recovered"]
TankSensorHealth = Literal["ok", "invalid", "disconnected", "unknown"]
ReadingSource = Literal["sensor", "manual", "simulated"]
DeviceStatus = Literal["active", "revoked"]
PumpRole = Literal["bench_test", "transfer", "recovery"]
PumpReportedStatus = Literal["off", "on", "unknown"]
SupplyStatus = Literal["scheduled", "confirmed", "delayed", "arrived", "cancelled"]
ArrivalFeasibility = Literal["feasible", "too_late", "unknown"]
ProcurementStatus = Literal["draft", "approved", "rejected", "superseded"]
IncidentType = Literal[
    "leak",
    "low_reserve",
    "supply_delay",
    "sensor_stale",
    "sensor_fault",
    "pump_fault",
    "recovery_unverified",
    "unauthorized_command",
    "agent_failure",
]
IncidentSeverity = Literal["info", "warning", "critical"]
IncidentStatus = Literal["open", "resolved"]
CommandAction = Literal["start", "stop"]
CommandStatus = Literal[
    "pending",
    "dispatched",
    "accepted",
    "rejected",
    "completed",
    "failed",
    "expired",
    "cancelled",
]
AgentTrigger = Literal[
    "low_reserve",
    "supply_delay",
    "leak",
    "recovery_opportunity",
    "verify_recovery",
    "manual_review",
    "scheduled_check",
]
AgentRunStatus = Literal["queued", "running", "completed", "failed", "timed_out", "debounced"]
AgentActionStatus = Literal["succeeded", "failed", "denied"]
AgentProvider = Literal["gemini_developer_api", "vertex_ai"]
RecoveryRunStatus = Literal["pending_verification", "verified", "partial", "unverified", "failed"]

LITERS_QUANT = Decimal("0.01")
PKR_QUANT = Decimal("0.01")
RATE_QUANT = Decimal("0.0001")
EPSILON_QUANT = Decimal("0.001")
SHARE_QUANT = Decimal("0.001")
HOURS_QUANT = Decimal("0.01")


def ensure_utc(value: datetime, *, field_name: str = "timestamp") -> datetime:
    """Require a timezone-aware datetime and normalize it to UTC."""
    if not isinstance(value, datetime):
        raise DomainValidationError(f"{field_name} must be a datetime.")
    if value.tzinfo is None or value.utcoffset() is None:
        raise DomainValidationError(f"{field_name} must be timezone-aware (UTC).")
    return value.astimezone(timezone.utc)


def ensure_optional_utc(value: datetime | None, *, field_name: str = "timestamp") -> datetime | None:
    if value is None:
        return None
    return ensure_utc(value, field_name=field_name)


def format_utc_iso(value: datetime) -> str:
    """Format a UTC datetime as contract ISO8601 (`YYYY-MM-DDTHH:MM:SSZ`)."""
    return ensure_utc(value).strftime("%Y-%m-%dT%H:%M:%SZ")


def ensure_decimal(
    value: Decimal | int | str,
    *,
    field_name: str = "value",
    quant: Decimal | None = None,
    allow_negative: bool = False,
    allow_zero: bool = True,
) -> Decimal:
    """Validate finite Decimal values (rejecting binary float, NaN, and Infinity)."""
    if isinstance(value, bool) or isinstance(value, float):
        raise DomainValidationError(
            f"{field_name} must be provided as Decimal, int, or numeric string (not float/bool)."
        )
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as exc:
        raise DomainValidationError(f"{field_name} is not a valid decimal number.") from exc

    if not dec.is_finite():
        raise DomainValidationError(f"{field_name} must be a finite decimal number.")
    if not allow_negative and dec < 0:
        raise DomainValidationError(f"{field_name} must not be negative.")
    if not allow_zero and dec == 0:
        raise DomainValidationError(f"{field_name} must be greater than zero.")

    if quant is not None:
        dec = dec.quantize(quant, rounding=ROUND_HALF_UP)
    return dec


def ensure_optional_decimal(
    value: Decimal | int | str | None,
    *,
    field_name: str = "value",
    quant: Decimal | None = None,
    allow_negative: bool = False,
    allow_zero: bool = True,
) -> Decimal | None:
    if value is None:
        return None
    return ensure_decimal(
        value,
        field_name=field_name,
        quant=quant,
        allow_negative=allow_negative,
        allow_zero=allow_zero,
    )


def normalize_pagination(
    *,
    limit: int = 20,
    offset: int = 0,
    max_limit: int = 100,
) -> tuple[int, int]:
    """Validate and bound pagination parameters for deterministic queries."""
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > max_limit:
        raise DomainValidationError(f"limit must be an integer between 1 and {max_limit}.")
    if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
        raise DomainValidationError("offset must be a non-negative integer.")
    return limit, offset


def compute_payload_hash(payload: Mapping[str, Any]) -> str:
    """Compute canonical 64-char SHA-256 hex hash for idempotent request payloads."""

    def _default(obj: Any) -> Any:
        if isinstance(obj, UUID):
            return str(obj)
        if isinstance(obj, Decimal):
            if not obj.is_finite():
                raise DomainValidationError("Non-finite Decimal cannot be hashed.")
            return format(obj.normalize(), "f")
        if isinstance(obj, datetime):
            return ensure_utc(obj).isoformat()
        raise TypeError(f"Unsupported type for payload hashing: {type(obj).__name__}")

    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=_default)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _row_decimal(value: Any, *, field_name: str) -> Decimal:
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise DomainValidationError(f"{field_name} is not finite.")
        return value
    return ensure_decimal(value, field_name=field_name, allow_negative=True)


def _row_optional_decimal(value: Any, *, field_name: str) -> Decimal | None:
    if value is None:
        return None
    return _row_decimal(value, field_name=field_name)


def _row_uuid(value: Any) -> UUID:
    return value if isinstance(value, UUID) else UUID(str(value))


def _row_optional_uuid(value: Any) -> UUID | None:
    if value is None:
        return None
    return _row_uuid(value)


def _row_utc(value: Any, *, field_name: str) -> datetime:
    return ensure_utc(value, field_name=field_name)


def _row_optional_utc(value: Any, *, field_name: str) -> datetime | None:
    if value is None:
        return None
    return ensure_utc(value, field_name=field_name)


# ---------------------------------------------------------------------------
# Typed immutable database record models (matching migrations 0001..0003)
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class SiteRecord:
    id: UUID
    name: str
    mode: SiteMode
    reserve_liters: Decimal
    forecast_horizon_hours: Decimal
    forecast_lookback_hours: Decimal
    forecast_min_coverage_minutes: int
    refill_noise_epsilon_liters: Decimal
    fallback_demand_liters_per_hour: Decimal | None
    stale_threshold_seconds: int
    nonpotable_reuse_approved: bool
    nonpotable_demand_share: Decimal
    approved_nonpotable_daily_cap_liters: Decimal
    demo_scale_label: str
    timezone: str
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> SiteRecord:
        return cls(
            id=_row_uuid(row["id"]),
            name=str(row["name"]),
            mode=row["mode"],
            reserve_liters=_row_decimal(row["reserve_liters"], field_name="reserve_liters"),
            forecast_horizon_hours=_row_decimal(
                row["forecast_horizon_hours"], field_name="forecast_horizon_hours"
            ),
            forecast_lookback_hours=_row_decimal(
                row["forecast_lookback_hours"], field_name="forecast_lookback_hours"
            ),
            forecast_min_coverage_minutes=int(row["forecast_min_coverage_minutes"]),
            refill_noise_epsilon_liters=_row_decimal(
                row["refill_noise_epsilon_liters"], field_name="refill_noise_epsilon_liters"
            ),
            fallback_demand_liters_per_hour=_row_optional_decimal(
                row["fallback_demand_liters_per_hour"],
                field_name="fallback_demand_liters_per_hour",
            ),
            stale_threshold_seconds=int(row["stale_threshold_seconds"]),
            nonpotable_reuse_approved=bool(row["nonpotable_reuse_approved"]),
            nonpotable_demand_share=_row_decimal(
                row["nonpotable_demand_share"], field_name="nonpotable_demand_share"
            ),
            approved_nonpotable_daily_cap_liters=_row_decimal(
                row["approved_nonpotable_daily_cap_liters"],
                field_name="approved_nonpotable_daily_cap_liters",
            ),
            demo_scale_label=str(row["demo_scale_label"]),
            timezone=str(row["timezone"]),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            updated_at=_row_utc(row["updated_at"], field_name="updated_at"),
        )


@dataclass(frozen=True, slots=True)
class UserSiteSummaryRecord:
    """Projection for GET /api/v1/sites discovery."""

    id: UUID
    name: str
    mode: SiteMode
    role: MemberRole
    reserve_liters: Decimal
    demo_scale_label: str
    timezone: str
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> UserSiteSummaryRecord:
        return cls(
            id=_row_uuid(row["id"]),
            name=str(row["name"]),
            mode=row["mode"],
            role=row["role"],
            reserve_liters=_row_decimal(row["reserve_liters"], field_name="reserve_liters"),
            demo_scale_label=str(row["demo_scale_label"]),
            timezone=str(row["timezone"]),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class MembershipRecord:
    id: UUID
    site_id: UUID
    user_id: UUID
    role: MemberRole
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> MembershipRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            user_id=_row_uuid(row["user_id"]),
            role=row["role"],
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class TankRecord:
    id: UUID
    site_id: UUID
    name: str
    kind: TankKind
    capacity_liters: Decimal
    is_calibrated: bool
    calibration_metadata: dict[str, Any]
    sensor_health: TankSensorHealth
    sensor_health_observed_at: datetime | None
    sensor_fault_reason: str | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> TankRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            name=str(row["name"]),
            kind=row["kind"],
            capacity_liters=_row_decimal(row["capacity_liters"], field_name="capacity_liters"),
            is_calibrated=bool(row["is_calibrated"]),
            calibration_metadata=dict(row["calibration_metadata"] or {}),
            sensor_health=row["sensor_health"],
            sensor_health_observed_at=_row_optional_utc(
                row["sensor_health_observed_at"], field_name="sensor_health_observed_at"
            ),
            sensor_fault_reason=row["sensor_fault_reason"],
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            updated_at=_row_utc(row["updated_at"], field_name="updated_at"),
        )


@dataclass(frozen=True, slots=True)
class DeviceAuthRecord:
    """Internal pre-auth record containing `secret_hash`; never returned to API clients."""

    id: UUID
    site_id: UUID
    device_kind: DeviceKind
    secret_hash: str
    status: DeviceStatus

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> DeviceAuthRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            device_kind=row["device_kind"],
            secret_hash=str(row["secret_hash"]),
            status=row["status"],
        )


@dataclass(frozen=True, slots=True)
class DeviceRecord:
    """Operational device projection; intentionally excludes `secret_hash`."""

    id: UUID
    site_id: UUID
    name: str
    device_kind: DeviceKind
    status: DeviceStatus
    firmware_version: str | None
    last_boot_id: int
    last_boot_session_id: str | None
    last_sequence: int
    last_state_observed_at: datetime | None
    last_seen_at: datetime | None
    safety_flags: dict[str, Any]
    last_faults: list[Any]
    created_at: datetime
    updated_at: datetime
    assigned_tank_ids: tuple[UUID, ...] = ()

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> DeviceRecord:
        raw_tanks = row.get("assigned_tank_ids") or ()
        assigned = tuple(_row_uuid(t) for t in raw_tanks if t is not None)
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            name=str(row["name"]),
            device_kind=row["device_kind"],
            status=row["status"],
            firmware_version=row["firmware_version"],
            last_boot_id=int(row["last_boot_id"]),
            last_boot_session_id=row["last_boot_session_id"],
            last_sequence=int(row["last_sequence"]),
            last_state_observed_at=_row_optional_utc(
                row["last_state_observed_at"], field_name="last_state_observed_at"
            ),
            last_seen_at=_row_optional_utc(row["last_seen_at"], field_name="last_seen_at"),
            safety_flags=dict(row["safety_flags"] or {}),
            last_faults=list(row["last_faults"] or []),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            updated_at=_row_utc(row["updated_at"], field_name="updated_at"),
            assigned_tank_ids=assigned,
        )


@dataclass(frozen=True, slots=True)
class DeviceTankAssignmentRecord:
    site_id: UUID
    device_id: UUID
    tank_id: UUID
    sensor_channel: str | None
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> DeviceTankAssignmentRecord:
        return cls(
            site_id=_row_uuid(row["site_id"]),
            device_id=_row_uuid(row["device_id"]),
            tank_id=_row_uuid(row["tank_id"]),
            sensor_channel=row["sensor_channel"],
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class PumpRecord:
    id: UUID
    site_id: UUID
    device_id: UUID
    name: str
    pump_role: PumpRole
    source_tank_id: UUID | None
    destination_tank_id: UUID | None
    max_runtime_seconds: int
    required_safety_sensors: list[str]
    safety_sensors_verified: bool
    autonomous_allowed: bool
    commissioned_at: datetime | None
    commissioned_by: UUID | None
    commissioning_evidence: dict[str, Any] | None
    reported_status: PumpReportedStatus
    locked: bool
    lock_reason: str | None
    fault_flags: list[Any]
    stop_barrier_seq: int
    last_status_observed_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> PumpRecord:
        ev = row["commissioning_evidence"]
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            device_id=_row_uuid(row["device_id"]),
            name=str(row["name"]),
            pump_role=row["pump_role"],
            source_tank_id=_row_optional_uuid(row["source_tank_id"]),
            destination_tank_id=_row_optional_uuid(row["destination_tank_id"]),
            max_runtime_seconds=int(row["max_runtime_seconds"]),
            required_safety_sensors=list(row["required_safety_sensors"] or []),
            safety_sensors_verified=bool(row["safety_sensors_verified"]),
            autonomous_allowed=bool(row["autonomous_allowed"]),
            commissioned_at=_row_optional_utc(
                row["commissioned_at"], field_name="commissioned_at"
            ),
            commissioned_by=_row_optional_uuid(row["commissioned_by"]),
            commissioning_evidence=dict(ev) if ev is not None else None,
            reported_status=row["reported_status"],
            locked=bool(row["locked"]),
            lock_reason=row["lock_reason"],
            fault_flags=list(row["fault_flags"] or []),
            stop_barrier_seq=int(row["stop_barrier_seq"]),
            last_status_observed_at=_row_optional_utc(
                row["last_status_observed_at"], field_name="last_status_observed_at"
            ),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            updated_at=_row_utc(row["updated_at"], field_name="updated_at"),
        )


@dataclass(frozen=True, slots=True)
class DeviceEventRecord:
    id: UUID
    site_id: UUID
    device_id: UUID
    event_id: str
    boot_id: int
    boot_session_id: str
    sequence: int
    payload: dict[str, Any]
    observed_at: datetime
    received_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> DeviceEventRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            device_id=_row_uuid(row["device_id"]),
            event_id=str(row["event_id"]),
            boot_id=int(row["boot_id"]),
            boot_session_id=str(row["boot_session_id"]),
            sequence=int(row["sequence"]),
            payload=dict(row["payload"] or {}),
            observed_at=_row_utc(row["observed_at"], field_name="observed_at"),
            received_at=_row_utc(row["received_at"], field_name="received_at"),
        )


@dataclass(frozen=True, slots=True)
class ReadingRecord:
    id: UUID
    site_id: UUID
    tank_id: UUID
    device_id: UUID | None
    event_id: str | None
    entered_by: UUID | None
    liters: Decimal
    source: ReadingSource
    observed_at: datetime
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> ReadingRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            tank_id=_row_uuid(row["tank_id"]),
            device_id=_row_optional_uuid(row["device_id"]),
            event_id=row["event_id"],
            entered_by=_row_optional_uuid(row["entered_by"]),
            liters=_row_decimal(row["liters"], field_name="liters"),
            source=row["source"],
            observed_at=_row_utc(row["observed_at"], field_name="observed_at"),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class SupplyEventRecord:
    id: UUID
    site_id: UUID
    expected_at: datetime
    expected_liters: Decimal
    status: SupplyStatus
    note: str | None
    created_by: UUID | None
    updated_by: UUID | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> SupplyEventRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            expected_at=_row_utc(row["expected_at"], field_name="expected_at"),
            expected_liters=_row_decimal(row["expected_liters"], field_name="expected_liters"),
            status=row["status"],
            note=row["note"],
            created_by=_row_optional_uuid(row["created_by"]),
            updated_by=_row_optional_uuid(row["updated_by"]),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            updated_at=_row_utc(row["updated_at"], field_name="updated_at"),
        )


@dataclass(frozen=True, slots=True)
class SupplierRecord:
    id: UUID
    site_id: UUID
    name: str
    price_pkr_per_liter: Decimal
    min_liters: Decimal
    max_liters: Decimal
    lead_hours: Decimal
    delivery_fee_pkr: Decimal
    is_fictional: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> SupplierRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            name=str(row["name"]),
            price_pkr_per_liter=_row_decimal(
                row["price_pkr_per_liter"], field_name="price_pkr_per_liter"
            ),
            min_liters=_row_decimal(row["min_liters"], field_name="min_liters"),
            max_liters=_row_decimal(row["max_liters"], field_name="max_liters"),
            lead_hours=_row_decimal(row["lead_hours"], field_name="lead_hours"),
            delivery_fee_pkr=_row_decimal(row["delivery_fee_pkr"], field_name="delivery_fee_pkr"),
            is_fictional=bool(row["is_fictional"]),
            is_active=bool(row["is_active"]),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            updated_at=_row_utc(row["updated_at"], field_name="updated_at"),
        )


@dataclass(frozen=True, slots=True)
class IncidentRecord:
    id: UUID
    site_id: UUID
    type: IncidentType
    severity: IncidentSeverity
    status: IncidentStatus
    details: dict[str, Any]
    run_id: UUID | None
    resolved_by: UUID | None
    resolution_note: str | None
    resolved_at: datetime | None
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> IncidentRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            type=row["type"],
            severity=row["severity"],
            status=row["status"],
            details=dict(row["details"] or {}),
            run_id=_row_optional_uuid(row["run_id"]),
            resolved_by=_row_optional_uuid(row["resolved_by"]),
            resolution_note=row["resolution_note"],
            resolved_at=_row_optional_utc(row["resolved_at"], field_name="resolved_at"),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class AgentRunRecord:
    id: UUID
    site_id: UUID
    trigger: AgentTrigger
    status: AgentRunStatus
    idempotency_key: str
    request_payload_hash: str
    triggered_by: UUID | None
    model_name: str | None
    provider: AgentProvider | None
    tool_calls_count: int
    summary: str | None
    error_code: str | None
    error_message: str | None
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> AgentRunRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            trigger=row["trigger"],
            status=row["status"],
            idempotency_key=str(row["idempotency_key"]),
            request_payload_hash=str(row["request_payload_hash"]),
            triggered_by=_row_optional_uuid(row["triggered_by"]),
            model_name=row["model_name"],
            provider=row["provider"],
            tool_calls_count=int(row["tool_calls_count"]),
            summary=row["summary"],
            error_code=row["error_code"],
            error_message=row["error_message"],
            started_at=_row_optional_utc(row["started_at"], field_name="started_at"),
            completed_at=_row_optional_utc(row["completed_at"], field_name="completed_at"),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class AgentActionRecord:
    id: UUID
    site_id: UUID
    run_id: UUID
    sequence_no: int
    tool: str
    args: dict[str, Any]
    result: dict[str, Any]
    status: AgentActionStatus
    duration_ms: int | None
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> AgentActionRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            run_id=_row_uuid(row["run_id"]),
            sequence_no=int(row["sequence_no"]),
            tool=str(row["tool"]),
            args=dict(row["args"] or {}),
            result=dict(row["result"] or {}),
            status=row["status"],
            duration_ms=int(row["duration_ms"]) if row["duration_ms"] is not None else None,
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class ProcurementRecord:
    id: UUID
    site_id: UUID
    supplier_id: UUID
    run_id: UUID | None
    liters: Decimal
    estimated_cost_pkr: Decimal
    shortfall_snapshot_liters: Decimal
    shortage_fingerprint: str
    arrival_feasibility: ArrivalFeasibility
    status: ProcurementStatus
    supersedes_id: UUID | None
    rationale: str | None
    approved_by: UUID | None
    approved_at: datetime | None
    decision_note: str | None
    idempotency_key: str | None
    request_payload_hash: str | None
    created_at: datetime
    supplier_name: str | None = None
    supplier_is_fictional: bool | None = None

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> ProcurementRecord:
        is_fictional_raw = row.get("supplier_is_fictional")
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            supplier_id=_row_uuid(row["supplier_id"]),
            run_id=_row_optional_uuid(row["run_id"]),
            liters=_row_decimal(row["liters"], field_name="liters"),
            estimated_cost_pkr=_row_decimal(
                row["estimated_cost_pkr"], field_name="estimated_cost_pkr"
            ),
            shortfall_snapshot_liters=_row_decimal(
                row["shortfall_snapshot_liters"], field_name="shortfall_snapshot_liters"
            ),
            shortage_fingerprint=str(row["shortage_fingerprint"]),
            arrival_feasibility=row["arrival_feasibility"],
            status=row["status"],
            supersedes_id=_row_optional_uuid(row["supersedes_id"]),
            rationale=row["rationale"],
            approved_by=_row_optional_uuid(row["approved_by"]),
            approved_at=_row_optional_utc(row["approved_at"], field_name="approved_at"),
            decision_note=row["decision_note"],
            idempotency_key=row["idempotency_key"],
            request_payload_hash=row["request_payload_hash"],
            created_at=_row_utc(row["created_at"], field_name="created_at"),
            supplier_name=row.get("supplier_name"),
            supplier_is_fictional=(
                bool(is_fictional_raw) if is_fictional_raw is not None else None
            ),
        )


@dataclass(frozen=True, slots=True)
class CommandRecord:
    id: UUID
    site_id: UUID
    pump_id: UUID
    action: CommandAction
    duration_seconds: int | None
    expires_at: datetime
    status: CommandStatus
    stop_barrier_seq: int
    idempotency_key: str
    request_payload_hash: str
    run_id: UUID | None
    issued_by: UUID | None
    dispatch_attempts: int
    last_dispatched_at: datetime | None
    dispatch_lease_expires_at: datetime | None
    ack_reason: str | None
    acked_at: datetime | None
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> CommandRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            pump_id=_row_uuid(row["pump_id"]),
            action=row["action"],
            duration_seconds=(
                int(row["duration_seconds"]) if row["duration_seconds"] is not None else None
            ),
            expires_at=_row_utc(row["expires_at"], field_name="expires_at"),
            status=row["status"],
            stop_barrier_seq=int(row["stop_barrier_seq"]),
            idempotency_key=str(row["idempotency_key"]),
            request_payload_hash=str(row["request_payload_hash"]),
            run_id=_row_optional_uuid(row["run_id"]),
            issued_by=_row_optional_uuid(row["issued_by"]),
            dispatch_attempts=int(row["dispatch_attempts"]),
            last_dispatched_at=_row_optional_utc(
                row["last_dispatched_at"], field_name="last_dispatched_at"
            ),
            dispatch_lease_expires_at=_row_optional_utc(
                row["dispatch_lease_expires_at"], field_name="dispatch_lease_expires_at"
            ),
            ack_reason=row["ack_reason"],
            acked_at=_row_optional_utc(row["acked_at"], field_name="acked_at"),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )


@dataclass(frozen=True, slots=True)
class RecoveryRunRecord:
    id: UUID
    site_id: UUID
    command_id: UUID
    source_tank_id: UUID
    destination_tank_id: UUID
    source_before_liters: Decimal | None
    source_after_liters: Decimal | None
    destination_before_liters: Decimal | None
    destination_after_liters: Decimal | None
    verified_liters: Decimal | None
    physical_completed_at: datetime | None
    verify_after_utc: datetime | None
    status: RecoveryRunStatus
    verification_note: str | None
    verified_at: datetime | None
    created_at: datetime

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> RecoveryRunRecord:
        return cls(
            id=_row_uuid(row["id"]),
            site_id=_row_uuid(row["site_id"]),
            command_id=_row_uuid(row["command_id"]),
            source_tank_id=_row_uuid(row["source_tank_id"]),
            destination_tank_id=_row_uuid(row["destination_tank_id"]),
            source_before_liters=_row_optional_decimal(
                row["source_before_liters"], field_name="source_before_liters"
            ),
            source_after_liters=_row_optional_decimal(
                row["source_after_liters"], field_name="source_after_liters"
            ),
            destination_before_liters=_row_optional_decimal(
                row["destination_before_liters"], field_name="destination_before_liters"
            ),
            destination_after_liters=_row_optional_decimal(
                row["destination_after_liters"], field_name="destination_after_liters"
            ),
            verified_liters=_row_optional_decimal(
                row["verified_liters"], field_name="verified_liters"
            ),
            physical_completed_at=_row_optional_utc(
                row["physical_completed_at"], field_name="physical_completed_at"
            ),
            verify_after_utc=_row_optional_utc(
                row["verify_after_utc"], field_name="verify_after_utc"
            ),
            status=row["status"],
            verification_note=row["verification_note"],
            verified_at=_row_optional_utc(row["verified_at"], field_name="verified_at"),
            created_at=_row_utc(row["created_at"], field_name="created_at"),
        )
