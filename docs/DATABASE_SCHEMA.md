# AquaLoop AI — PostgreSQL Database Schema Contract (v1.0)

> **Status**: Contract finalized (J13.2D). Target engine: PostgreSQL 15+ (Supabase) accessed via Supavisor with `psycopg` (v3) and explicit transactions.
> **Rule**: All timestamps are `TIMESTAMPTZ` in UTC. All volumes are `NUMERIC(12,2)` (liters); monetary values are `NUMERIC(14,2)` / `NUMERIC(10,4)` (PKR). Missing measurements are `NULL`, never `0`.

---

## 1. Database Roles, Privileges & RLS Model

### 1.1 Role Separation
1. **Migration / Admin Role** (`DATABASE_MIGRATION_URL`, Supabase `postgres` owner role with `BYPASSRLS`):
   - Runs `db/migrations/*.sql`, administrative site bootstrap CLI (`app.cli bootstrap-site`), and verified Circular V2 pump commissioning CLI (`app.cli commission-pump`).
   - **Never** used by the running FastAPI application.
2. **Restricted Runtime Role** (`DATABASE_URL`, role `aqualoop_app`):
   - Created with `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`.
   - Connects through Supabase Supavisor transaction pooler (`port 6543`) using `psycopg` (v3) `ConnectionPool` configured with **`prepare_threshold=None`** (disables automatic server-side prepared statements incompatible with Supavisor transaction pooling) and `autocommit=False` explicit short-lived transactions (`BEGIN ... SET LOCAL ... COMMIT`).
   - Subject to `FORCE ROW LEVEL SECURITY` on all 16 operational tables so even a missing `WHERE site_id = ...` clause cannot leak or mutate cross-tenant data.
3. **Supabase Public Client Roles** (`anon`, `authenticated`):
   - Revoked from all operational tables, sequences, and functions in `public`. Zero RLS policies granted -> complete default-deny on direct Supabase Data API (PostgREST) access.

### 1.2 Explicit Grants for `aqualoop_app`
- `USAGE ON SCHEMA public`
- `sites`: `SELECT, UPDATE` only (no `INSERT`, no `DELETE`; trigger blocks `mode` edits).
- `memberships`: `SELECT, INSERT, UPDATE, DELETE` (trigger atomically prevents removing/demoting last `manager`).
- `tanks`, `devices`, `pumps`, `supply_events`, `suppliers`, `agent_runs`, `procurements`, `incidents`, `commands`, `recovery_runs`: `SELECT, INSERT, UPDATE` only (no `DELETE`; deactivate via `status` fields).
- `device_tanks`: `SELECT, INSERT, DELETE` (manager sensor-to-tank mapping).
- `device_events`, `readings`, `agent_actions`: `SELECT, INSERT` only (strictly append-only immutable audit/telemetry ledgers).
- `REVOKE ALL ON ALL TABLES, SEQUENCES, FUNCTIONS IN SCHEMA public FROM anon, authenticated;` and `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;`.

### 1.3 RLS Policies (`ENABLE` + `FORCE ROW LEVEL SECURITY` on all 16 tables)
Because `aqualoop_app` has `NOBYPASSRLS` and tables use `FORCE ROW LEVEL SECURITY`, every backend transaction **must** establish transaction-local context via `SET LOCAL` (safe under Supavisor transaction pooling because `SET LOCAL` resets automatically at transaction end):

- **Strict Membership-First Context Sequence & Teardown**:
  1. For user requests to `/api/v1/sites/{site_id}/...`, set **only** `SET LOCAL app.current_user_id = '<verified_jwt_sub>'` and query `memberships` to confirm membership and role. **Never** set `app.current_site_id` prior to verified membership.
  2. Only after membership/role verification passes, execute `SET LOCAL app.current_site_id = '<site_id>'`.
  3. Between requests (on connection pool return / exception teardown), always `rollback()` any uncommitted transaction and ensure no session-level `SET` variables exist (`SET LOCAL` only; explicitly clear custom GUCs on reset).

- **`memberships`**:
  - `SELECT` (`aqualoop_app`): `user_id = nullif(current_setting('app.current_user_id', true), '')::uuid OR site_id = nullif(current_setting('app.current_site_id', true), '')::uuid`
  - `INSERT / UPDATE / DELETE` (`aqualoop_app`): `site_id = nullif(current_setting('app.current_site_id', true), '')::uuid`
- **`sites`**:
  - `SELECT` (`aqualoop_app`): `id = nullif(current_setting('app.current_site_id', true), '')::uuid OR EXISTS (SELECT 1 FROM memberships m WHERE m.site_id = sites.id AND m.user_id = nullif(current_setting('app.current_user_id', true), '')::uuid)` *(non-recursive: `memberships` policy never queries `sites`)*
  - `UPDATE` (`aqualoop_app`): `id = nullif(current_setting('app.current_site_id', true), '')::uuid`
