# AquaLoop AI — REST API & Integration Contract (v1.0)

> **Status**: Contract finalized (J13.2D). FastAPI Pydantic v2 models are the source of truth; `docs/openapi.v1.json` will be exported and frozen at Gate 1c before frontend integration.

---

## 1. Global Conventions

- **Base Prefix & Deployment Origins**:
  - Relative `/api/v1` for same-origin web PWA deployment (Cloud Run & local Vite proxy).
  - Capacitor Android builds (Circular V2) **must** configure `VITE_API_BASE_URL` with the absolute deployed HTTPS API base URL (e.g., `https://<service>.run.app/api/v1`).
- **Data Format**: JSON (`application/json`). All identifiers are UUID strings; all timestamps are UTC ISO8601 (`YYYY-MM-DDTHH:MM:SSZ`).
  - **Numeric Serialization**: All volumes (liters), rates, and currency amounts (PKR) are computed internally using exact Python `decimal.Decimal` / PostgreSQL `NUMERIC`, and serialized on the JSON wire format as finite **JSON numbers** (e.g., `12.4`, `5.0`, never quoted numeric strings and never `NaN`/`Infinity`). Missing, invalid, or disconnected readings are `null`, never `0`.
- **Caching & PWA Service Worker Isolation**:
  - `Cache-Control: no-store, max-age=0` and `Pragma: no-cache` **MUST** be sent on all device command responses, device credential creation/rotation responses, and authenticated `/api/v1/sites/...` responses.
  - The PWA service worker **MUST** treat `/api/*`, Supabase Auth (`/auth/v1/*`), and any request with `Authorization` or `X-Device-Secret` headers as `NetworkOnly` (never cached in Cache Storage or precached; `navigateFallbackDenylist: [/^\/api\//]`).
- **Error Envelope** (all 4xx/5xx):
  ```json
  {
    "error": {
      "code": "MACHINE_READABLE_CODE",
      "message": "Clear human-readable summary",
      "details": {}
    }
  }
  ```
