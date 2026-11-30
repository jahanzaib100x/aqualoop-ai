"""ESP32 / virtual device credential generation and constant-time HMAC-SHA256 verification.

Security invariants (docs/ARCHITECTURE.md §2.2 & docs/API_CONTRACT.md §2):
- Per-device secrets have 256 bits of CSPRNG entropy (`aql_dev_...`).
- Only `HMAC-SHA256(DEVICE_SECRET_PEPPER, raw_secret)` (64-char lowercase hex) is
  persisted in `devices.secret_hash`; raw secrets are shown once and never logged.
- Incoming `X-Device-Secret` headers are verified via constant-time `hmac.compare_digest`
  strictly against the device identified in the URL path (`app.current_device_id` lookup).
- Devices must have `status = 'active'`; revoked or unknown devices fail with 401.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from uuid import UUID

from app.config import Settings
from app.db.context import AuthenticatedDevice, TenantContextManager, coerce_uuid
from app.db.repositories.assets import DeviceRepository
from app.errors import UnauthenticatedError

DEVICE_SECRET_PREFIX = "aql_dev_"
_DUMMY_HEX_HASH = "0" * 64


def generate_device_secret() -> str:
    """Generate a high-entropy 256-bit CSPRNG device secret prefixed with `aql_dev_`."""
    return f"{DEVICE_SECRET_PREFIX}{secrets.token_urlsafe(32)}"


def hash_device_secret(raw_secret: str, pepper: str) -> str:
    """Compute the 64-char hex HMAC-SHA256 digest stored in `devices.secret_hash`."""
    return hmac.new(
        pepper.encode("utf-8"),
        raw_secret.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_device_secret(raw_secret: str, expected_hash: str, pepper: str) -> bool:
    """Verify a raw device secret against its stored HMAC-SHA256 hash in constant time."""
    if not isinstance(raw_secret, str) or not raw_secret.strip():
        return False
    if not isinstance(expected_hash, str) or len(expected_hash) != 64:
        return False
    computed = hash_device_secret(raw_secret, pepper)
    return hmac.compare_digest(computed, expected_hash.lower())


def authenticate_device_credentials(
    *,
    device_id: UUID | str,
    raw_secret: str | None,
    db_context: TenantContextManager,
    settings: Settings,
) -> AuthenticatedDevice:
    """Authenticate an incoming device request using `X-Device-Secret` only.

    Uses `DeviceLookupContext` (setting ONLY transaction-local `app.current_device_id`)
    so `app.current_site_id` is never established prior to successful verification.
    """
    pepper = settings.require_device_auth_pepper().get_secret_value()
    if not isinstance(raw_secret, str) or not raw_secret.strip():
        raise UnauthenticatedError("Missing or invalid device credentials.")

    parsed_device_id = coerce_uuid(
        device_id,
        field_name="device_id",
        error_cls=UnauthenticatedError,
    )

    with db_context.device_lookup(parsed_device_id) as lookup_ctx:
        auth_record = DeviceRepository.get_device_for_auth(lookup_ctx)

    # Always perform constant-time HMAC comparison even if device is missing/revoked.
    target_hash = auth_record.secret_hash if auth_record is not None else _DUMMY_HEX_HASH
    secret_valid = verify_device_secret(raw_secret.strip(), target_hash, pepper)

    if auth_record is None or auth_record.status != "active" or not secret_valid:
        raise UnauthenticatedError("Invalid or revoked device credentials.")

    return AuthenticatedDevice(
        device_id=auth_record.id,
        site_id=auth_record.site_id,
        device_kind=auth_record.device_kind,
    )