- **`devices`**:
  - `SELECT` (`aqualoop_app`): `site_id = nullif(current_setting('app.current_site_id', true), '')::uuid OR id = nullif(current_setting('app.current_device_id', true), '')::uuid` *(enables device auth lookup by `device_id` before resolving `site_id`)*
  - `INSERT / UPDATE` (`aqualoop_app`): `site_id = nullif(current_setting('app.current_site_id', true), '')::uuid`
- **All other 13 operational tables** (`tanks`, `device_tanks`, `pumps`, `device_events`, `readings`, `supply_events`, `suppliers`, `agent_runs`, `agent_actions`, `procurements`, `incidents`, `commands`, `recovery_runs`):
  - `FOR ALL TO aqualoop_app`: `USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid) WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)`
- **Migration / Admin Role**: Retains `BYPASSRLS` (verified during Gate 1b) so `FORCE ROW LEVEL SECURITY` never blocks migrations or administrative CLI commands.

---

## 2. Migration Order (`db/migrations/`)

1. `0001_roles_and_core.sql` — `pgcrypto`, `aqualoop_app` role setup, `sites`, `memberships`, `tanks`, `devices`, `device_tanks`, `pumps`.
2. `0002_telemetry_and_supply.sql` — `device_events`, `readings`, `supply_events`, `suppliers`.
3. `0003_agent_and_operations.sql` — `agent_runs`, `agent_actions`, `procurements`, `incidents`, `commands`, `recovery_runs`.
4. `0004_triggers_and_invariants.sql` — immutability, mode isolation, last-manager lock, device-tank assignment, capacity preservation, telemetry ordering, pump commissioning & cross-connection guards.
5. `0005_indexes_rls_and_grants.sql` — query indexes, `ENABLE`/`FORCE ROW LEVEL SECURITY`, `aqualoop_app` policies/grants, `anon`/`authenticated` revocations.

---

## 3. Exact Table Definitions

> **Foreign Key & SQL Three-Valued Logic (3VL) Integrity Rules**:
> - Every composite tenant FK `(site_id, child_id) REFERENCES parent(site_id, id)` uses `ON DELETE RESTRICT` (never `ON DELETE SET NULL`), guaranteeing mandatory `site_id` is never nullified. Nullable child columns rely on PostgreSQL default `MATCH SIMPLE` so `NULL` is valid while any non-`NULL` reference must belong to the exact same `site_id`.
> - **SQL 3VL Audit Rule**: PostgreSQL `CHECK` constraints pass on both `TRUE` and `UNKNOWN` (only `FALSE` fails). Every `CHECK` branch referencing a nullable column **must** explicitly guard nullability with `IS NOT NULL`, `IS NULL`, or `IS DISTINCT FROM` so `NULL` can never silently bypass a range or state rule (e.g., `action = 'start'` explicitly requires `duration_seconds IS NOT NULL AND duration_seconds BETWEEN 1 AND 600`).

### 3.1 `sites`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `name` | `TEXT` | `NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120)` |
| `mode` | `TEXT` | `NOT NULL CHECK (mode IN ('real', 'simulation'))` *(immutable via trigger)* |
| `reserve_liters` | `NUMERIC(12,2)` | `NOT NULL DEFAULT 0 CHECK (reserve_liters >= 0)` |
| `forecast_horizon_hours` | `NUMERIC(6,2)` | `NOT NULL DEFAULT 24 CHECK (forecast_horizon_hours > 0 AND forecast_horizon_hours <= 168)` |
| `forecast_lookback_hours` | `NUMERIC(6,2)` | `NOT NULL DEFAULT 24 CHECK (forecast_lookback_hours > 0 AND forecast_lookback_hours <= 168)` |
| `forecast_min_coverage_minutes` | `INTEGER` | `NOT NULL DEFAULT 15 CHECK (forecast_min_coverage_minutes BETWEEN 5 AND 1440)` |
| `refill_noise_epsilon_liters` | `NUMERIC(10,3)` | `NOT NULL DEFAULT 0.050 CHECK (refill_noise_epsilon_liters >= 0)` |
| `fallback_demand_liters_per_hour` | `NUMERIC(10,4)` | `NULL CHECK (fallback_demand_liters_per_hour IS NULL OR fallback_demand_liters_per_hour > 0)` |
| `stale_threshold_seconds` | `INTEGER` | `NOT NULL DEFAULT 120 CHECK (stale_threshold_seconds BETWEEN 10 AND 86400)` |
| `nonpotable_reuse_approved` | `BOOLEAN` | `NOT NULL DEFAULT false` |
| `nonpotable_demand_share` | `NUMERIC(4,3)` | `NOT NULL DEFAULT 0.000 CHECK (nonpotable_demand_share >= 0 AND nonpotable_demand_share <= 1)` |
| `approved_nonpotable_daily_cap_liters` | `NUMERIC(12,2)` | `NOT NULL DEFAULT 0 CHECK (approved_nonpotable_daily_cap_liters >= 0)` |
| `demo_scale_label` | `TEXT` | `NOT NULL DEFAULT 'bench_demo' CHECK (char_length(trim(demo_scale_label)) BETWEEN 1 AND 64)` |
| `timezone` | `TEXT` | `NOT NULL DEFAULT 'Asia/Karachi'` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |

