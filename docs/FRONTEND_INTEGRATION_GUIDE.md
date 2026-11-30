# AquaLoop AI — Frontend Integration Guide (Gate 1C)

> **Source of Truth**: [docs/openapi.v1.json](./openapi.v1.json) (generated directly from FastAPI) and [docs/API_CONTRACT.md](./API_CONTRACT.md).
> **Frontend Handoff Scope**: All Gate 1C functional backend APIs (33 paths / 43 operations) are implemented and ready for integration. Gate 2 deterministic forecasting/planning and Gemini ADK orchestration endpoints are explicitly listed as pending below.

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
    - `resident` receives `403 FORBIDDEN` on manager-only reads: `/memberships`, `/devices`, `/suppliers`, `/procurements`, `/pump-commands*`, `/agent-runs*`.
    - `GET /sites/{site_id}/state`: `devices` is populated for `manager` and `null` for `resident`.
    - `GET /sites/{site_id}/pumps` and `GET /sites/{site_id}/incidents`: `resident` receives sanitized projections without internal commissioning/device diagnostic details.
- **Device endpoints (`/api/v1/devices/{device_id}/...`)**:
  - Authenticate exclusively with `X-Device-Secret: aql_dev_...` (never `Authorization: Bearer`).

---

## 3. Data Provenance, Numbers, Nulls & Timezones

- **Numbers**: All liters, rates, and PKR amounts are computed in PostgreSQL `NUMERIC` / Python `Decimal` and serialized as finite **JSON numbers** (never quoted strings, never `NaN`/`Infinity`).
- **Timestamps**: All API timestamps are UTC ISO8601 (`YYYY-MM-DDTHH:MM:SSZ`). Convert to `Asia/Karachi (PKT)` strictly in the UI layer.
- **Reading source labels**: Always badge tank readings using `source` (`"sensor"` | `"manual"` | `"simulated"`) alongside `mode` (`"real"` | `"simulation"`), `stale`, and `demo_scale_label`.
- **Invalid / disconnected / missing sensor hygiene**:
  - Missing, invalid, or disconnected readings are ALWAYS `null` — **never render `0 L`**.
  - When `sensor_health` is `"invalid"` or `"disconnected"` (or no reading exists), `current_liters`, `source`, and `observed_at` are `null` and `stale` is `true`, while any older measurement is isolated in `last_valid_liters` / `last_valid_observed_at`.
- **Fictional suppliers**: Always badge `suppliers` and `procurements` using `is_fictional: true` / `supplier_is_fictional: true`. Procurement approvals record manager intent only; no external orders or payments occur.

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

| HTTP | Code(s) | Meaning |
|---|---|---|
| `401` | `UNAUTHENTICATED` | Missing, expired, malformed, or invalid JWT / invalid or revoked `X-Device-Secret` |
| `403` | `FORBIDDEN`, `SIMULATION_ONLY_ENDPOINT` | Non-member, resident accessing manager-only or write route, simulation event on `real` site, unassigned device tank |
| `404` | `NOT_FOUND` | Resource missing in authorized site |
| `409` | `CONFLICT`, `IDEMPOTENCY_KEY_CONFLICT`, `PUMP_LOCKED`, `LAST_MANAGER_PROTECTED`, `CAPACITY_BELOW_HISTORICAL_MAX`, `INVALID_COMMAND_TRANSITION` | Conflict, locked pump, duplicate/mismatched idempotency key, already resolved/decided state |
| `422` | `VALIDATION_ERROR`, `SAFETY_PRECONDITION_FAILED` | Schema error, immutable field (`mode`, `kind`, commissioning fields), reading > capacity, unsafe `START` precondition |
| `501` | `NOT_IMPLEMENTED` | Gate 2 feature explicitly requested before Gate 2 release (e.g., `?required_liters=` on `GET /suppliers`) |
| `503` | `SERVICE_UNAVAILABLE` | Database or JWKS key service unavailable |

