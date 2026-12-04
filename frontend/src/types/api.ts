/**
 * Auto-generated TypeScript API Contract DTOs from docs/openapi.v1.json
 * Preserves exact backend snake_case field names, enums, and nullability.
 * Do not manually invent fields or substitute null with 0.
 */

export interface AgentActionOut {
  args: Record<string, unknown>
  created_at: string
  duration_ms: number | null
  id: string
  result: Record<string, unknown>
  run_id: string
  sequence_no: number
  status: "succeeded" | "failed" | "denied"
  tool: string
}

export interface AgentRunCreateRequest {
  idempotency_key: string
  trigger: "low_reserve" | "supply_delay" | "leak" | "recovery_opportunity" | "verify_recovery" | "manual_review" | "scheduled_check"
}

export interface AgentRunDetailResponse {
  actions: (AgentActionOut)[]
  run: AgentRunOut
}

export interface AgentRunExecutionResponse {
  actions: (AgentActionOut)[]
  idempotent_replay?: boolean
  run: AgentRunOut
}

export interface AgentRunOut {
  completed_at: string | null
  created_at: string
  error_code: string | null
  error_message: string | null
  id: string
  idempotency_key: string
  model_name: string | null
  provider: "gemini_developer_api" | "vertex_ai" | null
  site_id: string
  started_at: string | null
  status: "queued" | "running" | "completed" | "failed" | "timed_out" | "debounced"
  summary: string | null
  tool_calls_count: number
  trigger: "low_reserve" | "supply_delay" | "leak" | "recovery_opportunity" | "verify_recovery" | "manual_review" | "scheduled_check"
  triggered_by: string | null
}

export interface AgentRunsListResponse {
  runs: (AgentRunOut)[]
}

export interface DataProvenanceOut {
  manual_readings: number
  sensor_readings: number
  simulated_readings: number
}

export interface DeletedResponse {
  deleted?: boolean
}

export interface DeviceCommandAckRequest {
  reason?: string | null
  status: "accepted" | "rejected" | "completed" | "failed"
}

export interface DeviceCommandAckResponse {
  command_id: string
  deduplicated: boolean
  status: "pending" | "dispatched" | "accepted" | "rejected" | "completed" | "failed" | "expired" | "cancelled"
}

export interface DeviceCommandPollResponse {
  command: DeviceNextCommandOut | null
  server_utc: string
}

export interface DeviceCreateRequest {
  device_kind: "esp32" | "virtual"
  firmware_version?: string | null
  name: string
}

export interface DeviceCreateResponse {
  device: DeviceOut
  device_secret: string
}

export interface DeviceNextCommandOut {
  action: "start" | "stop"
  created_at: string
  dispatch_attempt: number
  duration_seconds: number | null
  expires_at: string
  id: string
  pump_id: string
  stop_barrier_seq: number
  ttl_seconds: number
}

export interface DeviceOut {
  assigned_tank_ids: (string)[]
  device_kind: "esp32" | "virtual"
  firmware_version: string | null
  id: string
  last_boot_id: number
  last_faults: (unknown)[]
  last_seen_at: string | null
  last_sequence: number
  name: string
  safety_flags: Record<string, unknown>
  status: "active" | "revoked"
}

export interface DeviceRevokeResponse {
  device_id: string
  status: string
}

export interface DeviceSecretRotateResponse {
  device_id: string
  device_secret: string
  rotated_at: string
}

export interface DeviceTankAssignRequest {
  sensor_channel?: string | null
}

export interface DeviceTankAssignmentOut {
  device_id: string
  sensor_channel: string | null
  tank_id: string
}

export interface DeviceTelemetryRequest {
  boot_id: number
  boot_session_id: string
  destination_full?: boolean
  event_id: string
  faults?: (string)[]
  firmware_version?: string | null
  leak_detected?: boolean
  observed_at: string
  physical_reset_cleared?: boolean
  pumps?: (TelemetryPumpStatusIn)[]
  sequence: number
  source_low?: boolean
  tanks?: (TelemetryTankReadingIn)[]
}

export interface DeviceTelemetryResponse {
  accepted?: boolean
  deduplicated: boolean
  server_utc: string
  state_updated: boolean
}

export interface DevicesListResponse {
  devices: (DeviceOut)[]
}

