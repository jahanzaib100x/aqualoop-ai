# AquaLoop AI — Google Cloud Run Deployment Guide

This guide documents:
1. The **live, verified API-only Cloud Run deployment** (`aqualoop-api`) currently serving frontend integration and ESP32 hardware testing.
2. The **reproducible full-stack single-origin Cloud Run deployment** (`Dockerfile`) preserved for final release once `frontend/` is merged.
3. Security invariants, secret management, post-deploy verification, and **temporary hackathon billing continuity requirements** for judging.

---

## 1. Verified Live Production API Endpoint (API-Only Release)

- **GCP Project**: `gdp-event-t4g2gl` (`746311961271`)
- **Cloud Run Service**: `aqualoop-api` (`asia-southeast1` — co-located with Supabase Supavisor `ap-southeast-1`)
- **Active Revision Verified**: `aqualoop-api-00001-b4n` (image `asia-southeast1-docker.pkg.dev/gdp-event-t4g2gl/aqualoop/aqualoop-api:v1`)
- **Public HTTPS Service URL**: `https://aqualoop-api-746311961271.asia-southeast1.run.app`
  - Canonical alias (`status.url`): `https://aqualoop-api-yohh76glhq-as.a.run.app`
- **API Base URL**: `https://aqualoop-api-746311961271.asia-southeast1.run.app/api/v1`
- **Public Health Endpoint**: `GET https://aqualoop-api-746311961271.asia-southeast1.run.app/api/v1/health` (verified `200 OK`, `"db_reachable": true`, `Cache-Control: no-store, max-age=0`)
- **OpenAPI Schema**: `GET https://aqualoop-api-746311961271.asia-southeast1.run.app/openapi.json` (`34` paths)
- **Runtime Identity**: `aqualoop-api-runtime@gdp-event-t4g2gl.iam.gserviceaccount.com` (ADC only, zero JSON key files)
  - Project IAM: `roles/aiplatform.user` (Vertex AI `global` / `gemini-3.1-flash-lite`)
  - Secret-scoped IAM (`roles/secretmanager.secretAccessor`): `aqualoop-database-url`, `aqualoop-device-pepper`, `aqualoop-scheduler-secret` only.

### Frontend & Firmware Integration Variables

```dotenv
# Frontend (.env.local for Vite dev / preview against live Cloud Run API)
VITE_SUPABASE_URL=https://fvkfjxtbxaqepcjsfzyt.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<team Supabase sb_publishable_ key>
VITE_API_BASE_URL=https://aqualoop-api-746311961271.asia-southeast1.run.app/api/v1
```

- **ESP32 (`firmware/aqualoop_esp32/secrets.h`, gitignored)**: `AQUALOOP_API_BASE_URL` = `https://aqualoop-api-746311961271.asia-southeast1.run.app/api/v1`
- **Allowed CORS Origins** (defined in [`cloudrun.api.env.yaml`](../cloudrun.api.env.yaml)): `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://127.0.0.1:4173`, `https://localhost`, `capacitor://localhost`.

---

## 2. Required Google Cloud Setup & Security Invariants

1. **Required APIs**:
   - `run.googleapis.com` (Cloud Run)
   - `cloudbuild.googleapis.com` (Cloud Build)
   - `artifactregistry.googleapis.com` (Artifact Registry)
   - `aiplatform.googleapis.com` (Vertex AI)
   - `secretmanager.googleapis.com` (Secret Manager)
   - `iam.googleapis.com` (IAM)
2. **Least-Privilege Runtime Service Account (`aqualoop-api-runtime`)**:
   - Never use the default compute service account (`roles/editor`) for Cloud Run runtime.
   - Never create service account JSON key files; Google ADK / `google-genai` authenticates to Vertex AI via Cloud Run attached service identity (ADC).
   - Grant `roles/aiplatform.user` at project scope and `roles/secretmanager.secretAccessor` **scoped per-secret** on only the 3 required secrets.
3. **Strict Source Upload Hygiene**:
   - Both [`.gcloudignore`](../.gcloudignore) and [`.dockerignore`](../.dockerignore) block `.env`, `.env.*`, `*.local`, `*.pem`, `*.key`, `*credentials*.json`, `*service-account*.json`, `*adc*.json`, `firmware/` (`secrets.h`), `.venv/`, `.git/`, `db/`, `docs/`, tests, scripts, and `cloudrun*.yaml`.
   - Always verify the exact upload manifest with `gcloud meta list-files-for-upload` immediately before running `gcloud builds submit`.
4. **Runtime Secrets vs. Non-Secret Configuration**:
   - **Non-secret public config**: Stored in [`cloudrun.api.env.yaml`](../cloudrun.api.env.yaml) (passed via `--env-vars-file` to avoid shell comma-escaping issues in `CORS_ALLOWED_ORIGINS`).
   - **Sensitive runtime secrets** (mounted via `--set-secrets`, never printed or committed):
     - `DATABASE_URL` ← `aqualoop-database-url:latest` (restricted `aqualoop_app` Supavisor transaction pooler URI, port `6543`, `sslmode=require`)
     - `DEVICE_SECRET_PEPPER` ← `aqualoop-device-pepper:latest`
     - `SCHEDULER_SHARED_SECRET` ← `aqualoop-scheduler-secret:latest`
   - **Explicitly excluded from Cloud Run**: `DATABASE_MIGRATION_URL`, `SUPABASE_SECRET_KEY`, `GOOGLE_API_KEY`. Migrations, `app.cli`, and `seed_demo_sites.py` are operator-only local CLI commands.

