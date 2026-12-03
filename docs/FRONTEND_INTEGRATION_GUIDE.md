# AquaLoop AI — Frontend Integration Guide (Gate 2B)

> **Source of Truth**: [docs/openapi.v1.json](./openapi.v1.json) (generated directly from FastAPI) and [docs/API_CONTRACT.md](./API_CONTRACT.md).
> **Frontend Handoff Scope**: All Gate 1C + Gate 2A + Gate 2B backend APIs (**34 paths / 45 operations**) are implemented and ready for integration, including deterministic consumption reporting, demand forecasting & time-phased planning (`GET /forecast`), ranked fictional supplier comparison (`GET /suppliers?required_liters=...`), and bounded Gemini ADK agent execution (`POST /agent-runs`).

---

## 1. Local Development & Base URLs

- **Local FastAPI server**: `http://127.0.0.1:8000`
- **Web PWA / Vite proxy**: Use relative base URL `VITE_API_BASE_URL=/api/v1` and proxy `/api/v1` → `http://127.0.0.1:8000` in Vite dev server.
- **Capacitor Android (Circular V2)**: Must set absolute HTTPS `VITE_API_BASE_URL=https://<cloud-run-host>/api/v1` and allow WebView origins in `CORS_ALLOWED_ORIGINS`.
- **Caching**: Every authenticated response returns `Cache-Control: no-store, max-age=0` and `Pragma: no-cache`. The PWA service worker **must** configure `NetworkOnly` for `/api/*`, `/auth/v1/*`, and any request carrying `Authorization` or `X-Device-Secret`.

---

## 2. Authentication & Authorization

- **User endpoints (`/api/v1/sites...`)**:
  - Send `Authorization: Bearer <supabase_access_token>` (Supabase asymmetric `ES256`/`RS256` JWT verified locally against `SUPABASE_JWKS_URL`).
  - Start with `GET /api/v1/sites` to discover sites and the caller's role (`manager` | `resident`) and mode (`real` | `simulation`).
  - **Resident vs. Manager differences**:
    - `resident` is strictly read-only (`403 FORBIDDEN` on all `POST` / `PATCH` / `DELETE` routes).
    - `resident` receives `200 OK` on `GET /state`, `GET /forecast`, `GET /supply-events`, `GET /reports`, `GET /recovery-runs`, `GET /tanks`, `GET /pumps`, and `GET /incidents`.
    - `resident` receives `403 FORBIDDEN` on manager-only reads: `/memberships`, `/devices`, `/suppliers` (both listing and `?required_liters=` comparison), `/procurements`, `/pump-commands*`, `/agent-runs*`.
    - `GET /sites/{site_id}/state`: `devices` is populated for `manager` and `null` for `resident`.
    - `GET /sites/{site_id}/pumps` and `GET /sites/{site_id}/incidents`: `resident` receives sanitized projections without internal commissioning/device diagnostic details.
- **Device endpoints (`/api/v1/devices/{device_id}/...`)**:
  - Authenticate exclusively with `X-Device-Secret: aql_dev_...` (never `Authorization: Bearer`).

---

## 3. Data Provenance, Numbers, Nulls & Timezones

- **Numbers**: All liters, rates, and PKR amounts are computed in PostgreSQL `NUMERIC` / Python `Decimal` (`ROUND_HALF_UP`) and serialized as finite **JSON numbers** (never quoted strings, never `NaN`/`Infinity`).
- **Timestamps**: All API timestamps are UTC ISO8601 (`YYYY-MM-DDTHH:MM:SSZ`). Convert to `Asia/Karachi (PKT)` strictly in the UI layer.
- **Reading source labels**: Always badge tank readings using `source` (`"sensor"` | `"manual"` | `"simulated"`) alongside `mode` (`"real"` | `"simulation"`), `stale`, and `demo_scale_label`.
- **Invalid / disconnected / missing sensor hygiene**:
  - Missing, invalid, or disconnected readings are ALWAYS `null` — **never render `0 L`**.
  - When `sensor_health` is `"invalid"` or `"disconnected"` (or no reading exists), `current_liters`, `source`, and `observed_at` are `null` and `stale` is `true`, while any older measurement is isolated in `last_valid_liters` / `last_valid_observed_at`.
- **Fictional suppliers**: Always badge `suppliers`, `comparison`, and `procurements` using `is_fictional: true` / `supplier_is_fictional: true`. Procurement approvals record manager intent only; no external orders or payments occur.

---

## 4. Standard Error Envelope & Status Codes

All 4xx/5xx responses use:

```json
{
  "error": {
    "code": "MACHINE_READABLE_CODE",
    "message": "Clear human-readable summary",
    "details": {}
  }
}
```