### 3.2 `memberships`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `user_id` | `UUID` | `NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` |
| `role` | `TEXT` | `NOT NULL CHECK (role IN ('manager', 'resident'))` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints: `UNIQUE (site_id, user_id)`.

### 3.3 `tanks`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `name` | `TEXT` | `NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80)` |
| `kind` | `TEXT` | `NOT NULL CHECK (kind IN ('fresh', 'grey', 'recovered'))` *(immutable via trigger)* |
| `capacity_liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (capacity_liters > 0)` |
| `is_calibrated` | `BOOLEAN` | `NOT NULL DEFAULT false` |
| `calibration_metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` |
| `sensor_health` | `TEXT` | `NOT NULL DEFAULT 'unknown' CHECK (sensor_health IN ('ok', 'invalid', 'disconnected', 'unknown'))` |
| `sensor_health_observed_at` | `TIMESTAMPTZ` | `NULL` |
| `sensor_fault_reason` | `TEXT` | `NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `UNIQUE (site_id, id)`
  - `CHECK ((sensor_health IN ('invalid', 'disconnected') AND sensor_health_observed_at IS NOT NULL) OR sensor_health IN ('ok', 'unknown'))`

### 3.4 `devices`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `name` | `TEXT` | `NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80)` |
| `device_kind` | `TEXT` | `NOT NULL CHECK (device_kind IN ('esp32', 'virtual'))` *(immutable via trigger)* |
| `secret_hash` | `TEXT` | `NOT NULL CHECK (char_length(secret_hash) = 64)` *(HMAC-SHA256 hex)* |
| `status` | `TEXT` | `NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked'))` |
| `firmware_version` | `TEXT` | `NULL` |
| `last_boot_id` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (last_boot_id >= 0)` |
| `last_boot_session_id` | `TEXT` | `NULL` |
| `last_sequence` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (last_sequence >= 0)` |
| `last_state_observed_at` | `TIMESTAMPTZ` | `NULL` |
| `last_seen_at` | `TIMESTAMPTZ` | `NULL` |
| `safety_flags` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` |
| `last_faults` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints: `UNIQUE (site_id, id)`.

### 3.5 `device_tanks` (Device-to-Tank Authorization Assignment)
| Column | Type | Constraints / Defaults |
|---|---|---|
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `device_id` | `UUID` | `NOT NULL` |
| `tank_id` | `UUID` | `NOT NULL` |
| `sensor_channel` | `TEXT` | `NULL CHECK (sensor_channel IS NULL OR char_length(trim(sensor_channel)) BETWEEN 1 AND 40)` *(logical label, never a raw GPIO pin)* |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `PRIMARY KEY (site_id, device_id, tank_id)`
  - `UNIQUE (site_id, tank_id)` *(at most one active telemetry device per tank)*
  - `FOREIGN KEY (site_id, device_id) REFERENCES devices(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, tank_id) REFERENCES tanks(site_id, id) ON DELETE RESTRICT`

### 3.6 `pumps`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `device_id` | `UUID` | `NOT NULL` |
| `name` | `TEXT` | `NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80)` |
| `pump_role` | `TEXT` | `NOT NULL CHECK (pump_role IN ('bench_test', 'transfer', 'recovery'))` |
| `source_tank_id` | `UUID` | `NULL` |
| `destination_tank_id` | `UUID` | `NULL` |
| `max_runtime_seconds` | `INTEGER` | `NOT NULL DEFAULT 30 CHECK (max_runtime_seconds BETWEEN 1 AND 600)` |
| `required_safety_sensors` | `JSONB` | `NOT NULL DEFAULT '["leak_probe"]'::jsonb` |
| `safety_sensors_verified` | `BOOLEAN` | `NOT NULL DEFAULT false` |
| `autonomous_allowed` | `BOOLEAN` | `NOT NULL DEFAULT false` |
| `commissioned_at` | `TIMESTAMPTZ` | `NULL` |
| `commissioned_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE RESTRICT` |
| `commissioning_evidence` | `JSONB` | `NULL` |
| `reported_status` | `TEXT` | `NOT NULL DEFAULT 'unknown' CHECK (reported_status IN ('off', 'on', 'unknown'))` |
| `locked` | `BOOLEAN` | `NOT NULL DEFAULT false` |
| `lock_reason` | `TEXT` | `NULL` |
| `fault_flags` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` |
| `stop_barrier_seq` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (stop_barrier_seq >= 0)` *(incremented atomically on every `STOP` command to invalidate older `START` commands)* |
| `last_status_observed_at` | `TIMESTAMPTZ` | `NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `UNIQUE (site_id, id)`
  - `FOREIGN KEY (site_id, device_id) REFERENCES devices(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, source_tank_id) REFERENCES tanks(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, destination_tank_id) REFERENCES tanks(site_id, id) ON DELETE RESTRICT`
  - `CHECK (source_tank_id IS NOT NULL OR destination_tank_id IS NOT NULL)`
  - `CHECK (source_tank_id IS DISTINCT FROM destination_tank_id)`
  - `CHECK ((commissioned_at IS NULL AND commissioned_by IS NULL AND commissioning_evidence IS NULL) OR (commissioned_at IS NOT NULL AND commissioned_by IS NOT NULL AND commissioning_evidence IS NOT NULL AND jsonb_typeof(commissioning_evidence) = 'object' AND commissioning_evidence <> '{}'::jsonb))`
  - `CHECK (NOT autonomous_allowed OR (pump_role = 'recovery' AND safety_sensors_verified = true AND commissioned_at IS NOT NULL))`

