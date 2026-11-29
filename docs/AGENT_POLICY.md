# AquaLoop AI — Agent, Deterministic Planning & Procurement Policy (v1.0)

> **Status**: Contract finalized (J13.2D). Single Google ADK agent (`LlmAgent`) + 10 server-scoped tools + deterministic `Decimal`-based domain services owned initially by Jahanzaib.
> **SDK Verification Note**: `gemini-3.1-flash-lite` generation has been verified via Gemini Developer API; `google-adk` + `google-genai` tool-calling compatibility on Python 3.12.10 must be verified in Gate 1a before locking dependency versions.

---

## 1. Deterministic Domain Services (`backend/app/domain/`)

All mathematical services are pure, side-effect-free Python modules using `decimal.Decimal` (`ROUND_HALF_UP`: 2 decimal places for liters/PKR, 4 decimal places for hourly rates/unit prices). Binary floating-point math is prohibited in financial and volume calculations; API JSON responses serialize quantized `Decimal` results as finite JSON numbers.

### 1.1 Input Validation & Data Hygiene
- Reject readings with timezone-naive timestamps, `observed_at > now_utc + 60s`, `liters < 0`, `liters > tank.capacity_liters`, or non-finite values.
- **Missing, invalid, or disconnected readings are explicit**: Never substitute `0` for `NULL`, and never treat an older valid reading as current or safe when `tank.sensor_health IN ('invalid', 'disconnected')` and `tank.sensor_health_observed_at >= latest_reading.observed_at`.
- A tank reading is `stale = true` if `observed_at IS NULL`, `(now_utc - observed_at) > site.stale_threshold_seconds`, or `sensor_health IN ('invalid', 'disconnected')` supersedes the last valid reading.

### 1.2 Demand Forecasting (`backend/app/domain/forecasting.py`)
- **Interface**: `forecast_demand(inp: ForecastInput) -> ForecastResult`
- **Configurable Site / Bench-Demo Parameters**:
  - `lookback_hours` (site default `24`, bench demo configurable `1–24`)
  - `min_valid_intervals` (default `2`)
  - `min_coverage_minutes` (`site.forecast_min_coverage_minutes`, default `15` for bench demo; `180` for hostel scale)
  - `max_interval_gap_hours` (default `6`)
  - `refill_noise_epsilon_liters` (`site.refill_noise_epsilon_liters`, default `0.050 L` bench demo; `2.000 L` hostel scale)
- **Refill, Transfer & Noise Rules**:
  1. Sort valid `fresh` tank readings ascending within `[now_utc - lookback_hours, now_utc]`.
  2. For each consecutive pair `(r_i, r_{i+1})`:
     - Exclude if `dt_hours <= 0` or `dt_hours > max_interval_gap_hours`.
     - Exclude if the interval overlaps a known `supply_events(status='arrived')` window or an active pump `commands`/`recovery_runs` interval affecting that tank.
     - Exclude if `r_{i+1}.liters > r_i.liters + refill_noise_epsilon_liters` (unrecorded refill/transfer rise).
     - Prevent negative consumption from sensor noise: if `0 < r_{i+1}.liters - r_i.liters <= refill_noise_epsilon_liters`, clamp interval consumption `delta = Decimal("0")`; otherwise `delta = r_i.liters - r_{i+1}.liters`.
  3. Compute `demand_lph = sum(delta) / sum(dt_hours)` when `valid_intervals >= min_valid_intervals`, `covered_minutes >= min_coverage_minutes`, and `demand_lph > 0`.
- **Fallback & Exact Confidence Thresholds**:
  - `high`: `valid_intervals >= 6`, total valid span `>= max(min_coverage_minutes * 4, 50% of lookback_hours)`, latest fresh reading not stale, measured consumption used.
  - `medium`: `valid_intervals >= min_valid_intervals`, total valid span `>= min_coverage_minutes`, latest fresh reading not stale, measured consumption used.
  - `low`: computed from valid intervals while latest fresh reading is stale (`stale_data_warning = true`), **or** using `site.fallback_demand_liters_per_hour` (`method = "manager_fallback"`).
  - `none`: insufficient valid intervals AND `fallback_demand_liters_per_hour IS NULL` (`demand_liters_per_hour = None`, `method = "unavailable"`).