| HTTP  | Code(s)                                                                                                                                        | Meaning                                                                                                                                               |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401` | `UNAUTHENTICATED`                                                                                                                              | Missing, expired, malformed, or invalid JWT / invalid or revoked `X-Device-Secret`                                                                    |
| `403` | `FORBIDDEN`, `SIMULATION_ONLY_ENDPOINT`                                                                                                        | Non-member, resident accessing manager-only or write route, simulation event on `real` site, unassigned device tank                                   |
| `404` | `NOT_FOUND`                                                                                                                                    | Resource missing in authorized site                                                                                                                   |
| `409` | `CONFLICT`, `IDEMPOTENCY_KEY_CONFLICT`, `PUMP_LOCKED`, `LAST_MANAGER_PROTECTED`, `CAPACITY_BELOW_HISTORICAL_MAX`, `INVALID_COMMAND_TRANSITION` | Conflict, locked pump, duplicate/mismatched idempotency key, already resolved/decided state                                                           |
| `422` | `VALIDATION_ERROR`, `SAFETY_PRECONDITION_FAILED`                                                                                               | Schema error, immutable field (`mode`, `kind`, commissioning fields), reading > capacity, non-positive `required_liters`, unsafe `START` precondition |
| `503` | `SERVICE_UNAVAILABLE`                                                                                                                          | Database or JWKS key service unavailable                                                                                                              |

---

## 5. Gate 2A Intelligence Endpoints & Behavior

### 5.1 Deterministic Demand Forecast & Time-Phased Water Plan

- **Endpoint**: `GET /api/v1/sites/{site_id}/forecast`
- **Access**: `manager` and `resident` (read-only, `Cache-Control: no-store, max-age=0`).
- **Optional Query Parameter**: `?horizon_hours=<number>` (`0 < horizon_hours <= 168`; defaults to `site.forecast_horizon_hours`).
- **Behavior**:
  - Computes chronological freshwater demand over `site.forecast_lookback_hours`, excluding refills (`rise > refill_noise_epsilon_liters`), arrived-supply / active-pump overlap windows, gaps `> 6h`, and clamping minor upward sensor jitter (`<= epsilon`) to `0`.
  - Walks sorted `confirmed` supply events piecewise so a late confirmed delivery never hides an earlier reserve breach (`shortfall_liters = max(horizon_shortfall_liters, peak_time_phased_shortfall_liters)`).
  - Unconfirmed `scheduled` supplies are reported separately in `unconfirmed_scheduled_inflow_liters` and contribute `0` to `confirmed_inflow_liters`. `delayed`, `cancelled`, and `arrived` supplies contribute `0`.
  - In Circular V2 (`nonpotable_reuse_approved: true`), verified recovered water is bounded by the 4-way cap (never counted as potable, never double-counted).

#### `plan_status` States & UI Rendering Rules

| `plan_status`                     | Meaning                                                                            | Nullable Fields                                                                                                               | UI Guidance                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `"ready"`                         | Fresh reading valid & fresh; demand available                                      | `first_reserve_breach_at` is `null` if no breach                                                                              | Show normal plan KPIs and breach countdown if present                                       |
| `"degraded_stale_readings"`       | Fresh reading stale (`> stale_threshold_seconds`), demand available                | `first_reserve_breach_at` optional                                                                                            | Show amber stale-data banner (`stale_data_warning: true`)                                   |
| `"degraded_sensor_fault"`         | Fresh tank `sensor_health` is `invalid` or `disconnected`                          | `available_liters`, `approved_nonpotable_substitution_liters`, `hours_to_reserve`, all shortfall/projection fields are `null` | Render explicit sensor-fault state; never show `0 L`                                        |
| `"unknown_missing_fresh_reading"` | No valid fresh tank reading exists                                                 | Same as `degraded_sensor_fault`                                                                                               | Render "Awaiting first reading" empty state                                                 |
| `"unknown_missing_demand"`        | Fresh reading known, insufficient history AND no `fallback_demand_liters_per_hour` | `demand_*`, `approved_nonpotable_substitution_liters`, `hours_to_reserve`, all shortfall/projection fields are `null`         | Show `available_liters` and prompt manager to wait for history or configure fallback demand |

#### `confidence` & `method` Values

- `method`: `"measured_consumption"` | `"manager_fallback"` | `"unavailable"`
- `confidence`:
  - `"high"`: measured consumption, `>= 6` valid intervals, covered span `>= max(min_coverage_minutes * 4, 50% of lookback_hours)`, fresh reading not stale.
  - `"medium"`: measured consumption meeting `min_valid_intervals` (`>= 2`) and `min_coverage_minutes`, fresh reading not stale.
  - `"low"`: measured consumption while latest reading is stale (`stale_data_warning: true`), **or** configured `manager_fallback`.
  - `"none"`: `method: "unavailable"` (no demand estimate).

#### Example Request & Response (`GET /api/v1/sites/{site_id}/forecast?horizon_hours=12`)

```http
GET /api/v1/sites/11111111-1111-4111-8111-111111111111/forecast?horizon_hours=12 HTTP/1.1
Authorization: Bearer <supabase_access_token>
```

```json
{
  "plan_status": "ready",
  "demand_liters_per_hour": 1.0,
  "potable_demand_liters_per_hour": 1.0,
  "eligible_nonpotable_demand_liters_per_hour": 0.0,
  "available_liters": 12.0,
  "reserve_liters": 5.0,
  "confirmed_inflow_liters": 15.0,
  "unconfirmed_scheduled_inflow_liters": 0.0,
  "approved_nonpotable_substitution_liters": 0.0,
  "horizon_hours": 12.0,
  "hours_to_reserve": 7.0,
  "horizon_shortfall_liters": 0.0,
  "peak_time_phased_shortfall_liters": 3.0,
  "shortfall_liters": 3.0,
  "minimum_projected_fresh_liters": 2.0,
  "first_reserve_breach_at": "2026-11-30T17:00:00Z",
  "confidence": "medium",
  "method": "measured_consumption",
  "stale_data_warning": false,
  "calculated_at": "2026-11-30T10:00:00Z"
}
```

_(Example degraded response when the fresh sensor is disconnected:)_

```json
{
  "plan_status": "degraded_sensor_fault",
  "demand_liters_per_hour": null,
  "potable_demand_liters_per_hour": null,
  "eligible_nonpotable_demand_liters_per_hour": null,
  "available_liters": null,
  "reserve_liters": 5.0,
  "confirmed_inflow_liters": 0.0,
  "unconfirmed_scheduled_inflow_liters": 0.0,
  "approved_nonpotable_substitution_liters": null,
  "horizon_hours": 12.0,
  "hours_to_reserve": null,
  "horizon_shortfall_liters": null,
  "peak_time_phased_shortfall_liters": null,
  "shortfall_liters": null,
  "minimum_projected_fresh_liters": null,
  "first_reserve_breach_at": null,
  "confidence": "none",
  "method": "unavailable",
  "stale_data_warning": true,
  "calculated_at": "2026-11-30T10:00:00Z"
}
```

### 5.2 Ranked Fictional Tanker Supplier Comparison

- **Endpoint**: `GET /api/v1/sites/{site_id}/suppliers` (optional `?required_liters=<number>`, must be `> 0`).
- **Access**: `manager` only (`resident` receives `403 FORBIDDEN`).
- **Behavior**:
  - Without `required_liters`: returns `{ "suppliers": [...], "comparison": null }` (existing listing behavior preserved).
  - With `required_liters`: evaluates all `is_active: true` valid site suppliers against the site's server-computed `hours_to_reserve` using exact `Decimal` PKR arithmetic (`order_liters = max(required_liters, min_liters)`, `estimated_cost_pkr = order_liters * price_pkr_per_liter + delivery_fee_pkr`).
  - Deterministic ranking tiers:
    1. `capacity_feasible: true` & `arrival_feasibility: "feasible"` (`lead_hours <= hours_to_reserve`)
    2. `capacity_feasible: true` & `arrival_feasibility: "unknown"` (`hours_to_reserve` unavailable)
    3. `capacity_feasible: true` & `arrival_feasibility: "too_late"` (`lead_hours > hours_to_reserve`)
    4. `capacity_feasible: false` (`required_liters > max_liters`)
       Within each tier: ascending `estimated_cost_pkr`, ascending `lead_hours`, ascending `supplier_id`.
  - Inactive or invalid suppliers are omitted from `comparison`. Every option carries `is_fictional: true`.

#### Example Request & Response (`GET /api/v1/sites/{site_id}/suppliers?required_liters=3`)

```http
GET /api/v1/sites/11111111-1111-4111-8111-111111111111/suppliers?required_liters=3 HTTP/1.1
Authorization: Bearer <supabase_access_token>
```

```json
{
  "suppliers": [
    {
      "id": "55555555-5555-4555-8555-555555555551",
      "site_id": "11111111-1111-4111-8111-111111111111",
      "name": "Fictional Karachi Rapid Tankers",
      "price_pkr_per_liter": 2.5,
      "min_liters": 10.0,
      "max_liters": 100.0,
      "lead_hours": 4.0,
      "delivery_fee_pkr": 150.0,
      "is_fictional": true,
      "is_active": true,
      "created_at": "2026-11-30T10:00:00Z"
    }
  ],
  "comparison": [
    {
      "supplier_id": "55555555-5555-4555-8555-555555555551",
      "name": "Fictional Karachi Rapid Tankers",
      "is_fictional": true,
      "order_liters": 10.0,
      "estimated_cost_pkr": 175.0,
      "lead_hours": 4.0,
      "capacity_feasible": true,
      "arrival_feasibility": "feasible",
      "ranking_reason": "Capacity feasible and arrives before reserve breach (4.00h <= 7.00h); minimum order applied (10.00 L); estimated cost PKR 175.00; fictional demonstration supplier."
    }
  ]
}
```

### 5.3 Consumption Reporting (`GET /api/v1/sites/{site_id}/reports`)

- **Endpoint**: `GET /api/v1/sites/{site_id}/reports?from=<utc_iso>&to=<utc_iso>` (defaults to trailing 24h UTC).
- **Access**: `manager` and `resident`.
- **Behavior**:
  - `fresh_consumption_liters` is now computed by the deterministic refill- and noise-excluding consumption analytics engine over `[period_start, period_end]` using only valid mode-compatible freshwater readings.
  - Returns `null` (never fabricated `0`) when zero valid chronological consumption intervals exist in the requested window.
  - Preserves `data_provenance` (`sensor_readings`, `manual_readings`, `simulated_readings`), `verified_recovered_liters`, incident counts, and approved procurement totals.

#### Example Response (`GET /api/v1/sites/{site_id}/reports`)

```json
{
  "site_id": "11111111-1111-4111-8111-111111111111",
  "mode": "real",
  "demo_scale_label": "bench_demo",
  "period_start": "2026-11-29T10:00:00Z",
  "period_end": "2026-11-30T10:00:00Z",
  "fresh_consumption_liters": 2.5,
  "verified_recovered_liters": 0.0,
  "unverified_recovery_attempts": 0,
  "open_incidents": 1,
  "resolved_incidents": 2,
  "procurements_approved_count": 1,
  "procurements_approved_liters": 20.0,
  "procurements_estimated_pkr": 250.0,
  "data_provenance": {
    "sensor_readings": 3,
    "manual_readings": 0,
    "simulated_readings": 0
  }
}
```

---

## 6. All Implemented Endpoints Ready for Integration (Gate 1C + Gate 2A + Gate 2B — 45 Operations)

| Group                          | Method & Path                                                               | Access                               | Notes                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Health**                     | `GET /api/v1/health`                                                        | Public                               | `{status, service, utc_now, db_reachable}`                                                                                                 |
| **Sites**                      | `GET /api/v1/sites`                                                         | User                                 | Own sites with `mode` and `role`                                                                                                           |
|                                | `GET /api/v1/sites/{site_id}/settings`                                      | Resident / Manager                   | Full site settings                                                                                                                         |
|                                | `PATCH /api/v1/sites/{site_id}/settings`                                    | Manager                              | Rejects `mode` (`422`)                                                                                                                     |
| **Memberships**                | `GET / POST /api/v1/sites/{site_id}/memberships`                            | Manager                              | Resident `403`; duplicate `409`                                                                                                            |
|                                | `PATCH / DELETE /api/v1/sites/{site_id}/memberships/{membership_id}`        | Manager                              | Last manager protected (`409`)                                                                                                             |
| **Tanks**                      | `GET /api/v1/sites/{site_id}/tanks`                                         | Resident / Manager                   | Deterministic order                                                                                                                        |
|                                | `POST /api/v1/sites/{site_id}/tanks`                                        | Manager                              | Creates tank                                                                                                                               |
|                                | `PATCH /api/v1/sites/{site_id}/tanks/{tank_id}`                             | Manager                              | Rejects `kind`; capacity < max reading `409`                                                                                               |
| **Devices**                    | `GET / POST /api/v1/sites/{site_id}/devices`                                | Manager                              | `POST` returns one-time `device_secret` (`no-store`); never returns `secret_hash`                                                          |
|                                | `POST /api/v1/sites/{site_id}/devices/{device_id}/rotate-secret`            | Manager                              | Returns new one-time `device_secret` (`no-store`)                                                                                          |
|                                | `POST /api/v1/sites/{site_id}/devices/{device_id}/revoke`                   | Manager                              | Revokes device & auto-disarms linked pumps                                                                                                 |
|                                | `POST / DELETE /api/v1/sites/{site_id}/devices/{device_id}/tanks/{tank_id}` | Manager                              | Sensor-to-tank authorization assignment                                                                                                    |
| **Pumps**                      | `GET /api/v1/sites/{site_id}/pumps`                                         | Resident (sanitized) / Manager       | Commissioning fields omitted for resident                                                                                                  |
|                                | `POST / PATCH /api/v1/sites/{site_id}/pumps[/{pump_id}]`                    | Manager                              | Blocks `grey/recovered -> fresh`; rejects commissioning flags                                                                              |
|                                | `POST /api/v1/sites/{site_id}/pumps/{pump_id}/disarm`                       | Manager                              | Sets `autonomous_allowed = false`                                                                                                          |
| **State, Readings & Forecast** | `GET /api/v1/sites/{site_id}/state`                                         | Resident (`devices: null`) / Manager | Enforces stale & invalid/disconnected `null` rules                                                                                         |
|                                | `POST /api/v1/sites/{site_id}/readings`                                     | Manager                              | Manual reading (`source: "manual"`, clock skew <= 60s)                                                                                     |
|                                | `GET /api/v1/sites/{site_id}/forecast`                                      | Resident / Manager                   | Deterministic demand forecast & time-phased water plan (`?horizon_hours=`)                                                                 |
| **Supply**                     | `GET /api/v1/sites/{site_id}/supply-events`                                 | Resident / Manager                   | Filter `?status=`, `?limit=`, `?offset=`                                                                                                   |
|                                | `POST / PATCH /api/v1/sites/{site_id}/supply-events[/{event_id}]`           | Manager                              | Schedule/confirm/delay/arrive/cancel                                                                                                       |
| **Suppliers**                  | `GET / POST /api/v1/sites/{site_id}/suppliers`                              | Manager                              | Fictional demo suppliers (`is_fictional: true`); `?required_liters=` returns ranked `comparison`                                           |
| **Incidents**                  | `GET /api/v1/sites/{site_id}/incidents`                                     | Resident (sanitized) / Manager       | Filter `?status=open\|resolved`, `?limit=`, `?offset=`                                                                                     |
|                                | `POST /api/v1/sites/{site_id}/incidents/{incident_id}/resolve`              | Manager                              | Requires non-empty `note`; never clears physical interlock                                                                                 |
| **Agent Operations**           | `POST /api/v1/sites/{site_id}/agent-runs`                                   | Manager or `X-Scheduler-Secret`      | Bounded Gemini ADK run (8 tool cap, 60s timeout, 300s debounce, idempotent); scheduler restricted to `scheduled_check` / `verify_recovery` |
|                                | `GET /api/v1/sites/{site_id}/agent-runs`                                    | Manager                              | Paginated run history (`?limit=`, `?offset=`)                                                                                              |
|                                | `GET /api/v1/sites/{site_id}/agent-runs/{run_id}`                           | Manager                              | Run + sanitized `actions` (never hidden reasoning)                                                                                         |
| **Procurements**               | `GET /api/v1/sites/{site_id}/procurements`                                  | Manager                              | Filter `?status=`, includes `supplier_is_fictional`                                                                                        |
|                                | `POST /api/v1/sites/{site_id}/procurements/{procurement_id}/decision`       | Manager                              | `approve` \| `reject` (`409` if not `draft`)                                                                                               |
| **Pump Commands**              | `GET /api/v1/sites/{site_id}/pump-commands[/{command_id}]`                  | Manager                              | Filter `?pump_id=`, `?status=`, `?limit=`, `?offset=`                                                                                      |
|                                | `POST /api/v1/sites/{site_id}/pump-commands`                                | Manager                              | Idempotent; `STOP` always allowed + increments barrier + cancels `START`s; `START` safety-gated                                            |
| **Recovery & Reports**         | `GET /api/v1/sites/{site_id}/recovery-runs`                                 | Resident / Manager                   | Paginated recovery run verification history                                                                                                |
|                                | `GET /api/v1/sites/{site_id}/reports`                                       | Resident / Manager                   | `?from=&to=` UTC; deterministic refill/noise-excluding `fresh_consumption_liters`                                                          |
| **Simulation**                 | `POST /api/v1/sites/{site_id}/simulation/events`                            | Manager (`simulation` only)          | Returns `403 SIMULATION_ONLY_ENDPOINT` on `real` sites                                                                                     |
| **Device Protocol**            | `POST /api/v1/devices/{device_id}/telemetry`                                | Device (`X-Device-Secret`)           | Deduplicated, assignment-checked, monotonic state                                                                                          |
|                                | `GET /api/v1/devices/{device_id}/commands/next`                             | Device (`X-Device-Secret`)           | `STOP`-prioritized leased command (`no-store`)                                                                                             |
|                                | `POST /api/v1/devices/{device_id}/commands/{command_id}/ack`                | Device (`X-Device-Secret`)           | Strict state machine + recovery settlement trigger                                                                                         |

---

## 7. Gate 2B Agent Execution & Audit Timeline Contract

### 7.1 Execute Bounded Agent Run (`POST /api/v1/sites/{site_id}/agent-runs`)

- **Access**:
  - `manager` (`Authorization: Bearer <supabase_access_token>`) for all 7 triggers.
  - Authenticated scheduler (`X-Scheduler-Secret`) strictly for `trigger IN ("scheduled_check", "verify_recovery")` (other triggers return `403 SCHEDULER_TRIGGER_FORBIDDEN`).
  - `resident` receives `403 FORBIDDEN` on `POST /agent-runs`, `GET /agent-runs`, and `GET /agent-runs/{run_id}`.
- **Caching**: Always returns `Cache-Control: no-store, max-age=0` and `Pragma: no-cache`.
- **Execution Guardrails**: Synchronous bounded Gemini ADK run (max `8` attempted tool calls across `succeeded`/`denied`/`failed`, max `10` LLM calls, `60s` wall-clock timeout, short-lived DB transactions).
- **Idempotency & Debounce**:
  - Always generate a fresh unique `idempotency_key` (e.g., `ui-manual-<uuid>`) per distinct user click; reuse the same key ONLY when safely retrying the exact same request after a network drop.
  - Replaying the same `(site_id, idempotency_key)` with the same `trigger` returns `200 OK` with `"idempotent_replay": true`.
  - Reusing the same `idempotency_key` with a different `trigger` returns `409 IDEMPOTENCY_KEY_CONFLICT`.
  - Automated triggers (`low_reserve`, `supply_delay`, `recovery_opportunity`, `scheduled_check`) are debounced within `300s` per site (`200 OK`, `run.status: "debounced"`, `actions: []`). `manual_review`, `leak`, and `verify_recovery` bypass debounce.

#### Request Example

```http
POST /api/v1/sites/11111111-1111-4111-8111-111111111111/agent-runs HTTP/1.1
Authorization: Bearer <supabase_access_token>
Content-Type: application/json

