# AquaLoop AI — Google Cloud Run Deployment Guide

This guide documents the single-origin Google Cloud Run deployment configuration for AquaLoop AI (compiled React PWA served by FastAPI alongside `/api/v1/*` and Google ADK / Vertex AI).

> **Pre-Deployment Prerequisite**: Merge `feat/frontend` (containing `frontend/package.json`, `frontend/package-lock.json`, and `frontend/src/`) with `main` / `feat/firmware` before building the container image. The multi-stage [`Dockerfile`](../Dockerfile) expects `frontend/` at the repository root.

---

## 1. Required Google Cloud Setup (Project `aqualoop-ai`)

1. **Enable APIs**:
   - `run.googleapis.com` (Cloud Run)
   - `cloudbuild.googleapis.com` (Cloud Build)
   - `artifactregistry.googleapis.com` (Artifact Registry)
   - `aiplatform.googleapis.com` (Vertex AI)
   - `secretmanager.googleapis.com` (Secret Manager — recommended for runtime secrets)
2. **Runtime Service Account IAM**:
   - Grant the Cloud Run runtime service account `roles/aiplatform.user` so Google ADK / `google-genai` authenticates to Vertex AI via attached GCP service identity (ADC) with **zero JSON key files**.
   - If storing secrets in Secret Manager, grant `roles/secretmanager.secretAccessor` to the Cloud Run service account.

---

## 2. Build-Time vs. Runtime Configuration

### Build-Time Arguments (Public Browser-Safe `VITE_*` ONLY)

Passed ONLY to Stage 1 (`frontend-builder`) of [`Dockerfile`](../Dockerfile):

| Build Arg | Value | Secret? |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://<your-project-ref>.supabase.co` | No (public) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | No (public anon/publishable key) |
| `VITE_API_BASE_URL` | `/api/v1` (single-origin default) | No |

> **NEVER** pass `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `DEVICE_SECRET_PEPPER`, `SUPABASE_SECRET_KEY`, `SCHEDULER_SHARED_SECRET`, or `GOOGLE_API_KEY` as `VITE_*` build arguments.

### Runtime Environment Variables (Cloud Run Service)

| Variable | Example / Requirement | Secret? |
|---|---|---|
| `APP_ENV` | `production` | No |
| `LOG_LEVEL` | `INFO` | No |
| `CORS_ALLOWED_ORIGINS` | `https://<your-cloud-run-url>` | No |
| `FRONTEND_DIST_DIR` | `/app/frontend/dist` (set by Dockerfile) | No |
| `SUPABASE_URL` | `https://<your-project-ref>.supabase.co` | No |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | No |
| `SUPABASE_JWKS_URL` | `https://<your-project-ref>.supabase.co/auth/v1/.well-known/jwks.json` | No |
| `SUPABASE_JWT_ISSUER` | `https://<your-project-ref>.supabase.co/auth/v1` | No |
| `SUPABASE_JWT_AUDIENCE` | `authenticated` | No |
| `GOOGLE_GENAI_USE_VERTEXAI` | `true` | No |
| `GOOGLE_CLOUD_PROJECT` | `aqualoop-ai` | No |
| `GOOGLE_CLOUD_LOCATION` | `global` | No |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | No |
| `DATABASE_URL` | Restricted `aqualoop_app` Supavisor pooler URI (port `6543`, `sslmode=require`) | **Yes (Secret Manager)** |
| `DEVICE_SECRET_PEPPER` | 64-hex-char server HMAC pepper | **Yes (Secret Manager)** |
| `SCHEDULER_SHARED_SECRET` | Random shared secret for scheduled agent runs | **Yes (Secret Manager)** |

> **Never configure `DATABASE_MIGRATION_URL` on Cloud Run.** Migrations, `app.cli`, and `seed_demo_sites.py` are operator-only CLI operations run locally with explicit confirmation.

---

## 3. Exact Build & Deploy Commands (Run Only When Approved)

### Step 1 — Create Artifact Registry Repository (one-time)

