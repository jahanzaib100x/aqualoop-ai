# AquaLoop AI — Development Plan, Ownership & Gates (v1.0)

> **Status**: Contract finalized (J13.2D).
> **Timeline Targets (not verified progress)**: Smart V1 target Nov 30; Registration Dec 1; Circular V2 target Dec 2; Code freeze Dec 3; Submission Dec 4 11:59 PM PKT (verify official hackathon form).
> **Guiding Principle**: Ship a solid, working end-to-end **Smart V1 vertical slice** first. Keep **Circular V2** behind explicit commissioning and test gates. Avoid unnecessary infrastructure.

---

## 1. Team Ownership & Parallel Tracks

| Owner | Responsibilities | Primary Directories |
|---|---|---|
| **Jahanzaib** | Backend API (FastAPI), PostgreSQL schema & migrations, RLS/transaction tests, deterministic forecasting/planning/supplier modules, Google ADK agent, ESP32 firmware & local safety, Cloud Run deployment. | `db/`, `backend/`, `firmware/`, `docs/openapi.v1.json`, `docs/fixtures/` |
| **Abdul Moiz** | 90-min Stitch design freeze ([DESIGN.md](../DESIGN.md)), React + TypeScript + Vite PWA (all 8 screens, desktop `AquaLoop Control` + mobile `AquaLoop Home`), isolated simulator UI/UX, synthetic mock integration, Capacitor Android APK (Circular V2 if time). | `frontend/` |

### Early Frontend Enablement Handoff
Immediately at the end of **Gate 1c**, Jahanzaib publishes:
1. Frozen `docs/openapi.v1.json` generated directly from FastAPI Pydantic v2 models.
2. Representative synthetic fixtures in `docs/fixtures/` (all explicitly marked `synthetic_fixture: true`) covering normal, shortage/stale, leak/locked, Circular V2 verified recovery, simulation mode, and missing/unknown data states.

Abdul Moiz develops all 8 screens and the isolated simulator against this contract without waiting for live ESP32 or Gemini integration.

---

## 2. Candidate Dependencies (Unverified — Lock Only After Gate 1a Smoke Test)

> **Important**: No package compatibility or locked versions are claimed until installed and smoke-tested locally on Python `3.12.10` / Node `24.15.0`.

- **Backend (Python 3.12.10, `.venv`)**: `fastapi`, `uvicorn[standard]`, `pydantic`, `pydantic-settings`, `psycopg[binary,pool]`, `PyJWT[crypto]`, `httpx`, `google-adk`, `google-genai`, `pytest`, `pytest-asyncio`.
- **Frontend (Node 24.15.0, npm 11.12.1)**: `react`, `react-dom`, `typescript`, `vite`, `@supabase/supabase-js`, `vite-plugin-pwa`, `@capacitor/core`, `@capacitor/android` (Circular V2).
- **Firmware (ESP32 Arduino C++)**: ESP32 core `WiFi`, `WiFiClientSecure`, `HTTPClient`, `Preferences` (NVS), `ArduinoJson`.

---

## 3. Ordered Implementation Gates

### Gate 0 — Environment & Foundation Readiness
- **Verified**: Python `3.12.10`, Node `24.15.0`, npm `11.12.1`, ESP32 programmed/serial tested, Gemini Developer API generation with `gemini-3.1-flash-lite`, Supabase Data API HTTP 200, Abdul Moiz repo collaborator invite accepted.
- **Pending**: Cloud credit status/evidence (Cloud Run & future Vertex AI), hardware component photos/datasheets/ratings (for TBD wiring table in [HARDWARE_SPEC.md](./HARDWARE_SPEC.md)), official Dec 1 registration check.

