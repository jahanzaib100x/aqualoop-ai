"""Unit tests for Supabase asymmetric JWKS JWT verification and ESP32 HMAC device auth.

NOTE: These tests use locally generated ephemeral ES256/RS256 keypairs and
mocked JWKS payloads (NOT live Supabase-issued tokens or permanent auth users).
"""

from __future__ import annotations

import json
import time
from contextlib import contextmanager
from typing import Any, Iterator
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm

from app.auth.device import (
    DEVICE_SECRET_PREFIX,
    authenticate_device_credentials,
    generate_device_secret,
    hash_device_secret,
    verify_device_secret,
)
from app.auth.jwt import ALLOWED_JWT_ALGORITHMS, SupabaseJWTVerifier
from app.config import Settings
from app.db.context import DeviceLookupContext
from app.db.models import DeviceAuthRecord
from app.errors import ConfigurationError, ServiceUnavailableError, UnauthenticatedError

TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
TEST_JWKS_URL = f"{TEST_ISSUER}/.well-known/jwks.json"
TEST_AUDIENCE = "authenticated"
TEST_PEPPER = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"


def _auth_settings(**overrides: Any) -> Settings:
    defaults: dict[str, Any] = {
        "supabase_url": "https://example-project.supabase.co",
        "supabase_jwks_url": TEST_JWKS_URL,
        "supabase_jwt_issuer": TEST_ISSUER,
        "supabase_jwt_audience": TEST_AUDIENCE,
        "device_secret_pepper": TEST_PEPPER,
    }
    defaults.update(overrides)
    return Settings(_env_file=None, **defaults)


def _generate_es256_pair(kid: str = "ec-key-1") -> tuple[Any, dict[str, Any]]:
    priv = ec.generate_private_key(ec.SECP256R1())
    jwk = json.loads(ECAlgorithm.to_jwk(priv.public_key()))
    jwk["kid"] = kid
    jwk["alg"] = "ES256"
    jwk["use"] = "sig"
    return priv, jwk


def _generate_rs256_pair(kid: str = "rsa-key-1") -> tuple[Any, dict[str, Any]]:
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(RSAAlgorithm.to_jwk(priv.public_key()))
    jwk["kid"] = kid
    jwk["alg"] = "RS256"
    jwk["use"] = "sig"
    return priv, jwk


def _mint_token(
    priv_key: Any,
    *,
    alg: str = "ES256",
    kid: str = "ec-key-1",
    sub: str | None = None,
    iss: str = TEST_ISSUER,
    aud: str = TEST_AUDIENCE,
    exp_offset_s: int = 300,
) -> str:
    now = int(time.time())
    payload: dict[str, Any] = {
        "iss": iss,
        "aud": aud,
        "iat": now,
        "exp": now + exp_offset_s,
    }
    if sub is not None:
        payload["sub"] = sub
    return jwt.encode(payload, priv_key, algorithm=alg, headers={"kid": kid})


# ============================================================================
# 1. Supabase Asymmetric JWKS JWT Verification (Mocked Ephemeral Keys)
# ============================================================================


def test_jwt_verifier_accepts_valid_es256_and_rs256_tokens_and_caches_jwks() -> None:
    ec_priv, ec_jwk = _generate_es256_pair("ec-1")
    rsa_priv, rsa_jwk = _generate_rs256_pair("rsa-1")
    fetch_calls = 0

    def _fetcher(url: str) -> dict[str, Any]:
        nonlocal fetch_calls
        assert url == TEST_JWKS_URL
        fetch_calls += 1
        return {"keys": [ec_jwk, rsa_jwk]}

    verifier = SupabaseJWTVerifier(_auth_settings(), jwks_fetcher=_fetcher)
    assert ALLOWED_JWT_ALGORITHMS == ("ES256", "RS256")

    user_1 = uuid4()
    tok_ec = _mint_token(ec_priv, alg="ES256", kid="ec-1", sub=str(user_1))
    assert verifier.verify_access_token(tok_ec).user_id == user_1
    assert fetch_calls == 1

    # Second verification hits bounded cache (zero additional JWKS fetch).
    user_2 = uuid4()
    tok_rsa = _mint_token(rsa_priv, alg="RS256", kid="rsa-1", sub=str(user_2))
    assert verifier.verify_access_token(tok_rsa).user_id == user_2
    assert fetch_calls == 1


