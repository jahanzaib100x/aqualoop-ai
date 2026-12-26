"""Server-side demo authentication router (keeps demo credentials off the client)."""

from __future__ import annotations

import logging
from typing import Any

import httpx
from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from app.config import Settings
from app.errors import NO_STORE_HEADERS

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])


class DemoLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: str


class DemoLoginResponse(BaseModel):
    access_token: str
    refresh_token: str


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message, "details": {}}},
        headers=dict(NO_STORE_HEADERS),
    )


@router.post("/demo-login", response_model=DemoLoginResponse)
async def demo_login(
    payload: DemoLoginRequest,
    request: Request,
    response: Response,
) -> DemoLoginResponse | JSONResponse:
    """Sign in server-side for the configured demo manager or resident account."""
    for header_name, header_value in NO_STORE_HEADERS.items():
        response.headers[header_name] = header_value

    role = payload.role.strip().lower()
    if role not in ("manager", "resident"):
        return _error_response(
            400,
            "INVALID_DEMO_ROLE",
            "Role must be either 'manager' or 'resident'.",
        )

    settings: Settings = request.app.state.settings
    supabase_url = (settings.supabase_url or "").strip().rstrip("/")
    supabase_apikey = (settings.supabase_publishable_key or "").strip()
    if not supabase_apikey and settings.supabase_secret_key is not None:
        supabase_apikey = settings.supabase_secret_key.get_secret_value().strip()

    if role == "manager":
        email = (settings.demo_manager_email or "").strip()
        password_secret = settings.demo_manager_password
    else:
        email = (settings.demo_resident_email or "").strip()
        password_secret = settings.demo_resident_password

    password = password_secret.get_secret_value().strip() if password_secret is not None else ""

    if not supabase_url or not supabase_apikey or not email or not password:
        return _error_response(
            503,
            "DEMO_AUTH_NOT_CONFIGURED",
            f"Server-side demo login is not configured for role '{role}'.",
        )

    token_url = f"{supabase_url}/auth/v1/token?grant_type=password"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            upstream = await client.post(
                token_url,
                headers={
                    "apikey": supabase_apikey,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                json={"email": email, "password": password},
            )
    except httpx.HTTPError as exc:
        logger.warning("Demo login upstream request failed for role=%s: %s", role, type(exc).__name__)
        return _error_response(
            502,
            "AUTH_UPSTREAM_UNAVAILABLE",
            "Unable to reach Supabase authentication service.",
        )

    if upstream.status_code != 200:
        logger.warning(
            "Demo login upstream rejected credentials for role=%s status=%s",
            role,
            upstream.status_code,
        )
        return _error_response(
            502,
            "DEMO_AUTH_UPSTREAM_FAILED",
            "Demo authentication failed with upstream identity provider.",
        )

    body: dict[str, Any] = upstream.json()
    access_token = body.get("access_token")
    refresh_token = body.get("refresh_token")
    if not isinstance(access_token, str) or not access_token or not isinstance(refresh_token, str) or not refresh_token:
        return _error_response(
            502,
            "DEMO_AUTH_INVALID_RESPONSE",
            "Identity provider response did not include session tokens.",
        )

    return DemoLoginResponse(access_token=access_token, refresh_token=refresh_token)
