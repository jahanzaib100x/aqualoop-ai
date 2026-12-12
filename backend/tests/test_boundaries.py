"""Tests for fail-closed database, agent, auth, and deployment requirement boundaries."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.agent.boundary import AgentBoundary
from app.config import Settings
from app.db.boundary import DatabaseBoundary
from app.errors import ConfigurationError
from app.main import create_app


def test_database_boundary_fails_closed_when_unconfigured() -> None:
    settings = Settings(_env_file=None, database_url=None)
    db = DatabaseBoundary(settings)

    assert db.is_configured is False
    assert db.check_reachability() is False
    assert db.pool_connection_kwargs()["autocommit"] is False
    assert db.pool_connection_kwargs()["prepare_threshold"] is None

    with pytest.raises(ConfigurationError) as exc_info:
        db.require_configured()
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "SERVICE_UNAVAILABLE"
    assert exc_info.value.details == {"service": "database", "missing": ["DATABASE_URL"]}

    with pytest.raises(ConfigurationError):
        with db.connection():
            pass


def test_database_boundary_rejects_template_placeholder_and_non_postgres_urls() -> None:
    placeholder_settings = Settings(
        _env_file=None,
        database_url="postgresql://aqualoop_app.your-project-ref:replace-runtime-password@host:6543/postgres",
    )
    assert DatabaseBoundary(placeholder_settings).is_configured is False
    with pytest.raises(ConfigurationError):
        DatabaseBoundary(placeholder_settings).require_configured()

    bad_scheme_settings = Settings(_env_file=None, database_url="sqlite:///tmp/test.db")
    assert DatabaseBoundary(bad_scheme_settings).is_configured is False
    with pytest.raises(ConfigurationError):
        DatabaseBoundary(bad_scheme_settings).require_configured()


def test_agent_boundary_fails_closed_for_missing_developer_api_or_vertex_config() -> None:
    # Developer API mode missing GOOGLE_API_KEY
    dev_missing = Settings(
        _env_file=None,
        google_genai_use_vertexai=False,
        google_api_key=None,
        gemini_model="gemini-3.1-flash-lite",
    )
    agent_dev = AgentBoundary(dev_missing)
    assert agent_dev.is_configured is False
    assert agent_dev.limits.max_attempted_tool_calls == 8
    assert agent_dev.limits.max_llm_calls == 10
    assert agent_dev.limits.run_timeout_seconds == 60.0

    with pytest.raises(ConfigurationError) as exc_info:
        agent_dev.require_runtime_config()
    assert exc_info.value.details == {"service": "agent", "missing": ["GOOGLE_API_KEY"]}

    # Placeholder GOOGLE_API_KEY also fails closed (both Developer API and Vertex AI templates)
    dev_placeholder = Settings(
        _env_file=None,
        google_genai_use_vertexai=False,
        google_api_key="replace-with-ai-studio-api-key",
    )
    assert AgentBoundary(dev_placeholder).is_configured is False

    vertex_placeholder = Settings(
        _env_file=None,
        google_genai_use_vertexai=True,
        google_api_key="your-vertex-api-key",
        google_cloud_project=None,
        google_cloud_location=None,
    )
    assert AgentBoundary(vertex_placeholder).is_configured is False

    # Vertex AI mode missing both API key and ADC project/location fails closed
    vertex_missing = Settings(
        _env_file=None,
        google_genai_use_vertexai=True,
        google_api_key=None,
        google_cloud_project=None,
        google_cloud_location=None,
    )
    with pytest.raises(ConfigurationError) as vertex_exc:
        AgentBoundary(vertex_missing).require_runtime_config()
    assert vertex_exc.value.details == {
        "service": "agent",
        "missing": ["GOOGLE_API_KEY"],
    }

    # Vertex AI mode with API key (without project/location) is valid and selects api_key mode
    vertex_api_key_ready = Settings(
        _env_file=None,
        google_genai_use_vertexai=True,
        google_api_key="AQ.ValidLookingVertexExpressKey0123456789",
        google_cloud_project=None,
        google_cloud_location=None,
        gemini_model="gemini-3.1-flash-lite",
    )
    vertex_key_cfg = AgentBoundary(vertex_api_key_ready).require_runtime_config()
    assert vertex_key_cfg.use_vertexai is True
    assert vertex_key_cfg.vertex_auth_mode == "api_key"
    assert vertex_key_cfg.gemini_model == "gemini-3.1-flash-lite"

    # Vertex AI mode with ADC project + location (no API key) remains valid
    vertex_adc_ready = Settings(
        _env_file=None,
        google_genai_use_vertexai=True,
        google_api_key=None,
        google_cloud_project="aqualoop-ai",
        google_cloud_location="global",
        gemini_model="gemini-3.1-flash-lite",
    )
    vertex_adc_cfg = AgentBoundary(vertex_adc_ready).require_runtime_config()
    assert vertex_adc_cfg.use_vertexai is True
    assert vertex_adc_cfg.vertex_auth_mode == "adc"

    # Valid Developer API config returns non-secret runtime view
    dev_ready = Settings(
        _env_file=None,
        google_genai_use_vertexai=False,
        google_api_key="AIzaSyValidLookingTestKey0123456789abcd",
        gemini_model="gemini-3.1-flash-lite",
    )
    runtime_cfg = AgentBoundary(dev_ready).require_runtime_config()
    assert runtime_cfg.use_vertexai is False
    assert runtime_cfg.vertex_auth_mode is None
    assert runtime_cfg.gemini_model == "gemini-3.1-flash-lite"


def test_auth_device_and_deployment_requirements_fail_closed() -> None:
    settings = Settings(_env_file=None)

    with pytest.raises(ConfigurationError) as auth_exc:
        settings.require_auth_config()
    assert auth_exc.value.details["service"] == "auth"
    assert set(auth_exc.value.details["missing"]) == {
        "SUPABASE_URL",
        "SUPABASE_JWKS_URL",
        "SUPABASE_JWT_ISSUER",
    }

    with pytest.raises(ConfigurationError) as device_exc:
        settings.require_device_auth_pepper()
    assert device_exc.value.details == {
        "service": "device_auth",
        "missing": ["DEVICE_SECRET_PEPPER"],
    }

    with pytest.raises(ConfigurationError) as deploy_exc:
        settings.require_deployment_ready()
    assert deploy_exc.value.details["service"] == "deployment"
    assert "DATABASE_URL" in deploy_exc.value.details["missing"]
    assert "DEVICE_SECRET_PEPPER" in deploy_exc.value.details["missing"]
    assert "SCHEDULER_SHARED_SECRET" in deploy_exc.value.details["missing"]
    assert "GOOGLE_API_KEY" in deploy_exc.value.details["missing"]


def test_http_endpoint_invoking_unconfigured_db_boundary_returns_503_contract_envelope() -> None:
    app = create_app(Settings(_env_file=None, database_url=None))

    @app.get("/api/v1/_test_db_required")
    async def db_required() -> dict[str, str]:
        app.state.db.require_configured()
        return {"ok": "unreachable"}

    with TestClient(app) as client:
        resp = client.get("/api/v1/_test_db_required")

    assert resp.status_code == 503
    assert resp.headers.get("cache-control") == "no-store, max-age=0"
    assert resp.json() == {
        "error": {
            "code": "SERVICE_UNAVAILABLE",
            "message": "Database connection is not configured.",
            "details": {"service": "database", "missing": ["DATABASE_URL"]},
        }
    }