---

## 3. Reproducible API-Only Deployment Procedure (`Dockerfile.api`)

Uses [`Dockerfile.api`](../Dockerfile.api), [`cloudbuild.api.yaml`](../cloudbuild.api.yaml), and [`cloudrun.api.env.yaml`](../cloudrun.api.env.yaml) while leaving the full-stack [`Dockerfile`](../Dockerfile) intact.

### Step 1 — One-Time Foundation (Service Account, Artifact Registry, Secret Shells, IAM)

```powershell
$PROJECT = "gdp-event-t4g2gl"
$REGION  = "asia-southeast1"
$SA_NAME = "aqualoop-api-runtime"
$SA_EMAIL = "$SA_NAME@$PROJECT.iam.gserviceaccount.com"

gcloud iam service-accounts create $SA_NAME `
  --project=$PROJECT `
  --display-name="AquaLoop API Cloud Run Runtime"

gcloud artifacts repositories create aqualoop `
  --project=$PROJECT `
  --repository-format=docker `
  --location=$REGION `
  --description="AquaLoop AI container images"

foreach ($sec in @("aqualoop-database-url", "aqualoop-device-pepper", "aqualoop-scheduler-secret")) {
  gcloud secrets create $sec --project=$PROJECT --replication-policy=automatic
  gcloud secrets add-iam-policy-binding $sec `
    --project=$PROJECT `
    --member="serviceAccount:$SA_EMAIL" `
    --role="roles/secretmanager.secretAccessor"
}

gcloud projects add-iam-policy-binding $PROJECT `
  --member="serviceAccount:$SA_EMAIL" `
  --role="roles/aiplatform.user" `
  --condition=None
```

### Step 2 — Populate Secret Manager Versions Safely (Zero Terminal Exposure)

Pipe secret values directly into `gcloud secrets versions add <name> --data-file=-` from local `.env` (after verifying `DATABASE_URL` uses `aqualoop_app`, port `6543`, `sslmode=require`) and a newly generated 64-hex random value for `aqualoop-scheduler-secret`, without printing any secret value to stdout or logs.

### Step 3 — Verify Source Upload Manifest & Build Container Image

```powershell
# Confirm ONLY backend runtime files + Docker/Cloud Build config are included (zero secrets/firmware/.venv/.git)
gcloud meta list-files-for-upload

gcloud builds submit . `
  --project=gdp-event-t4g2gl `
  --region=asia-southeast1 `
  --config=cloudbuild.api.yaml `
  --substitutions=_IMAGE=asia-southeast1-docker.pkg.dev/gdp-event-t4g2gl/aqualoop/aqualoop-api:v1
```

### Step 4 — Deploy to Cloud Run

```powershell
gcloud run deploy aqualoop-api `
  --project=gdp-event-t4g2gl `
  --region=asia-southeast1 `
  --image="asia-southeast1-docker.pkg.dev/gdp-event-t4g2gl/aqualoop/aqualoop-api:v1" `
  --service-account="aqualoop-api-runtime@gdp-event-t4g2gl.iam.gserviceaccount.com" `
  --platform=managed `
  --ingress=all `
  --allow-unauthenticated `
  --port=8080 `
  --min-instances=0 `
  --max-instances=2 `
  --cpu=1 `
  --memory=1Gi `
  --timeout=120 `
  --concurrency=20 `
  --env-vars-file=cloudrun.api.env.yaml `
  --set-secrets="DATABASE_URL=aqualoop-database-url:latest,DEVICE_SECRET_PEPPER=aqualoop-device-pepper:latest,SCHEDULER_SHARED_SECRET=aqualoop-scheduler-secret:latest"
```

### Updating CORS for an Additional Hosted Frontend Origin (No Rebuild Required)

Append the confirmed `https://<frontend-host>` origin to `CORS_ALLOWED_ORIGINS` in [`cloudrun.api.env.yaml`](../cloudrun.api.env.yaml) (never use `*`), then update the running service:

```powershell
gcloud run services update aqualoop-api `
  --project=gdp-event-t4g2gl `
  --region=asia-southeast1 `
  --env-vars-file=cloudrun.api.env.yaml
```

---

## 4. Full-Stack Single-Origin Deployment Procedure (`Dockerfile` — Post Frontend Merge)

> **Pre-Deployment Prerequisite**: Merge `feat/frontend` (containing `frontend/package.json`, `frontend/package-lock.json`, and `frontend/src/`) before building the multi-stage [`Dockerfile`](../Dockerfile).

### Build-Time Arguments (Public Browser-Safe `VITE_*` ONLY)

| Build Arg | Value | Secret? |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://fvkfjxtbxaqepcjsfzyt.supabase.co` | No (public) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | No (public) |
| `VITE_API_BASE_URL` | `/api/v1` (single-origin default) | No |

