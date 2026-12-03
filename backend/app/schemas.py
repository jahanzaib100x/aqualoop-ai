"""Pydantic v2 API request and response schemas conforming to docs/API_CONTRACT.md.

Numeric & Time Hygiene:
- All water volumes, rates, and PKR financial values use `Decimal` internally and
  serialize on the JSON wire format as finite JSON numbers (`JsonDecimal`), never
  quoted numeric strings and never `NaN` or `Infinity`.
- All timestamps serialize as UTC ISO8601 (`YYYY-MM-DDTHH:MM:SSZ`).
- Missing, invalid, or disconnected readings serialize as `null`, never `0`.
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    PlainValidator,
    WithJsonSchema,
    field_validator,
)

from app.db.context import DeviceKind, MemberRole, SiteMode
from app.db.models import (
    AgentActionStatus,
    AgentProvider,
    AgentRunStatus,
    AgentTrigger,
    ArrivalFeasibility,
    CommandAction,
    CommandStatus,
    IncidentSeverity,
    IncidentStatus,
    IncidentType,
    ProcurementStatus,
    PumpReportedStatus,
    PumpRole,
    ReadingSource,
    RecoveryRunStatus,
    SupplyStatus,
    TankKind,
    TankSensorHealth,
    format_utc_iso,
)
from app.domain.forecasting import ForecastConfidence, ForecastMethod
from app.domain.planning import PlanStatus

SimulationEventType = Literal[
    "consume",
    "refill",
    "leak",
    "clear_fault",
    "supply_delay",
    "sensor_disconnect",
    "pump_complete",
    "pump_fail",
]


def _validate_finite_decimal(value: Any) -> Decimal:
    if isinstance(value, bool):
        raise ValueError("Boolean is not a valid decimal number.")
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Invalid decimal number.") from exc
    if not dec.is_finite():
        raise ValueError("Decimal number must be finite (NaN and Infinity are forbidden).")
    return dec


def _serialize_finite_decimal(value: Decimal) -> float:
    if not value.is_finite():
        raise ValueError("Cannot serialize non-finite Decimal to JSON.")
    return float(value)


JsonDecimal = Annotated[
    Decimal,
    PlainValidator(_validate_finite_decimal),
    PlainSerializer(_serialize_finite_decimal, return_type=float, when_used="json"),
    WithJsonSchema({"type": "number"}),
]


def _validate_aware_utc(value: Any) -> datetime:
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        dt = datetime.fromisoformat(cleaned)
    elif isinstance(value, datetime):
        dt = value
    else:
        raise ValueError("Expected ISO8601 UTC datetime.")
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError("Timestamp must include timezone information (UTC).")
    return dt.astimezone(timezone.utc)


def _serialize_utc(value: datetime) -> str:
    return format_utc_iso(value)


UtcTimestamp = Annotated[
    datetime,
    PlainValidator(_validate_aware_utc),
    PlainSerializer(_serialize_utc, return_type=str, when_used="json"),
    WithJsonSchema({"type": "string", "format": "date-time"}),
]


class StrictRequestModel(BaseModel):
    """Base model for request bodies that forbids unknown/immutable extra fields."""

    model_config = ConfigDict(extra="forbid")


# ---------------------------------------------------------------------------
# Error Envelope (documented for OpenAPI clarity)
# ---------------------------------------------------------------------------


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class ErrorEnvelope(BaseModel):
    error: ErrorBody


# ---------------------------------------------------------------------------
# A. Sites & Memberships
# ---------------------------------------------------------------------------


class UserSiteSummaryOut(BaseModel):
    id: UUID
    name: str
    mode: SiteMode
    role: MemberRole
    reserve_liters: JsonDecimal
    demo_scale_label: str
    timezone: str
    created_at: UtcTimestamp


class SitesListResponse(BaseModel):
    sites: list[UserSiteSummaryOut]


class SiteSettingsOut(BaseModel):
    id: UUID
    name: str
    mode: SiteMode
    reserve_liters: JsonDecimal
    forecast_horizon_hours: JsonDecimal
    forecast_lookback_hours: JsonDecimal
    forecast_min_coverage_minutes: int
    refill_noise_epsilon_liters: JsonDecimal
    fallback_demand_liters_per_hour: JsonDecimal | None
    stale_threshold_seconds: int
    nonpotable_reuse_approved: bool
    nonpotable_demand_share: JsonDecimal
    approved_nonpotable_daily_cap_liters: JsonDecimal
    demo_scale_label: str
    timezone: str
    created_at: UtcTimestamp
    updated_at: UtcTimestamp


class SiteSettingsPatchRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    reserve_liters: JsonDecimal | None = Field(default=None, ge=Decimal("0"))
    forecast_horizon_hours: JsonDecimal | None = Field(
        default=None, gt=Decimal("0"), le=Decimal("168")
    )
    forecast_lookback_hours: JsonDecimal | None = Field(
        default=None, gt=Decimal("0"), le=Decimal("168")
    )
    forecast_min_coverage_minutes: int | None = Field(default=None, ge=5, le=1440)
    refill_noise_epsilon_liters: JsonDecimal | None = Field(default=None, ge=Decimal("0"))
    fallback_demand_liters_per_hour: JsonDecimal | None = Field(default=None, gt=Decimal("0"))
    stale_threshold_seconds: int | None = Field(default=None, ge=10, le=86400)
    nonpotable_reuse_approved: bool | None = None
    nonpotable_demand_share: JsonDecimal | None = Field(
        default=None, ge=Decimal("0"), le=Decimal("1")
    )
    approved_nonpotable_daily_cap_liters: JsonDecimal | None = Field(
        default=None, ge=Decimal("0")
    )
    demo_scale_label: str | None = Field(default=None, min_length=1, max_length=64)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)


class MembershipOut(BaseModel):
    id: UUID
    user_id: UUID
    role: MemberRole
    created_at: UtcTimestamp


class MembershipsListResponse(BaseModel):
    memberships: list[MembershipOut]


class MembershipCreateRequest(StrictRequestModel):
    user_id: UUID
    role: MemberRole


class MembershipUpdateRequest(StrictRequestModel):
    role: MemberRole


class DeletedResponse(BaseModel):
    deleted: Literal[True] = True


# ---------------------------------------------------------------------------
# B. Tanks, Devices, Device-Tanks & Pumps
# ---------------------------------------------------------------------------


class TankOut(BaseModel):
    id: UUID
    name: str
    kind: TankKind
    capacity_liters: JsonDecimal
    is_calibrated: bool
    calibration_metadata: dict[str, Any]
    sensor_health: TankSensorHealth
    sensor_health_observed_at: UtcTimestamp | None
    sensor_fault_reason: str | None
    created_at: UtcTimestamp


class TanksListResponse(BaseModel):
    tanks: list[TankOut]


class TankCreateRequest(StrictRequestModel):
    name: str = Field(..., min_length=1, max_length=80)
    kind: TankKind
    capacity_liters: JsonDecimal = Field(..., gt=Decimal("0"))
    is_calibrated: bool = False
    calibration_metadata: dict[str, Any] = Field(default_factory=dict)


class TankPatchRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    capacity_liters: JsonDecimal | None = Field(default=None, gt=Decimal("0"))
    is_calibrated: bool | None = None
    calibration_metadata: dict[str, Any] | None = None


class DeviceOut(BaseModel):
    id: UUID
    name: str
    device_kind: DeviceKind
    status: Literal["active", "revoked"]
    firmware_version: str | None
    last_seen_at: UtcTimestamp | None
    last_boot_id: int
    last_sequence: int
    safety_flags: dict[str, Any]
    last_faults: list[Any]
    assigned_tank_ids: list[UUID]


class DevicesListResponse(BaseModel):
    devices: list[DeviceOut]


class DeviceCreateRequest(StrictRequestModel):
    name: str = Field(..., min_length=1, max_length=80)
    device_kind: DeviceKind
    firmware_version: str | None = Field(default=None, max_length=64)


class DeviceCreateResponse(BaseModel):
    device: DeviceOut
    device_secret: str


class DeviceSecretRotateResponse(BaseModel):
    device_id: UUID
    device_secret: str
    rotated_at: UtcTimestamp


class DeviceRevokeResponse(BaseModel):
    device_id: UUID
    status: Literal["revoked"]


class DeviceTankAssignRequest(StrictRequestModel):
    sensor_channel: str | None = Field(default=None, min_length=1, max_length=40)


class DeviceTankAssignmentOut(BaseModel):
    device_id: UUID
    tank_id: UUID
    sensor_channel: str | None


class UnassignedResponse(BaseModel):
    unassigned: Literal[True] = True


class PumpResidentOut(BaseModel):
    """Sanitized pump projection returned to residents (omits commissioning/internal fields)."""

    id: UUID
    name: str
    pump_role: PumpRole
    source_tank_id: UUID | None
    destination_tank_id: UUID | None
    status: PumpReportedStatus
    locked: bool
    lock_reason: str | None
    autonomous_allowed: bool
    last_status_observed_at: UtcTimestamp | None


class PumpManagerOut(PumpResidentOut):
    """Full pump operational projection returned to managers."""

    device_id: UUID
    max_runtime_seconds: int
    required_safety_sensors: list[str]
    safety_sensors_verified: bool
    commissioned_at: UtcTimestamp | None
    commissioned_by: UUID | None
    fault_flags: list[Any]
    stop_barrier_seq: int
    created_at: UtcTimestamp


class PumpsListResponse(BaseModel):
    pumps: list[PumpManagerOut | PumpResidentOut]


class PumpCreateRequest(StrictRequestModel):
    name: str = Field(..., min_length=1, max_length=80)
    device_id: UUID
    pump_role: PumpRole
    source_tank_id: UUID | None = None
    destination_tank_id: UUID | None = None
    max_runtime_seconds: int = Field(default=30, ge=1, le=600)
    required_safety_sensors: list[str] = Field(default_factory=lambda: ["leak_probe"])


class PumpPatchRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    device_id: UUID | None = None
    pump_role: PumpRole | None = None
    source_tank_id: UUID | None = None
    destination_tank_id: UUID | None = None
    max_runtime_seconds: int | None = Field(default=None, ge=1, le=600)
    required_safety_sensors: list[str] | None = None


# ---------------------------------------------------------------------------
# C. Water State & Manual Readings
# ---------------------------------------------------------------------------


class TankStateOut(BaseModel):
    id: UUID
    name: str
    kind: TankKind
    capacity_liters: JsonDecimal
    current_liters: JsonDecimal | None
    source: ReadingSource | None
    observed_at: UtcTimestamp | None
    stale: bool
    sensor_health: TankSensorHealth
    sensor_fault_reason: str | None
    last_valid_liters: JsonDecimal | None
    last_valid_observed_at: UtcTimestamp | None
    is_calibrated: bool


class PumpStateOut(BaseModel):
    id: UUID
    name: str
    pump_role: PumpRole
    source_tank_id: UUID | None
    destination_tank_id: UUID | None
    status: PumpReportedStatus
    locked: bool
    lock_reason: str | None
    autonomous_allowed: bool
    last_status_observed_at: UtcTimestamp | None


class SiteStateResponse(BaseModel):
    site_id: UUID
    name: str
    mode: SiteMode
    demo_scale_label: str
    utc_now: UtcTimestamp
    reserve_liters: JsonDecimal
    nonpotable_reuse_approved: bool
    incidents_open: int
    tanks: list[TankStateOut]
    pumps: list[PumpStateOut]
    devices: list[DeviceOut] | None = None


class ManualReadingCreateRequest(StrictRequestModel):
    tank_id: UUID
    current_liters: JsonDecimal = Field(..., ge=Decimal("0"))
    observed_at: UtcTimestamp | None = None


class ReadingOut(BaseModel):
    id: UUID
    site_id: UUID
    tank_id: UUID
    liters: JsonDecimal
    source: ReadingSource
    observed_at: UtcTimestamp


class ForecastResponse(BaseModel):
    """Deterministic demand forecast & time-phased water plan (API_CONTRACT.md §4.3)."""

    plan_status: PlanStatus
    demand_liters_per_hour: JsonDecimal | None
    potable_demand_liters_per_hour: JsonDecimal | None
    eligible_nonpotable_demand_liters_per_hour: JsonDecimal | None
    available_liters: JsonDecimal | None
    reserve_liters: JsonDecimal
    confirmed_inflow_liters: JsonDecimal
    unconfirmed_scheduled_inflow_liters: JsonDecimal
    approved_nonpotable_substitution_liters: JsonDecimal | None
    horizon_hours: JsonDecimal
    hours_to_reserve: JsonDecimal | None
    horizon_shortfall_liters: JsonDecimal | None
    peak_time_phased_shortfall_liters: JsonDecimal | None
    shortfall_liters: JsonDecimal | None
    minimum_projected_fresh_liters: JsonDecimal | None
    first_reserve_breach_at: UtcTimestamp | None
    confidence: ForecastConfidence
    method: ForecastMethod
    stale_data_warning: bool
    calculated_at: UtcTimestamp


# ---------------------------------------------------------------------------
# D. Supply Events & Suppliers
# ---------------------------------------------------------------------------


class SupplyEventOut(BaseModel):
    id: UUID
    site_id: UUID
    expected_at: UtcTimestamp
    expected_liters: JsonDecimal
    status: SupplyStatus
    note: str | None
    created_at: UtcTimestamp
    updated_at: UtcTimestamp


class SupplyEventsListResponse(BaseModel):
    supply_events: list[SupplyEventOut]


class SupplyEventCreateRequest(StrictRequestModel):
    expected_at: UtcTimestamp
    expected_liters: JsonDecimal = Field(..., gt=Decimal("0"))
    status: SupplyStatus
    note: str | None = Field(default=None, max_length=500)


class SupplyEventPatchRequest(StrictRequestModel):
    expected_at: UtcTimestamp | None = None
    expected_liters: JsonDecimal | None = Field(default=None, gt=Decimal("0"))
    status: SupplyStatus | None = None
    note: str | None = Field(default=None, max_length=500)


class SupplierOut(BaseModel):
    id: UUID
    site_id: UUID
    name: str
    price_pkr_per_liter: JsonDecimal
    min_liters: JsonDecimal
    max_liters: JsonDecimal
    lead_hours: JsonDecimal
    delivery_fee_pkr: JsonDecimal
    is_fictional: bool
    is_active: bool
    created_at: UtcTimestamp


class SupplierComparisonOut(BaseModel):
    supplier_id: UUID
    name: str
    is_fictional: bool
    order_liters: JsonDecimal
    estimated_cost_pkr: JsonDecimal
    lead_hours: JsonDecimal
    capacity_feasible: bool
    arrival_feasibility: ArrivalFeasibility
    ranking_reason: str


class SuppliersListResponse(BaseModel):
    suppliers: list[SupplierOut]
    comparison: list[SupplierComparisonOut] | None = None


class SupplierCreateRequest(StrictRequestModel):
    name: str = Field(..., min_length=1, max_length=120)
    price_pkr_per_liter: JsonDecimal = Field(..., gt=Decimal("0"))
    min_liters: JsonDecimal = Field(..., gt=Decimal("0"))
    max_liters: JsonDecimal = Field(..., gt=Decimal("0"))
    lead_hours: JsonDecimal = Field(..., ge=Decimal("0"))
    delivery_fee_pkr: JsonDecimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    is_fictional: Literal[True] = True


# ---------------------------------------------------------------------------
# E. Incidents, Agent Runs, Procurements, Commands, Recovery Runs & Reports
# ---------------------------------------------------------------------------


class IncidentResidentOut(BaseModel):
    id: UUID
    type: IncidentType
    severity: IncidentSeverity
    status: IncidentStatus
    resolved_at: UtcTimestamp | None
    created_at: UtcTimestamp


class IncidentManagerOut(IncidentResidentOut):
    details: dict[str, Any]
    run_id: UUID | None
    resolved_by: UUID | None
    resolution_note: str | None


class IncidentsListResponse(BaseModel):
    incidents: list[IncidentManagerOut | IncidentResidentOut]


class IncidentResolveRequest(StrictRequestModel):
    note: str = Field(..., min_length=1, max_length=1000)

    @field_validator("note")
    @classmethod
    def _non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Resolution note must not be blank.")
        return cleaned


class AgentRunOut(BaseModel):
    id: UUID
    site_id: UUID
    trigger: AgentTrigger
    status: AgentRunStatus
    idempotency_key: str
    triggered_by: UUID | None
    model_name: str | None
    provider: AgentProvider | None
    tool_calls_count: int
    summary: str | None
    error_code: str | None
    error_message: str | None
    started_at: UtcTimestamp | None
    completed_at: UtcTimestamp | None
    created_at: UtcTimestamp


class AgentActionOut(BaseModel):
    id: UUID
    run_id: UUID
    sequence_no: int
    tool: str
    args: dict[str, Any]
    result: dict[str, Any]
    status: AgentActionStatus
    duration_ms: int | None
    created_at: UtcTimestamp


class AgentRunsListResponse(BaseModel):
    runs: list[AgentRunOut]


class AgentRunDetailResponse(BaseModel):
    run: AgentRunOut
    actions: list[AgentActionOut]


class AgentRunCreateRequest(StrictRequestModel):
    """Trigger payload for POST /api/v1/sites/{site_id}/agent-runs (API_CONTRACT.md §4.6)."""

    trigger: AgentTrigger
    idempotency_key: str = Field(..., min_length=1, max_length=128)

    @field_validator("idempotency_key")
    @classmethod
    def _non_blank_key(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("idempotency_key must not be blank.")
        return cleaned


class AgentRunExecutionResponse(AgentRunDetailResponse):
    """Bounded execution result returned by POST /api/v1/sites/{site_id}/agent-runs."""

    idempotent_replay: bool = False


class ProcurementOut(BaseModel):
    id: UUID
    site_id: UUID
    supplier_id: UUID
    supplier_name: str | None
    supplier_is_fictional: bool | None
    run_id: UUID | None
    liters: JsonDecimal
    estimated_cost_pkr: JsonDecimal
    shortfall_snapshot_liters: JsonDecimal
    shortage_fingerprint: str
    arrival_feasibility: ArrivalFeasibility
    status: ProcurementStatus
    supersedes_id: UUID | None
    rationale: str | None
    approved_by: UUID | None
    approved_at: UtcTimestamp | None
    decision_note: str | None
    created_at: UtcTimestamp


class ProcurementsListResponse(BaseModel):
    procurements: list[ProcurementOut]


class ProcurementDecisionRequest(StrictRequestModel):
    decision: Literal["approve", "reject"]
    note: str | None = Field(default=None, max_length=500)


class PumpCommandOut(BaseModel):
    id: UUID
    pump_id: UUID
    action: CommandAction
    duration_seconds: int | None
    expires_at: UtcTimestamp
    status: CommandStatus
    stop_barrier_seq: int
    dispatch_attempts: int
    last_dispatched_at: UtcTimestamp | None
    ack_reason: str | None
    acked_at: UtcTimestamp | None
    issued_by: UUID | None
    run_id: UUID | None
    created_at: UtcTimestamp
    idempotent_replay: bool = False


class PumpCommandsListResponse(BaseModel):
    commands: list[PumpCommandOut]


class PumpCommandCreateRequest(StrictRequestModel):
    pump_id: UUID
    action: CommandAction
    duration_seconds: int | None = Field(default=None, ge=1, le=600)
    idempotency_key: str = Field(..., min_length=1, max_length=128)


class RecoveryRunOut(BaseModel):
    id: UUID
    command_id: UUID
    source_tank_id: UUID
    destination_tank_id: UUID
    source_before_liters: JsonDecimal | None
    source_after_liters: JsonDecimal | None
    destination_before_liters: JsonDecimal | None
    destination_after_liters: JsonDecimal | None
    verified_liters: JsonDecimal | None
    physical_completed_at: UtcTimestamp | None
    verify_after_utc: UtcTimestamp | None
    status: RecoveryRunStatus
    verification_note: str | None
    verified_at: UtcTimestamp | None
    created_at: UtcTimestamp


class RecoveryRunsListResponse(BaseModel):
    recovery_runs: list[RecoveryRunOut]


class DataProvenanceOut(BaseModel):
    sensor_readings: int
    manual_readings: int
    simulated_readings: int


class SiteReportResponse(BaseModel):
    site_id: UUID
    mode: SiteMode
    demo_scale_label: str
    period_start: UtcTimestamp
    period_end: UtcTimestamp
    fresh_consumption_liters: JsonDecimal | None
    verified_recovered_liters: JsonDecimal
    unverified_recovery_attempts: int
    open_incidents: int
    resolved_incidents: int
    procurements_approved_count: int
    procurements_approved_liters: JsonDecimal
    procurements_estimated_pkr: JsonDecimal
    data_provenance: DataProvenanceOut


# ---------------------------------------------------------------------------
# F. Device Protocol Schemas (ESP32 / Virtual)
# ---------------------------------------------------------------------------


class TelemetryTankReadingIn(StrictRequestModel):
    id: UUID
    current_liters: JsonDecimal | None = Field(default=None, ge=Decimal("0"))


class TelemetryPumpStatusIn(StrictRequestModel):
    id: UUID
    status: PumpReportedStatus
    locked: bool = False
    lock_reason: str | None = Field(default=None, max_length=200)
    fault_flags: list[str] = Field(default_factory=list)


class DeviceTelemetryRequest(StrictRequestModel):
    event_id: str = Field(..., min_length=1, max_length=128)
    boot_id: int = Field(..., ge=0)
    boot_session_id: str = Field(..., min_length=1, max_length=64)
    sequence: int = Field(..., ge=0)
    observed_at: UtcTimestamp
    firmware_version: str | None = Field(default=None, max_length=64)
    physical_reset_cleared: bool = False
    tanks: list[TelemetryTankReadingIn] = Field(default_factory=list)
    leak_detected: bool = False
    source_low: bool = False
    destination_full: bool = False
    pumps: list[TelemetryPumpStatusIn] = Field(default_factory=list)
    faults: list[str] = Field(default_factory=list)


class DeviceTelemetryResponse(BaseModel):
    accepted: Literal[True] = True
    deduplicated: bool
    state_updated: bool
    server_utc: UtcTimestamp


class DeviceNextCommandOut(BaseModel):
    id: UUID
    pump_id: UUID
    action: CommandAction
    duration_seconds: int | None
    expires_at: UtcTimestamp
    ttl_seconds: int
    stop_barrier_seq: int
    created_at: UtcTimestamp
    dispatch_attempt: int


class DeviceCommandPollResponse(BaseModel):
    command: DeviceNextCommandOut | None
    server_utc: UtcTimestamp


class DeviceCommandAckRequest(StrictRequestModel):
    status: Literal["accepted", "rejected", "completed", "failed"]
    reason: str | None = Field(default=None, max_length=500)


class DeviceCommandAckResponse(BaseModel):
    command_id: UUID
    status: CommandStatus
    deduplicated: bool


# ---------------------------------------------------------------------------
# G. Simulation Events
# ---------------------------------------------------------------------------


class SimulationEventRequest(StrictRequestModel):
    type: SimulationEventType
    tank_id: UUID | None = None
    pump_id: UUID | None = None
    command_id: UUID | None = None
    liters: JsonDecimal | None = Field(default=None, gt=Decimal("0"))
    details: dict[str, Any] = Field(default_factory=dict)


class SimulationEventResponse(BaseModel):
    accepted: Literal[True] = True
    mode: Literal["simulation"] = "simulation"
    type: SimulationEventType
    site_id: UUID
    server_utc: UtcTimestamp
    summary: dict[str, Any] = Field(default_factory=dict)