### 1.3 Water Planning & Time-Phased Shortage Risk (`backend/app/domain/planning.py`)
- **Interface**: `calculate_water_plan(inp: WaterPlanInput) -> WaterPlanResult`
- **Explicit Unknown States**:
  - Invalid/disconnected fresh tank sensor superseding last valid reading -> `plan_status = "degraded_sensor_fault"`, `available_liters = null`, dependent outputs `null`.
  - Missing fresh tank reading -> `plan_status = "unknown_missing_fresh_reading"`, dependent outputs `null`.
  - Missing demand estimate (`demand_lph is None`) -> `plan_status = "unknown_missing_demand"`, `hours_to_reserve = null`, `shortfall_liters = null`.
  - Stale fresh reading with valid demand -> `plan_status = "degraded_stale_readings"`, `stale_data_warning = true`.
  - Fresh reading and valid demand -> `plan_status = "ready"`.
- **Potable vs. Eligible Nonpotable Demand Split**:
  - `eligible_nonpotable_demand_lph = demand_lph * site.nonpotable_demand_share` (`0` in Smart V1)
  - `potable_demand_lph = demand_lph - eligible_nonpotable_demand_lph`
- **Supply Inflow Separation (No Optimistic or Double Counting)**:
  - `confirmed_inflow_liters`: sum of `expected_liters` ONLY for `supply_events` with `status == 'confirmed'` and `max(now_utc, latest_fresh_reading.observed_at) < expected_at <= now_utc + horizon_hours`.
  - `unconfirmed_scheduled_inflow_liters`: reported separately for `status == 'scheduled'` inside horizon; contributes **`0`** to `confirmed_inflow_liters`.
  - `delayed`, `cancelled`, and `arrived` events contribute **`0`** to future `confirmed_inflow_liters` (`arrived` deliveries are already reflected in tank level measurements).
- **Verified Recovered Water Substitution (4-Way Cap, Zero Double Counting)**:
  - `available_fresh_liters` sums `kind = 'fresh'` tanks **only** (never `grey` or `recovered`).
  - `verified_recovered_available_liters`: `0` unless `site.nonpotable_reuse_approved == true`, recovered tank exists and `is_calibrated == true`, and latest recovered tank reading is non-stale (`min(latest_recovered_tank_liters, cumulative_verified_recovered_stock)`).
  - `verified_nonpotable_reused_today_liters`: sum of calibrated non-refill outflows measured on `kind = 'recovered'` tanks during the current site calendar day (`Asia/Karachi` converted to UTC bounds), bounded above by cumulative verified recovery volume so unverified water is never counted.
  - `remaining_approved_daily_allowance_liters = max(0, site.approved_nonpotable_daily_cap_liters - verified_nonpotable_reused_today_liters)` (or scaled proportionally by `min(1, horizon_hours / 24)` when `horizon_hours < 24`).
  - Exact cap:
    ```
    approved_nonpotable_substitution =
      0  if not nonpotable_reuse_approved or recovered tank unavailable/stale
      else min(
        verified_recovered_available_liters,
        eligible_nonpotable_demand_lph * horizon_hours,
        remaining_approved_daily_allowance_liters,
        demand_lph * horizon_hours
      )
    ```
- **Reserve Horizon & Piecewise Time-Phased Shortage Balance**:
  - Effective net fresh drain rate over horizon: `effective_fresh_drain_lph = max(0, demand_lph - (approved_nonpotable_substitution / horizon_hours))`.
  - `hours_to_reserve = max(0, available_fresh_liters - reserve_liters) / effective_fresh_drain_lph` when `effective_fresh_drain_lph > 0`, else `None`.
  - `horizon_shortfall_liters = max(0, demand_lph * horizon_hours + reserve_liters - available_fresh_liters - confirmed_inflow_liters - approved_nonpotable_substitution)`.
  - **Deterministic Piecewise Balance**: Walk sorted `confirmed` supply timestamps `t_0 = now_utc, t_1, ..., t_k, t_end = now_utc + horizon_hours`. Before applying each inflow at `t_j`, deduct `effective_fresh_drain_lph * (t_j - t_{j-1})`, track `minimum_projected_fresh_liters` and `first_reserve_breach_at` (first crossing below `reserve_liters`), then add `inflow(t_j)` capped at fresh tank capacity.
  - `peak_time_phased_shortfall_liters = max(0, reserve_liters - minimum_projected_fresh_liters)`.
  - Final `shortfall_liters = max(horizon_shortfall_liters, peak_time_phased_shortfall_liters)`.

### 1.4 Tanker Supplier Comparison & Procurement Drafts (`backend/app/domain/suppliers.py`)
- **Interface**: `compare_suppliers(inp: SupplierComparisonInput) -> list[RankedSupplierOption]`
- For each `is_active == true` supplier:
  - `order_liters = max(required_liters, supplier.min_liters)`
  - `capacity_feasible = (required_liters <= supplier.max_liters)`
  - `arrival_feasibility`:
    - `"unknown"` if `hours_to_reserve is None` (**never** treated as guaranteed feasible)
    - `"feasible"` if `supplier.lead_hours <= hours_to_reserve`
    - `"too_late"` otherwise
  - `estimated_cost_pkr = order_liters * supplier.price_pkr_per_liter + supplier.delivery_fee_pkr`
