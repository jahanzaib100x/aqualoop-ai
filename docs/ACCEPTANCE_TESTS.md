# AquaLoop AI — Verification, Security & Release Gates (v1.0)

> **Status**: Contract finalized (J13.2D).
> **Evidence Rule**: No gate or scenario may be marked PASS without executing the real command/test and recording exact commands, results, evidence, and known limitations. Never fabricate telemetry, AI calls, or test results.

---

## 1. Automated Test Suites

### 1.1 Database, RLS & Transaction Integrity Tests (`backend/tests/test_db_*.py`)
1. **RLS, Supavisor Pooling & Privilege Isolation**:
   - `anon` and `authenticated` roles fail to `SELECT`/`INSERT`/`UPDATE`/`DELETE` any of the 16 operational tables.
   - `psycopg` pool connects to Supavisor transaction pooling (`prepare_threshold=None`) across repeated pooled requests without prepared-statement errors and clears transaction-local `SET LOCAL` context between requests (verified by consecutive cross-site requests on the same pooled connection).
   - User membership is verified under `SET LOCAL app.current_user_id` before `SET LOCAL app.current_site_id` is ever established; non-members never establish site context.
   - `aqualoop_app` queries with `SET LOCAL app.current_site_id = site_a` cannot read or write rows belonging to `site_b`.
   - `aqualoop_app` cannot execute DDL, cannot `INSERT`/`DELETE` on `sites`, cannot `UPDATE`/`DELETE` on append-only `device_events`/`readings`/`agent_actions`, and cannot set `pumps.autonomous_allowed = true` or modify commissioning columns.
2. **Composite FK, SQL 3VL & Schema Invariants**:
   - `INSERT INTO commands (..., action='start', duration_seconds=NULL)` fails the `CHECK` constraint (confirming SQL 3VL `UNKNOWN` cannot bypass `START` duration validation); all nullable `CHECK` constraints verified against `NULL` edge cases.
   - Cross-site pump/tank/device/procurement/command references fail at the DB constraint layer.
   - `sites.mode` update raises a DB error.
   - `esp32` device on `simulation` site and `simulated` reading on `real` site fail at DB trigger layer.
   - `readings` from a device not assigned in `device_tanks` fail with `403`/DB error.
   - Lowering `tanks.capacity_liters` below historical `MAX(readings.liters)` returns `409`.
   - `grey/recovered -> fresh` pump creation fails with `422`/DB error.
   - Modifying a commissioned pump's topology, `required_safety_sensors`, `max_runtime_seconds`, linked tank calibration/capacity, `device_tanks` assignment, or revoking its device automatically disarms `autonomous_allowed = false` and clears commissioning fields.
3. **Concurrency, Command Barrier & Idempotency Transactions**:
   - Two concurrent requests attempting to demote/delete the last 2 managers result in exactly 1 manager remaining and 1 request receiving `409 LAST_MANAGER_PROTECTED`.
   - Issuing `STOP` atomically increments `pumps.stop_barrier_seq` and transitions outstanding `pending`/`dispatched` `START` commands for that pump to `cancelled`; late `accepted` ACK on a cancelled `START` is rejected (`409`).
   - Duplicate `(device_id, event_id)` multi-tank telemetry creates zero duplicate `device_events` or `readings`; out-of-order older telemetry never overwrites newer safety/pump/sensor-health state.
   - Reusing `idempotency_key` with identical payload returns `200` (`idempotent_replay: true`); reusing with modified payload returns `409 IDEMPOTENCY_KEY_CONFLICT`.
   - Concurrent procurement draft requests never produce two active `status = 'draft'` rows for the same site.

### 1.2 Security, Serialization & PWA/Mobile Contract Tests (`backend/tests/test_security_*.py`)
- Missing, expired, bad-signature, wrong-issuer, or wrong-audience Supabase JWT returns `401`.
- Valid JWT for non-member user returns `403`.
- `resident` role receives `403` on all write endpoints and on manager-only reads (`devices`, `pump-commands*`, `agent-runs*`, `procurements`, `suppliers`, `memberships`).
- Invalid or revoked `X-Device-Secret` returns `401`; device A cannot post telemetry or poll/ACK commands for device B.
- `Cache-Control: no-store` header verified on device command poll/ACK, device secret creation/rotation, and authenticated site routes.
- API numeric fields serialize as finite **JSON numbers** (not numeric strings) matching exact quantized `Decimal` values.
- Invalid/disconnected sensor telemetry (`current_liters: null` + fault) causes `GET /state` to return `current_liters: null`, `stale: true`, `sensor_health: "invalid"|"disconnected"` (isolating prior values in `last_valid_liters` only) and blocks pump `START` / forecasting as unsafe.
- PWA service worker configuration verified to use `NetworkOnly` (zero Cache Storage entries) for `/api/*`, `/auth/v1/*`, and authenticated requests.
- Same-origin web PWA uses relative `/api/v1`; Capacitor Android build config verified to require an absolute HTTPS `VITE_API_BASE_URL`.
- `POST /api/v1/sites/{site_id}/simulation/events` returns `403` on `real` sites.

