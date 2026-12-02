"""FastAPI authentication dependencies and response security headers."""

from __future__ import annotations

import hmac
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

import anyio
from fastapi import Header, Path, Request, Response

from app.auth.device import authenticate_device_credentials
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings, _is_configured_secret
from app.db.context import AuthenticatedDevice, AuthenticatedUser, TenantContextManager
from app.errors import NO_STORE_HEADERS, ConfigurationError, UnauthenticatedError


@dataclass(frozen=True, slots=True)
class AgentRunPrincipal:
    """Verified caller identity for POST /api/v1/sites/{site_id}/agent-runs."""

    kind: Literal["user", "scheduler"]
    user_id: UUID | None = None


def apply_no_store_headers(response: Response) -> None:
    """Apply Cache-Control: no-store, max-age=0 and Pragma: no-cache headers."""
    for name, value in NO_STORE_HEADERS.items():
        response.headers[name] = value


def extract_bearer_token(authorization: str | None) -> str:
    """Strictly parse `Authorization: Bearer <token>` without leaking token contents."""
    if not authorization or not isinstance(authorization, str):
        raise UnauthenticatedError("Missing Authorization header.")
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise UnauthenticatedError("Authorization header must use Bearer scheme.")
    token = parts[1].strip()
    if not token:
        raise UnauthenticatedError("Empty Bearer authentication token.")
    return token


async def get_current_user(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
) -> AuthenticatedUser:
    """FastAPI dependency: verify Supabase Bearer JWT and attach no-store headers."""
    apply_no_store_headers(response)
    token = extract_bearer_token(authorization)
    verifier: SupabaseJWTVerifier = request.app.state.jwt_verifier
    return await anyio.to_thread.run_sync(verifier.verify_access_token, token)


async def get_authenticated_device(
    request: Request,
    response: Response,
    device_id: UUID = Path(...),
    x_device_secret: str | None = Header(default=None, alias="X-Device-Secret"),
) -> AuthenticatedDevice:
    """FastAPI dependency: verify `X-Device-Secret` for `/api/v1/devices/{device_id}/...`."""
    apply_no_store_headers(response)
    db_context: TenantContextManager = request.app.state.db_context
    settings: Settings = request.app.state.settings
    return await anyio.to_thread.run_sync(
        lambda: authenticate_device_credentials(
            device_id=device_id,
            raw_secret=x_device_secret,
            db_context=db_context,
            settings=settings,
        )
    )


async def get_agent_run_principal(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
    x_scheduler_secret: str | None = Header(default=None, alias="X-Scheduler-Secret"),
) -> AgentRunPrincipal:
    """Authenticate either a Supabase manager JWT or `X-Scheduler-Secret` for agent runs.

    Enforces mutually exclusive auth headers, constant-time secret comparison, and
    `Cache-Control: no-store, max-age=0` on all responses.
    """
    apply_no_store_headers(response)
    has_bearer = authorization is not None and bool(authorization.strip())
    has_scheduler = x_scheduler_secret is not None and bool(x_scheduler_secret.strip())

    if has_bearer and has_scheduler:
        raise UnauthenticatedError(
            "Provide either Authorization Bearer JWT or X-Scheduler-Secret, not both."
        )
    if has_scheduler:
        settings: Settings = request.app.state.settings
        if not _is_configured_secret(settings.scheduler_shared_secret):
            raise ConfigurationError(
                "Scheduled agent authentication is not configured.",
                service="scheduler_auth",
                missing=["SCHEDULER_SHARED_SECRET"],
            )
        assert settings.scheduler_shared_secret is not None
        expected = settings.scheduler_shared_secret.get_secret_value().strip()
        provided = (x_scheduler_secret or "").strip()
        if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
            raise UnauthenticatedError("Invalid scheduler credentials.")
        return AgentRunPrincipal(kind="scheduler", user_id=None)

    if has_bearer:
        token = extract_bearer_token(authorization)
        verifier: SupabaseJWTVerifier = request.app.state.jwt_verifier
        user = await anyio.to_thread.run_sync(verifier.verify_access_token, token)
        return AgentRunPrincipal(kind="user", user_id=user.user_id)

    raise UnauthenticatedError("Missing Authorization or X-Scheduler-Secret header.")