def test_jwt_verifier_rejects_expired_wrong_sig_wrong_iss_wrong_aud_alg_and_bad_sub() -> None:
    ec_priv, ec_jwk = _generate_es256_pair("ec-1")
    other_priv, _ = _generate_es256_pair("ec-1")
    verifier = SupabaseJWTVerifier(
        _auth_settings(),
        jwks_fetcher=lambda _url: {"keys": [ec_jwk]},
    )
    uid = str(uuid4())

    bad_tokens = [
        # Expired beyond leeway
        _mint_token(ec_priv, kid="ec-1", sub=uid, exp_offset_s=-120),
        # Wrong signing key (signature invalid)
        _mint_token(other_priv, kid="ec-1", sub=uid),
        # Wrong issuer
        _mint_token(ec_priv, kid="ec-1", sub=uid, iss="https://attacker.example/auth/v1"),
        # Wrong audience
        _mint_token(ec_priv, kid="ec-1", sub=uid, aud="wrong-aud"),
        # Non-UUID sub
        _mint_token(ec_priv, kid="ec-1", sub="not-a-uuid"),
        # Missing sub
        _mint_token(ec_priv, kid="ec-1", sub=None),
        # Symmetric HS256 algorithm confusion attempt
        jwt.encode(
            {"sub": uid, "iss": TEST_ISSUER, "aud": TEST_AUDIENCE, "exp": int(time.time()) + 300},
            "shared-secret-key-at-least-32-bytes-long-for-hs256-test",
            algorithm="HS256",
            headers={"kid": "ec-1"},
        ),
        # Malformed strings
        "",
        "not.a.valid.jwt.token",
        "only-one-part",
    ]

    for bad in bad_tokens:
        with pytest.raises(UnauthenticatedError) as exc_info:
            verifier.verify_access_token(bad)
        assert exc_info.value.status_code == 401
        assert exc_info.value.code == "UNAUTHENTICATED"
        if bad:
            assert bad not in exc_info.value.message


def test_jwt_verifier_handles_key_rotation_cooldown_and_jwks_failure() -> None:
    ec1_priv, ec1_jwk = _generate_es256_pair("ec-1")
    ec2_priv, ec2_jwk = _generate_es256_pair("ec-2")
    current_time = [1000.0]
    keys_state = [[ec1_jwk]]
    fetch_calls = 0

    def _fetcher(_url: str) -> dict[str, Any]:
        nonlocal fetch_calls
        fetch_calls += 1
        return {"keys": list(keys_state[0])}

    verifier = SupabaseJWTVerifier(
        _auth_settings(),
        cache_ttl_seconds=300.0,
        refresh_cooldown_seconds=30.0,
        jwks_fetcher=_fetcher,
        clock=lambda: current_time[0],
    )

    uid = uuid4()
    assert verifier.verify_access_token(_mint_token(ec1_priv, kid="ec-1", sub=str(uid))).user_id == uid
    assert fetch_calls == 1

    # Unknown kid within cooldown does NOT hammer upstream JWKS.
    with pytest.raises(UnauthenticatedError):
        verifier.verify_access_token(_mint_token(ec2_priv, kid="ec-2", sub=str(uid)))
    assert fetch_calls == 1

    # After cooldown expires, key rotation succeeds cleanly.
    keys_state[0] = [ec1_jwk, ec2_jwk]
    current_time[0] += 35.0
    assert verifier.verify_access_token(_mint_token(ec2_priv, kid="ec-2", sub=str(uid))).user_id == uid
    assert fetch_calls == 2

    # Upstream JWKS failure with empty cache fails closed with 503 SERVICE_UNAVAILABLE.
    def _failing_fetcher(_url: str) -> dict[str, Any]:
        raise RuntimeError("network unreachable")

    broken_verifier = SupabaseJWTVerifier(_auth_settings(), jwks_fetcher=_failing_fetcher)
    with pytest.raises(ServiceUnavailableError) as svc_exc:
        broken_verifier.verify_access_token(_mint_token(ec1_priv, kid="ec-1", sub=str(uid)))
    assert svc_exc.value.status_code == 503

    # Unconfigured auth fails closed with 503 ConfigurationError.
    unconfigured = SupabaseJWTVerifier(Settings(_env_file=None))
    with pytest.raises(ConfigurationError):
        unconfigured.verify_access_token(_mint_token(ec1_priv, kid="ec-1", sub=str(uid)))


