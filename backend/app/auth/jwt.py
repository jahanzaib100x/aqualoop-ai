"""Supabase asymmetric JWKS JWT verification for AquaLoop AI.

Security invariants (docs/ARCHITECTURE.md §2.1):
- Explicit asymmetric algorithm allowlist (`ES256`, `RS256`) — rejects `HS256`, `none`, etc.
- Fetches and caches JWKS public keys from `SUPABASE_JWKS_URL` with bounded TTL and
  refresh cooldown to avoid unthrottled upstream fetches on forged `kid` headers.
- Strictly verifies signature, `exp`, `iss`, `aud`, and UUID `sub`.
- Never trusts unverified JWT claims.
- Returns sanitized 401 UNAUTHENTICATED or 503 SERVICE_UNAVAILABLE without leaking tokens.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any, Callable

import httpx
import jwt
from jwt import PyJWK, PyJWKSet

from app.config import AuthRuntimeConfig, Settings
from app.db.context import AuthenticatedUser, coerce_uuid
from app.errors import ServiceUnavailableError, UnauthenticatedError

logger = logging.getLogger(__name__)

ALLOWED_JWT_ALGORITHMS: tuple[str, ...] = ("ES256", "RS256")
DEFAULT_JWKS_CACHE_TTL_SECONDS = 300.0
DEFAULT_JWKS_REFRESH_COOLDOWN_SECONDS = 30.0
DEFAULT_JWKS_HTTP_TIMEOUT_SECONDS = 5.0
DEFAULT_JWT_LEEWAY_SECONDS = 10


class SupabaseJWTVerifier:
    """Thread-safe, bounded-cache JWKS JWT verifier for Supabase access tokens."""

    def __init__(
        self,
        settings: Settings,
        *,
        cache_ttl_seconds: float = DEFAULT_JWKS_CACHE_TTL_SECONDS,
        refresh_cooldown_seconds: float = DEFAULT_JWKS_REFRESH_COOLDOWN_SECONDS,
        http_timeout_seconds: float = DEFAULT_JWKS_HTTP_TIMEOUT_SECONDS,
        jwks_fetcher: Callable[[str], dict[str, Any]] | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self._settings = settings
        self._cache_ttl = cache_ttl_seconds
        self._refresh_cooldown = refresh_cooldown_seconds
        self._http_timeout = http_timeout_seconds
        self._jwks_fetcher = jwks_fetcher
        self._clock = clock or time.monotonic

        self._lock = threading.Lock()
        self._jwk_set: PyJWKSet | None = None
        self._fetched_at: float = 0.0
        self._last_refresh_attempt: float = 0.0

    def clear_cache(self) -> None:
        """Clear cached JWKS keys (primarily for tests or forced rotation)."""
        with self._lock:
            self._jwk_set = None
            self._fetched_at = 0.0
            self._last_refresh_attempt = 0.0

    def _fetch_jwks_payload(self, jwks_url: str) -> dict[str, Any]:
        if self._jwks_fetcher is not None:
            payload = self._jwks_fetcher(jwks_url)
        else:
            with httpx.Client(timeout=self._http_timeout, follow_redirects=False) as client:
                response = client.get(jwks_url, headers={"Accept": "application/json"})
                response.raise_for_status()
                payload = response.json()

        if not isinstance(payload, dict) or not isinstance(payload.get("keys"), list):
            raise ValueError("Invalid JWKS payload structure.")
        return payload

    def _get_jwk_set(self, jwks_url: str, *, force_refresh: bool = False) -> PyJWKSet:
        now = self._clock()
        with self._lock:
            cache_valid = (
                self._jwk_set is not None
                and (now - self._fetched_at) < self._cache_ttl
            )
            if cache_valid and not force_refresh:
                return self._jwk_set  # type: ignore[return-value]

            if (
                force_refresh
                and self._jwk_set is not None
                and (now - self._last_refresh_attempt) < self._refresh_cooldown
            ):
                return self._jwk_set

            self._last_refresh_attempt = now
            try:
                payload = self._fetch_jwks_payload(jwks_url)
                parsed = PyJWKSet.from_dict(payload)
            except Exception as exc:
                logger.warning("Failed to fetch Supabase JWKS (%s)", type(exc).__name__)
                if self._jwk_set is not None and not force_refresh:
                    return self._jwk_set
                raise ServiceUnavailableError(
                    "Authentication key service is currently unavailable.",
                    service="auth",
                ) from exc

            self._jwk_set = parsed
            self._fetched_at = now
            return parsed

    @staticmethod
    def _find_key(jwk_set: PyJWKSet, kid: str | None) -> PyJWK | None:
        if kid:
            for key in jwk_set.keys:
                if key.key_id == kid:
                    return key
            return None
        if len(jwk_set.keys) == 1:
            return jwk_set.keys[0]
        return None

    def _resolve_signing_key(self, cfg: AuthRuntimeConfig, kid: str | None) -> PyJWK:
        jwk_set = self._get_jwk_set(cfg.jwks_url, force_refresh=False)
        key = self._find_key(jwk_set, kid)
        if key is not None:
            return key

        # Key rotation fallback: refresh once if cooldown permits.
        refreshed_set = self._get_jwk_set(cfg.jwks_url, force_refresh=True)
        key = self._find_key(refreshed_set, kid)
        if key is None:
            raise UnauthenticatedError("Authentication token signing key is not recognized.")
        return key

    def verify_access_token(self, token: str) -> AuthenticatedUser:
        """Verify a Supabase JWT access token and return the verified AuthenticatedUser."""
        cfg = self._settings.require_auth_config()

        if not isinstance(token, str) or not token.strip() or token.count(".") != 2:
            raise UnauthenticatedError("Invalid authentication token format.")

        cleaned = token.strip()
        try:
            header = jwt.get_unverified_header(cleaned)
        except jwt.InvalidTokenError as exc:
            raise UnauthenticatedError("Malformed authentication token.") from exc

        alg = header.get("alg")
        if not isinstance(alg, str) or alg not in ALLOWED_JWT_ALGORITHMS:
            raise UnauthenticatedError("Unsupported authentication token algorithm.")

        kid = header.get("kid")
        if kid is not None and not isinstance(kid, str):
            raise UnauthenticatedError("Malformed authentication token header.")

        signing_key = self._resolve_signing_key(cfg, kid)

        try:
            claims = jwt.decode(
                cleaned,
                key=signing_key.key,
                algorithms=list(ALLOWED_JWT_ALGORITHMS),
                audience=cfg.jwt_audience,
                issuer=cfg.jwt_issuer,
                leeway=DEFAULT_JWT_LEEWAY_SECONDS,
                options={
                    "require": ["exp", "sub", "iss", "aud"],
                    "verify_signature": True,
                    "verify_exp": True,
                    "verify_nbf": True,
                    "verify_iss": True,
                    "verify_aud": True,
                },
            )
        except jwt.ExpiredSignatureError as exc:
            raise UnauthenticatedError("Authentication token has expired.") from exc
        except jwt.InvalidTokenError as exc:
            raise UnauthenticatedError("Invalid authentication token.") from exc

        user_id = coerce_uuid(
            claims.get("sub"),
            field_name="sub",
            error_cls=UnauthenticatedError,
        )
        return AuthenticatedUser(user_id=user_id)
