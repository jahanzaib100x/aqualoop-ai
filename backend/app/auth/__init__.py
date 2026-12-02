"""Authentication package for Supabase JWT verification and ESP32 device HMAC auth."""

from app.auth.dependencies import (
    apply_no_store_headers,
    extract_bearer_token,
    get_authenticated_device,
    get_current_user,
)
from app.auth.device import (
    DEVICE_SECRET_PREFIX,
    authenticate_device_credentials,
    generate_device_secret,
    hash_device_secret,
    verify_device_secret,
)
from app.auth.jwt import ALLOWED_JWT_ALGORITHMS, SupabaseJWTVerifier

__all__ = [
    "ALLOWED_JWT_ALGORITHMS",
    "DEVICE_SECRET_PREFIX",
    "SupabaseJWTVerifier",
    "apply_no_store_headers",
    "authenticate_device_credentials",
    "extract_bearer_token",
    "generate_device_secret",
    "get_authenticated_device",
    "get_current_user",
    "hash_device_secret",
    "verify_device_secret",
]