### 3.7 `device_events`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `device_id` | `UUID` | `NOT NULL` |
| `event_id` | `TEXT` | `NOT NULL CHECK (char_length(trim(event_id)) BETWEEN 1 AND 128)` |
| `boot_id` | `BIGINT` | `NOT NULL CHECK (boot_id >= 0)` |
| `boot_session_id` | `TEXT` | `NOT NULL CHECK (char_length(trim(boot_session_id)) BETWEEN 1 AND 64)` |
| `sequence` | `BIGINT` | `NOT NULL CHECK (sequence >= 0)` |
| `payload` | `JSONB` | `NOT NULL` |
| `observed_at` | `TIMESTAMPTZ` | `NOT NULL` |
| `received_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `FOREIGN KEY (site_id, device_id) REFERENCES devices(site_id, id) ON DELETE RESTRICT`
  - `UNIQUE (device_id, event_id)`

### 3.8 `readings`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `tank_id` | `UUID` | `NOT NULL` |
| `device_id` | `UUID` | `NULL` |
| `event_id` | `TEXT` | `NULL` |
| `entered_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE RESTRICT` |
| `liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (liters >= 0)` |
| `source` | `TEXT` | `NOT NULL CHECK (source IN ('sensor', 'manual', 'simulated'))` |
| `observed_at` | `TIMESTAMPTZ` | `NOT NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `FOREIGN KEY (site_id, tank_id) REFERENCES tanks(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, device_id) REFERENCES devices(site_id, id) ON DELETE RESTRICT`
  - `CHECK ((source = 'sensor' AND device_id IS NOT NULL AND event_id IS NOT NULL AND entered_by IS NULL) OR (source = 'manual' AND device_id IS NULL AND event_id IS NULL AND entered_by IS NOT NULL) OR (source = 'simulated' AND event_id IS NULL))`
  - Partial unique index: `uq_readings_device_event_tank ON readings(device_id, event_id, tank_id) WHERE device_id IS NOT NULL AND event_id IS NOT NULL`

### 3.9 `supply_events`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `expected_at` | `TIMESTAMPTZ` | `NOT NULL` |
| `expected_liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (expected_liters > 0)` |
| `status` | `TEXT` | `NOT NULL CHECK (status IN ('scheduled', 'confirmed', 'delayed', 'arrived', 'cancelled'))` |
| `note` | `TEXT` | `NULL CHECK (note IS NULL OR char_length(note) <= 500)` |
| `created_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE SET NULL` |
| `updated_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE SET NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |

### 3.10 `suppliers`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `name` | `TEXT` | `NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120)` |
| `price_pkr_per_liter` | `NUMERIC(10,4)` | `NOT NULL CHECK (price_pkr_per_liter > 0)` |
| `min_liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (min_liters > 0)` |
| `max_liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (max_liters >= min_liters)` |
| `lead_hours` | `NUMERIC(6,2)` | `NOT NULL CHECK (lead_hours >= 0)` |
| `delivery_fee_pkr` | `NUMERIC(12,2)` | `NOT NULL DEFAULT 0 CHECK (delivery_fee_pkr >= 0)` |
| `is_fictional` | `BOOLEAN` | `NOT NULL DEFAULT true` |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT true` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints: `UNIQUE (site_id, id)`.