export interface ForecastResponse {
  approved_nonpotable_substitution_liters: number | null
  available_liters: number | null
  calculated_at: string
  confidence: "high" | "medium" | "low" | "none"
  confirmed_inflow_liters: number
  demand_liters_per_hour: number | null
  eligible_nonpotable_demand_liters_per_hour: number | null
  first_reserve_breach_at: string | null
  horizon_hours: number
  horizon_shortfall_liters: number | null
  hours_to_reserve: number | null
  method: "measured_consumption" | "manager_fallback" | "unavailable"
  minimum_projected_fresh_liters: number | null
  peak_time_phased_shortfall_liters: number | null
  plan_status: "ready" | "degraded_stale_readings" | "degraded_sensor_fault" | "unknown_missing_fresh_reading" | "unknown_missing_demand"
  potable_demand_liters_per_hour: number | null
  reserve_liters: number
  shortfall_liters: number | null
  stale_data_warning: boolean
  unconfirmed_scheduled_inflow_liters: number
}

export interface HTTPValidationError {
  detail?: (ValidationError)[]
}

export interface HealthResponse {
  db_reachable: boolean
  service: string
  status: string
  utc_now: string
}

export interface IncidentManagerOut {
  created_at: string
  details: Record<string, unknown>
  id: string
  resolution_note: string | null
  resolved_at: string | null
  resolved_by: string | null
  run_id: string | null
  severity: "info" | "warning" | "critical"
  status: "open" | "resolved"
  type: "leak" | "low_reserve" | "supply_delay" | "sensor_stale" | "sensor_fault" | "pump_fault" | "recovery_unverified" | "unauthorized_command" | "agent_failure"
}

export interface IncidentResidentOut {
  created_at: string
  id: string
  resolved_at: string | null
  severity: "info" | "warning" | "critical"
  status: "open" | "resolved"
  type: "leak" | "low_reserve" | "supply_delay" | "sensor_stale" | "sensor_fault" | "pump_fault" | "recovery_unverified" | "unauthorized_command" | "agent_failure"
}

export interface IncidentResolveRequest {
  note: string
}

export interface IncidentsListResponse {
  incidents: (IncidentManagerOut | IncidentResidentOut)[]
}

export interface ManualReadingCreateRequest {
  current_liters: number
  observed_at?: string | null
  tank_id: string
}

export interface MembershipCreateRequest {
  role: "manager" | "resident"
  user_id: string
}

export interface MembershipOut {
  created_at: string
  id: string
  role: "manager" | "resident"
  user_id: string
}

export interface MembershipUpdateRequest {
  role: "manager" | "resident"
}

export interface MembershipsListResponse {
  memberships: (MembershipOut)[]
}

export interface ProcurementDecisionRequest {
  decision: "approve" | "reject"
  note?: string | null
}

export interface ProcurementOut {
  approved_at: string | null
  approved_by: string | null
  arrival_feasibility: "feasible" | "too_late" | "unknown"
  created_at: string
  decision_note: string | null
  estimated_cost_pkr: number
  id: string
  liters: number
  rationale: string | null
  run_id: string | null
  shortage_fingerprint: string
  shortfall_snapshot_liters: number
  site_id: string
  status: "draft" | "approved" | "rejected" | "superseded"
  supersedes_id: string | null
  supplier_id: string
  supplier_is_fictional: boolean | null
  supplier_name: string | null
}

export interface ProcurementsListResponse {
  procurements: (ProcurementOut)[]
}

export interface PumpCommandCreateRequest {
  action: "start" | "stop"
  duration_seconds?: number | null
  idempotency_key: string
  pump_id: string
}

export interface PumpCommandOut {
  ack_reason: string | null
  acked_at: string | null
  action: "start" | "stop"
  created_at: string
  dispatch_attempts: number
  duration_seconds: number | null
  expires_at: string
  id: string
  idempotent_replay?: boolean
  issued_by: string | null
  last_dispatched_at: string | null
  pump_id: string
  run_id: string | null
  status: "pending" | "dispatched" | "accepted" | "rejected" | "completed" | "failed" | "expired" | "cancelled"
  stop_barrier_seq: number
}

export interface PumpCommandsListResponse {
  commands: (PumpCommandOut)[]
}

export interface PumpCreateRequest {
  destination_tank_id?: string | null
  device_id: string
  max_runtime_seconds?: number
  name: string
  pump_role: "bench_test" | "transfer" | "recovery"
  required_safety_sensors?: (string)[]
  source_tank_id?: string | null
}