# ============================================================================
# 2. ESP32 Device HMAC-SHA256 Secret & Credential Verification
# ============================================================================


def test_device_secret_generation_hashing_and_constant_time_verification() -> None:
    secret = generate_device_secret()
    assert secret.startswith(DEVICE_SECRET_PREFIX)
    assert len(secret) >= len(DEVICE_SECRET_PREFIX) + 40

    digest = hash_device_secret(secret, TEST_PEPPER)
    assert len(digest) == 64
    assert secret not in digest
    assert verify_device_secret(secret, digest, TEST_PEPPER) is True
    assert verify_device_secret(secret + "x", digest, TEST_PEPPER) is False
    assert verify_device_secret("", digest, TEST_PEPPER) is False
    assert verify_device_secret(secret, digest, "different-pepper") is False


def test_authenticate_device_credentials_active_revoked_and_mismatch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    device_id = uuid4()
    site_id = uuid4()
    raw_secret = generate_device_secret()
    secret_hash = hash_device_secret(raw_secret, TEST_PEPPER)

    class _StubDbCtx:
        @contextmanager
        def device_lookup(self, dev_id: UUID) -> Iterator[DeviceLookupContext]:
            yield DeviceLookupContext(conn=None, device_id=dev_id)  # type: ignore[arg-type]

    stub_ctx = _StubDbCtx()
    settings = _auth_settings()

    # 1. Active device with valid secret succeeds.
    active_rec = DeviceAuthRecord(
        id=device_id,
        site_id=site_id,
        device_kind="esp32",
        secret_hash=secret_hash,
        status="active",
    )
    monkeypatch.setattr(
        "app.auth.device.DeviceRepository.get_device_for_auth",
        staticmethod(lambda _ctx: active_rec),
    )
    authed = authenticate_device_credentials(
        device_id=device_id,
        raw_secret=raw_secret,
        db_context=stub_ctx,  # type: ignore[arg-type]
        settings=settings,
    )
    assert authed.device_id == device_id
    assert authed.site_id == site_id
    assert authed.device_kind == "esp32"

    # 2. Wrong secret rejected with 401.
    with pytest.raises(UnauthenticatedError):
        authenticate_device_credentials(
            device_id=device_id,
            raw_secret="aql_dev_wrong_secret_value",
            db_context=stub_ctx,  # type: ignore[arg-type]
            settings=settings,
        )

    # 3. Missing secret rejected with 401.
    with pytest.raises(UnauthenticatedError):
        authenticate_device_credentials(
            device_id=device_id,
            raw_secret=None,
            db_context=stub_ctx,  # type: ignore[arg-type]
            settings=settings,
        )

    # 4. Revoked device rejected with 401 even with valid secret.
    revoked_rec = DeviceAuthRecord(
        id=device_id,
        site_id=site_id,
        device_kind="esp32",
        secret_hash=secret_hash,
        status="revoked",
    )
    monkeypatch.setattr(
        "app.auth.device.DeviceRepository.get_device_for_auth",
        staticmethod(lambda _ctx: revoked_rec),
    )
    with pytest.raises(UnauthenticatedError):
        authenticate_device_credentials(
            device_id=device_id,
            raw_secret=raw_secret,
            db_context=stub_ctx,  # type: ignore[arg-type]
            settings=settings,
        )

    # 5. Nonexistent device rejected with 401.
    monkeypatch.setattr(
        "app.auth.device.DeviceRepository.get_device_for_auth",
        staticmethod(lambda _ctx: None),
    )
    with pytest.raises(UnauthenticatedError):
        authenticate_device_credentials(
            device_id=device_id,
            raw_secret=raw_secret,
            db_context=stub_ctx,  # type: ignore[arg-type]
            settings=settings,
        )