### 3.11 `agent_runs`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `trigger` | `TEXT` | `NOT NULL CHECK (trigger IN ('low_reserve', 'supply_delay', 'leak', 'recovery_opportunity', 'verify_recovery', 'manual_review', 'scheduled_check'))` |
| `status` | `TEXT` | `NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'timed_out', 'debounced'))` |
| `idempotency_key` | `TEXT` | `NOT NULL CHECK (char_length(trim(idempotency_key)) BETWEEN 1 AND 128)` |
| `request_payload_hash` | `TEXT` | `NOT NULL CHECK (char_length(request_payload_hash) = 64)` |
| `triggered_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE SET NULL` |
| `model_name` | `TEXT` | `NULL` |
| `provider` | `TEXT` | `NULL CHECK (provider IS NULL OR provider IN ('gemini_developer_api', 'vertex_ai'))` |
| `tool_calls_count` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (tool_calls_count BETWEEN 0 AND 8)` |
| `summary` | `TEXT` | `NULL` |
| `error_code` | `TEXT` | `NULL` |
| `error_message` | `TEXT` | `NULL` |
| `started_at` | `TIMESTAMPTZ` | `NULL` |
| `completed_at` | `TIMESTAMPTZ` | `NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `UNIQUE (site_id, id)`
  - `UNIQUE (site_id, idempotency_key)`
  - `CHECK ((status IN ('completed', 'failed', 'timed_out') AND started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= started_at) OR (status = 'running' AND started_at IS NOT NULL AND completed_at IS NULL) OR (status IN ('queued', 'debounced') AND started_at IS NULL AND completed_at IS NULL))`

### 3.12 `agent_actions`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `run_id` | `UUID` | `NOT NULL` |
| `sequence_no` | `INTEGER` | `NOT NULL CHECK (sequence_no BETWEEN 1 AND 8)` |
| `tool` | `TEXT` | `NOT NULL` |
| `args` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` |
| `result` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` |
| `status` | `TEXT` | `NOT NULL CHECK (status IN ('succeeded', 'failed', 'denied'))` |
| `duration_ms` | `INTEGER` | `NULL CHECK (duration_ms IS NULL OR duration_ms >= 0)` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `FOREIGN KEY (site_id, run_id) REFERENCES agent_runs(site_id, id) ON DELETE RESTRICT`
  - `UNIQUE (run_id, sequence_no)`

### 3.13 `procurements`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `supplier_id` | `UUID` | `NOT NULL` |
| `run_id` | `UUID` | `NULL` |
| `liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (liters > 0)` |
| `estimated_cost_pkr` | `NUMERIC(14,2)` | `NOT NULL CHECK (estimated_cost_pkr >= 0)` |
| `shortfall_snapshot_liters` | `NUMERIC(12,2)` | `NOT NULL CHECK (shortfall_snapshot_liters > 0)` |
| `shortage_fingerprint` | `TEXT` | `NOT NULL CHECK (char_length(shortage_fingerprint) = 64)` |
| `arrival_feasibility` | `TEXT` | `NOT NULL CHECK (arrival_feasibility IN ('feasible', 'too_late', 'unknown'))` |
| `status` | `TEXT` | `NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'superseded'))` |
| `supersedes_id` | `UUID` | `NULL` *(points from revised draft to the prior superseded draft; avoids circular FK/unique-index conflict)* |
| `rationale` | `TEXT` | `NULL CHECK (rationale IS NULL OR char_length(rationale) <= 1000)` |
| `approved_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE RESTRICT` |
| `approved_at` | `TIMESTAMPTZ` | `NULL` |
| `decision_note` | `TEXT` | `NULL CHECK (decision_note IS NULL OR char_length(decision_note) <= 500)` |
| `idempotency_key` | `TEXT` | `NULL` |
| `request_payload_hash` | `TEXT` | `NULL CHECK (request_payload_hash IS NULL OR char_length(request_payload_hash) = 64)` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `UNIQUE (site_id, id)`
  - `FOREIGN KEY (site_id, supplier_id) REFERENCES suppliers(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, run_id) REFERENCES agent_runs(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, supersedes_id) REFERENCES procurements(site_id, id) ON DELETE RESTRICT`
  - `CHECK (supersedes_id IS DISTINCT FROM id)`
  - `CHECK ((status IN ('approved', 'rejected') AND approved_by IS NOT NULL AND approved_at IS NOT NULL) OR (status IN ('draft', 'superseded') AND approved_by IS NULL AND approved_at IS NULL))`
  - `CHECK ((idempotency_key IS NULL AND request_payload_hash IS NULL) OR (idempotency_key IS NOT NULL AND request_payload_hash IS NOT NULL))`
  - Partial unique index: `uq_procurements_one_active_draft ON procurements(site_id) WHERE status = 'draft'`
  - Partial unique index: `uq_procurements_supersedes ON procurements(site_id, supersedes_id) WHERE supersedes_id IS NOT NULL`
  - Partial unique index: `uq_procurements_idempotency ON procurements(site_id, idempotency_key) WHERE idempotency_key IS NOT NULL`

