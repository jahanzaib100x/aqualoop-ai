# ==============================================================================
# AquaLoop AI — Production Multi-Stage Dockerfile (Google Cloud Run)
# Single-origin deployment: compiled React PWA + FastAPI API + Google ADK Agent
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Build React + TypeScript + Vite PWA frontend
# Requires merged `frontend/` directory with `package.json` & `package-lock.json`.
# Build args accept PUBLIC non-secret browser variables ONLY.
# ------------------------------------------------------------------------------
FROM node:24-slim AS frontend-builder

WORKDIR /src/frontend

# Install locked dependencies first for Docker layer caching
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# Copy frontend source only (strictly filtered by .dockerignore)
COPY frontend/ ./

# Public browser-safe Vite build arguments (NEVER pass backend secrets here)
ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_PUBLISHABLE_KEY=""
ARG VITE_API_BASE_URL="/api/v1"
ARG VITE_DEMO_MANAGER_EMAIL=""
ARG VITE_DEMO_MANAGER_PASSWORD=""
ARG VITE_DEMO_RESIDENT_EMAIL=""
ARG VITE_DEMO_RESIDENT_PASSWORD=""

ENV VITE_SUPABASE_URL="${VITE_SUPABASE_URL}" \
    VITE_SUPABASE_PUBLISHABLE_KEY="${VITE_SUPABASE_PUBLISHABLE_KEY}" \
    VITE_API_BASE_URL="${VITE_API_BASE_URL}" \
    VITE_DEMO_MANAGER_EMAIL="${VITE_DEMO_MANAGER_EMAIL}" \
    VITE_DEMO_MANAGER_PASSWORD="${VITE_DEMO_MANAGER_PASSWORD}" \
    VITE_DEMO_RESIDENT_EMAIL="${VITE_DEMO_RESIDENT_EMAIL}" \
    VITE_DEMO_RESIDENT_PASSWORD="${VITE_DEMO_RESIDENT_PASSWORD}"

RUN npm run build

# ------------------------------------------------------------------------------
# Stage 2: Python 3.12 Slim Runtime (FastAPI + Uvicorn + Google ADK / Vertex AI)
# ------------------------------------------------------------------------------
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    APP_ENV=production \
    PORT=8080 \
    FRONTEND_DIST_DIR=/app/frontend/dist \
    PYTHONPATH=/app/backend

WORKDIR /app

# Install CA certificates for verified outbound TLS (Supabase JWKS, PostgreSQL, Vertex AI)
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install locked backend dependencies
COPY backend/requirements.lock.txt /app/backend/requirements.lock.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.lock.txt

# Copy runtime backend code only (never copy .env, tests, firmware, or scripts)
COPY backend/pyproject.toml /app/backend/pyproject.toml
COPY backend/app /app/backend/app

# Copy compiled frontend SPA assets from Stage 1
COPY --from=frontend-builder /src/frontend/dist /app/frontend/dist

# Run as unprivileged non-root user
RUN useradd --create-home --uid 10001 aqualoop \
    && chown -R aqualoop:aqualoop /app
USER aqualoop

EXPOSE 8080

# Listen on 0.0.0.0 and Cloud Run's injected $PORT using Google Cloud service identity (ADC)
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --proxy-headers --forwarded-allow-ips='*'"]
