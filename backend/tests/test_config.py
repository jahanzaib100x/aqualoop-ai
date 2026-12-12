"""Tests for typed pydantic-settings validation and credential non-disclosure."""

from __future__ import annotations

import json
import logging

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.logging_config import CredentialRedactingFilter, redact_sensitive_text


def test_default_local_bootstrap_settings_are_valid() -> None:
    settings = Settings(_env_file=None)

    assert settings.app_env == "development"
    assert settings.log_level == "INFO"
    assert settings.cors_allowed_origins_list == ["http://localhost:5173"]
    assert settings.google_genai_use_vertexai is False
    assert settings.gemini_model == "gemini-3.1-flash-lite"
    assert settings.is_database_configured() is False
    assert settings.is_agent_configured() is False
    assert settings.is_auth_configured() is False
    assert settings.is_device_auth_configured() is False


def test_configuration_normalizes_env_and_log_level_and_empty_strings() -> None:
    settings = Settings(
        _env_file=None,
        app_env="  Production ",
        log_level=" debug ",
        google_cloud_project="   ",
        google_cloud_location="",
        database_url="",
    )

    assert settings.app_env == "production"
    assert settings.log_level == "DEBUG"
    assert settings.google_cloud_project is None
    assert settings.google_cloud_location is None
    assert settings.database_url is None


@pytest.mark.parametrize(
    "bad_origins",
    [
        "",
        "   ",
        "*",
        "http://localhost:5173,*",
        "ftp://invalid.example.com",
        "localhost:5173",
    ],
)
def test_cors_validation_rejects_wildcards_and_invalid_schemes(bad_origins: str) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, cors_allowed_origins=bad_origins)


def test_invalid_app_env_and_log_level_rejected() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, app_env="invalid_env")

    with pytest.raises(ValidationError):
        Settings(_env_file=None, log_level="VERBOSE")


def test_runtime_settings_ignore_migration_url_env_var(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(
        "DATABASE_MIGRATION_URL",
        "postgresql://postgres:migration_secret@db.example.com:5432/postgres?sslmode=require",
    )
    monkeypatch.delenv("DATABASE_URL", raising=False)

    settings = Settings(_env_file=None)
    assert settings.is_database_configured() is False
    assert not hasattr(settings, "database_migration_url")


def test_credentials_are_never_disclosed_in_serialization_summary_or_logs() -> None:
    fake_api_key = "AIzaSyFakeTestKey0123456789abcdefghijk"
    fake_db_url = "postgresql://aqualoop_app:SuperSecretDbPass42@pooler.example.com:6543/postgres"
    fake_pepper = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"
    fake_scheduler = "sched_secret_very_long_token_987654"
    fake_sb_secret = "sb_secret_super_sensitive_token_123456"

    settings = Settings(
        _env_file=None,
        google_api_key=fake_api_key,
        database_url=fake_db_url,
        device_secret_pepper=fake_pepper,
        scheduler_shared_secret=fake_scheduler,
        supabase_secret_key=fake_sb_secret,
    )

    serialized_surfaces = [
        repr(settings),
        str(settings),
        json.dumps(settings.model_dump(mode="json")),
        json.dumps(settings.safe_summary()),
    ]
    all_secrets = [
        fake_api_key,
        fake_db_url,
        "SuperSecretDbPass42",
        fake_pepper,
        fake_scheduler,
        fake_sb_secret,
    ]
    for surface in serialized_surfaces:
        for secret in all_secrets:
            assert secret not in surface

    # Verify log redaction filter scrubs configured secrets and credential patterns.
    redacting_filter = CredentialRedactingFilter(settings.secret_values())
    record = logging.LogRecord(
        name="aqualoop.test",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="Failed calling %s with %s and Bearer eyJhbGciOiJFUzI1NiJ9.payload.sig and aql_dev_secret999",
        args=(fake_db_url, fake_api_key),
        exc_info=None,
    )
    assert redacting_filter.filter(record) is True
    assert fake_db_url not in record.msg
    assert "SuperSecretDbPass42" not in record.msg
    assert fake_api_key not in record.msg
    assert "eyJhbGciOiJFUzI1NiJ9.payload.sig" not in record.msg
    assert "aql_dev_secret999" not in record.msg
    assert "[REDACTED]" in record.msg

    # Verify standalone pattern scrubbing even when secrets are not registered in Settings.
    raw_line = (
        "postgres://user:PlainPass99@host:6543/db "
        "sb_secret_abc123456789 "
        "AIzaSyPatternSecret0123456789abcdefg"
    )
    scrubbed = redact_sensitive_text(raw_line)
    assert "PlainPass99" not in scrubbed
    assert "sb_secret_abc123456789" not in scrubbed
    assert "AIzaSyPatternSecret0123456789abcdefg" not in scrubbed


def test_vertex_env_vars_read_uppercase_true_and_api_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "TRUE")
    monkeypatch.setenv("GOOGLE_API_KEY", "AQ.FakeVertexExpressKey0123456789")
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.delenv("GOOGLE_CLOUD_LOCATION", raising=False)

    settings = Settings(_env_file=None)
    assert settings.google_genai_use_vertexai is True
    assert settings.is_agent_configured() is True
    cfg = settings.require_agent_config()
    assert cfg.use_vertexai is True
    assert cfg.vertex_auth_mode == "api_key"
    assert settings.safe_summary()["vertex_auth_mode"] == "api_key"
    assert "AQ.FakeVertexExpressKey0123456789" not in json.dumps(settings.safe_summary())