### Gate 1 — Contract Freeze, SDK Check, Schema & Core API
- **1a. Compatibility Smoke Test & Lock**: Install candidate backend dependencies in `.venv`; verify `google-adk` + `google-genai` tool calling with `gemini-3.1-flash-lite` (`GOOGLE_GENAI_USE_VERTEXAI=false`) and `PyJWT[crypto]` JWKS verification against a real Supabase test token; lock versions in `backend/pyproject.toml`.
- **1b. Database Migrations & Security Tests**: Write and apply `db/migrations/0001..0005` using `DATABASE_MIGRATION_URL`; verify `aqualoop_app` role (`DATABASE_URL`) under `FORCE RLS`, `anon`/`authenticated` denial, triggers, and concurrent transaction tests; build `app.cli bootstrap-site` CLI.
- **1c. Core FastAPI Vertical Slice & Contract Publication**: Implement `/health`, JWKS auth/RBAC, site onboarding/configuration, state, readings, supply events, deterministic forecasting/planning/suppliers (`Decimal`), procurements, incidents, pump commands (including `GET` status routes), simulation routes, and device telemetry/poll/ACK routes. Export `docs/openapi.v1.json` and `docs/fixtures/` for Abdul Moiz.
- **Moiz Parallel Track**: Freeze 90-min Stitch design -> scaffold `frontend/` Vite PWA -> build all 8 screens + isolated simulator against `docs/openapi.v1.json` and `docs/fixtures/`.

### Gate 2 — Real Gemini ADK Agent & Real ESP32 Telemetry/Safety
- **Backend (Jahanzaib)**: Implement single Google ADK `LlmAgent` with 10 scoped tools, `TrustedRunContext` closure, 8-attempt cap, 60s timeout, short-lived DB transactions, and `agent_runs`/`agent_actions` audit logging. Run live smoke test producing a server-validated procurement `draft` on shortage and denying autonomous `START`.
- **Firmware (Jahanzaib)**: Implement ESP32 dual-task firmware (non-blocking Local Safety Task + Network Task), NVS `boot_id` / fault latch / command replay ring buffer, SNTP + `ttl_seconds` freshness checks, and bench wet-probe local cutoff test (with Wi-Fi off) once hardware pinout/ratings are confirmed.

### Gate 3 — Smart V1 Integration, Deployment & Release (`v1.0-smart`)
- Connect frontend to FastAPI via local Vite proxy (`/api/v1`); build static bundle served by FastAPI on Cloud Run (single origin) with PWA service worker `NetworkOnly` enforced for `/api/*` and Supabase Auth endpoints.
- Execute all **Smart V1 Release Gate** checks and applicable scenarios in [ACCEPTANCE_TESTS.md](./ACCEPTANCE_TESTS.md) with recorded commands/outputs.
- Review PR, merge to `main`, and tag `v1.0-smart` only after passing tests.

### Gate 4 — Circular V2 Expansion (`v2.0-circular`)
- Assemble and calibrate 3-tank clean-water demo (`fresh`, `grey`, `recovered`, elevated bottle filter, source-low & destination-full float switches).
- Run `app.cli commission-pump` after physical safety witness tests to enable Circular V2 autonomous recovery `START`.
- Verify asynchronous `verify_operation` (using post-physical-completion + settlement readings), 4-way capped non-potable substitution, revised procurement shortfall, reports, optional Vertex AI toggle verification (`GOOGLE_GENAI_USE_VERTEXAI=true`), and Capacitor Android APK built with absolute HTTPS `VITE_API_BASE_URL` (if time permits).
- Execute all **12 acceptance scenarios**; tag `v2.0-circular` only after recorded pass results.

### Gate 5 — Freeze, Demo & Submission
- Code freeze (target Dec 3), record end-to-end demo disclosing explicit `bench_demo` scale and fictional suppliers, verify final submission artifacts (target Dec 4 11:59 PM PKT).

---

## 4. Mandatory Git Workflow

1. Sync `main`: `git switch main && git pull --ff-only origin main`
2. Branch per task: `git switch -c feat/<task>`
3. Inspect before staging: `git status` and `git diff`
4. Stage specific files only: `git add <specific files>` (never commit `.env`, keys, or `firmware/secrets.h`)
5. Commit and push branch: `git commit -m "<clear message>"` and `git push -u origin HEAD`
6. Open PR on GitHub -> teammate reviews & verifies tests -> merge -> both pull `main`.
7. **Never force push.** Stop and ask on merge conflicts.