export interface PumpManagerOut {
  autonomous_allowed: boolean
  commissioned_at: string | null
  commissioned_by: string | null
  created_at: string
  destination_tank_id: string | null
  device_id: string
  fault_flags: (unknown)[]
  id: string
  last_status_observed_at: string | null
  lock_reason: string | null
  locked: boolean
  max_runtime_seconds: number
  name: string
  pump_role: "bench_test" | "transfer" | "recovery"
  required_safety_sensors: (string)[]
  safety_sensors_verified: boolean
  source_tank_id: string | null
  status: "off" | "on" | "unknown"
  stop_barrier_seq: number
}

export interface PumpPatchRequest {
  destination_tank_id?: string | null
  device_id?: string | null
  max_runtime_seconds?: number | null
  name?: string | null
  pump_role?: "bench_test" | "transfer" | "recovery" | null
  required_safety_sensors?: (string)[] | null
  source_tank_id?: string | null
}

export interface PumpResidentOut {
  autonomous_allowed: boolean
  destination_tank_id: string | null
  id: string
  last_status_observed_at: string | null
  lock_reason: string | null
  locked: boolean
  name: string
  pump_role: "bench_test" | "transfer" | "recovery"
  source_tank_id: string | null
  status: "off" | "on" | "unknown"
}

export interface PumpStateOut {
  autonomous_allowed: boolean
  destination_tank_id: string | null
  id: string
  last_status_observed_at: string | null
  lock_reason: string | null
  locked: boolean
  name: string
  pump_role: "bench_test" | "transfer" | "recovery"
  source_tank_id: string | null
  status: "off" | "on" | "unknown"
}

export interface PumpsListResponse {
  pumps: (PumpManagerOut | PumpResidentOut)[]
}

export interface ReadingOut {
  id: string
  liters: number
  observed_at: string
  site_id: string
  source: "sensor" | "manual" | "simulated"
  tank_id: string
}

export interface RecoveryRunOut {
  command_id: string
  created_at: string
  destination_after_liters: number | null
  destination_before_liters: number | null
  destination_tank_id: string
  id: string
  physical_completed_at: string | null
  source_after_liters: number | null
  source_before_liters: number | null
  source_tank_id: string
  status: "pending_verification" | "verified" | "partial" | "unverified" | "failed"
  verification_note: string | null
  verified_at: string | null
  verified_liters: number | null
  verify_after_utc: string | null
}

export interface RecoveryRunsListResponse {
  recovery_runs: (RecoveryRunOut)[]
}

export interface SimulationEventRequest {
  details?: Record<string, unknown>
  liters?: number | null
  pump_id?: string | null
  tank_id?: string | null
  type: "consume" | "refill" | "leak" | "clear_fault" | "supply_delay" | "sensor_disconnect" | "pump_complete" | "pump_fail"
}

export interface SimulationEventResponse {
  accepted?: boolean
  mode?: string
  server_utc: string
  site_id: string
  summary?: Record<string, unknown>
  type: "consume" | "refill" | "leak" | "clear_fault" | "supply_delay" | "sensor_disconnect" | "pump_complete" | "pump_fail"
}

export interface SiteReportResponse {
  data_provenance: DataProvenanceOut
  demo_scale_label: string
  fresh_consumption_liters: number | null
  mode: "real" | "simulation"
  open_incidents: number
  period_end: string
  period_start: string
  procurements_approved_count: number
  procurements_approved_liters: number
  procurements_estimated_pkr: number
  resolved_incidents: number
  site_id: string
  unverified_recovery_attempts: number
  verified_recovered_liters: number
}

export interface SiteSettingsOut {
  approved_nonpotable_daily_cap_liters: number
  created_at: string
  demo_scale_label: string
  fallback_demand_liters_per_hour: number | null
  forecast_horizon_hours: number
  forecast_lookback_hours: number
  forecast_min_coverage_minutes: number
  id: string
  mode: "real" | "simulation"
  name: string
  nonpotable_demand_share: number
  nonpotable_reuse_approved: boolean
  refill_noise_epsilon_liters: number
  reserve_liters: number
  stale_threshold_seconds: number
  timezone: string
  updated_at: string
}

export interface SiteSettingsPatchRequest {
  approved_nonpotable_daily_cap_liters?: number | null
  demo_scale_label?: string | null
  fallback_demand_liters_per_hour?: number | null
  forecast_horizon_hours?: number | null
  forecast_lookback_hours?: number | null
  forecast_min_coverage_minutes?: number | null
  name?: string | null
  nonpotable_demand_share?: number | null
  nonpotable_reuse_approved?: boolean | null
  refill_noise_epsilon_liters?: number | null
  reserve_liters?: number | null
  stale_threshold_seconds?: number | null
  timezone?: string | null
}

