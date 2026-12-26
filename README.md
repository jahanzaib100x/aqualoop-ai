# AquaLoop AI — Intelligent Wastewater & Greywater Recycling Platform

**Author:** Jahanzaib Ahmad (Solo Submission)  
**Event:** DevFest 2026 Buildathon  
**Deployment:** Google AI Studio Frontend + Google Cloud Run API (`gdp-event-h6ls4j`)

I built **AquaLoop AI**, an intelligent building water-operations and greywater-recycling platform designed to reduce urban freshwater strain and private water-tanker dependency. It pairs a deterministic water-planning and recovery-verification backend on **Google Cloud Run** with a **Google ADK** autonomous AI agent, a multimodal **Gemini 3.1 Flash-Lite** voice assistant, **Supabase PostgreSQL** (`FORCE ROW LEVEL SECURITY`), and a live SCADA operations console deployed via **Google AI Studio**.

---

## Judge 1-Click Quick Access

Judges can test both enterprise RBAC roles immediately on `/login` with zero manual account setup and **zero credentials embedded in the frontend**:

- **`Enter as Operations Manager (Full Control)`** — Full access to AI Operations, Supply & Tanker approvals, Incident resolution, Digital Twin simulation controls, Reports, and Settings.
- **`Enter as Household User (Read-Only View)`** — Read-only resident experience with sanitized operational telemetry and manager-only routes automatically hidden and rejected server-side.

Both buttons call the server-side **`POST /api/v1/auth/demo-login`** endpoint on Google Cloud Run (`backend/app/routers/auth.py`), which authenticates against Supabase Auth using server-side environment variables and returns scoped session tokens directly to the browser.

- **Live Cloud Run Health Check:** `https://aqualoop-api-zq7swfm2oq-uc.a.run.app/api/v1/health`
- **Standalone Google AI Studio Frontend Repo:** `https://github.com/jahanzaib100x/aqualoop-ai-studio-frontend`

---

## Live Cloud Architecture

```mermaid
flowchart LR
    UI["Google AI Studio Frontend\n(React 19 + TypeScript + Vite 8\nSCADA Console & Voice UI)"]
    API["Google Cloud Run\nFastAPI Backend (aqualoop-api)\nGCP Project: gdp-event-h6ls4j"]
    ADK["Google ADK LlmAgent\n10 Server-Scoped Tools\n(Gemini 3.1 Flash-Lite / Vertex AI)"]
    VOICE["Multimodal Voice Endpoint\n/api/voice-assistant\n(Gemini 3.1 Flash-Lite Function Calling)"]
    DB["Supabase PostgreSQL\n16 Tables · FORCE RLS\n18 Safety & Integrity Triggers"]
    AUTH["Supabase Auth\nAsymmetric JWKS JWT Verification\n+ Server-Side /auth/demo-login"]
    IOT["ESP32 / IoT Ingestion Protocol\n/api/v1/devices/{id}/telemetry\nHMAC-SHA256 X-Device-Secret"]

    UI -- "HTTPS JSON + Bearer JWT\n& Audio Multipart" --> API
    API --> AUTH
    API --> ADK
    API --> VOICE
    ADK --> DB
    VOICE --> DB
    API --> DB
    IOT -. "Hardware-Ready API\n(Live Demo Uses Cloud/Simulated Twin)" .-> API
```

---

## Verified Implemented Features

Every capability listed below is implemented directly in this codebase:

- **Live SCADA Schematic & Tank Monitoring**: Interactive SVG benchtop/facility telemetry schematic (`HardwareTelemetrySchematic`), animated tank fill gauges (`WaterTankCard`), strict `null` handling for missing/disconnected sensors (never fabricated as `0 L`), and circular greywater-to-recovered flow visualization (`CircularFlowBanner`).
- **Deterministic Water Intelligence & Recovery Verification**:
  - Rolling consumption demand forecasting with refill-jump filtering (`backend/app/domain/forecasting.py`).
  - Piecewise time-phased fresh-water trajectory planning with reserve-breach detection and a 4-way capped non-potable greywater substitution model (`backend/app/domain/planning.py`).
  - Deterministic tanker supplier cost and arrival-feasibility ranking (`backend/app/domain/suppliers.py`).
  - Post-settlement physical recovery verification checking source-tank drop and destination-tank rise after a hydraulic settling window (`backend/app/domain/verification.py`).
- **Autonomous AI Operations (Google ADK)**: Single bounded `LlmAgent` (`backend/app/agent/orchestrator.py`) with **10 server-scoped tools** (`get_water_state`, `get_supply_schedule`, `forecast_demand`, `calculate_water_plan`, `compare_tanker_suppliers`, `create_procurement_request`, `schedule_recovery`, `execute_pump_action`, `create_incident`, `verify_operation`), enforced guardrails (max 8 tool calls, max 10 LLM calls, 60s timeout, zero DB locks held during model calls), human-approval-only tanker procurement drafts, and full step-by-step audit trails.
- **Interactive Multimodal Voice Assistant**: Bottom-right microphone control (`FloatingVoiceAssistant`) recording browser audio to `POST /api/voice-assistant` powered by `gemini-3.1-flash-lite` function calling—supporting screen navigation, live status lookups, UI actions (running AI checks, switching sites, changing Impact Meter scales, filtering procurements), and RBAC-verified manager procurement approval in PostgreSQL.
- **Impact Meter, Reports & Gmail Compose Quick-Alert Links**: Live PostgreSQL-aggregated reports (`Today`, `7d`, `30d`, custom UTC), water/PKR/CO₂ savings projections, downloadable WASA HTML conservation compliance summaries, local Tanker-Savings Civic Pledge tracking, and **prefilled Gmail Compose quick-alert links** (`mail.google.com/mail/?view=cm...`) for WASA and clean-water NGO outreach (using browser Gmail Compose URLs, not the Gmail REST API).
- **Database-Enforced Multi-Tenant RBAC & Safety**: 16 PostgreSQL tables protected by `FORCE ROW LEVEL SECURITY` under restricted runtime role `aqualoop_app`, two-step membership-first tenant context binding, and 18 database triggers enforcing potable-water cross-connection bans and pump commissioning guards.

