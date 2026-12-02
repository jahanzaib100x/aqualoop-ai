"""End-to-end API contract, RBAC, safety, telemetry, simulation, and OpenAPI tests.

Uses mocked ephemeral ES256 JWTs, mocked device authentication, and isolated
repository/context doubles so hosted Supabase is NEVER mutated by default tests.
"""

from __future__ import annotations

import json
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterator
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jwt.algorithms import ECAlgorithm

from app.auth.device import generate_device_secret, hash_device_secret
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings
from app.db.context import (
    AuthorizedSiteContext,
    DeviceLookupContext,
    DeviceSiteContext,
    UserDiscoveryContext,
    authorize_member_role,
)
from app.db.models import (
    CommandRecord,
    DeviceAuthRecord,
    DeviceEventRecord,
    DeviceRecord,
    DeviceTankAssignmentRecord,
    IncidentRecord,
    PumpRecord,
    ReadingRecord,
    SiteRecord,
    TankRecord,
)
from app.errors import ConflictError, ForbiddenError
from app.main import create_app

REPO_ROOT = Path(__file__).resolve().parents[2]
TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
TEST_JWKS_URL = f"{TEST_ISSUER}/.well-known/jwks.json"
TEST_PEPPER = "f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f"


def _make_test_app_and_signer(
    *,
    role_map: dict[tuple[UUID, UUID], tuple[str, str]] | None = None,
    device_map: dict[UUID, tuple[UUID, str, str, str]] | None = None,
) -> tuple[Any, Any, dict[str, Any]]:
    """Create a FastAPI app with ephemeral ES256 JWKS verifier and stub TenantContextManager."""
    priv = ec.generate_private_key(ec.SECP256R1())
    jwk = json.loads(ECAlgorithm.to_jwk(priv.public_key()))
    jwk["kid"] = "test-ec-1"
    jwk["alg"] = "ES256"
    jwk["use"] = "sig"

    settings = Settings(
        _env_file=None,
        database_url=None,
        supabase_url="https://example-project.supabase.co",
        supabase_jwks_url=TEST_JWKS_URL,
        supabase_jwt_issuer=TEST_ISSUER,
        supabase_jwt_audience="authenticated",
        device_secret_pepper=TEST_PEPPER,
    )
    app = create_app(settings)
    app.state.jwt_verifier = SupabaseJWTVerifier(
        settings,
        jwks_fetcher=lambda _url: {"keys": [jwk]},
    )

    roles = role_map or {}
    devs = device_map or {}

    class _StubTenantContextManager:
        @contextmanager
        def user_discovery(self, user_id: UUID) -> Iterator[UserDiscoveryContext]:
            yield UserDiscoveryContext(conn=None, user_id=user_id)  # type: ignore[arg-type]

        @contextmanager
        def user_site(
            self,
            *,
            user_id: UUID,
            site_id: UUID,
            required_role: str = "resident",
            read_only: bool = True,
        ) -> Iterator[AuthorizedSiteContext]:
            entry = roles.get((user_id, site_id))
            if entry is None:
                raise ForbiddenError("You do not have access to this site.")
            actual_role, site_mode = entry
            verified_role = authorize_member_role(
                actual_role=actual_role,
                required_role=required_role,  # type: ignore[arg-type]
                write_operation=not read_only,
            )
            yield AuthorizedSiteContext(
                conn=None,  # type: ignore[arg-type]
                user_id=user_id,
                site_id=site_id,
                role=verified_role,
                site_mode=site_mode,  # type: ignore[arg-type]
                read_only=read_only,
            )

        @contextmanager
        def manager_site(
            self, *, user_id: UUID, site_id: UUID, read_only: bool = False
        ) -> Iterator[AuthorizedSiteContext]:
            with self.user_site(
                user_id=user_id, site_id=site_id, required_role="manager", read_only=read_only
            ) as ctx:
                yield ctx

        @contextmanager
        def resident_site_read(
            self, *, user_id: UUID, site_id: UUID
        ) -> Iterator[AuthorizedSiteContext]:
            with self.user_site(
                user_id=user_id, site_id=site_id, required_role="resident", read_only=True
            ) as ctx:
                yield ctx

        @contextmanager
        def device_lookup(self, device_id: UUID) -> Iterator[DeviceLookupContext]:
            yield DeviceLookupContext(conn=None, device_id=device_id)  # type: ignore[arg-type]

        @contextmanager
        def device_site(
            self, *, device_id: UUID, expected_site_id: UUID | None = None, read_only: bool = False
        ) -> Iterator[DeviceSiteContext]:
            site_id, dev_kind, site_mode, _hash = devs[device_id]
            yield DeviceSiteContext(
                conn=None,  # type: ignore[arg-type]
                device_id=device_id,
                site_id=site_id,
                device_kind=dev_kind,  # type: ignore[arg-type]
                site_mode=site_mode,  # type: ignore[arg-type]
                read_only=read_only,
            )

    app.state.db_context = _StubTenantContextManager()

    def _bearer(user_id: UUID) -> dict[str, str]:
        now = int(time.time())
        token = jwt.encode(
            {
                "sub": str(user_id),
                "iss": TEST_ISSUER,
                "aud": "authenticated",
                "iat": now,
                "exp": now + 300,
            },
            priv,
            algorithm="ES256",
            headers={"kid": "test-ec-1"},
        )
        return {"Authorization": f"Bearer {token}"}

    return app, _bearer, {"jwk": jwk}