---

## 5. Implemented Endpoints Ready for Integration (Gate 1C — 43 Operations)

| Group | Method & Path | Access | Notes |
|---|---|---|---|
| **Health** | `GET /api/v1/health` | Public | `{status, service, utc_now, db_reachable}` |
| **Sites** | `GET /api/v1/sites` | User | Own sites with `mode` and `role` |
| | `GET /api/v1/sites/{site_id}/settings` | Resident / Manager | Full site settings |
| | `PATCH /api/v1/sites/{site_id}/settings` | Manager | Rejects `mode` (`422`) |
| **Memberships** | `GET / POST /api/v1/sites/{site_id}/memberships` | Manager | Resident `403`; duplicate `409` |
| | `PATCH / DELETE /api/v1/sites/{site_id}/memberships/{membership_id}` | Manager | Last manager protected (`409`) |
| **Tanks** | `GET /api/v1/sites/{site_id}/tanks` | Resident / Manager | Deterministic order |
| | `POST /api/v1/sites/{site_id}/tanks` | Manager | Creates tank |
| | `PATCH /api/v1/sites/{site_id}/tanks/{tank_id}` | Manager | Rejects `kind`; capacity < max reading `409` |
| **Devices** | `GET / POST /api/v1/sites/{site_id}/devices` | Manager | `POST` returns one-time `device_secret` (`no-store`); never returns `secret_hash` |
| | `POST /api/v1/sites/{site_id}/devices/{device_id}/rotate-secret` | Manager | Returns new one-time `device_secret` (`no-store`) |
| | `POST /api/v1/sites/{site_id}/devices/{device_id}/revoke` | Manager | Revokes device & auto-disarms linked pumps |
| | `POST / DELETE /api/v1/sites/{site_id}/devices/{device_id}/tanks/{tank_id}` | Manager | Sensor-to-tank authorization assignment |
| **Pumps** | `GET /api/v1/sites/{site_id}/pumps` | Resident (sanitized) / Manager | Commissioning fields omitted for resident |
| | `POST / PATCH /api/v1/sites/{site_id}/pumps[/{pump_id}]` | Manager | Blocks `grey/recovered -> fresh`; rejects commissioning flags |
| | `POST /api/v1/sites/{site_id}/pumps/{pump_id}/disarm` | Manager | Sets `autonomous_allowed = false` |
| **State & Readings** | `GET /api/v1/sites/{site_id}/state` | Resident (`devices: null`) / Manager | Enforces stale & invalid/disconnected `null` rules |
| | `POST /api/v1/sites/{site_id}/readings` | Manager | Manual reading (`source: "manual"`, clock skew <= 60s) |
| **Supply** | `GET /api/v1/sites/{site_id}/supply-events` | Resident / Manager | Filter `?status=`, `?limit=`, `?offset=` |
| | `POST / PATCH /api/v1/sites/{site_id}/supply-events[/{event_id}]` | Manager | Schedule/confirm/delay/arrive/cancel |
| **Suppliers** | `GET / POST /api/v1/sites/{site_id}/suppliers` | Manager | Fictional demo suppliers (`is_fictional: true`); `?required_liters=` returns `501` until Gate 2 |
| **Incidents** | `GET /api/v1/sites/{site_id}/incidents` | Resident (sanitized) / Manager | Filter `?status=open\|resolved`, `?limit=`, `?offset=` |
| | `POST /api/v1/sites/{site_id}/incidents/{incident_id}/resolve` | Manager | Requires non-empty `note`; never clears physical interlock |
| **Agent Audit** | `GET /api/v1/sites/{site_id}/agent-runs` | Manager | Paginated run history (`?limit=`, `?offset=`) |
| | `GET /api/v1/sites/{site_id}/agent-runs/{run_id}` | Manager | Run + sanitized `actions` |
| **Procurements** | `GET /api/v1/sites/{site_id}/procurements` | Manager | Filter `?status=`, includes `supplier_is_fictional` |
| | `POST /api/v1/sites/{site_id}/procurements/{procurement_id}/decision` | Manager | `approve` \| `reject` (`409` if not `draft`) |
| **Pump Commands** | `GET /api/v1/sites/{site_id}/pump-commands[/{command_id}]` | Manager | Filter `?pump_id=`, `?status=`, `?limit=`, `?offset=` |
| | `POST /api/v1/sites/{site_id}/pump-commands` | Manager | Idempotent; `STOP` always allowed + increments barrier + cancels `START`s; `START` safety-gated |
| **Recovery & Reports** | `GET /api/v1/sites/{site_id}/recovery-runs` | Resident / Manager | Paginated recovery run verification history |
| | `GET /api/v1/sites/{site_id}/reports` | Resident / Manager | `?from=&to=` UTC; `fresh_consumption_liters` is `null` until Gate 2 |
| **Simulation** | `POST /api/v1/sites/{site_id}/simulation/events` | Manager (`simulation` only) | Returns `403 SIMULATION_ONLY_ENDPOINT` on `real` sites |
| **Device Protocol** | `POST /api/v1/devices/{device_id}/telemetry` | Device (`X-Device-Secret`) | Deduplicated, assignment-checked, monotonic state |
| | `GET /api/v1/devices/{device_id}/commands/next` | Device (`X-Device-Secret`) | `STOP`-prioritized leased command (`no-store`) |
| | `POST /api/v1/devices/{device_id}/commands/{command_id}/ack` | Device (`X-Device-Secret`) | Strict state machine + recovery settlement trigger |