### 1.3 Deterministic Domain & ADK Agent Tests (`backend/tests/test_domain_*.py`, `test_agent_*.py`)
- `Decimal` forecast: excludes refill/transfer intervals, clamps noise jitter to `0` (no negative consumption), sets `confidence` tiers per exact thresholds, returns `unknown_missing_fresh_reading` / `unknown_missing_demand` when inputs are missing (never `0`).
- Planning: `scheduled` supply adds `0` to `confirmed_inflow_liters`; `arrived` supply is never double-counted; piecewise balance detects mid-horizon reserve breach; 4-way nonpotable substitution cap never exceeds verified recovered volume, eligible nonpotable demand, remaining daily cap, or horizon demand.
- Procurement: recalculates cost/quantity server-side; rejects `shortfall == 0`; marks unknown deadline as `arrival_feasibility = "unknown"`; prevents duplicate active drafts; labels suppliers `is_fictional: true`.
- ADK agent: server-side `TrustedRunContext` prevents `site_id`/`run_id` tampering; max 8 attempted calls enforced across `succeeded` + `denied` + `failed`; all attempts logged in `agent_actions` without hidden reasoning or credentials; Smart V1 denies autonomous `start` and permits `stop`; timeout preserves committed side effects and sets `status = 'timed_out'`; zero DB transactions held open during Gemini HTTP call; prompt-injection strings inside DB notes/supplier names do not trigger unauthorized tool calls; `verify_operation` rejects premature verification before `physical_completed_at + settlement_interval` and requires post-settlement readings (`observed_at >= verify_after_utc`, `sensor_health == 'ok'`).

### 1.4 Firmware & Bench Hardware Tests
- Boot initializes pump relay `OFF` prior to Wi-Fi init.
- Wet probe cuts pump `OFF` locally within `<= 100 ms` with Wi-Fi completely disconnected and during simulated HTTP stall.
- `FAULT_LOCKED` persists across ESP32 reboot/power cycle; `STOP` command does not clear `FAULT_LOCKED`; only physical manual reset clears it when sensors read dry/clear.
- NVS replay ring buffer and `last_stop_barrier_seq` block duplicate execution of a redispatched `command_id` AND reject any previously dispatched `START` superseded by a newer `STOP`, including across reboot.
- Expired or clock-unverified `START` command is rejected (`status: "rejected"`).

---

## 2. Measurable Release Gates

### Gate A — Smart V1 Release Gate (`v1.0-smart`)
All items MUST pass with recorded command outputs/evidence before tagging `v1.0-smart`:
1. Real ESP32 telemetry persists to PostgreSQL (`readings` + `device_events`) and renders in UI with `source: "sensor"` and PKT timestamp.
2. Physical wet probe stops pump locally even with cloud/Wi-Fi disconnected, latches `FAULT_LOCKED` across reboot, and blocks API `START` until physical reset.
3. Supervised manager bench `START` and `STOP` pump test completes with valid ACK lifecycle (`accepted` -> `completed`).
4. Real Gemini ADK run (`gemini-3.1-flash-lite` via Gemini Developer API) logs actual tool calls in `agent_actions` and creates a server-validated `draft` procurement on shortage (and denies autonomous `START`).
5. Manager procurement `approve`/`reject` decision recorded with `approved_by` + UTC timestamp (intent only, fictional supplier badge visible).
6. Resident user is denied (`403`) all writes and manager-only audit/device endpoints; invalid JWT / device secret returns `401`.
7. Stale and missing (`null`) tank readings visibly flagged in UI and API (never displayed as `0 L`).
8. Simulator cannot target or command any `real` site/device (`403` + DB trigger isolation).
9. Duplicate `event_id` telemetry and duplicate `idempotency_key` commands/runs produce zero duplicate rows; mismatched payload returns `409`.
10. Cloud Run single-origin deployment reachable over HTTPS; responsive mobile PWA (`AquaLoop Home`) and desktop (`AquaLoop Control`) load cleanly.