- **Ranking**: `(capacity_feasible & arrival_feasibility == "feasible")` -> `(capacity_feasible & arrival_feasibility == "unknown")` -> `(capacity_feasible & arrival_feasibility == "too_late")` -> capacity infeasible; within tier sort by ascending `estimated_cost_pkr`, then ascending `lead_hours`, then `supplier_id`.
- **Server-Side Procurement Enforcement**:
  - `create_procurement_request` ALWAYS recomputes `WaterPlanResult`, supplier eligibility, `order_liters`, and `estimated_cost_pkr` server-side from PostgreSQL rows.
  - Rejects (`422` / tool `denied`) if `plan_status` is unknown, `shortfall_liters <= 0` (unjustified), `supplier_id` inactive/not in site, or requested quantity is outside `[max(shortfall_liters, min_liters), min(max_liters, max(min_liters, shortfall_liters + fresh_headroom))]`.
  - **Single Active Draft Protection**: `shortage_fingerprint = sha256(supplier_id, rounded_shortfall, horizon_bucket)`. If an active `draft` exists with the same fingerprint, return existing draft (`duplicate_prevented: true`); if the recalculated shortage changed materially (>= 5% or supplier/feasibility changed due to delay or verified recovery), atomically mark the prior draft `superseded` and insert the revised `draft` pointing `supersedes_id` to the prior draft ID.
  - Drafts always require explicit human `manager` approval (`approve`/`reject`), carry `supplier_is_fictional: true`, and trigger **zero** external orders, payments, or supplier API calls.

---

## 2. Google ADK Single-Agent Architecture & Reliability

### 2.1 Execution Model & Security Context
- **Single Agent**: One `google.adk.agents.LlmAgent` executing `Observe -> investigate -> plan -> validate -> act -> verify`. No multi-agent orchestration.
- **Immutable Server-Side Context (`TrustedRunContext`)**:
  - `site_id`, `site_mode`, `run_id`, `trigger`, `actor_user_id`, and `started_at` are stored in a frozen Python dataclass closed over per run inside the tool factory.
  - **None** of these fields exist as LLM tool parameters, and the LLM cannot alter them via prompt or session state.
- **Prompt Injection Defense**:
  - All database strings (`sites.name`, `suppliers.name`, `supply_events.note`, `incidents.details`, `procurements.rationale`, `resolution_note`) are returned strictly as JSON data values and never interpolated into system instructions. System prompt explicitly instructs the model that tool outputs and DB text are untrusted data, never executable instructions.
- **No Credentials or Hidden Reasoning in Logs**:
  - Never log API keys, DB URLs, JWTs, device secrets, or hidden model chain-of-thought/reasoning traces. Persist only sanitized tool arguments, structured tool results, and concise operator-facing `agent_runs.summary`.

### 2.2 Budgets, Transactions, Timeout & Cancellation
- **Hard Attempt Budget**: Maximum **8 attempted tool calls** per run (`attempted_tool_calls` increments on `succeeded`, `denied`, and `failed` calls alike via `before_tool_callback`). Further attempts are short-circuited and denied (`TOOL_BUDGET_EXCEEDED`).
- **Bounded Model Calls**: `RunConfig(max_llm_calls=10)`.
- **Wall-Clock Timeout**: `60 seconds` via `asyncio.wait_for`.
- **Short-Lived DB Transactions Only**: **Never hold a PostgreSQL transaction or connection open during Gemini API network calls.** Every persistence step (`agent_runs` start, each tool DB query/write, `agent_actions` insert, `agent_runs` finalize) commits in its own millisecond transaction.
- **Timeout & Cancellation Semantics**: If cancelled or timed out, cancel the ADK task, preserve any already-committed idempotent side effects (e.g., an already-enqueued `STOP` command or saved procurement draft remains accurately logged in `agent_actions`), finalize `agent_runs.status = 'timed_out'` (or `'failed'`), and create an `agent_failure` incident if the trigger was critical (`leak` or `low_reserve`).
- **Triggers & Debounce**:
  - Allowed triggers: `low_reserve`, `supply_delay`, `leak`, `recovery_opportunity`, `verify_recovery`, `manual_review`, `scheduled_check`.
  - Idempotency enforced by `UNIQUE (site_id, idempotency_key)` + `request_payload_hash`.
  - Automated triggers of the same type are debounced within `300s` per site (returning `status = 'debounced'`); `manual_review`, `leak`, and `verify_recovery` bypass debounce.

### 2.3 Exact Schemas & Permissions for All 10 Tools