---

## Telemetry & Hardware Honesty Note

- **Live Cloud Demo**: The deployed Google Cloud Run service operates on real-time **cloud/simulated telemetry pipelines** (`POST /api/v1/sites/{site_id}/simulation/events` in the Digital Twin environment) so judges can trigger shortages, leaks, recovery cycles, and AI triage end-to-end immediately without physical plumbing or sensors attached.
- **Physical IoT Readiness**: Backend hardware ingestion endpoints (`POST /api/v1/devices/{device_id}/telemetry`, command lease polling `GET /commands/next`, command acknowledgements `POST /commands/{id}/ack` with HMAC-SHA256 `X-Device-Secret` authentication) and dual-core ESP32 FreeRTOS safety firmware (`firmware/aqualoop_esp32/`, passing 8/8 host C++ safety unit test suites) are implemented and ready for physical sensor integration. Stage B ultrasonic/float/relay outputs remain disabled by default in `firmware/aqualoop_esp32/config.h` pending physical bench commissioning—no unverified field hardware deployments are claimed.

---

## Repository Structure (`gcp-cloud-run`)

```text
AquaLoop/
├── backend/                  # FastAPI + Psycopg3 + Google ADK + Gemini Voice API
│   ├── app/
│   │   ├── main.py           # App factory, CORS, router mounting, security headers
│   │   ├── config.py         # Typed Pydantic settings & secret log redaction
│   │   ├── schemas.py        # Strict Pydantic v2 wire schemas
│   │   ├── agent/            # Google ADK LlmAgent, 10 server-scoped tools, Gemini/Vertex client
│   │   ├── auth/             # Supabase JWKS JWT verifier, HMAC device auth, RBAC deps
│   │   ├── db/               # Psycopg3 pool, two-step FORCE RLS context, raw SQL repos
│   │   ├── domain/           # Forecasting, time-phased planning, suppliers, recovery verification
│   │   ├── routers/          # health, auth (demo-login), sites, assets, state, supply, operations, devices, simulation, voice
│   │   └── services/         # Gemini multimodal voice assistant service
│   ├── scripts/              # Demo site seeding & OpenAPI export utilities
│   ├── tests/                # Pytest test suite
│   └── requirements.lock.txt # Locked Python 3.12 runtime dependencies
├── frontend/                 # React 19 + TypeScript + Vite 8 + Tailwind v4 SPA source
├── db/migrations/            # PostgreSQL SQL migrations (0001–0005: schema, triggers, FORCE RLS)
├── firmware/                 # ESP32 Arduino C++ local safety core & host C++ unit tests
├── Dockerfile.api            # API-only production container for Google Cloud Run
├── cloudbuild.api.yaml       # Google Cloud Build pipeline for Dockerfile.api
├── Dockerfile                # Optional single-origin full-stack container
└── .env.example              # Safe placeholder environment template (zero secrets)
```

---

## Local Development & Google Cloud Run Deployment

### 1. Local Backend (FastAPI)
```bash
cp .env.example .env
# Populate .env with your Supabase Postgres, Supabase Auth, and Gemini/Vertex AI settings

cd backend
python -m venv ../.venv
../.venv/Scripts/pip install -r requirements.lock.txt
../.venv/Scripts/uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Local Frontend (React + Vite)
```bash
cd frontend
cp .env.example .env.local
# Set VITE_API_BASE_URL, VITE_SUPABASE_URL, and VITE_SUPABASE_PUBLISHABLE_KEY
npm install
npm run dev
```

### 3. Deploy API-Only Container to Google Cloud Run (`Dockerfile.api`)
```bash
# Build container image via Cloud Build into Artifact Registry
gcloud builds submit \
  --project gdp-event-h6ls4j \
  --config cloudbuild.api.yaml \
  --substitutions _IMAGE=us-central1-docker.pkg.dev/gdp-event-h6ls4j/aqualoop/aqualoop-api:latest .

# Deploy to Cloud Run using a local gitignored env vars YAML (never commit secrets)
gcloud run deploy aqualoop-api \
  --project gdp-event-h6ls4j \
  --region us-central1 \
  --image us-central1-docker.pkg.dev/gdp-event-h6ls4j/aqualoop/aqualoop-api:latest \
  --allow-unauthenticated \
  --env-vars-file cloudrun-env.yaml
```

### Required Backend Runtime Environment Variables (Names Only)
- **Core:** `APP_ENV`, `LOG_LEVEL`, `CORS_ALLOWED_ORIGINS`, `SCHEDULER_SHARED_SECRET`
- **Database:** `DATABASE_URL`, `DB_POOL_MIN_SIZE`, `DB_POOL_MAX_SIZE`
- **Auth & Demo Login:** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`, `SUPABASE_JWT_AUDIENCE`, `DEMO_MANAGER_EMAIL`, `DEMO_MANAGER_PASSWORD`, `DEMO_RESIDENT_EMAIL`, `DEMO_RESIDENT_PASSWORD`
- **IoT & AI:** `DEVICE_SECRET_PEPPER`, `GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_API_KEY`, `GEMINI_MODEL`