export interface SiteStateResponse {
  demo_scale_label: string
  devices?: (DeviceOut)[] | null
  incidents_open: number
  mode: "real" | "simulation"
  name: string
  nonpotable_reuse_approved: boolean
  pumps: (PumpStateOut)[]
  reserve_liters: number
  site_id: string
  tanks: (TankStateOut)[]
  utc_now: string
}

export interface SitesListResponse {
  sites: (UserSiteSummaryOut)[]
}

export interface SupplierComparisonOut {
  arrival_feasibility: "feasible" | "too_late" | "unknown"
  capacity_feasible: boolean
  estimated_cost_pkr: number
  is_fictional: boolean
  lead_hours: number
  name: string
  order_liters: number
  ranking_reason: string
  supplier_id: string
}

export interface SupplierCreateRequest {
  delivery_fee_pkr?: number
  is_fictional?: boolean
  lead_hours: number
  max_liters: number
  min_liters: number
  name: string
  price_pkr_per_liter: number
}

export interface SupplierOut {
  created_at: string
  delivery_fee_pkr: number
  id: string
  is_active: boolean
  is_fictional: boolean
  lead_hours: number
  max_liters: number
  min_liters: number
  name: string
  price_pkr_per_liter: number
  site_id: string
}

export interface SuppliersListResponse {
  comparison?: (SupplierComparisonOut)[] | null
  suppliers: (SupplierOut)[]
}

export interface SupplyEventCreateRequest {
  expected_at: string
  expected_liters: number
  note?: string | null
  status: "scheduled" | "confirmed" | "delayed" | "arrived" | "cancelled"
}

export interface SupplyEventOut {
  created_at: string
  expected_at: string
  expected_liters: number
  id: string
  note: string | null
  site_id: string
  status: "scheduled" | "confirmed" | "delayed" | "arrived" | "cancelled"
  updated_at: string
}

export interface SupplyEventPatchRequest {
  expected_at?: string | null
  expected_liters?: number | null
  note?: string | null
  status?: "scheduled" | "confirmed" | "delayed" | "arrived" | "cancelled" | null
}

export interface SupplyEventsListResponse {
  supply_events: (SupplyEventOut)[]
}

export interface TankCreateRequest {
  calibration_metadata?: Record<string, unknown>
  capacity_liters: number
  is_calibrated?: boolean
  kind: "fresh" | "grey" | "recovered"
  name: string
}

export interface TankOut {
  calibration_metadata: Record<string, unknown>
  capacity_liters: number
  created_at: string
  id: string
  is_calibrated: boolean
  kind: "fresh" | "grey" | "recovered"
  name: string
  sensor_fault_reason: string | null
  sensor_health: "ok" | "invalid" | "disconnected" | "unknown"
  sensor_health_observed_at: string | null
}

export interface TankPatchRequest {
  calibration_metadata?: Record<string, unknown> | null
  capacity_liters?: number | null
  is_calibrated?: boolean | null
  name?: string | null
}

export interface TankStateOut {
  capacity_liters: number
  current_liters: number | null
  id: string
  is_calibrated: boolean
  kind: "fresh" | "grey" | "recovered"
  last_valid_liters: number | null
  last_valid_observed_at: string | null
  name: string
  observed_at: string | null
  sensor_fault_reason: string | null
  sensor_health: "ok" | "invalid" | "disconnected" | "unknown"
  source: "sensor" | "manual" | "simulated" | null
  stale: boolean
}

export interface TanksListResponse {
  tanks: (TankOut)[]
}

export interface TelemetryPumpStatusIn {
  fault_flags?: (string)[]
  id: string
  lock_reason?: string | null
  locked?: boolean
  status: "off" | "on" | "unknown"
}

export interface TelemetryTankReadingIn {
  current_liters?: number | null
  id: string
}

export interface UnassignedResponse {
  unassigned?: boolean
}

export interface UserSiteSummaryOut {
  created_at: string
  demo_scale_label: string
  id: string
  mode: "real" | "simulation"
  name: string
  reserve_liters: number
  role: "manager" | "resident"
  timezone: string
}

export interface ValidationError {
  ctx?: Record<string, unknown>
  input?: unknown
  loc: (string | number)[]
  msg: string
  type: string
}