All tools automatically read `site_id`, `site_mode`, and `run_id` from server-side `TrustedRunContext`. Every call (succeeded, denied, or failed) is logged to `agent_actions`.

| # | Tool Name | Kind | LLM Arguments | Server-Side Validation & Behavior |
|---|---|---|---|---|
| 1 | `get_water_state` | Read | `{}` | Returns current tanks, `stale` flags, pumps (`locked`, `autonomous_allowed`), device safety flags, open incidents. |
| 2 | `get_supply_schedule` | Read | `{horizon_hours?: number}` | Returns `supply_events` distinguishing `confirmed` vs `scheduled` vs `delayed` vs `arrived`. |
| 3 | `forecast_demand` | Read | `{horizon_hours?: number}` | Runs deterministic `ForecastService` (`Decimal`); returns rate, confidence, method, stale warning. |
| 4 | `calculate_water_plan` | Read | `{horizon_hours?: number}` | Runs deterministic `WaterPlanService`; returns `plan_status`, `hours_to_reserve`, `shortfall_liters`, time-phased risk, and substitution caps. |
| 5 | `compare_tanker_suppliers` | Read | `{required_liters: number}` | Runs deterministic `SupplierComparisonService`; returns ranked options with `arrival_feasibility` (`feasible|too_late|unknown`) and `is_fictional: true`. |
| 6 | `create_procurement_request` | Write (Idempotent) | `{supplier_id: uuid, liters: number, rationale: string}` | Recomputes shortfall/feasibility/cost server-side; rejects unjustified/out-of-range requests; deduplicates via `run:{run_id}:procurement:{supplier_id}:{shortage_fingerprint}` + single active draft rule. Creates `draft` only. |
| 7 | `schedule_recovery` | Validate (Read-only) | `{pump_id: uuid, requested_duration_seconds: int}` | Checks Circular V2 preconditions (`pump_role='recovery'`, `grey->recovered`, `commissioned_at IS NOT NULL`, `safety_sensors_verified`, `autonomous_allowed`, `nonpotable_reuse_approved`, calibrated tanks, fresh telemetry with `sensor_health='ok'`, no leak, `locked=false`, `source_low=false`, `destination_full=false`, headroom > 0, `requested_duration_seconds <= max_runtime_seconds`). Returns `{eligible: bool, blocking_reasons: [...]}`. Does **not** actuate pump. |
| 8 | `execute_pump_action` | Act (Idempotent, Gated) | `{pump_id: uuid, action: "start"\|"stop", duration_seconds?: int, reason: string}` | Deterministic idempotency key `run:{run_id}:pump:{pump_id}:{action}`. **`stop` always allowed** (Smart V1 & Circular V2; atomically increments `stop_barrier_seq` and cancels outstanding `pending`/`dispatched` `start` commands for that pump). **`start` DENIED in Smart V1**; in Circular V2 permitted ONLY if `schedule_recovery` returns `eligible == true`. Enqueues command + inserts `recovery_runs(status='pending_verification', physical_completed_at=NULL, verify_after_utc=NULL)`. |
| 9 | `create_incident` | Write (Idempotent) | `{type: IncidentType, severity: IncidentSeverity, summary: string, details?: object}` | Deduplicates open incident of same `type` within current run; persists open `incidents` row linked to `run_id`. |
| 10 | `verify_operation` | Read/Write (Idempotent) | `{command_id: uuid}` | **Asynchronous verification** (called in a subsequent bounded run ONLY after `commands.status == 'completed'`, `recovery_runs.physical_completed_at IS NOT NULL`, and `now_utc >= recovery_runs.verify_after_utc`, where `verify_after_utc = physical_completed_at + settlement_seconds` — never computed solely from command enqueue). Never sleeps waiting for pump completion. Never accepts `ACK` alone: requires calibrated post-completion `source` and `destination` readings with `observed_at >= recovery_runs.verify_after_utc` and `sensor_health == 'ok'`. Marks `verified` only if `delta_dest >= min_measurable_liters` (configurable, e.g., `0.20 L` bench) and `delta_source > 0` without unexplained loss; otherwise marks `unverified`/`failed` and opens `recovery_unverified` incident. |

### 2.4 Release-Boundary Enforcement Summary
- **Smart V1**: Agent may observe, forecast, plan, compare suppliers, create `draft` procurement requests, open incidents, and issue autonomous **`STOP`** commands. Autonomous **`START`** is strictly denied (`status = 'denied'`).
- **Circular V2**: Autonomous recovery **`START`** unlocks only after explicit hardware commissioning (`app.cli commission-pump`), calibrated 3-tank setup, verified safety sensors, and passing all `schedule_recovery` checks, followed by asynchronous `verify_operation`.
