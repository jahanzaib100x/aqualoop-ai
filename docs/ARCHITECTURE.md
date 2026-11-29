# AquaLoop AI — System Architecture (v1.0)

> **Status**: Contract finalized (J13.2D). Implementation follows approved gates in [DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md).
> **Scope Preservation**: Preserves all Smart V1 and Circular V2 product features in [PRODUCT_SCOPE.md](./PRODUCT_SCOPE.md) and UI principles in [DESIGN.md](../DESIGN.md) without unnecessary infrastructure (no microservices, message brokers, Celery/Redis queues, or ORM bloat).

---

## 1. High-Level Topology

```
┌──────────────────────────────┐        HTTPS / JWT (Supabase Auth)        ┌─────────────────────────────────────┐
│ Frontend PWA / Capacitor APK │ ────────────────────────────────────────▶ │ FastAPI Backend (Python 3.12)       │
│ React + TypeScript + Vite    │        Single-origin /api/v1 (Cloud Run)  │ - JWKS JWT Auth & Site RBAC         │
│ (Vite proxy in local dev)    │ ◀──────────────────────────────────────── │ - Deterministic Domain Engine       │
└──────────────────────────────┘        JSON + Cache-Control: no-store     │ - Single Google ADK Agent (10 tools)│
                                                                           │ - Device Telemetry / Poll / ACK API │
┌──────────────────────────────┐        HTTPS/TLS + X-Device-Secret        │ - Static Frontend Assets (Cloud Run)│
│ ESP32 Firmware (Arduino C++) │ ────────────────────────────────────────▶ └───────────┬────────────────┬────────┘
│ - Independent Local Safety   │        Outbound polling only;                         │                │
│ - NVS Fault/Replay Latch     │        no inbound device ports             psycopg    │                │ google-adk /
│ - Telemetry + Command Poll   │ ◀────────────────────────────────────────  (Supavisor │                │ google-genai
└──────────────────────────────┘        no-store command + ttl_seconds      tx pooler) │                │
                                                                                       ▼                ▼
                                                                           ┌───────────────────┐  ┌─────────────────────────┐
                                                                           │ Supabase Postgres │  │ Gemini AI               │
                                                                           │ + Supabase Auth   │  │ Phase 1: AI Studio API  │
                                                                           │ (FORCE RLS +      │  │ Phase 2: Vertex AI      │
                                                                           │  aqualoop_app)    │  │ (env-var switch)        │
                                                                           └───────────────────┘  └─────────────────────────┘
```

### Core Technology Stack
- **Frontend**: React, TypeScript, Vite PWA (responsive desktop `AquaLoop Control` + mobile `AquaLoop Home`), Capacitor Android APK in Circular V2 if time permits.
  - **API Base URL**: Same-origin web deployment (Cloud Run & local Vite proxy) uses relative `/api/v1`. Capacitor Android builds **must** set `VITE_API_BASE_URL` to the absolute deployed HTTPS API base URL (e.g., `https://<service>.run.app/api/v1`) and allow Capacitor WebView origins in `CORS_ALLOWED_ORIGINS`.
  - **PWA Service Worker Security**: Workbox/PWA service worker **must** use `NetworkOnly` (never precaching or runtime-caching) for `/api/*`, Supabase Auth endpoints (`/auth/v1/*`), and any request with `Authorization` or `X-Device-Secret` headers, with `navigateFallbackDenylist: [/^\/api\//]`.
