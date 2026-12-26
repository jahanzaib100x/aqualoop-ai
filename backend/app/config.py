"""Typed environment configuration for AquaLoop AI backend.

Separates:
1. Local bootstrap settings (always sufficient to run the minimal app and /api/v1/health).
2. Database-dependent settings (runtime `DATABASE_URL` only; never `DATABASE_MIGRATION_URL`).
3. Agent-dependent settings (Gemini Developer API by default; Vertex AI strictly opt-in).
4. Auth / device / deployment-dependent settings.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import AliasChoices, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.errors import ConfigurationError

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ENV_FILE = REPO_ROOT / ".env"

_PLACEHOLDER_MARKERS = (
    "replace-with-",
    "replace-runtime-password",
    "replace-migration-password",
    "your-project-ref",
    "your-vertex-api-key",
    "sb_secret_replace_me",
    "sb_publishable_replace_me",
)

_ALLOWED_ORIGIN_SCHEMES = ("http://", "https://", "capacitor://")


def _is_configured_value(value: str | None) -> bool:
    """Return True if a string is non-empty and does not contain template placeholders."""
    if value is None:
        return False
    cleaned = value.strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    return not any(marker in lowered for marker in _PLACEHOLDER_MARKERS)


def _is_configured_secret(secret: SecretStr | None) -> bool:
    if secret is None:
        return False
    return _is_configured_value(secret.get_secret_value())


@dataclass(frozen=True)
class AgentRuntimeConfig:
    """Validated non-secret agent configuration view (credentials accessed via SecretStr)."""

    use_vertexai: bool
    gemini_model: str
    google_cloud_project: str | None = None
    google_cloud_location: str | None = None
    vertex_auth_mode: Literal["api_key", "adc"] | None = None


@dataclass(frozen=True)
class AuthRuntimeConfig:
    """Validated Supabase JWKS JWT verification configuration."""

    supabase_url: str
    jwks_url: str
    jwt_issuer: str
    jwt_audience: str


class Settings(BaseSettings):
    """Typed AquaLoop backend settings backed by environment variables and .env."""

    model_config = SettingsConfigDict(
        env_file=DEFAULT_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # --- 1. Local Bootstrap Runtime -------------------------------------------
    app_env: Literal["development", "staging", "production", "test"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    cors_allowed_origins: str = "http://localhost:5173"
    scheduler_shared_secret: SecretStr | None = None
    frontend_dist_dir: str | None = None

    # --- 2. Supabase Project & Auth (Deployment / Auth-Dependent) -------------
    supabase_url: str | None = None
    supabase_publishable_key: str | None = None
    supabase_secret_key: SecretStr | None = None
    supabase_jwks_url: str | None = None
    supabase_jwt_issuer: str | None = None
    supabase_jwt_audience: str = "authenticated"
    demo_manager_email: str | None = None
    demo_manager_password: SecretStr | None = None
    demo_resident_email: str | None = None
    demo_resident_password: SecretStr | None = None

    # --- 3. Runtime PostgreSQL (Database-Dependent; restricted aqualoop_app) --
    # Intentionally excludes DATABASE_MIGRATION_URL, which is CLI/migration-only.
    database_url: SecretStr | None = None
    db_connect_timeout_seconds: float = Field(default=3.0, ge=0.5, le=30.0)
    db_pool_min_size: int = Field(default=1, ge=0, le=10)
    db_pool_max_size: int = Field(default=5, ge=1, le=20)
    db_pool_timeout_seconds: float = Field(default=5.0, ge=0.5, le=30.0)
    db_statement_timeout_ms: int = Field(default=10000, ge=1000, le=60000)
    db_lock_timeout_ms: int = Field(default=5000, ge=500, le=30000)

    # --- 4. Device Authentication (Deployment / Device-Dependent) -------------
    device_secret_pepper: SecretStr | None = None

    # --- 5. Gemini AI & Google ADK (Agent-Dependent) --------------------------
    google_genai_use_vertexai: bool = Field(
        default=False,
        validation_alias=AliasChoices("google_genai_use_vertexai", "gemini_use_vertexai"),
    )
    google_api_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("google_api_key", "gemini_api_key"),
    )
    vertex_api_key: SecretStr | None = None
    gemini_model: str = "gemini-3.1-flash-lite"
    google_cloud_project: str | None = None
    google_cloud_location: str | None = None

    @field_validator("log_level", mode="before")
    @classmethod
    def _normalize_log_level(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("app_env", mode="before")
    @classmethod
    def _normalize_app_env(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator(
        "scheduler_shared_secret",
        "frontend_dist_dir",
        "supabase_url",
        "supabase_publishable_key",
        "supabase_secret_key",
        "supabase_jwks_url",
        "supabase_jwt_issuer",
        "demo_manager_email",
        "demo_manager_password",
        "demo_resident_email",
        "demo_resident_password",
        "database_url",
        "device_secret_pepper",
        "google_api_key",
        "vertex_api_key",
        "google_cloud_project",
        "google_cloud_location",
        mode="before",
    )
    @classmethod
    def _empty_string_to_none(cls, value: Any) -> Any:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("gemini_model")
    @classmethod
    def _validate_gemini_model(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("GEMINI_MODEL must not be empty.")
        return cleaned

    @field_validator("cors_allowed_origins")
    @classmethod
    def _validate_cors_origins(cls, value: str) -> str:
        origins = [item.strip().rstrip("/") for item in value.split(",") if item.strip()]
        if not origins:
            raise ValueError("CORS_ALLOWED_ORIGINS must contain at least one explicit origin.")
        for origin in origins:
            if origin == "*":
                raise ValueError(
                    "Wildcard '*' is not permitted in CORS_ALLOWED_ORIGINS; "
                    "configure explicit origins."
                )
            if not origin.startswith(_ALLOWED_ORIGIN_SCHEMES):
                raise ValueError(
                    f"Invalid CORS origin scheme in {origin!r}; "
                    "expected http://, https://, or capacitor://."
                )
        return ",".join(origins)

    @model_validator(mode="after")
    def _validate_db_pool_bounds(self) -> "Settings":
        if self.db_pool_max_size < self.db_pool_min_size:
            raise ValueError(
                "DB_POOL_MAX_SIZE must be greater than or equal to DB_POOL_MIN_SIZE."
            )
        return self

    @property
    def cors_allowed_origins_list(self) -> list[str]:
        return [
            item.strip().rstrip("/")
            for item in self.cors_allowed_origins.split(",")
            if item.strip()
        ]

    @property
    def resolved_frontend_dist_dir(self) -> Path:
        if self.frontend_dist_dir is not None:
            return Path(self.frontend_dist_dir).expanduser().resolve()
        return (REPO_ROOT / "frontend" / "dist").resolve()

    # --- Requirement Separation Helpers ---------------------------------------

    def is_database_configured(self) -> bool:
        if not _is_configured_secret(self.database_url):
            return False
        raw = self.database_url.get_secret_value().strip()  # type: ignore[union-attr]
        return raw.startswith(("postgresql://", "postgres://"))

    def require_database_url(self) -> SecretStr:
        if not self.is_database_configured() or self.database_url is None:
            raise ConfigurationError(
                "Database connection is not configured.",
                service="database",
                missing=["DATABASE_URL"],
            )
        return self.database_url

    def is_agent_configured(self) -> bool:
        if not _is_configured_value(self.gemini_model):
            return False
        if self.google_genai_use_vertexai:
            return _is_configured_secret(self.google_api_key) or (
                _is_configured_value(self.google_cloud_project)
                and _is_configured_value(self.google_cloud_location)
            )
        return _is_configured_secret(self.google_api_key)

    def require_agent_config(self) -> AgentRuntimeConfig:
        missing: list[str] = []
        if not _is_configured_value(self.gemini_model):
            missing.append("GEMINI_MODEL")

        vertex_auth_mode: Literal["api_key", "adc"] | None = None
        if self.google_genai_use_vertexai:
            if _is_configured_secret(self.google_api_key):
                vertex_auth_mode = "api_key"
            elif _is_configured_value(self.google_cloud_project) and _is_configured_value(
                self.google_cloud_location
            ):
                vertex_auth_mode = "adc"
            else:
                has_project = _is_configured_value(self.google_cloud_project)
                has_location = _is_configured_value(self.google_cloud_location)
                if has_project and not has_location:
                    missing.append("GOOGLE_CLOUD_LOCATION")
                elif has_location and not has_project:
                    missing.append("GOOGLE_CLOUD_PROJECT")
                else:
                    missing.append("GOOGLE_API_KEY")
        else:
            if not _is_configured_secret(self.google_api_key):
                missing.append("GOOGLE_API_KEY")

        if missing:
            raise ConfigurationError(
                "AI agent runtime is not configured.",
                service="agent",
                missing=missing,
            )

        return AgentRuntimeConfig(
            use_vertexai=self.google_genai_use_vertexai,
            gemini_model=self.gemini_model,
            google_cloud_project=self.google_cloud_project,
            google_cloud_location=self.google_cloud_location,
            vertex_auth_mode=vertex_auth_mode,
        )

    def is_auth_configured(self) -> bool:
        return (
            _is_configured_value(self.supabase_url)
            and _is_configured_value(self.supabase_jwks_url)
            and _is_configured_value(self.supabase_jwt_issuer)
            and _is_configured_value(self.supabase_jwt_audience)
        )

    def require_auth_config(self) -> AuthRuntimeConfig:
        missing: list[str] = []
        if not _is_configured_value(self.supabase_url):
            missing.append("SUPABASE_URL")
        if not _is_configured_value(self.supabase_jwks_url):
            missing.append("SUPABASE_JWKS_URL")
        if not _is_configured_value(self.supabase_jwt_issuer):
            missing.append("SUPABASE_JWT_ISSUER")
        if not _is_configured_value(self.supabase_jwt_audience):
            missing.append("SUPABASE_JWT_AUDIENCE")
        if missing:
            raise ConfigurationError(
                "User authentication (Supabase JWKS) is not configured.",
                service="auth",
                missing=missing,
            )
        return AuthRuntimeConfig(
            supabase_url=self.supabase_url or "",
            jwks_url=self.supabase_jwks_url or "",
            jwt_issuer=self.supabase_jwt_issuer or "",
            jwt_audience=self.supabase_jwt_audience,
        )

    def is_device_auth_configured(self) -> bool:
        return _is_configured_secret(self.device_secret_pepper)

    def require_device_auth_pepper(self) -> SecretStr:
        if not self.is_device_auth_configured() or self.device_secret_pepper is None:
            raise ConfigurationError(
                "Device authentication pepper is not configured.",
                service="device_auth",
                missing=["DEVICE_SECRET_PEPPER"],
            )
        return self.device_secret_pepper

    def missing_deployment_requirements(self) -> list[str]:
        """Return env var names required for full production/Cloud Run deployment."""
        missing: list[str] = []
        if not self.is_database_configured():
            missing.append("DATABASE_URL")
        if not self.is_auth_configured():
            for name, val in (
                ("SUPABASE_URL", self.supabase_url),
                ("SUPABASE_JWKS_URL", self.supabase_jwks_url),
                ("SUPABASE_JWT_ISSUER", self.supabase_jwt_issuer),
            ):
                if not _is_configured_value(val):
                    missing.append(name)
        if not self.is_device_auth_configured():
            missing.append("DEVICE_SECRET_PEPPER")
        if not _is_configured_secret(self.scheduler_shared_secret):
            missing.append("SCHEDULER_SHARED_SECRET")
        if not self.is_agent_configured():
            if not _is_configured_value(self.gemini_model):
                missing.append("GEMINI_MODEL")
            if self.google_genai_use_vertexai:
                has_project = _is_configured_value(self.google_cloud_project)
                has_location = _is_configured_value(self.google_cloud_location)
                if has_project and not has_location:
                    missing.append("GOOGLE_CLOUD_LOCATION")
                elif has_location and not has_project:
                    missing.append("GOOGLE_CLOUD_PROJECT")
                else:
                    missing.append("GOOGLE_API_KEY")
            elif not _is_configured_secret(self.google_api_key):
                missing.append("GOOGLE_API_KEY")
        return missing

    def require_deployment_ready(self) -> None:
        missing = self.missing_deployment_requirements()
        if missing:
            raise ConfigurationError(
                "Deployment-dependent backend settings are incomplete.",
                service="deployment",
                missing=missing,
            )

    def secret_values(self) -> tuple[str, ...]:
        """Internal helper for log redaction filters; never serialize or expose."""
        candidates = (
            self.scheduler_shared_secret,
            self.supabase_secret_key,
            self.database_url,
            self.device_secret_pepper,
            self.google_api_key,
            self.vertex_api_key,
            self.demo_manager_password,
            self.demo_resident_password,
        )
        values: list[str] = []
        for item in candidates:
            if item is not None:
                raw = item.get_secret_value().strip()
                if len(raw) >= 6:
                    values.append(raw)
        return tuple(values)

    def safe_summary(self) -> dict[str, Any]:
        """Return a strictly non-sensitive summary suitable for startup logs."""
        vertex_auth_mode: str | None = None
        if self.google_genai_use_vertexai:
            if _is_configured_secret(self.google_api_key):
                vertex_auth_mode = "api_key"
            elif _is_configured_value(self.google_cloud_project) and _is_configured_value(
                self.google_cloud_location
            ):
                vertex_auth_mode = "adc"
        return {
            "app_env": self.app_env,
            "log_level": self.log_level,
            "cors_origins_count": len(self.cors_allowed_origins_list),
            "database_configured": self.is_database_configured(),
            "auth_configured": self.is_auth_configured(),
            "device_auth_configured": self.is_device_auth_configured(),
            "agent_configured": self.is_agent_configured(),
            "use_vertexai": self.google_genai_use_vertexai,
            "vertex_auth_mode": vertex_auth_mode,
            "gemini_model": self.gemini_model,
        }


def load_settings() -> Settings:
    """Load runtime settings from process environment and default repo .env file."""
    return Settings()