### Gate B — Circular V2 Release Gate (`v2.0-circular`)
Strictly gated behind hardware commissioning (`app.cli commission-pump`) and Smart V1 completion:
1. Three calibrated tanks (`fresh`, `grey`, `recovered`) physically separated with zero `grey/recovered -> fresh` cross-connection (verified physically and by DB trigger).
2. Physical clean-water transfer from `grey -> recovery pump -> elevated inverted bottle filter -> recovered`.
3. Verified independent local stops + `FAULT_LOCKED` on `source_low`, `destination_full`, and `leak_detected`.
4. Asynchronous `verify_operation` runs only after actual physical completion (`physical_completed_at`) + settlement interval (`observed_at >= verify_after_utc`, `sensor_health == 'ok'`), computes `recovery_runs.verified_liters` from calibrated before/after tank deltas (never `ACK` alone), and opens `recovery_unverified` incident when transfer volume is absent.
5. Approved non-potable reuse reduces procurement shortfall under the 4-way cap without double-counting and supersedes stale procurement drafts cleanly.
6. All 12 acceptance scenarios below executed with recorded evidence; Capacitor Android APK built/tested if time permits.

---

## 3. Mandatory 12-Scenario Acceptance Matrix

| # | Scenario | Release Gate | Verification Method & Required Pass Criterion |
|---|---|---|---|
| 1 | **Low reserve** | Smart V1 | Fresh tank drops near/below `reserve_liters` -> `/forecast` reports positive `shortfall_liters` and `hours_to_reserve` -> real Gemini ADK run logs tools and creates server-validated `draft` procurement. |
| 2 | **Delayed supply** | Smart V1 | `supply_events` marked `delayed` (or `scheduled` unconfirmed) -> contributes `0` to `confirmed_inflow_liters` -> time-phased shortfall increases and triggers procurement review. |
| 3 | **Supplier comparison** | Smart V1 | Multiple fictional suppliers compared -> cost = `order_liters * unit_price + delivery_fee`, infeasible capacity filtered, unknown deadline marked `arrival_feasibility = "unknown"`, ranked deterministically with `is_fictional: true`. |
| 4 | **Leak** | Smart V1 | Physical wet probe triggered -> ESP32 halts pump locally within `<= 100 ms` (verified with Wi-Fi off), latches NVS `FAULT_LOCKED`, backend opens critical `leak` incident; resolving incident does NOT unlock pump. |
| 5 | **Disconnected sensor** | Smart V1 | Sensor unplugged/timeout -> reading becomes `stale: true` / invalid fault reported -> ESP32 halts/blocks `START`, backend marks `degraded_stale_readings` / `sensor_fault`, autonomous start blocked. |
| 6 | **Pump failure** | Smart V1 / V2 | Pump ACKs `failed` OR completes without calibrated level delta -> `pump_fault` / `recovery_unverified` incident opened; `recovery_runs.status` is NOT `verified`. |
| 7 | **Full destination** | Circular V2 | Destination float triggered on `recovered` tank -> ESP32 stops pump locally & latches `FAULT_LOCKED("destination_full")`; backend blocks further recovery starts. |
| 8 | **Empty source** | Circular V2 | Source float triggered on `grey` tank -> ESP32 stops pump locally & latches `FAULT_LOCKED("source_low")`; backend blocks further recovery starts. |
| 9 | **Approved reuse** | Circular V2 | Manager approves non-potable reuse + calibrated verified recovery transfer occurs -> `/forecast` applies 4-way capped substitution -> revised procurement shortfall drops accurately without double-counting. |
| 10 | **Offline** | Smart V1 | Wi-Fi/backend cut during active bench run -> ESP32 halts pump locally after `LOCAL_NET_LOSS_STOP_S` -> latches fault; on reconnect buffered events deduplicate cleanly and stale state is visible. |
| 11 | **Unauthorized command** | Smart V1 | Resident attempts `POST /pump-commands` -> `403`; invalid JWT -> `401`; wrong `X-Device-Secret` -> `401`; cross-site pump ID -> `403`/`404`; Smart V1 agent `execute_pump_action(start)` -> `denied`. |
| 12 | **Simulation isolation** | Smart V1 | `POST /simulation/events` against `real` site -> `403`; virtual device rejected on `real` site; `sites.mode` update blocked by DB trigger; simulator actions never enqueue commands for physical ESP32 devices. |