- **Standard Status Codes**:
  - `200 OK` / `201 Created`
  - `401 UNAUTHENTICATED` (missing, expired, or invalid JWT / invalid or revoked `X-Device-Secret`)
  - `403 FORBIDDEN` (insufficient role, non-member, simulation-only route on real site, unassigned device tank)
  - `404 NOT_FOUND` (resource missing in caller's authorized site)
  - `409 CONFLICT` (idempotency key reused with different payload, locked pump, already decided procurement/incident, removing last manager, tank capacity below historical max)
  - `422 VALIDATION_ERROR` (schema/domain rule violation: e.g., `liters > capacity_liters`, future timestamp beyond 60s skew, unjustified procurement)
  - `503 SERVICE_UNAVAILABLE` (DB or Gemini upstream unavailable)
- **Idempotency Semantics**:
  - All endpoints accepting `idempotency_key` compute a canonical SHA-256 `request_payload_hash` of the normalized request body.
  - Same `(site_id, idempotency_key)` + **identical payload hash** -> returns `200 OK` with the previously created record and `"idempotent_replay": true`.
  - Same `(site_id, idempotency_key)` + **different payload hash** -> returns `409 IDEMPOTENCY_KEY_CONFLICT`.

---

## 2. Authentication & Role Access Matrix

- **User Auth**: `Authorization: Bearer <supabase_access_token>` (JWKS asymmetric verification -> `SET LOCAL app.current_user_id` -> verified `memberships(site_id, user_id)` -> only then `SET LOCAL app.current_site_id`; all transaction-local context cleared between requests).
- **Device Auth**: `X-Device-Secret: <device_secret>` over TLS on `/api/v1/devices/{device_id}/...`.
- **Scheduled Agent Auth**: `X-Scheduler-Secret: <SCHEDULER_SHARED_SECRET>` permitted only on `POST /api/v1/sites/{site_id}/agent-runs` with `trigger IN ('scheduled_check', 'verify_recovery')`.
- **Site Bootstrap & Hardware Commissioning (CLI Only)**: No public `POST /api/v1/sites` route and no manager boolean API to enable autonomous pump `start`. Both are restricted to server-side administrative CLI workflows (`python -m app.cli bootstrap-site` and `python -m app.cli commission-pump`) using `DATABASE_MIGRATION_URL`.

| Endpoint Group | Public | Resident | Manager | Device |
|---|:---:|:---:|:---:|:---:|
| `GET /api/v1/health` | Yes | Yes | Yes | No |
| `GET /api/v1/sites` | No | Own sites | Own sites | No |
| `GET /sites/{id}/state` | No | Sanitized view | Full operational view | No |
| `GET /sites/{id}/forecast`, `GET /supply-events`, `GET /reports`, `GET /recovery-runs` | No | Read-only | Read-only | No |
| `GET /sites/{id}/incidents` | No | Sanitized summary | Full details | No |
| `GET /sites/{id}/tanks`, `GET /pumps` | No | Read-only | Read-only | No |
| `GET /sites/{id}/devices`, `GET /pump-commands*`, `GET /agent-runs*`, `GET /procurements`, `GET /suppliers`, `GET /memberships` | No | **403 Denied** | Read-only | No |
| All `POST` / `PATCH` / `DELETE` under `/sites/{id}/...` | No | **403 Denied** | Allowed (policy-gated) | No |
| `/api/v1/devices/{device_id}/...` | No | No | No | Own `device_id` only |

---

## 3. Shared Enums

- `SiteMode`: `"real" | "simulation"`
- `MemberRole`: `"manager" | "resident"`
- `TankKind`: `"fresh" | "grey" | "recovered"`
- `TankSensorHealth`: `"ok" | "invalid" | "disconnected" | "unknown"`
- `ReadingSource`: `"sensor" | "manual" | "simulated"`
- `DeviceKind`: `"esp32" | "virtual"`
- `DeviceStatus`: `"active" | "revoked"`
- `PumpRole`: `"bench_test" | "transfer" | "recovery"`
- `PumpReportedStatus`: `"off" | "on" | "unknown"`
- `SupplyStatus`: `"scheduled" | "confirmed" | "delayed" | "arrived" | "cancelled"`
- `ForecastConfidence`: `"high" | "medium" | "low" | "none"`
- `ForecastMethod`: `"measured_consumption" | "manager_fallback" | "unavailable"`
- `PlanStatus`: `"ready" | "degraded_stale_readings" | "degraded_sensor_fault" | "unknown_missing_fresh_reading" | "unknown_missing_demand"`
- `ArrivalFeasibility`: `"feasible" | "too_late" | "unknown"`
- `ProcurementStatus`: `"draft" | "approved" | "rejected" | "superseded"`
- `IncidentType`: `"leak" | "low_reserve" | "supply_delay" | "sensor_stale" | "sensor_fault" | "pump_fault" | "recovery_unverified" | "unauthorized_command" | "agent_failure"`
- `IncidentSeverity`: `"info" | "warning" | "critical"`
- `IncidentStatus`: `"open" | "resolved"`
- `CommandAction`: `"start" | "stop"`
- `CommandStatus`: `"pending" | "dispatched" | "accepted" | "rejected" | "completed" | "failed" | "expired" | "cancelled"`
- `AgentTrigger`: `"low_reserve" | "supply_delay" | "leak" | "recovery_opportunity" | "verify_recovery" | "manual_review" | "scheduled_check"`
- `AgentRunStatus`: `"queued" | "running" | "completed" | "failed" | "timed_out" | "debounced"`
- `AgentActionStatus`: `"succeeded" | "failed" | "denied"`
- `RecoveryRunStatus`: `"pending_verification" | "verified" | "partial" | "unverified" | "failed"`
- `SimulationEventType`: `"consume" | "refill" | "leak" | "clear_fault" | "supply_delay" | "sensor_disconnect" | "pump_complete" | "pump_fail"`

---

## 4. Endpoint Specifications

### 4.1 Health & Site Discovery
- **`GET /api/v1/health`** (Public):
  - `200`: `{"status": "ok", "service": "aqualoop-api", "utc_now": "2026-11-29T10:00:00Z", "db_reachable": true}`
- **`GET /api/v1/sites`** (User):
  - `200`: `{"sites": [{"id": "uuid", "name": "str", "mode": "SiteMode", "role": "MemberRole", "reserve_liters": 10.0, "demo_scale_label": "bench_demo", "timezone": "Asia/Karachi", "created_at": "utc"}]}`

### 4.2 Site Onboarding, Configuration & Membership (Manager Only)
- **`PATCH /api/v1/sites/{site_id}/settings`**:
  - Request: any subset of `{name, reserve_liters, forecast_horizon_hours, forecast_lookback_hours, forecast_min_coverage_minutes, refill_noise_epsilon_liters, fallback_demand_liters_per_hour, stale_threshold_seconds, nonpotable_reuse_approved, nonpotable_demand_share, approved_nonpotable_daily_cap_liters, demo_scale_label}`. Rejects `mode` with `422`.
  - `200`: updated site configuration object.
- **`GET /api/v1/sites/{site_id}/memberships`** -> `200 {"memberships": [{"id", "user_id", "role", "created_at"}]}`
- **`POST /api/v1/sites/{site_id}/memberships`**: `{user_id, role}` -> `201` membership (`409` on duplicate).
- **`PATCH /api/v1/sites/{site_id}/memberships/{membership_id}`**: `{role}` -> `200` (`409 LAST_MANAGER_PROTECTED` if demoting last manager).
- **`DELETE /api/v1/sites/{site_id}/memberships/{membership_id}`** -> `200 {"deleted": true}` (`409 LAST_MANAGER_PROTECTED`).
- **`GET /api/v1/sites/{site_id}/tanks`** (Manager/Resident) -> `200 {"tanks": [{"id", "name", "kind", "capacity_liters", "is_calibrated", "calibration_metadata", "created_at"}]}`
- **`POST /api/v1/sites/{site_id}/tanks`** (Manager): `{name, kind, capacity_liters, is_calibrated?, calibration_metadata?}` -> `201` tank.
- **`PATCH /api/v1/sites/{site_id}/tanks/{tank_id}`** (Manager): `{name?, capacity_liters?, is_calibrated?, calibration_metadata?}` -> `200` tank (`409 CAPACITY_BELOW_HISTORICAL_MAX` if lowered below historical max reading; `kind` immutable; changing `capacity_liters`, `is_calibrated`, or `calibration_metadata` automatically invalidates commissioning and disarms any linked commissioned pump).
- **`GET /api/v1/sites/{site_id}/devices`** (Manager) -> `200 {"devices": [{"id", "name", "device_kind", "status", "firmware_version", "last_seen_at", "last_boot_id", "last_sequence", "safety_flags", "last_faults", "assigned_tank_ids": ["uuid"]}]}` *(never returns `secret_hash`)*.
- **`POST /api/v1/sites/{site_id}/devices`** (Manager, `Cache-Control: no-store`): `{name, device_kind, firmware_version?}` -> `201 {"device": {...}, "device_secret": "aql_dev_..."}` *(secret shown once only; `422` if `device_kind` mismatches `site.mode`)*.
- **`POST /api/v1/sites/{site_id}/devices/{device_id}/rotate-secret`** (Manager, `Cache-Control: no-store`) -> `200 {"device_id", "device_secret": "aql_dev_...", "rotated_at"}`.
- **`POST /api/v1/sites/{site_id}/devices/{device_id}/revoke`** (Manager) -> `200 {"device_id", "status": "revoked"}` *(automatically invalidates commissioning and disarms pumps on that device)*.
- **`POST /api/v1/sites/{site_id}/devices/{device_id}/tanks/{tank_id}`** (Manager): `{sensor_channel?}` -> `201 {"device_id", "tank_id", "sensor_channel"}` *(invalidates commissioning for linked pumps)*.
- **`DELETE /api/v1/sites/{site_id}/devices/{device_id}/tanks/{tank_id}`** (Manager) -> `200 {"unassigned": true}` *(invalidates commissioning for linked pumps)*.
- **`GET /api/v1/sites/{site_id}/pumps`** (Manager/Resident) -> `200 {"pumps": [...]}` (resident receives sanitized subset without commissioning/internal diagnostics).
- **`POST /api/v1/sites/{site_id}/pumps`** (Manager): `{name, device_id, pump_role, source_tank_id?, destination_tank_id?, max_runtime_seconds?, required_safety_sensors?}` -> `201` pump *(always created with `safety_sensors_verified=false`, `autonomous_allowed=false`; rejects `grey/recovered -> fresh` cross-connection with `422`)*.
- **`PATCH /api/v1/sites/{site_id}/pumps/{pump_id}`** (Manager): `{name?, device_id?, pump_role?, source_tank_id?, destination_tank_id?, max_runtime_seconds?, required_safety_sensors?}` -> `200` pump *(never accepts `autonomous_allowed` or `safety_sensors_verified`; changing topology, safety sensors, or `max_runtime_seconds` automatically invalidates commissioning and disarms `autonomous_allowed = false`)*.
- **`POST /api/v1/sites/{site_id}/pumps/{pump_id}/disarm`** (Manager) -> `200` sets `autonomous_allowed = false` immediately (re-enabling requires CLI commissioning).

### 4.3 Live State, Readings & Deterministic Forecast
- **`GET /api/v1/sites/{site_id}/state`** (Manager full / Resident sanitized):
  ```json
  {
    "site_id": "uuid",
    "name": "Hostel Demo Bench",
    "mode": "real",
    "demo_scale_label": "bench_demo",
    "utc_now": "2026-11-29T10:00:00Z",
    "reserve_liters": 5.0,
    "nonpotable_reuse_approved": false,
    "incidents_open": 0,
    "tanks": [
      {
        "id": "uuid",
        "name": "Fresh Tank",
        "kind": "fresh",
        "capacity_liters": 20.0,
        "current_liters": 12.4,
        "source": "sensor",
        "observed_at": "2026-11-29T09:59:40Z",
        "stale": false,
        "sensor_health": "ok",
        "sensor_fault_reason": null,
        "last_valid_liters": 12.4,
        "last_valid_observed_at": "2026-11-29T09:59:40Z",
        "is_calibrated": true
      }
    ],
    "pumps": [
      {
        "id": "uuid",
        "name": "Bench Pump",
        "pump_role": "bench_test",
        "source_tank_id": "uuid",
        "destination_tank_id": null,
        "status": "off",
        "locked": false,
        "lock_reason": null,
        "autonomous_allowed": false,
        "last_status_observed_at": "2026-11-29T09:59:40Z"
      }
    ],
    "devices": []
  }
  ```
  *(Note: `devices` diagnostic array is populated for `manager` and omitted/`null` for `resident`. If a tank has no readings — OR if `sensor_health IN ("invalid", "disconnected")` with `sensor_health_observed_at >= latest_reading.observed_at` — then `current_liters`, `source`, and `observed_at` MUST be `null` and `stale` MUST be `true`, while any prior reading is isolated strictly in `last_valid_liters`/`last_valid_observed_at` so an older valid measurement is never displayed as current or safe.)*
- **`POST /api/v1/sites/{site_id}/readings`** (Manager, manual only):
  - Request: `{"tank_id": "uuid", "current_liters": 12.5, "observed_at": "2026-11-29T09:59:00Z"}` (`observed_at` optional, defaults to server UTC; rejected if `> now + 60s` or `current_liters < 0` or `> tank.capacity_liters`).
  - `201`: `{"id": "uuid", "site_id": "uuid", "tank_id": "uuid", "liters": 12.5, "source": "manual", "observed_at": "..."}`
- **`GET /api/v1/sites/{site_id}/forecast`** (Manager / Resident, optional `?horizon_hours=`):
  ```json
  {
    "plan_status": "ready",
    "demand_liters_per_hour": 1.25,
    "potable_demand_liters_per_hour": 1.25,
    "eligible_nonpotable_demand_liters_per_hour": 0.0,
    "available_liters": 12.4,
    "reserve_liters": 5.0,
    "confirmed_inflow_liters": 0.0,
    "unconfirmed_scheduled_inflow_liters": 10.0,
    "approved_nonpotable_substitution_liters": 0.0,
    "horizon_hours": 24.0,
    "hours_to_reserve": 5.92,
    "horizon_shortfall_liters": 22.6,
    "peak_time_phased_shortfall_liters": 22.6,
    "shortfall_liters": 22.6,
    "minimum_projected_fresh_liters": -17.6,
    "first_reserve_breach_at": "2026-11-29T15:55:12Z",
    "confidence": "medium",
    "method": "measured_consumption",
    "stale_data_warning": false,
    "calculated_at": "2026-11-29T10:00:00Z"
  }
  ```
  *(When fresh reading is missing, invalid/disconnected, or demand is unavailable, `plan_status` is `"unknown_missing_fresh_reading"`, `"degraded_sensor_fault"`, or `"unknown_missing_demand"` and dependent computed fields are `null`.)*

### 4.4 Supply, Suppliers & Procurement
- **`GET /api/v1/sites/{site_id}/supply-events`** (Manager/Resident, `?status=`): `200 {"supply_events": [...]}`
- **`POST /api/v1/sites/{site_id}/supply-events`** (Manager): `{expected_at, expected_liters, status, note?}` -> `201` event.
- **`PATCH /api/v1/sites/{site_id}/supply-events/{event_id}`** (Manager): `{expected_at?, expected_liters?, status?, note?}` -> `200` event.
- **`GET /api/v1/sites/{site_id}/suppliers`** (Manager, `?required_liters=`): returns `suppliers` (all with `is_fictional: true` badge) and optional ranked `comparison` (`[{supplier_id, name, is_fictional, order_liters, estimated_cost_pkr, lead_hours, capacity_feasible, arrival_feasibility, ranking_reason}]`).
- **`POST /api/v1/sites/{site_id}/suppliers`** (Manager): `{name, price_pkr_per_liter, min_liters, max_liters, lead_hours, delivery_fee_pkr, is_fictional: true}` -> `201` supplier.
- **`GET /api/v1/sites/{site_id}/procurements`** (Manager, `?status=`): `200 {"procurements": [...]}` (each includes `supplier_is_fictional`, `shortfall_snapshot_liters`, `arrival_feasibility`, `status`, `supersedes_id`).
- **`POST /api/v1/sites/{site_id}/procurements/{id}/decision`** (Manager): `{"decision": "approve" | "reject", "note": "optional"}` -> `200` updated procurement (`409` if not `draft`). Records manager intent only; never places an external order or payment.

### 4.5 Incidents, Pump Commands, Recovery & Reports
- **`GET /api/v1/sites/{site_id}/incidents`** (Manager full / Resident sanitized summary, `?status=open|resolved`): `200 {"incidents": [...]}`.
- **`POST /api/v1/sites/{site_id}/incidents/{id}/resolve`** (Manager): `{"note": "non-empty resolution note"}` -> `200` resolved incident (`409` if already resolved). **Never** clears a physical pump interlock.
- **`GET /api/v1/sites/{site_id}/pump-commands`** (Manager, `?pump_id=&status=&limit=20`): `200 {"commands": [{id, pump_id, action, duration_seconds, expires_at, status, stop_barrier_seq, dispatch_attempts, last_dispatched_at, ack_reason, acked_at, issued_by, run_id, created_at}]}`.
- **`GET /api/v1/sites/{site_id}/pump-commands/{command_id}`** (Manager): `200` single command status record.
- **`POST /api/v1/sites/{site_id}/pump-commands`** (Manager):
  - Request: `{"pump_id": "uuid", "action": "start" | "stop", "duration_seconds": 10, "idempotency_key": "str"}` (`duration_seconds` omitted/`null` for `stop`; required `1..pump.max_runtime_seconds` for `start`).
  - Policy: `stop` always allowed and atomically increments `pumps.stop_barrier_seq` + cancels all outstanding `pending`/`dispatched` `start` commands for that pump (`status = "cancelled"`); `start` denied (`409 PUMP_LOCKED` / `422 SAFETY_PRECONDITION_FAILED`) if pump locked, active leak/fault, `sensor_health != "ok"`, or telemetry stale/missing. Starting a `recovery` pump snapshots pre-run `source`/`destination` readings into `recovery_runs(status="pending_verification", physical_completed_at=null, verify_after_utc=null)`.
  - `201` (or `200` on identical idempotent replay; `409` on payload mismatch).
- **`GET /api/v1/sites/{site_id}/recovery-runs`** (Manager / Resident, `?limit=20`): `200 {"recovery_runs": [{id, command_id, source_tank_id, destination_tank_id, source_before_liters, source_after_liters, destination_before_liters, destination_after_liters, verified_liters, physical_completed_at, verify_after_utc, status, verification_note, verified_at, created_at}]}`.
- **`GET /api/v1/sites/{site_id}/reports`** (Manager / Resident, `?from=&to=`):
  - `200`: `{"site_id", "mode", "demo_scale_label", "period_start", "period_end", "fresh_consumption_liters", "verified_recovered_liters", "unverified_recovery_attempts", "open_incidents", "resolved_incidents", "procurements_approved_count", "procurements_approved_liters", "procurements_estimated_pkr", "data_provenance": {"sensor_readings": 0, "manual_readings": 0, "simulated_readings": 0}}`

### 4.6 Agent Runs & Simulation
- **`GET /api/v1/sites/{site_id}/agent-runs`** (Manager, `?limit=20`): `200 {"runs": [...]}`.
- **`POST /api/v1/sites/{site_id}/agent-runs`** (Manager or authenticated Scheduler):
  - Request: `{"trigger": "AgentTrigger", "idempotency_key": "str"}`.
  - Executes bounded synchronous run (max 8 attempted tool calls, 60s timeout) with short-lived DB transactions (never held during Gemini calls).
  - `200`/`201`: `{"run": {...}, "actions": [...], "idempotent_replay": false}`.
- **`GET /api/v1/sites/{site_id}/agent-runs/{id}`** (Manager): `200 {"run": {...}, "actions": [...]}` *(actual sanitized tool args/results only; never hidden reasoning)*.
- **`POST /api/v1/sites/{site_id}/simulation/events`** (Manager, `simulation` sites **only**):
  - Request: `{"type": "SimulationEventType", "tank_id": "uuid?", "pump_id": "uuid?", "liters": 2.5, "details": {}}`.
  - Returns `403 SIMULATION_ONLY_ENDPOINT` on any `real` site.

### 4.7 Device Endpoints (`X-Device-Secret`, `Cache-Control: no-store`)
- **`POST /api/v1/devices/{device_id}/telemetry`**:
  ```json
  {
    "event_id": "esp01-b4-s102",
    "boot_id": 4,
    "boot_session_id": "9f2a8c1e",
    "sequence": 102,
    "observed_at": "2026-11-29T10:00:00Z",
    "firmware_version": "0.1.0",
    "physical_reset_cleared": false,
    "tanks": [{"id": "uuid", "current_liters": 12.4}],
    "leak_detected": false,
    "source_low": false,
    "destination_full": false,
    "pumps": [{"id": "uuid", "status": "off", "locked": false, "lock_reason": null, "fault_flags": []}],
    "faults": []
  }
  ```
  - Validates `device.status == 'active'`, every `tank.id` assigned in `device_tanks`, every `pump.id` owned by `device_id`, `observed_at <= now + 60s`, and for non-`null` readings `0 <= current_liters <= capacity_liters`.
  - If a tank sensor read fails/disconnects, the device sends `"current_liters": null` (never `0`) with `"sensor_invalid"` or `"sensor_disconnected"` in `faults`; backend stores the raw `device_events` packet, skips inserting a bogus `readings` row, updates `tanks.sensor_health = "invalid"|"disconnected"` + `sensor_health_observed_at`, clears displayed `current_liters` to `null` in `/state`, and opens a `sensor_fault` incident.
  - `200`: `{"accepted": true, "deduplicated": false, "state_updated": true, "server_utc": "2026-11-29T10:00:01Z"}`.
- **`GET /api/v1/devices/{device_id}/commands/next`** (`Cache-Control: no-store, max-age=0`):
  - `200`: `{"command": null, "server_utc": "..."}` or
    `{"command": {"id": "uuid", "pump_id": "uuid", "action": "start", "duration_seconds": 10, "expires_at": "2026-11-29T10:01:00Z", "ttl_seconds": 58, "stop_barrier_seq": 3, "created_at": "2026-11-29T10:00:00Z", "dispatch_attempt": 1}, "server_utc": "2026-11-29T10:00:02Z"}`.
- **`POST /api/v1/devices/{device_id}/commands/{command_id}/ack`** (`Cache-Control: no-store, max-age=0`):
  - Request: `{"status": "accepted" | "rejected" | "completed" | "failed", "reason": "optional_code_or_note"}`.
  - Legal transitions: `dispatched -> accepted|rejected|completed|failed`, `accepted -> completed|failed`; duplicate identical terminal ACK returns `200 {"command_id", "status", "deduplicated": true}`; illegal transitions (including late `accepted` on a `cancelled` `start`) return `409 INVALID_COMMAND_TRANSITION`. On `completed` for a recovery `start`, sets `recovery_runs.physical_completed_at = now()` and `verify_after_utc = now() + 15s`. `ACK` is never treated as proof of water transfer.

---

## 5. Frontend Integration & Synthetic Mock Fixtures

- **Contract Publication Priority**: Export `docs/openapi.v1.json` and `docs/fixtures/*.json` immediately in Gate 1c so Abdul Moiz can build all 8 screens (`Overview`, `Water network`, `Supply & tankers`, `AI operations`, `Incidents`, `Circular recovery`, `Reports`, `Settings`) independently for both desktop (`AquaLoop Control`) and mobile (`AquaLoop Home`).
- **Mandatory Synthetic Tagging**: Every fixture JSON under `docs/fixtures/` MUST include `"synthetic_fixture": true`, `"data_notice": "SYNTHETIC MOCK DATA — NOT LIVE TELEMETRY"`, and explicit `mode`, `source`, `stale`, and `is_fictional` fields.
- **Required Representative Fixture Scenarios**:
  1. `smart_normal.json` (healthy `real`/`sensor` fresh tank, unlocked pump)
  2. `smart_shortage_stale.json` (stale sensor + manual fallback + active shortage + fictional supplier draft awaiting approval)
  3. `smart_leak_locked.json` (wet probe `leak_detected: true`, `locked: true`, critical open incident)
  4. `circular_recovery_verified.json` (3 calibrated tanks, approved non-potable reuse, verified recovery run, revised shortfall)
  5. `simulation_mode.json` (`mode: "simulation"`, `source: "simulated"` banner state)
  6. `unknown_missing_data.json` (`current_liters: null`, `plan_status: "unknown_missing_fresh_reading"`)