def _sample_site(site_id: UUID, *, mode: str = "real") -> SiteRecord:
    now = datetime.now(timezone.utc)
    return SiteRecord(
        id=site_id,
        name="Hostel Bench",
        mode=mode,  # type: ignore[arg-type]
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("24.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=15,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=None,
        stale_threshold_seconds=120,
        nonpotable_reuse_approved=False,
        nonpotable_demand_share=Decimal("0.000"),
        approved_nonpotable_daily_cap_liters=Decimal("0.00"),
        demo_scale_label="bench_demo",
        timezone="Asia/Karachi",
        created_at=now,
        updated_at=now,
    )


def _sample_tank(
    site_id: UUID,
    tank_id: UUID,
    *,
    kind: str = "fresh",
    sensor_health: str = "ok",
    sensor_health_observed_at: datetime | None = None,
    sensor_fault_reason: str | None = None,
) -> TankRecord:
    now = datetime.now(timezone.utc)
    return TankRecord(
        id=tank_id,
        site_id=site_id,
        name="Fresh Tank",
        kind=kind,  # type: ignore[arg-type]
        capacity_liters=Decimal("20.00"),
        is_calibrated=True,
        calibration_metadata={},
        sensor_health=sensor_health,  # type: ignore[arg-type]
        sensor_health_observed_at=sensor_health_observed_at,
        sensor_fault_reason=sensor_fault_reason,
        created_at=now,
        updated_at=now,
    )


def _sample_pump(
    site_id: UUID,
    pump_id: UUID,
    device_id: UUID,
    source_tank_id: UUID,
    *,
    locked: bool = False,
    lock_reason: str | None = None,
) -> PumpRecord:
    now = datetime.now(timezone.utc)
    return PumpRecord(
        id=pump_id,
        site_id=site_id,
        device_id=device_id,
        name="Bench Pump",
        pump_role="bench_test",
        source_tank_id=source_tank_id,
        destination_tank_id=None,
        max_runtime_seconds=30,
        required_safety_sensors=["leak_probe"],
        safety_sensors_verified=False,
        autonomous_allowed=False,
        commissioned_at=None,
        commissioned_by=None,
        commissioning_evidence=None,
        reported_status="off",
        locked=locked,
        lock_reason=lock_reason,
        fault_flags=[],
        stop_barrier_seq=1,
        last_status_observed_at=now,
        created_at=now,
        updated_at=now,
    )


def _sample_device(site_id: UUID, device_id: UUID, *, kind: str = "esp32") -> DeviceRecord:
    now = datetime.now(timezone.utc)
    return DeviceRecord(
        id=device_id,
        site_id=site_id,
        name="ESP32 Bench 01",
        device_kind=kind,  # type: ignore[arg-type]
        status="active",
        firmware_version="0.1.0",
        last_boot_id=2,
        last_boot_session_id="abcd1234",
        last_sequence=10,
        last_state_observed_at=now,
        last_seen_at=now,
        safety_flags={"leak_detected": False},
        last_faults=[],
        created_at=now,
        updated_at=now,
        assigned_tank_ids=(),
    )


# ============================================================================
# 1. Auth, RBAC & Cross-Tenant Enforcement Across API Routes
# ============================================================================


def test_missing_credentials_and_cross_tenant_and_resident_403_boundaries() -> None:
    mgr_id = uuid4()
    res_id = uuid4()
    outsider_id = uuid4()
    site_id = uuid4()

    app, bearer, _ = _make_test_app_and_signer(
        role_map={
            (mgr_id, site_id): ("manager", "real"),
            (res_id, site_id): ("resident", "real"),
        }
    )

    with TestClient(app) as client:
        # Missing auth -> 401
        r_unauth = client.get(f"/api/v1/sites/{site_id}/state")
        assert r_unauth.status_code == 401
        assert r_unauth.json()["error"]["code"] == "UNAUTHENTICATED"

        # Valid JWT for non-member (cross-tenant access) -> 403
        r_cross = client.get(f"/api/v1/sites/{site_id}/state", headers=bearer(outsider_id))
        assert r_cross.status_code == 403
        assert r_cross.json()["error"]["code"] == "FORBIDDEN"

        # Resident denied 403 on all manager-only reads and writes
        for method, path, payload in (
            ("GET", f"/api/v1/sites/{site_id}/memberships", None),
            ("GET", f"/api/v1/sites/{site_id}/devices", None),
            ("GET", f"/api/v1/sites/{site_id}/suppliers", None),
            ("GET", f"/api/v1/sites/{site_id}/procurements", None),
            ("GET", f"/api/v1/sites/{site_id}/pump-commands", None),
            ("GET", f"/api/v1/sites/{site_id}/agent-runs", None),
            ("PATCH", f"/api/v1/sites/{site_id}/settings", {"name": "Blocked"}),
            ("POST", f"/api/v1/sites/{site_id}/tanks", {"name": "T", "kind": "fresh", "capacity_liters": 10}),
            ("POST", f"/api/v1/sites/{site_id}/readings", {"tank_id": str(uuid4()), "current_liters": 5}),
            ("POST", f"/api/v1/sites/{site_id}/pump-commands", {"pump_id": str(uuid4()), "action": "stop", "idempotency_key": "k1"}),
        ):
            resp = client.request(method, path, headers=bearer(res_id), json=payload)
            assert resp.status_code == 403, f"Resident should be 403 on {method} {path}, got {resp.status_code}"
            assert resp.headers.get("cache-control") == "no-store, max-age=0"


# ============================================================================
# 2. Live Water State, Disconnected/Stale Sensor Hygiene & Finite JSON Numbers
# ============================================================================


def test_state_endpoint_enforces_disconnected_null_rule_resident_sanitization_and_json_numbers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr_id = uuid4()
    res_id = uuid4()
    site_id = uuid4()
    tank_id = uuid4()
    device_id = uuid4()
    pump_id = uuid4()
    now = datetime.now(timezone.utc)
    older_reading_time = now - timedelta(seconds=30)
    fault_time = now - timedelta(seconds=5)

    site = _sample_site(site_id)
    # Sensor became disconnected AFTER the older valid reading -> must hide current_liters!
    tank = _sample_tank(
        site_id,
        tank_id,
        sensor_health="disconnected",
        sensor_health_observed_at=fault_time,
        sensor_fault_reason="sensor_disconnected",
    )
    prior_reading = ReadingRecord(
        id=uuid4(),
        site_id=site_id,
        tank_id=tank_id,
        device_id=device_id,
        event_id="evt-1",
        entered_by=None,
        liters=Decimal("12.40"),
        source="sensor",
        observed_at=older_reading_time,
        created_at=older_reading_time,
    )
    pump = _sample_pump(site_id, pump_id, device_id, tank_id)
    device = _sample_device(site_id, device_id)

    monkeypatch.setattr("app.routers.state.SiteRepository.get_site", staticmethod(lambda _c: site))
    monkeypatch.setattr("app.routers.state.TankRepository.list_tanks", staticmethod(lambda _c: [tank]))
    monkeypatch.setattr(
        "app.routers.state.TelemetryRepository.get_latest_readings_by_tank",
        staticmethod(lambda _c: {tank_id: prior_reading}),
    )
    monkeypatch.setattr("app.routers.state.PumpRepository.list_pumps", staticmethod(lambda _c: [pump]))
    monkeypatch.setattr("app.routers.state.IncidentRepository.count_open_incidents", staticmethod(lambda _c: 1))
    monkeypatch.setattr("app.routers.state.DeviceRepository.list_devices", staticmethod(lambda _c: [device]))

    app, bearer, _ = _make_test_app_and_signer(
        role_map={
            (mgr_id, site_id): ("manager", "real"),
            (res_id, site_id): ("resident", "real"),
        }
    )

    with TestClient(app) as client:
        r_mgr = client.get(f"/api/v1/sites/{site_id}/state", headers=bearer(mgr_id))
        assert r_mgr.status_code == 200
        assert r_mgr.headers.get("cache-control") == "no-store, max-age=0"
        body = r_mgr.json()
        # Finite JSON numbers (not quoted strings)
        assert isinstance(body["reserve_liters"], (int, float))
        assert body["reserve_liters"] == 5.0
        assert isinstance(body["tanks"][0]["capacity_liters"], (int, float))
        # Disconnected sensor supersedes older valid reading: current_liters MUST be null (never 0 or 12.4)
        t_out = body["tanks"][0]
        assert t_out["current_liters"] is None
        assert t_out["source"] is None
        assert t_out["observed_at"] is None
        assert t_out["stale"] is True
        assert t_out["sensor_health"] == "disconnected"
        assert t_out["last_valid_liters"] == 12.4
        assert body["devices"] is not None and len(body["devices"]) == 1
        assert "secret_hash" not in json.dumps(body)

        # Resident gets devices=null
        r_res = client.get(f"/api/v1/sites/{site_id}/state", headers=bearer(res_id))
        assert r_res.status_code == 200
        assert r_res.json()["devices"] is None


# ============================================================================
# 3. Request Validation, Device Secret Redaction & Gate 2 Honest 501
# ============================================================================


def test_immutable_fields_rejected_device_secret_returned_once_and_suppliers_501(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr_id = uuid4()
    site_id = uuid4()
    dev_id = uuid4()
    app, bearer, _ = _make_test_app_and_signer(
        role_map={(mgr_id, site_id): ("manager", "real")}
    )

    captured_hash: list[str] = []

    def _fake_create_device(_ctx: Any, *, name: str, device_kind: str, secret_hash: str, firmware_version: str | None) -> DeviceRecord:
        captured_hash.append(secret_hash)
        return _sample_device(site_id, dev_id, kind=device_kind)

    monkeypatch.setattr("app.routers.assets.DeviceRepository.create_device", staticmethod(_fake_create_device))

    with TestClient(app) as client:
        # Reject immutable mode on PATCH /settings with 422
        r_mode = client.patch(
            f"/api/v1/sites/{site_id}/settings",
            headers=bearer(mgr_id),
            json={"mode": "simulation"},
        )
        assert r_mode.status_code == 422

        # Reject immutable kind on PATCH /tanks/{id} with 422
        r_kind = client.patch(
            f"/api/v1/sites/{site_id}/tanks/{uuid4()}",
            headers=bearer(mgr_id),
            json={"kind": "grey"},
        )
        assert r_kind.status_code == 422

        # Reject commissioning boolean on PATCH /pumps/{id} with 422
        r_comm = client.patch(
            f"/api/v1/sites/{site_id}/pumps/{uuid4()}",
            headers=bearer(mgr_id),
            json={"autonomous_allowed": True},
        )
        assert r_comm.status_code == 422

        # POST /devices stores only HMAC hash and returns one-time aql_dev_ secret with no-store
        r_dev = client.post(
            f"/api/v1/sites/{site_id}/devices",
            headers=bearer(mgr_id),
            json={"name": "ESP32 Node 1", "device_kind": "esp32"},
        )
        assert r_dev.status_code == 201
        assert r_dev.headers.get("cache-control") == "no-store, max-age=0"
        dev_body = r_dev.json()
        assert dev_body["device_secret"].startswith("aql_dev_")
        assert "secret_hash" not in dev_body["device"]
        assert captured_hash == [hash_device_secret(dev_body["device_secret"], TEST_PEPPER)]

        # Verify GET /suppliers?required_liters=0 rejects non-positive quantity with 422
        r_bad_qty = client.get(
            f"/api/v1/sites/{site_id}/suppliers?required_liters=0",
            headers=bearer(mgr_id),
        )
        assert r_bad_qty.status_code == 422
        assert r_bad_qty.json()["error"]["code"] == "VALIDATION_ERROR"


# ============================================================================
# 4. Device Telemetry Deduplication, Assignment Check, Poll & ACK Validation
# ============================================================================


def test_device_telemetry_dedupe_unassigned_tank_and_command_ack_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    site_id = uuid4()
    device_id = uuid4()
    tank_id = uuid4()
    unassigned_tank_id = uuid4()
    pump_id = uuid4()
    cmd_id = uuid4()
    raw_secret = generate_device_secret()
    secret_hash = hash_device_secret(raw_secret, TEST_PEPPER)
    now = datetime.now(timezone.utc)

    app, _bearer, _ = _make_test_app_and_signer(
        device_map={device_id: (site_id, "esp32", "real", secret_hash)}
    )
    monkeypatch.setattr(
        "app.auth.device.DeviceRepository.get_device_for_auth",
        staticmethod(
            lambda _ctx: DeviceAuthRecord(
                id=device_id,
                site_id=site_id,
                device_kind="esp32",
                secret_hash=secret_hash,
                status="active",
            )
        ),
    )

    # 1. Duplicate event_id returns accepted=True, deduplicated=True, state_updated=False
    monkeypatch.setattr(
        "app.routers.devices.TelemetryRepository.insert_device_event",
        staticmethod(lambda _ctx, **_kw: (None, True)),
    )

    payload_base = {
        "event_id": "esp01-b1-s1",
        "boot_id": 1,
        "boot_session_id": "abcd1234",
        "sequence": 1,
        "observed_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tanks": [{"id": str(tank_id), "current_liters": 12.5}],
        "pumps": [],
        "faults": [],
    }

    with TestClient(app) as client:
        # Missing X-Device-Secret -> 401 (even if Bearer provided!)
        r_no_sec = client.post(
            f"/api/v1/devices/{device_id}/telemetry",
            headers={"Authorization": "Bearer some-user-token"},
            json=payload_base,
        )
        assert r_no_sec.status_code == 401

        # Deduplicated telemetry -> 200
        r_dup = client.post(
            f"/api/v1/devices/{device_id}/telemetry",
            headers={"X-Device-Secret": raw_secret},
            json=payload_base,
        )
        assert r_dup.status_code == 200
        assert r_dup.headers.get("cache-control") == "no-store, max-age=0"
        assert r_dup.json()["deduplicated"] is True
        assert r_dup.json()["state_updated"] is False

        # Future observed_at > now + 60s -> 422
        future_payload = dict(
            payload_base,
            observed_at=(now + timedelta(seconds=120)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
        r_fut = client.post(
            f"/api/v1/devices/{device_id}/telemetry",
            headers={"X-Device-Secret": raw_secret},
            json=future_payload,
        )
        assert r_fut.status_code == 422

        # Unassigned tank -> 403 FORBIDDEN
        monkeypatch.setattr(
            "app.routers.devices.TelemetryRepository.insert_device_event",
            staticmethod(
                lambda _ctx, **_kw: (
                    DeviceEventRecord(
                        id=uuid4(),
                        site_id=site_id,
                        device_id=device_id,
                        event_id="esp01-b1-s2",
                        boot_id=1,
                        boot_session_id="abcd1234",
                        sequence=2,
                        payload={},
                        observed_at=now,
                        received_at=now,
                    ),
                    False,
                )
            ),
        )
        monkeypatch.setattr(
            "app.routers.devices.TankRepository.list_device_tank_assignments",
            staticmethod(
                lambda _ctx, **_kw: [
                    DeviceTankAssignmentRecord(
                        site_id=site_id,
                        device_id=device_id,
                        tank_id=tank_id,
                        sensor_channel="ch1",
                        created_at=now,
                    )
                ]
            ),
        )
        monkeypatch.setattr(
            "app.routers.devices.TankRepository.list_tanks",
            staticmethod(lambda _ctx: [_sample_tank(site_id, tank_id)]),
        )
        r_unassigned = client.post(
            f"/api/v1/devices/{device_id}/telemetry",
            headers={"X-Device-Secret": raw_secret},
            json=dict(
                payload_base,
                event_id="esp01-b1-s2",
                tanks=[{"id": str(unassigned_tank_id), "current_liters": 5.0}],
            ),
        )
        assert r_unassigned.status_code == 403

        # Reading > capacity_liters -> 422
        r_over = client.post(
            f"/api/v1/devices/{device_id}/telemetry",
            headers={"X-Device-Secret": raw_secret},
            json=dict(
                payload_base,
                event_id="esp01-b1-s3",
                tanks=[{"id": str(tank_id), "current_liters": 25.0}],
            ),
        )
        assert r_over.status_code == 422

        # Illegal command ACK transition -> 409 INVALID_COMMAND_TRANSITION
        def _raise_bad_ack(_ctx: Any, **_kw: Any) -> Any:
            raise ConflictError(
                "Cannot transition command from 'cancelled' to 'accepted'.",
                code="INVALID_COMMAND_TRANSITION",
            )

        monkeypatch.setattr(
            "app.routers.devices.CommandRepository.ack_command_for_device",
            staticmethod(_raise_bad_ack),
        )
        r_ack = client.post(
            f"/api/v1/devices/{device_id}/commands/{cmd_id}/ack",
            headers={"X-Device-Secret": raw_secret},
            json={"status": "accepted"},
        )
        assert r_ack.status_code == 409
        assert r_ack.json()["error"]["code"] == "INVALID_COMMAND_TRANSITION"


# ============================================================================
# 5. Pump Safety Gates, STOP Barrier & Real vs Simulation Isolation
# ============================================================================


def test_pump_command_safety_gates_stop_barrier_and_simulation_isolation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr_id = uuid4()
    real_site_id = uuid4()
    sim_site_id = uuid4()
    device_id = uuid4()
    tank_id = uuid4()
    pump_id = uuid4()
    now = datetime.now(timezone.utc)

    app, bearer, _ = _make_test_app_and_signer(
        role_map={
            (mgr_id, real_site_id): ("manager", "real"),
            (mgr_id, sim_site_id): ("manager", "simulation"),
        }
    )

    locked_pump = _sample_pump(
        real_site_id, pump_id, device_id, tank_id, locked=True, lock_reason="leak_detected"
    )
    monkeypatch.setattr(
        "app.routers.operations.PumpRepository.get_pump",
        staticmethod(lambda _ctx, **_kw: locked_pump),
    )
    monkeypatch.setattr(
        "app.routers.operations.CommandRepository._check_idempotency",
        staticmethod(lambda _ctx, **_kw: None),
    )
    monkeypatch.setattr(
        "app.routers.operations.CommandRepository.enqueue_stop_command",
        staticmethod(
            lambda _ctx, **_kw: (
                CommandRecord(
                    id=uuid4(),
                    site_id=real_site_id,
                    pump_id=pump_id,
                    action="stop",
                    duration_seconds=None,
                    expires_at=now + timedelta(seconds=60),
                    status="pending",
                    stop_barrier_seq=2,
                    idempotency_key="stop-1",
                    request_payload_hash="a" * 64,
                    run_id=None,
                    issued_by=mgr_id,
                    dispatch_attempts=0,
                    last_dispatched_at=None,
                    dispatch_lease_expires_at=None,
                    ack_reason=None,
                    acked_at=None,
                    created_at=now,
                ),
                False,
            )
        ),
    )

    with TestClient(app) as client:
        # Locked pump START rejected with 409 PUMP_LOCKED
        r_start = client.post(
            f"/api/v1/sites/{real_site_id}/pump-commands",
            headers=bearer(mgr_id),
            json={
                "pump_id": str(pump_id),
                "action": "start",
                "duration_seconds": 10,
                "idempotency_key": "start-locked-1",
            },
        )
        assert r_start.status_code == 409
        assert r_start.json()["error"]["code"] == "PUMP_LOCKED"

        # STOP always allowed even on locked pump -> 201 with incremented barrier
        r_stop = client.post(
            f"/api/v1/sites/{real_site_id}/pump-commands",
            headers=bearer(mgr_id),
            json={
                "pump_id": str(pump_id),
                "action": "stop",
                "idempotency_key": "stop-1",
            },
        )
        assert r_stop.status_code == 201
        assert r_stop.json()["stop_barrier_seq"] == 2

        # Simulation endpoint on REAL site -> 403 SIMULATION_ONLY_ENDPOINT
        r_sim_real = client.post(
            f"/api/v1/sites/{real_site_id}/simulation/events",
            headers=bearer(mgr_id),
            json={"type": "consume", "tank_id": str(tank_id), "liters": 2.0},
        )
        assert r_sim_real.status_code == 403
        assert r_sim_real.json()["error"]["code"] == "SIMULATION_ONLY_ENDPOINT"

        # Simulation endpoint on SIMULATION site succeeds with mode="simulation"
        monkeypatch.setattr(
            "app.routers.simulation.TankRepository.get_tank",
            staticmethod(lambda _ctx, **_kw: _sample_tank(sim_site_id, tank_id)),
        )
        monkeypatch.setattr(
            "app.routers.simulation.TelemetryRepository.get_latest_readings_by_tank",
            staticmethod(lambda _ctx: {}),
        )
        monkeypatch.setattr(
            "app.routers.simulation.TelemetryRepository.insert_reading",
            staticmethod(
                lambda _ctx, **kw: ReadingRecord(
                    id=uuid4(),
                    site_id=sim_site_id,
                    tank_id=tank_id,
                    device_id=None,
                    event_id=None,
                    entered_by=None,
                    liters=kw["liters"],
                    source="simulated",
                    observed_at=now,
                    created_at=now,
                )
            ),
        )
        monkeypatch.setattr(
            "app.routers.simulation.TankRepository.update_tank_sensor_health",
            staticmethod(lambda _ctx, **_kw: _sample_tank(sim_site_id, tank_id)),
        )
        r_sim_ok = client.post(
            f"/api/v1/sites/{sim_site_id}/simulation/events",
            headers=bearer(mgr_id),
            json={"type": "refill", "tank_id": str(tank_id), "liters": 5.0},
        )
        assert r_sim_ok.status_code == 200
        sim_body = r_sim_ok.json()
        assert sim_body["mode"] == "simulation"
        assert sim_body["summary"]["source"] == "simulated"
        assert sim_body["summary"]["liters"] == 5.0


# ============================================================================
# 6. OpenAPI Schema & Synthetic Frontend Fixtures Verification
# ============================================================================


def test_exported_openapi_matches_live_app_and_fixtures_are_tagged_synthetic() -> None:
    app = create_app(Settings(_env_file=None))
    live_schema = app.openapi()
    exported_path = REPO_ROOT / "docs" / "openapi.v1.json"
    assert exported_path.is_file(), "docs/openapi.v1.json must be exported"
    exported_schema = json.loads(exported_path.read_text(encoding="utf-8"))
    assert exported_schema == live_schema
    assert exported_schema["openapi"].startswith("3.1")
    assert "/api/v1/health" in exported_schema["paths"]
    assert "/api/v1/sites/{site_id}/state" in exported_schema["paths"]
    assert "/api/v1/devices/{device_id}/telemetry" in exported_schema["paths"]
    assert "/api/v1/sites/{site_id}/simulation/events" in exported_schema["paths"]

    fixtures_dir = REPO_ROOT / "docs" / "fixtures"
    expected_fixtures = {
        "smart_normal.json",
        "smart_shortage_stale.json",
        "smart_leak_locked.json",
        "circular_recovery_verified.json",
        "simulation_mode.json",
        "unknown_missing_data.json",
    }
    actual_fixtures = {p.name for p in fixtures_dir.glob("*.json")}
    assert expected_fixtures.issubset(actual_fixtures)
    for name in expected_fixtures:
        data = json.loads((fixtures_dir / name).read_text(encoding="utf-8"))
        assert data.get("synthetic_fixture") is True
        assert "SYNTHETIC" in str(data.get("data_notice", ""))