---

## 6. Pending Endpoints (Scheduled for Gate 2 — Not Faked in Gate 1C)

| Endpoint / Field | Reason Pending | Target Gate |
|---|---|---|
| `GET /api/v1/sites/{site_id}/forecast` | Requires deterministic `Decimal` demand forecasting & time-phased water planning engine (`app/domain/`) | Gate 2 |
| `GET /api/v1/sites/{site_id}/suppliers?required_liters=...` (`comparison`) | Requires deterministic supplier feasibility/ranking engine (`app/domain/suppliers.py`) | Gate 2 |
| `POST /api/v1/sites/{site_id}/agent-runs` | Requires Google ADK `LlmAgent` + 10 server-scoped tools (`app/agent/`) | Gate 2 |
| `GET /api/v1/sites/{site_id}/reports` -> `fresh_consumption_liters` | Currently returns `null` rather than an unverified naive delta; requires Gate 2 refill/noise-excluding consumption engine | Gate 2 |

---

## 7. Representative Synthetic Mock Fixtures (`docs/fixtures/`)

All 6 fixtures under `docs/fixtures/` are explicitly tagged `"synthetic_fixture": true` and `"data_notice": "SYNTHETIC MOCK DATA — NOT LIVE TELEMETRY"`:

1. [smart_normal.json](./fixtures/smart_normal.json) — healthy `real` / `sensor` fresh tank, unlocked bench pump
2. [smart_shortage_stale.json](./fixtures/smart_shortage_stale.json) — stale sensor + active shortage + fictional supplier draft awaiting approval
3. [smart_leak_locked.json](./fixtures/smart_leak_locked.json) — wet probe leak, `locked: true`, critical open `leak` incident
4. [circular_recovery_verified.json](./fixtures/circular_recovery_verified.json) — 3 calibrated tanks, approved non-potable reuse, verified recovery run
5. [simulation_mode.json](./fixtures/simulation_mode.json) — `mode: "simulation"`, `source: "simulated"` banner state
6. [unknown_missing_data.json](./fixtures/unknown_missing_data.json) — disconnected/missing sensor (`current_liters: null`, `stale: true`, `plan_status: "unknown_missing_fresh_reading"`)
