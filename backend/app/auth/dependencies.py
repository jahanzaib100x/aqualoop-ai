"""FastAPI authentication dependencies and response security headers."""

from __future__ import annotations

from uuid import UUID

import anyio
from fastapi import Header, Path, Request, Response

from app.auth.device import authenticate_device_credentials
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings
from app.db.context import AuthenticatedDevice, AuthenticatedUser, TenantContextManager
from app.errors import NO_STORE_HEADERS, UnauthenticatedError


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