### 3.14 `incidents`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `type` | `TEXT` | `NOT NULL CHECK (type IN ('leak', 'low_reserve', 'supply_delay', 'sensor_stale', 'sensor_fault', 'pump_fault', 'recovery_unverified', 'unauthorized_command', 'agent_failure'))` |
| `severity` | `TEXT` | `NOT NULL CHECK (severity IN ('info', 'warning', 'critical'))` |
| `status` | `TEXT` | `NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved'))` |
| `details` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` |
| `run_id` | `UUID` | `NULL` |
| `resolved_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE RESTRICT` |
| `resolution_note` | `TEXT` | `NULL CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000)` |
| `resolved_at` | `TIMESTAMPTZ` | `NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `FOREIGN KEY (site_id, run_id) REFERENCES agent_runs(site_id, id) ON DELETE RESTRICT`
  - `CHECK ((status = 'resolved' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution_note IS NOT NULL AND char_length(trim(resolution_note)) > 0) OR (status = 'open' AND resolved_at IS NULL AND resolved_by IS NULL AND resolution_note IS NULL))`

### 3.15 `commands`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `pump_id` | `UUID` | `NOT NULL` |
| `action` | `TEXT` | `NOT NULL CHECK (action IN ('start', 'stop'))` |
| `duration_seconds` | `INTEGER` | `NULL` |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` |
| `status` | `TEXT` | `NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'accepted', 'rejected', 'completed', 'failed', 'expired', 'cancelled'))` |
| `stop_barrier_seq` | `BIGINT` | `NOT NULL DEFAULT 0 CHECK (stop_barrier_seq >= 0)` *(snapshot of `pumps.stop_barrier_seq` when enqueued; incremented for `stop`)* |
| `idempotency_key` | `TEXT` | `NOT NULL CHECK (char_length(trim(idempotency_key)) BETWEEN 1 AND 128)` |
| `request_payload_hash` | `TEXT` | `NOT NULL CHECK (char_length(request_payload_hash) = 64)` |
| `run_id` | `UUID` | `NULL` |
| `issued_by` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE RESTRICT` |
| `dispatch_attempts` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (dispatch_attempts >= 0)` |
| `last_dispatched_at` | `TIMESTAMPTZ` | `NULL` |
| `dispatch_lease_expires_at` | `TIMESTAMPTZ` | `NULL` |
| `ack_reason` | `TEXT` | `NULL` |
| `acked_at` | `TIMESTAMPTZ` | `NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `UNIQUE (site_id, id)`
  - `UNIQUE (site_id, idempotency_key)`
  - `FOREIGN KEY (site_id, pump_id) REFERENCES pumps(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, run_id) REFERENCES agent_runs(site_id, id) ON DELETE RESTRICT`
  - `CHECK ((action = 'stop' AND duration_seconds IS NULL) OR (action = 'start' AND duration_seconds IS NOT NULL AND duration_seconds BETWEEN 1 AND 600))`
  - `CHECK ((issued_by IS NOT NULL AND run_id IS NULL) OR (issued_by IS NULL AND run_id IS NOT NULL))`
  - `CHECK ((status IN ('accepted', 'rejected', 'completed', 'failed') AND acked_at IS NOT NULL AND last_dispatched_at IS NOT NULL AND dispatch_attempts >= 1) OR (status = 'dispatched' AND acked_at IS NULL AND last_dispatched_at IS NOT NULL AND dispatch_attempts >= 1) OR (status IN ('pending', 'expired', 'cancelled') AND acked_at IS NULL))`