- **Backend**: FastAPI (Python 3.12), `psycopg` (v3) `ConnectionPool` over Supabase Supavisor transaction pooler (`port 6543`) configured with `prepare_threshold=None` (disabling automatic server-side prepared statements incompatible with Supavisor transaction pooling) and explicit `autocommit=False` transactions, Pydantic v2 schemas.
- **Database & Auth**: Supabase PostgreSQL + Supabase Auth (asymmetric JWKS JWTs).
- **AI Agent**: Single Google ADK (`google-adk`) `LlmAgent` backed by `google-genai`.
  - **Initial Integration**: Gemini Developer API via Google AI Studio (`GOOGLE_GENAI_USE_VERTEXAI=false`, `GOOGLE_API_KEY`, `GEMINI_MODEL=gemini-3.1-flash-lite` — generation verified; `google-adk` tool-calling compatibility on Python 3.12.10 pending Gate 1a smoke test before locking versions).
  - **Later Migration**: Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI=true`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, ADC/service identity) with zero agent-logic rewrite.
- **Deployment**: Google Cloud Run serving FastAPI + compiled frontend static build from a single origin. Local development uses Vite dev server proxying `/api/v1` to FastAPI.
- **Edge Firmware**: ESP32 Arduino C++ with independent local safety loop.

---

## 2. Authentication, Authorization & Privilege Separation

### 2.1 User Authentication (Browser / Mobile → FastAPI)
1. Client authenticates via Supabase Auth using `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`).
2. Client sends `Authorization: Bearer <access_token>` to FastAPI.
3. FastAPI verifies every token locally via `SUPABASE_JWKS_URL` (cached public keys):
   - Asymmetric signature (`ES256`/`RS256`), `exp` (not expired), `iss` (`SUPABASE_JWT_ISSUER`), and `aud` (`SUPABASE_JWT_AUDIENCE=authenticated`).
4. On every `/api/v1/sites/{site_id}/...` request, FastAPI enforces a strict two-step context sequence:
   - First, set ONLY `SET LOCAL app.current_user_id = '<user_id>'` and verify `memberships(site_id, user_id)` and required role (`manager` vs `resident`). If unauthorized, return `403` immediately without setting `app.current_site_id`.
   - Only **after** membership is verified, set `SET LOCAL app.current_site_id = '<site_id>'` for operational queries.
   - All context variables are strictly transaction-local (`SET LOCAL`, never session `SET`); pool check-in / request teardown rolls back any uncommitted transaction and clears custom GUC state so pooled connections never retain prior tenant context.
   - Residents are read-only and restricted to overview, forecast, supply schedule, high-level reports, and public incident status; detailed agent audit logs, device diagnostics, command logs, memberships, and procurement/supplier management are manager-only.

### 2.2 Device Authentication (ESP32 → FastAPI)
- Each physical device receives a 256-bit CSPRNG secret (`aql_dev_...`) returned **once** upon manager registration or secret rotation (never logged, never stored in plaintext).
- Backend stores `HMAC-SHA256(DEVICE_SECRET_PEPPER, raw_secret)` in `devices.secret_hash` and verifies incoming `X-Device-Secret` headers using constant-time comparison (`hmac.compare_digest`).
- `Authorization: Bearer` is reserved strictly for user JWTs; `X-Device-Secret` is reserved strictly for devices so auth paths never collide.
- Devices must be `status = 'active'` and operate exclusively over HTTPS/TLS with outbound polling only (no inbound device ports).

### 2.3 Database Credential & Role Separation
- **Migration / Administrative Role (`DATABASE_MIGRATION_URL`)**: Schema owner used strictly for `db/migrations/*.sql`, administrative site bootstrap CLI (`app.cli bootstrap-site`), and verified Circular V2 pump commissioning CLI (`app.cli commission-pump`). **Never** configured on the running FastAPI service.
- **Restricted Runtime Role (`DATABASE_URL`, role `aqualoop_app`)**: `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`. Cannot run DDL, cannot create/delete `sites`, cannot update/delete immutable audit/telemetry rows, and is explicitly bound by `FORCE ROW LEVEL SECURITY` via transaction-local `SET LOCAL app.current_site_id` (Supavisor transaction-pooler safe).
- **Supabase Client Roles (`anon`, `authenticated`)**: Zero table privileges and zero RLS policies on operational tables in `public`; direct PostgREST reads/writes are completely denied. FastAPI is the sole operational reader/writer.
- `SUPABASE_SECRET_KEY` is strictly server-only (never shipped to frontend/APK) and not used for routine SQL queries that run over `aqualoop_app` + `psycopg`.

---

## 3. Environment Separation (Physical vs. Simulation)

Physical (`mode = 'real'`) and simulated (`mode = 'simulation'`) environments are strictly isolated across all layers:

| Layer | `mode = 'real'` | `mode = 'simulation'` |
|---|---|---|
| **Database** | `sites.mode` immutable (DB trigger); only `device_kind = 'esp32'` allowed; `readings.source = 'simulated'` rejected by trigger. | `sites.mode` immutable (DB trigger); only `device_kind = 'virtual'` allowed; `readings.source = 'sensor'` rejected by trigger. |
| **API** | `POST /api/v1/sites/{site_id}/simulation/events` returns `403 SIMULATION_ONLY_ENDPOINT`. | Physical ESP32 device credentials cannot exist on or command a `simulation` site. |
| **Agent** | Immutable server-side `TrustedRunContext` carries `site_mode='real'`; Smart V1 restricts autonomous actions to `STOP` only. | `TrustedRunContext` carries `site_mode='simulation'`; simulated pump/tank events never touch physical devices. |
| **UI & Fixtures** | Badges every value with `sensor` / `manual`, `stale`, `locked`, PKT time, and explicit `demo_scale_label`. | Persistent `SIMULATION MODE` banner; all mock fixtures explicitly tagged `synthetic_fixture: true`. |

---

## 4. Execution Model, Units & Time Policy

- **Bounded Serverless Execution**: Agent runs execute synchronously within explicit authenticated `POST /api/v1/sites/{site_id}/agent-runs` calls or authenticated scheduled HTTP calls (`X-Scheduler-Secret`), capped at 8 attempted tool calls and a 60-second wall-clock timeout. No reliance on in-memory background tasks surviving Cloud Run shutdown.
- **No Long DB Transactions**: Database transactions are strictly short-lived (milliseconds). **No database transaction or connection lock may remain open during Gemini API network calls.**
- **Asynchronous Verification**: Recovery verification runs across persisted `recovery_runs` state via a subsequent bounded run or verification call after `verify_after_utc`, never sleeping inside a single agent execution.
- **Time, Units & Scale**:
  - Store and exchange all timestamps in **UTC ISO8601** (`Z`); convert to **Asia/Karachi (PKT)** exclusively in the UI presentation layer.
  - Store in PostgreSQL `NUMERIC` and compute internally in Python `decimal.Decimal`; serialize API numeric values as finite **JSON numbers** (liters and PKR).
  - Always label demo scale explicitly (`demo_scale_label`); never extrapolate bench demo volumes as measured building savings.
  - Missing, invalid, or disconnected telemetry is always `null`, never substituted with `0` or masked by an older valid reading.

---

## 5. Site Onboarding & Commissioning Workflows

1. **Site Bootstrap (Admin CLI only)**: No unrestricted public `POST /api/v1/sites` endpoint exists. Sites and their initial `manager` membership are bootstrapped through a server-side administrative CLI (`python -m app.cli bootstrap-site ...`) using `DATABASE_MIGRATION_URL`.
2. **Site Resource Registration (Manager API)**: Once a site exists, its `manager` uses authenticated `/api/v1/sites/{site_id}/...` endpoints to configure site settings, manage `memberships`, register `tanks`, register `devices` (capturing one-time `device_secret`), bind `device_tanks` assignments, register `pumps`, and seed fictional `suppliers`.
3. **Hardware Commissioning (Circular V2 Admin CLI)**: Enabling `pumps.autonomous_allowed = true` cannot be performed by setting a simple API boolean. It requires an explicit verified commissioning workflow (`python -m app.cli commission-pump ...`) recording `commissioned_by`, `commissioned_at`, `safety_sensors_verified = true`, and structured `commissioning_evidence` for a Circular V2 `recovery` pump. Any subsequent modification to commissioned pump topology, safety sensors, runtime limits, tank calibration/capacity, or device-tank assignment automatically invalidates commissioning and disarms `autonomous_allowed = false`.

---

## 6. Proposed Repository Layout

```text
AquaLoop/
├── .env.example
├── .gitignore
├── AGENTS.md
├── DESIGN.md
├── README.md
├── docs/
│   ├── PRODUCT_SCOPE.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE_SCHEMA.md
│   ├── API_CONTRACT.md
│   ├── AGENT_POLICY.md
│   ├── HARDWARE_SPEC.md
│   ├── ACCEPTANCE_TESTS.md
│   ├── DEVELOPMENT_PLAN.md
│   ├── openapi.v1.json           # Generated from FastAPI after Gate 1c
│   └── fixtures/                 # Explicitly synthetic mock fixtures for frontend
├── db/
│   └── migrations/               # Ordered 0001..0005 SQL migrations
├── backend/
│   ├── pyproject.toml            # Locked only after Gate 1a compatibility check
│   ├── app/
│   │   ├── main.py               # FastAPI app + Cloud Run static frontend mount
│   │   ├── config.py             # Typed environment configuration
│   │   ├── cli.py                # Admin CLI: bootstrap-site, commission-pump
│   │   ├── auth/                 # JWKS JWT verifier, device HMAC verifier, RBAC
│   │   ├── db/                   # psycopg pool, SET LOCAL tenant context, repositories
│   │   ├── domain/               # Pure Decimal forecasting, planning, suppliers, verification
│   │   ├── agent/                # Single Google ADK LlmAgent, 10 tools, callbacks
│   │   └── routers/              # /api/v1 site, operations, simulation, device routers
│   └── tests/                    # Unit, DB/RLS/transaction, security, agent, e2e tests
├── frontend/                     # React + TS + Vite PWA + Capacitor + Simulator UI
└── firmware/
    ├── aqualoop_esp32/           # ESP32 Arduino C++ firmware + local safety FSM
    └── secrets.h.example         # Placeholder template (firmware/secrets.h gitignored)
```
