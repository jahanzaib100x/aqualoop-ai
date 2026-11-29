"""Tests for GET /api/v1/health, local startup without DB credentials, CORS, and error envelopes."""

from __future__ import annotations

import re

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

UTC_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")


def _minimal_settings(**overrides: object) -> Settings:
    """Create isolated Settings with no .env file and no database or cloud credentials."""
    return Settings(_env_file=None, **overrides)


def test_app_starts_without_database_credentials_and_health_returns_contract() -> None:
    settings = _minimal_settings(
        database_url=None,
        google_api_key=None,
        supabase_url=None,
        supabase_jwks_url=None,
        device_secret_pepper=None,
        scheduler_shared_secret=None,
    )
    app = create_app(settings)

    with TestClient(app) as client:
        resp = client.get("/api/v1/health")

    assert resp.status_code == 200
    assert resp.headers.get("cache-control") == "no-store, max-age=0"
    assert resp.headers.get("pragma") == "no-cache"

    body = resp.json()
    assert set(body.keys()) == {"status", "service", "utc_now", "db_reachable"}
    assert body["status"] == "ok"
    assert body["service"] == "aqualoop-api"
    assert UTC_ISO_RE.match(body["utc_now"]) is not None
    assert body["db_reachable"] is False


def test_health_never_fakes_db_reachability_for_placeholder_url() -> None:
    settings = _minimal_settings(
        database_url=(
            "postgresql://aqualoop_app.your-project-ref:replace-runtime-password"
            "@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=require"
        )
    )
    app = create_app(settings)

    with TestClient(app) as client:
        resp = client.get("/api/v1/health")

    assert resp.status_code == 200
    assert resp.json()["db_reachable"] is False


def test_cors_allows_configured_origins_and_blocks_unknown_origins() -> None:
    settings = _minimal_settings(
        cors_allowed_origins="http://localhost:5173,capacitor://localhost,https://localhost"
    )
    app = create_app(settings)

    with TestClient(app) as client:
        allowed = client.options(
            "/api/v1/health",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )
        capacitor = client.options(
            "/api/v1/health",
            headers={
                "Origin": "capacitor://localhost",
                "Access-Control-Request-Method": "GET",
            },
        )
        disallowed = client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://untrusted.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )

    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert capacitor.status_code == 200
    assert capacitor.headers.get("access-control-allow-origin") == "capacitor://localhost"
    assert disallowed.headers.get("access-control-allow-origin") is None


def test_unknown_route_returns_contract_error_envelope() -> None:
    app = create_app(_minimal_settings())

    with TestClient(app) as client:
        resp = client.get("/api/v1/does-not-exist")

    assert resp.status_code == 404
    body = resp.json()
    assert set(body.keys()) == {"error"}
    assert body["error"]["code"] == "NOT_FOUND"
    assert isinstance(body["error"]["message"], str)
    assert isinstance(body["error"]["details"], dict)


def test_unhandled_exception_never_discloses_credentials_or_tracebacks() -> None:
    secret_dsn = "postgresql://aqualoop_app:UltraSecretPass99@db.example.com:6543/postgres"
    app = create_app(_minimal_settings(database_url=secret_dsn))

    @app.get("/api/v1/_test_boom")
    async def boom() -> None:
        raise RuntimeError(f"Simulated crash containing {secret_dsn}")

    with TestClient(app, raise_server_exceptions=False) as client:
        resp = client.get("/api/v1/_test_boom")

    assert resp.status_code == 500
    assert secret_dsn not in resp.text
    assert "UltraSecretPass99" not in resp.text
    assert "Simulated crash" not in resp.text
    body = resp.json()
    assert body == {
        "error": {
            "code": "INTERNAL_SERVER_ERROR",
            "message": "An unexpected internal error occurred.",
            "details": {},
        }
    }