{
  "trigger": "low_reserve",
  "idempotency_key": "ui-run-20261203-01"
}
```

#### Response Example (`201 Created` on new run, `200 OK` on replay or debounce)

```json
{
  "run": {
    "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    "site_id": "11111111-1111-4111-8111-111111111111",
    "trigger": "low_reserve",
    "status": "completed",
    "idempotency_key": "ui-run-20261203-01",
    "triggered_by": "00000000-0000-4000-8000-000000000001",
    "model_name": "gemini-3.1-flash-lite",
    "provider": "vertex_ai",
    "tool_calls_count": 4,
    "summary": "Observed low reserve with 12.80 L shortfall. Created a draft procurement for 15.00 L (PKR 187.50) with Fictional Karachi Demo Tankers awaiting manager approval.",
    "error_code": null,
    "error_message": null,
    "started_at": "2026-11-30T10:15:00Z",
    "completed_at": "2026-11-30T10:15:06Z",
    "created_at": "2026-11-30T10:15:00Z"
  },
  "actions": [
    {
      "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      "run_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      "sequence_no": 1,
      "tool": "get_water_state",
      "args": {},
      "result": { "site_mode": "real", "reserve_liters": 5.0 },
      "status": "succeeded",
      "duration_ms": 14,
      "created_at": "2026-11-30T10:15:01Z"
    },
    {
      "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
      "run_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      "sequence_no": 2,
      "tool": "calculate_water_plan",
      "args": {},
      "result": { "plan_status": "degraded_stale_readings", "shortfall_liters": 12.8 },
      "status": "succeeded",
      "duration_ms": 18,
      "created_at": "2026-11-30T10:15:02Z"
    },
    {
      "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
      "run_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      "sequence_no": 3,
      "tool": "compare_tanker_suppliers",
      "args": { "required_liters": 12.8 },
      "result": { "currency": "PKR", "options": [] },
      "status": "succeeded",
      "duration_ms": 11,
      "created_at": "2026-11-30T10:15:03Z"
    },
    {
      "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
      "run_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      "sequence_no": 4,
      "tool": "create_procurement_request",
      "args": {
        "supplier_id": "55555555-5555-4555-8555-555555555551",
        "liters": 15.0,
        "rationale": "Projected shortfall before reserve breach; awaiting manager approval."
      },
      "result": {
        "procurement_id": "66666666-6666-4666-8666-666666666661",
        "status": "draft",
        "requires_human_approval": true,
        "external_order_placed": false
      },
      "status": "succeeded",
      "duration_ms": 22,
      "created_at": "2026-11-30T10:15:05Z"
    }
  ],
  "idempotent_replay": false
}
```

### 7.2 Run Status & Error Handling Matrix

| Condition / `run.status` | HTTP | UI Handling Guidance |
| --- | --- | --- |
| `"completed"` | `201` (or `200` on replay) | Show `run.summary`, tool step count (`tool_calls_count / 8`), and refresh `/procurements`, `/incidents`, `/pump-commands`, and `/state` if mutating tools succeeded. |
| `"debounced"` | `200` | Show non-error info toast explaining automated trigger was debounced within `300s`; allow `manual_review` if manager wants immediate re-evaluation. |
| `"timed_out"` | `201` | Show amber warning with `run.error_code` (`AGENT_RUN_TIMEOUT`) and render any preserved `actions` that committed prior to timeout. |
| `"failed"` | `201` | Show non-blocking error banner using safe `run.error_code` (`GEMINI_QUOTA_EXCEEDED`, `GEMINI_UNAVAILABLE`, `GEMINI_AUTH_ERROR`, `AGENT_EXECUTION_ERROR`); remind user deterministic endpoints (`/state`, `/forecast`, `/suppliers`, `/pump-commands`) remain available. |
| `AGENT_RUN_IN_PROGRESS` | `409` | Disable duplicate trigger clicks while a run is active (`details.active_run_id`); poll `GET /agent-runs/{active_run_id}` once completed. |
| `IDEMPOTENCY_KEY_CONFLICT` | `409` | Generate a new `idempotency_key` for distinct triggers. |
| `SERVICE_UNAVAILABLE` | `503` | Gemini/Vertex AI or DB runtime configuration unavailable; keep deterministic screens usable. |

### 7.3 Audit Timeline Integration (`GET /agent-runs` & `GET /agent-runs/{run_id}`)

- **History list**: `GET /api/v1/sites/{site_id}/agent-runs?limit=20&offset=0` returns `{"runs": [AgentRunOut, ...]}` ordered newest first.
- **Run detail + timeline**: `GET /api/v1/sites/{site_id}/agent-runs/{run_id}` returns `{"run": AgentRunOut, "actions": [AgentActionOut, ...]}` with `actions` ordered ascending by `sequence_no` (`1..8`).
- **Rendering rules for the `AI operations` screen**:
  - Render each action as a timeline step with `sequence_no`, `tool`, `duration_ms`, sanitized `args` / `result` JSON disclosures, and status badge (`succeeded` = green, `denied` = amber policy block, `failed` = red validation/tool error).
  - Never invent or render hidden chain-of-thought; only `run.summary` and persisted sanitized `actions` are exposed.
  - Cross-link created artifacts via `run_id` (`procurements[].run_id`, `incidents[].run_id`, `commands[].run_id`) and honor truthfulness flags (`requires_human_approval: true`, `supplier_is_fictional: true`, `physical_execution_verified: false`).

---

## 8. Representative Synthetic Mock Fixtures (`docs/fixtures/`)

All 6 fixtures under `docs/fixtures/` are explicitly tagged `"synthetic_fixture": true` and `"data_notice": "SYNTHETIC MOCK DATA — NOT LIVE TELEMETRY"`:

1. [smart_normal.json](./fixtures/smart_normal.json) — healthy `real` / `sensor` fresh tank, unlocked bench pump
2. [smart_shortage_stale.json](./fixtures/smart_shortage_stale.json) — stale sensor + active shortage + `forecast` + `supplier_comparison` + fictional supplier draft awaiting approval + synthetic `agent_run` audit timeline example
3. [smart_leak_locked.json](./fixtures/smart_leak_locked.json) — wet probe leak, `locked: true`, critical open `leak` incident
4. [circular_recovery_verified.json](./fixtures/circular_recovery_verified.json) — 3 calibrated tanks, approved non-potable reuse, verified recovery run, `forecast` showing 4-way capped substitution
5. [simulation_mode.json](./fixtures/simulation_mode.json) — `mode: "simulation"`, `source: "simulated"` banner state
6. [unknown_missing_data.json](./fixtures/unknown_missing_data.json) — disconnected sensor (`current_liters: null`, `stale: true`, `forecast.plan_status: "degraded_sensor_fault"`)

---

## 9. Submission Integration Handover (Digital Twin, Physical Prototype & Single-Origin Hosting)

### 9.1 Demonstration Site Discovery (`GET /api/v1/sites`)

After signing in with Supabase Auth (`Authorization: Bearer <access_token>`), call `GET /api/v1/sites`. The seeded demo workspace provides two strictly isolated sites:

1. **`AquaLoop Digital Twin`** (`mode: "simulation"`, `demo_scale_label: "hostel_digital_twin"`):
   - 3 calibrated tanks (`fresh` 1000 L, `grey` 500 L, `recovered` 500 L) with baseline `source: "simulated"` consumption history (`~40 L/h`), municipal supply schedule (`scheduled` + `delayed`), fictional tanker suppliers (`is_fictional: true`), virtual controller (`device_kind: "virtual"`), and commissioned virtual recovery pump (`pump_role: "recovery"`, `autonomous_allowed: true`).
2. **`AquaLoop Physical Prototype`** (`mode: "real"`, `demo_scale_label: "bench_demo"`):
   - 1 manual bench container (`fresh` 20 L, `is_calibrated: false`, `sensor_health: "unknown"`), registered ESP32 device (`device_kind: "esp32"`, zero ultrasonic `device_tanks` bindings), supervised `bench_test` pump (`autonomous_allowed: false`, `max_runtime_seconds: 30`), and fictional bench demo suppliers.
   - **Never** send `/simulation/events` to this `real` site (`403 SIMULATION_ONLY_ENDPOINT`).

### 9.2 Simulated Circular Recovery End-to-End Flow (`mode: "simulation"` ONLY)

`POST /api/v1/sites/{site_id}/simulation/events` now supports an optional backward-compatible `command_id` field and executes full virtual-device command transitions on `pump_complete` and `pump_fail`:

1. **Enqueue recovery `START`**:
   - Manager calls `POST /api/v1/sites/{site_id}/pump-commands` (`action: "start"`, `duration_seconds`, `idempotency_key`) **OR** triggers Gemini ADK agent (`POST /api/v1/sites/{site_id}/agent-runs` with `trigger: "recovery_opportunity"`).
   - Backend creates the command (`status: "pending"`) and a `recovery_runs` record (`status: "pending_verification"`).
2. **Execute virtual pump completion**:
   - Call `POST /api/v1/sites/{site_id}/simulation/events`:
     ```json
     {
       "type": "pump_complete",
       "pump_id": "<RECOVERY_PUMP_UUID>",
       "command_id": "<OPTIONAL_COMMAND_UUID>",
       "liters": 40.0,
       "details": { "settlement_seconds": 0 }
     }
     ```
   - `command_id` is optional (when omitted, the backend selects the pump's active command prioritizing `STOP` over `START`).
   - `liters` is optional (when omitted, transfers `duration_seconds * 0.50 L`, bounded by source level and destination headroom).
   - `details.simulate_no_flow: true` simulates a zero-transfer run (for demonstrating `unverified` + `recovery_unverified` incident).
   - Backend transitions the command legally to `"completed"`, persists two `source: "simulated"` post-completion tank readings (`grey` drop + `recovered` rise), sets `recovery_runs.physical_completed_at` and `verify_after_utc`, and keeps `recovery_runs.status = "pending_verification"` (never fabricates `"verified"`).
   - Replaying `pump_complete` on the same `command_id` is idempotent (`summary.idempotent_replay: true`, `water_transferred_liters: 0.0`).
   - `type: "pump_fail"` transitions the active `START` command to `"failed"`, marks the `recovery_run` `"failed"`, locks the virtual pump (`locked: true`), and opens a critical `pump_fault` incident (`details.simulated: true`).
   - If a `STOP` command is pending on the pump, `pump_complete` prioritizes and completes `STOP`, supersedes older `START` commands, preserves any active `locked` state, and transfers `0.0 L`.
3. **Verify recovery using real Gemini ADK `verify_operation`**:
   - Call `POST /api/v1/sites/{site_id}/agent-runs` with `{"trigger": "verify_recovery", "idempotency_key": "ui-verify-<uuid>"}`.
   - The agent inspects `pending_recovery_runs` via `get_water_state()`, calls `verify_operation(command_id=...)`, verifies the actual persisted simulated tank deltas, and persists `recovery_runs.status = "verified"` (or `"partial"` / `"unverified"`). Refresh `/state`, `/forecast`, `/recovery-runs`, and `/reports`.

### 9.3 Real Physical Prototype: Manual Readings & Live ESP32 Wetness Telemetry

- **Manual tank levels**: Managers record bench container readings via `POST /api/v1/sites/{site_id}/readings`:
  ```json
  {
    "tank_id": "<BENCH_FRESH_TANK_UUID>",
    "current_liters": 12.0
  }
  ```
  - Persists `source: "manual"` while leaving `tanks.sensor_health = "unknown"` (honest indicator that no ultrasonic level sensor is attached).
  - UI must badge these readings as `Manual` (never `Sensor` or `Simulated`).
- **Live ESP32 telemetry**: The ESP32 posts `tanks: []` (Stage B ultrasonic disabled) alongside real `leak_detected`, `faults`, `physical_reset_cleared`, and `pumps: [{id, status, locked, lock_reason, fault_flags}]`.
- **Supervised bench pump `START` / `STOP`**:
  - Managers can issue supervised `START` (`duration_seconds <= 30`) via `POST /api/v1/sites/{site_id}/pump-commands` when the bench container has a fresh `source: "manual"` reading, the ESP32 is active, unlocked, and dry (`leak_detected: false`), and no `leak`/`pump_fault` incident is open.
  - Wetting the physical capacitive probe immediately latches `FAULT_LOCKED` on the ESP32, cuts the relay locally (`<= 100 ms`), and surfaces `locked: true` + critical `leak` incident in `/state` and `/incidents`. Resolving the incident in UI never unlocks the physical hardware.

### 9.4 Single-Origin Production Hosting

- When compiled static assets exist at `frontend/dist` (or `FRONTEND_DIST_DIR`), FastAPI serves `/` and SPA client routes directly on the same origin as `/api/v1/*`.
- Missing `/api/*` paths always return JSON `404 NOT_FOUND` (never `index.html`) with `Cache-Control: no-store, max-age=0`.
- Keep `VITE_API_BASE_URL=/api/v1` for both local Vite dev proxy and single-origin Cloud Run deployment.