```powershell
gcloud artifacts repositories create aqualoop `
  --project=aqualoop-ai `
  --repository-format=docker `
  --location=asia-south1 `
  --description="AquaLoop AI container images"
```

### Step 2 — Build & Push Single-Origin Image via Cloud Build

Because Vite embeds public `VITE_*` values at build time, pass them via Docker `--build-arg` using an inline Cloud Build config (no local Docker daemon required):

```powershell
$IMAGE = "asia-south1-docker.pkg.dev/aqualoop-ai/aqualoop/aqualoop-web:latest"
$VITE_SUPABASE_URL = "https://<your-project-ref>.supabase.co"
$VITE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_<your-public-key>"

gcloud builds submit . `
  --project=aqualoop-ai `
  --region=asia-south1 `
  --config=- <<'EOF'
steps:
  - name: gcr.io/cloud-builders/docker
    args:
      - build
      - --build-arg
      - VITE_SUPABASE_URL=${_VITE_SUPABASE_URL}
      - --build-arg
      - VITE_SUPABASE_PUBLISHABLE_KEY=${_VITE_SUPABASE_PUBLISHABLE_KEY}
      - --build-arg
      - VITE_API_BASE_URL=/api/v1
      - -t
      - ${_IMAGE}
      - .
images:
  - ${_IMAGE}
EOF
```

*(In PowerShell, save the 14-line YAML to a temporary file or pass `--substitutions="_IMAGE=$IMAGE,_VITE_SUPABASE_URL=$VITE_SUPABASE_URL,_VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY"` with `--config=cloudbuild.yaml`.)*

### Step 3 — Deploy to Google Cloud Run

```powershell
gcloud run deploy aqualoop-ai `
  --project=aqualoop-ai `
  --region=asia-south1 `
  --image="asia-south1-docker.pkg.dev/aqualoop-ai/aqualoop/aqualoop-web:latest" `
  --platform=managed `
  --allow-unauthenticated `
  --port=8080 `
  --min-instances=0 `
  --max-instances=3 `
  --memory=512Mi `
  --cpu=1 `
  --timeout=90 `
  --set-env-vars="APP_ENV=production,LOG_LEVEL=INFO,GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=aqualoop-ai,GOOGLE_CLOUD_LOCATION=global,GEMINI_MODEL=gemini-3.1-flash-lite,SUPABASE_URL=https://<your-project-ref>.supabase.co,SUPABASE_JWKS_URL=https://<your-project-ref>.supabase.co/auth/v1/.well-known/jwks.json,SUPABASE_JWT_ISSUER=https://<your-project-ref>.supabase.co/auth/v1,SUPABASE_JWT_AUDIENCE=authenticated,CORS_ALLOWED_ORIGINS=https://<your-cloud-run-url>" `
  --set-secrets="DATABASE_URL=aqualoop-database-url:latest,DEVICE_SECRET_PEPPER=aqualoop-device-pepper:latest,SCHEDULER_SHARED_SECRET=aqualoop-scheduler-secret:latest"
```

### Step 4 — Post-Deploy Smoke Checks

1. Verify `GET https://<cloud-run-url>/api/v1/health` returns `200 OK` with `"db_reachable": true` and `Cache-Control: no-store, max-age=0`.
2. Verify `GET https://<cloud-run-url>/` returns the React SPA HTML and client routes (e.g. `/water-network`, `/ai-operations`) load cleanly on refresh.
3. Verify `GET https://<cloud-run-url>/api/v1/nonexistent` returns JSON `404 NOT_FOUND` (never `index.html`).
4. Sign in with the demo manager account, verify both **AquaLoop Digital Twin** (`simulation`) and **AquaLoop Physical Prototype** (`real`) load, and trigger a live Vertex AI agent run (`POST /api/v1/sites/{site_id}/agent-runs`).
5. Update `AQUALOOP_API_BASE_URL` in gitignored `firmware/aqualoop_esp32/secrets.h` to `https://<cloud-run-url>/api/v1` (ESP32 uses built-in verified root CA bundle).