> **NEVER** pass `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `DEVICE_SECRET_PEPPER`, `SUPABASE_SECRET_KEY`, `SCHEDULER_SHARED_SECRET`, or `GOOGLE_API_KEY` as `VITE_*` build arguments.

Build using a Cloud Build config passing only the 3 public `--build-arg` values to `Dockerfile` (Stage 1 builds `frontend/dist`, Stage 2 copies `/app/frontend/dist` and sets `FRONTEND_DIST_DIR=/app/frontend/dist`), then deploy to Cloud Run with the same `aqualoop-api-runtime` service account, `cloudrun.api.env.yaml` (including the Cloud Run origin in `CORS_ALLOWED_ORIGINS`), and Secret Manager mounts.

---

## 5. Post-Deploy Verification Checklist

1. `GET <service-url>/api/v1/health` → `200 OK`, `"db_reachable": true`, `Cache-Control: no-store, max-age=0`, `X-Content-Type-Options: nosniff`.
2. `GET <service-url>/openapi.json` → `200 OK`, `34` paths.
3. `GET <service-url>/api/v1/sites` (missing/invalid JWT) → `401 UNAUTHENTICATED`.
4. `GET <service-url>/api/v1/devices/<uuid>/commands/next` (missing `X-Device-Secret`) → `401 UNAUTHENTICATED`.
5. `GET <service-url>/api/v1/nonexistent` → `404 NOT_FOUND` JSON error envelope (never `index.html`).
6. `OPTIONS <service-url>/api/v1/sites` with allowed origin → `200 OK` + `Access-Control-Allow-Origin`; disallowed origin → `400` without `Access-Control-Allow-Origin`.
7. Inspect Cloud Run logs: confirm `AquaLoop API starting` shows all runtime flags `True` (`use_vertexai: True`, `gemini_model: gemini-3.1-flash-lite`) with zero errors and zero secret exposure.
8. Coordinated integration test: sign in as demo manager, verify `AquaLoop Digital Twin` (`simulation`) and `AquaLoop Physical Prototype` (`real`) isolation, and execute one live Vertex AI agent run (`POST /api/v1/sites/{site_id}/agent-runs`).

---

## 6. Temporary Hackathon Billing Expiration Risk & Judging Continuity

> [!WARNING]
> **Temporary Billing Account Risk**: Project `gdp-event-t4g2gl` is currently funded through **temporary hackathon credits**. If the temporary billing account expires, runs out of credits, or is detached before judging completes, Google Cloud will disable billed APIs on this project — causing Cloud Run (`aqualoop-api`), Cloud Build, Artifact Registry, Secret Manager, and Vertex AI (`gemini-3.1-flash-lite`) to stop serving requests (`403`/`503` or billing errors). Supabase PostgreSQL & Auth are hosted separately and remain unaffected unless paused independently.

### What Is Required to Keep AquaLoop Operational for Judging

*(Operator checklist — do not alter billing accounts or purchase credits without team approval.)*

1. **Verify Credit Expiration vs. Judging Window**: Confirm the exact expiry timestamp of the `gdp-event-t4g2gl` hackathon billing credits against the hackathon judging deadline.
2. **If Judging Extends Past Credit Expiry**, execute one of:
   - **Option A (Preferred — Zero URL Change)**: Request a hackathon credit extension from organizers, OR attach a valid active billing account to `gdp-event-t4g2gl` before expiry so the existing URL (`https://aqualoop-api-746311961271.asia-southeast1.run.app`) and Secret Manager secrets remain uninterrupted.
   - **Option B (Project Migration)**: Re-run Section 3 in an active-billing GCP project (using the same [`Dockerfile.api`](../Dockerfile.api), [`cloudbuild.api.yaml`](../cloudbuild.api.yaml), and updated `GOOGLE_CLOUD_PROJECT` in [`cloudrun.api.env.yaml`](../cloudrun.api.env.yaml)), populate the 3 Secret Manager secrets, and update `VITE_API_BASE_URL` (frontend) and `AQUALOOP_API_BASE_URL` (ESP32 `secrets.h`) to the new Cloud Run URL.
3. **Built-In Cost-Containment Guardrails Already Active**:
   - Cloud Run: `min-instances=0` (scales to zero when idle), `max-instances=2`, `1 vCPU`, `1 GiB`, `concurrency=20`, `timeout=120s`.
   - Agent execution caps: `300s` automated trigger debounce, max `8` attempted tool calls, `RunConfig(max_llm_calls=10)`, `60s` wall-clock timeout.
   - Keep live Vertex AI test runs intentional and minimal during testing so credits remain available for judging.
4. **Resilience Note**: Deterministic operational endpoints (`/state`, `/forecast`, `/suppliers`, `/pump-commands`, `/reports`, ESP32 `/telemetry`) do not depend on Vertex AI; if Gemini quota/billing is exhausted while the API container is running, deterministic water intelligence and safety controls remain functional. If explicitly approved as a fallback, the backend supports `GOOGLE_GENAI_USE_VERTEXAI=false` with a Gemini Developer API key via configuration alone (no code changes).