### 3.16 `recovery_runs`
| Column | Type | Constraints / Defaults |
|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `site_id` | `UUID` | `NOT NULL REFERENCES sites(id) ON DELETE RESTRICT` |
| `command_id` | `UUID` | `NOT NULL` |
| `source_tank_id` | `UUID` | `NOT NULL` |
| `destination_tank_id` | `UUID` | `NOT NULL` |
| `source_before_liters` | `NUMERIC(12,2)` | `NULL CHECK (source_before_liters IS NULL OR source_before_liters >= 0)` |
| `source_after_liters` | `NUMERIC(12,2)` | `NULL CHECK (source_after_liters IS NULL OR source_after_liters >= 0)` |
| `destination_before_liters` | `NUMERIC(12,2)` | `NULL CHECK (destination_before_liters IS NULL OR destination_before_liters >= 0)` |
| `destination_after_liters` | `NUMERIC(12,2)` | `NULL CHECK (destination_after_liters IS NULL OR destination_after_liters >= 0)` |
| `verified_liters` | `NUMERIC(12,2)` | `NULL CHECK (verified_liters IS NULL OR verified_liters >= 0)` |
| `physical_completed_at` | `TIMESTAMPTZ` | `NULL` *(set only when device ACKs terminal `completed`)* |
| `verify_after_utc` | `TIMESTAMPTZ` | `NULL` *(computed as `physical_completed_at + settlement_interval`, never solely from enqueue time)* |
| `status` | `TEXT` | `NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification', 'verified', 'partial', 'unverified', 'failed'))` |
| `verification_note` | `TEXT` | `NULL` |
| `verified_at` | `TIMESTAMPTZ` | `NULL` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` |
- Constraints:
  - `UNIQUE (site_id, command_id)`
  - `FOREIGN KEY (site_id, command_id) REFERENCES commands(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, source_tank_id) REFERENCES tanks(site_id, id) ON DELETE RESTRICT`
  - `FOREIGN KEY (site_id, destination_tank_id) REFERENCES tanks(site_id, id) ON DELETE RESTRICT`
  - `CHECK ((physical_completed_at IS NULL AND verify_after_utc IS NULL) OR (physical_completed_at IS NOT NULL AND verify_after_utc IS NOT NULL AND verify_after_utc >= physical_completed_at))`
  - `CHECK ((status IN ('verified', 'partial', 'unverified') AND verified_at IS NOT NULL AND physical_completed_at IS NOT NULL AND verify_after_utc IS NOT NULL) OR (status = 'failed' AND verified_at IS NOT NULL) OR (status = 'pending_verification' AND verified_at IS NULL))`

---

## 4. Database Triggers & Enforced Invariants (`0004_triggers_and_invariants.sql`)

> **Trigger Security Mode**: Cross-table invariant triggers (`2`, `3`, `4`, `5a`, `6`) run as `SECURITY DEFINER SET search_path = public, pg_temp` so row-level checks remain deterministic even under cascade or system contexts. The runtime commissioning guard (`5b`) runs as `SECURITY INVOKER` so `current_user = 'aqualoop_app'` is evaluated reliably against the calling runtime role.

1. **`trg_sites_immutable_mode`**: Raises exception if `UPDATE` changes `sites.mode`.
2. **`trg_memberships_preserve_last_manager`** (`SECURITY DEFINER`): On `BEFORE UPDATE OR DELETE` of `memberships`, acquires `PERFORM 1 FROM sites WHERE id = OLD.site_id FOR UPDATE` (serializing concurrent manager changes) and rejects if `OLD.role = 'manager'` and `(TG_OP = 'DELETE' OR NEW.role <> 'manager')` when remaining managers `< 1`.
3. **`trg_tanks_safe_update`** (`SECURITY DEFINER`): Blocks changing `tanks.kind`; on `capacity_liters` decrease, checks `NEW.capacity_liters >= COALESCE((SELECT MAX(liters) FROM readings WHERE site_id = NEW.site_id AND tank_id = NEW.id), 0)` to preserve historical reading integrity.
4. **`trg_devices_mode_isolation`** (`SECURITY DEFINER`): Verifies `device_kind = 'esp32'` only when `sites.mode = 'real'`, and `device_kind = 'virtual'` only when `sites.mode = 'simulation'`. Blocks changing `device_kind`.
5a. **`trg_pumps_topology`** (`SECURITY DEFINER`):
   - Rejects any pump connecting `source.kind IN ('grey', 'recovered')` to `destination.kind = 'fresh'` (no potable cross-connection).
   - For `pump_role = 'recovery'`, requires `source.kind = 'grey'` and `destination.kind = 'recovered'`.
5b. **`trg_pumps_runtime_commissioning_guard`** (`SECURITY INVOKER`):
   - When `current_user = 'aqualoop_app'`, forbids setting `autonomous_allowed = true`, `safety_sensors_verified = true`, or setting/modifying non-null `commissioned_at`/`commissioned_by`/`commissioning_evidence` (runtime role may only disarm `autonomous_allowed = false`; commissioning requires the administrative CLI role).
5c. **`trg_commissioning_invalidation`** (`SECURITY DEFINER`, attached to `pumps`, `tanks`, `device_tanks`, and `devices`):
   - Automatically disarms (`autonomous_allowed = false`, `safety_sensors_verified = false`, `commissioned_at = NULL`, `commissioned_by = NULL`, `commissioning_evidence = NULL`) any commissioned pump whenever:
     - Pump topology (`device_id`, `pump_role`, `source_tank_id`, `destination_tank_id`), `required_safety_sensors`, or `max_runtime_seconds` changes on `pumps`;
     - `is_calibrated`, `calibration_metadata`, or `capacity_liters` changes on the pump's `source_tank_id` or `destination_tank_id` in `tanks`;
     - Any `INSERT`/`DELETE` in `device_tanks` alters sensor assignment for the pump's `device_id`, `source_tank_id`, or `destination_tank_id`;
     - The pump's device is revoked (`devices.status = 'revoked'`).
   - Re-enabling autonomous `START` requires fresh physical verification via `app.cli commission-pump`.
6. **`trg_readings_integrity`** (`SECURITY DEFINER`):
   - Enforces `NEW.liters <= tank.capacity_liters`.
   - Enforces site mode isolation (`sensor` requires `sites.mode = 'real'`; `simulated` requires `sites.mode = 'simulation'`).
   - Enforces device-to-tank assignment: when `NEW.device_id IS NOT NULL`, verifies `(NEW.site_id, NEW.device_id, NEW.tank_id)` exists in `device_tanks`.

---

## 5. Indexes & Transaction Boundaries

### 5.1 Indexes (`0005_indexes_rls_and_grants.sql`)
- `idx_memberships_user_site ON memberships (user_id, site_id)`
- `idx_readings_site_tank_observed ON readings (site_id, tank_id, observed_at DESC)`
- `idx_device_events_device_boot_seq ON device_events (device_id, observed_at DESC, boot_id DESC, sequence DESC)`
- `idx_commands_poll_queue ON commands (site_id, pump_id, created_at ASC) WHERE status IN ('pending', 'dispatched')`
- `idx_incidents_site_status_created ON incidents (site_id, status, created_at DESC)`
- `idx_supply_events_site_expected ON supply_events (site_id, expected_at ASC)`
- `idx_agent_runs_site_created ON agent_runs (site_id, created_at DESC)`
- `idx_procurements_site_status_created ON procurements (site_id, status, created_at DESC)`
- `idx_recovery_runs_pending ON recovery_runs (site_id, verify_after_utc ASC) WHERE status = 'pending_verification' AND verify_after_utc IS NOT NULL`

### 5.2 Mandatory Transaction Boundaries
All runtime transactions verify user membership with `SET LOCAL app.current_user_id` before establishing `SET LOCAL app.current_site_id`, run on `psycopg` connections configured with `prepare_threshold=None`, commit quickly (never held open across Gemini API calls), and clear transaction-local context on exit/rollback:

1. **Telemetry Ingestion**: Insert `device_events` (`ON CONFLICT (device_id, event_id) DO NOTHING`); if duplicate return `deduplicated=true`; validate `device_tanks` assignments; insert non-`null` `readings`; update `devices`, `pumps`, and `tanks` (`sensor_health`, `sensor_health_observed_at`, `sensor_fault_reason`) projected state **only if incoming `(observed_at, boot_id, sequence)` is strictly newer** than stored state; when a tank reading is `null`/invalid/disconnected, mark `tanks.sensor_health = 'invalid'|'disconnected'` and open a `sensor_fault` incident (never inserting `0`); insert open incident if new leak/fault detected.
2. **Command Enqueue**: Lock target `pumps` row `FOR UPDATE`; check idempotency `(site_id, idempotency_key)` with `request_payload_hash` comparison.
   - For `action = 'stop'`: atomically increment `pumps.stop_barrier_seq`, cancel all outstanding `pending` and `dispatched` `start` commands for that `pump_id` (`status = 'cancelled'`, `ack_reason = 'superseded_by_stop'`, `expires_at = LEAST(expires_at, now())`), and insert the `stop` command carrying the new `stop_barrier_seq`.
   - For `action = 'start'`: enforce policy, `locked == false`, `sensor_health == 'ok'`, and no conflicting active `start` command; insert `commands` carrying current `pumps.stop_barrier_seq`; for `recovery` `start`, snapshot latest `source`/`destination` tank readings into `recovery_runs(status='pending_verification', physical_completed_at=NULL, verify_after_utc=NULL)`.
3. **Command Poll / Redispatch**: Lock eligible `pending` or lease-expired `dispatched` command for device's pumps (`FOR UPDATE SKIP LOCKED`), expire overdue rows (`expires_at <= now()`), ignore `cancelled` commands, prioritize `stop` over `start`, increment `dispatch_attempts`, set `dispatch_lease_expires_at = now() + interval '10 seconds'`, return command including `stop_barrier_seq`.
4. **Command ACK**: Lock `commands` row `FOR UPDATE`; validate legal state transition (reject late `accepted` ACK on a `cancelled` `start` command); ignore duplicate terminal ACK with identical status (`deduplicated=true`); update `status`, `ack_reason`, `acked_at`; on `completed` for a recovery `start`, set `recovery_runs.physical_completed_at = now()` and `verify_after_utc = now() + interval '15 seconds'`; on `failed`/`rejected`/`expired`/`cancelled` for a recovery `start`, mark `recovery_runs.status = 'failed'`, `verified_at = now()`; on `failed` create `pump_fault` incident.
5. **Procurement Draft Creation**: Lock `sites` row `FOR UPDATE` (serializing active draft per site); check idempotency key + payload hash; check existing `status = 'draft'` row (`shortage_fingerprint` match -> return existing; materially changed -> atomically supersede prior draft and insert revised draft).
6. **Procurement Decision**: Lock `procurements` row `FOR UPDATE`; require `status = 'draft'`, set `approved`/`rejected`, `approved_by`, `approved_at`.
7. **Membership Mutation**: Trigger locks `sites` row `FOR UPDATE` and prevents zero-manager state atomically.

SQL migration, RLS isolation, and concurrent transaction tests are required before frontend/agent integration.
