"""Unit tests for tenant context flows, RBAC boundaries, repositories, Decimal, and UTC handling."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Iterator
from uuid import UUID, uuid4

import pytest
from psycopg import sql

from app.db.context import (
    AuthorizedSiteContext,
    DeviceLookupContext,
    DeviceSiteContext,
    TenantContextManager,
    UserDiscoveryContext,
    authorize_member_role,
)
from app.db.models import (
    compute_payload_hash,
    ensure_decimal,
    ensure_utc,
    format_utc_iso,
    normalize_pagination,
)
from app.db.repositories import (
    AgentRepository,
    CommandRepository,
    DeviceRepository,
    IncidentRepository,
    ProcurementRepository,
    PumpRepository,
    RecoveryRunRepository,
    SiteRepository,
    SupplyRepository,
    TankRepository,
    TelemetryRepository,
)
from app.errors import (
    ConflictError,
    DomainValidationError,
    ForbiddenError,
    UnauthenticatedError,
)


class _ScriptedCursor:
    def __init__(self, conn: "_ScriptedConnection") -> None:
        self._conn = conn
        self._rows: list[Any] = []
        self.rowcount = 0

    def __enter__(self) -> "_ScriptedCursor":
        return self

    def __exit__(self, *_args: object) -> None:
        return None

    def execute(self, query: Any, params: Any = None) -> "_ScriptedCursor":
        rendered = (
            query.as_string(None)
            if isinstance(query, (sql.SQL, sql.Composed))
            else str(query)
        )
        self._conn.executed.append((rendered, tuple(params) if params is not None else ()))
        if self._conn.responses:
            resp = self._conn.responses.pop(0)
            if isinstance(resp, list):
                self._rows = resp
                self.rowcount = len(resp)
            elif isinstance(resp, int):
                self._rows = []
                self.rowcount = resp
            elif resp is None:
                self._rows = []
                self.rowcount = 0
            else:
                self._rows = [resp]
                self.rowcount = 1
        else:
            self._rows = []
            self.rowcount = 0
        return self

    def fetchone(self) -> Any:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[Any]:
        return list(self._rows)


class _ScriptedConnection:
    def __init__(self, responses: list[Any] | None = None) -> None:
        self.responses = list(responses or [])
        self.executed: list[tuple[str, tuple[Any, ...]]] = []

    def cursor(self, **_kwargs: Any) -> _ScriptedCursor:
        return _ScriptedCursor(self)


class _StubDbBoundary:
    def __init__(self, conn: _ScriptedConnection) -> None:
        self.conn = conn
        self.transactions: list[dict[str, Any]] = []

    @contextmanager
    def transaction(self, *, read_only: bool = False) -> Iterator[_ScriptedConnection]:
        tx_rec = {"read_only": read_only, "committed": False, "rolled_back": False}
        self.transactions.append(tx_rec)
        try:
            yield self.conn
            if read_only:
                tx_rec["rolled_back"] = True
            else:
                tx_rec["committed"] = True
        except BaseException:
            tx_rec["rolled_back"] = True
            raise


# ============================================================================
# 1. Tenant Context & Authorization Boundaries
# ============================================================================


def test_missing_and_invalid_tenant_context_identifiers_rejected_fail_closed() -> None:
    conn = _ScriptedConnection()
    ctx_mgr = TenantContextManager(_StubDbBoundary(conn))  # type: ignore[arg-type]

    for bad_user in (None, "", "   ", "not-a-uuid"):
        with pytest.raises(UnauthenticatedError):
            with ctx_mgr.user_discovery(bad_user):
                pass
        with pytest.raises(UnauthenticatedError):
            with ctx_mgr.user_site(user_id=bad_user, site_id=uuid4()):
                pass

    for bad_site in (None, "", "bad-site-id"):
        with pytest.raises(DomainValidationError):
            with ctx_mgr.user_site(user_id=uuid4(), site_id=bad_site):
                pass

    for bad_device in (None, "", "bad-dev"):
        with pytest.raises(UnauthenticatedError):
            with ctx_mgr.device_lookup(bad_device):
                pass
        with pytest.raises(UnauthenticatedError):
            with ctx_mgr.device_site(device_id=bad_device):
                pass

    # Zero queries executed for invalid identifiers.
    assert conn.executed == []


def test_user_discovery_sets_only_transaction_local_user_id() -> None:
    user_id = uuid4()
    site_id = uuid4()
    now_utc = datetime.now(timezone.utc)
    conn = _ScriptedConnection(
        responses=[
            None,  # set_config('app.current_user_id', ..., true)
            [
                {
                    "id": site_id,
                    "name": "Hostel Bench",
                    "mode": "real",
                    "role": "manager",
                    "reserve_liters": Decimal("5.00"),
                    "demo_scale_label": "bench_demo",
                    "timezone": "Asia/Karachi",
                    "created_at": now_utc,
                }
            ],
        ]
    )
    stub_db = _StubDbBoundary(conn)
    ctx_mgr = TenantContextManager(stub_db)  # type: ignore[arg-type]

    with ctx_mgr.user_discovery(user_id) as ctx:
        assert isinstance(ctx, UserDiscoveryContext)
        assert ctx.user_id == user_id
        sites = SiteRepository.list_sites_for_user(ctx)

    assert len(sites) == 1
    assert sites[0].id == site_id
    assert sites[0].reserve_liters == Decimal("5.00")
    assert stub_db.transactions == [{"read_only": True, "committed": False, "rolled_back": True}]

    # Must set ONLY transaction-local app.current_user_id; never app.current_site_id; never session SET.
    guc_calls = [params for q, params in conn.executed if "set_config" in q]
    assert guc_calls == [("app.current_user_id", str(user_id))]
    assert all("SET app." not in q for q, _ in conn.executed)


def test_membership_first_denies_non_member_without_setting_site_id() -> None:
    user_id = uuid4()
    site_id = uuid4()
    conn = _ScriptedConnection(
        responses=[
            None,  # set_config('app.current_user_id', ...)
            None,  # membership query returns no row
        ]
    )
    stub_db = _StubDbBoundary(conn)
    ctx_mgr = TenantContextManager(stub_db)  # type: ignore[arg-type]

    with pytest.raises(ForbiddenError):
        with ctx_mgr.user_site(
            user_id=user_id,
            site_id=site_id,
            required_role="resident",
            read_only=True,
        ):
            pytest.fail("Non-member must never enter authorized site block")

    assert stub_db.transactions[0]["rolled_back"] is True
    guc_names = [params[0] for q, params in conn.executed if "set_config" in q]
    assert guc_names == ["app.current_user_id"]
    assert "app.current_site_id" not in guc_names


def test_resident_authorization_boundaries_enforced_centrally() -> None:
    assert authorize_member_role(actual_role="resident", required_role="resident") == "resident"
    assert authorize_member_role(actual_role="manager", required_role="resident") == "manager"
    assert authorize_member_role(actual_role="manager", required_role="manager", write_operation=True) == "manager"

    with pytest.raises(ForbiddenError):
        authorize_member_role(actual_role="resident", required_role="manager")
    with pytest.raises(ForbiddenError):
        authorize_member_role(actual_role="resident", required_role="resident", write_operation=True)
    with pytest.raises(ForbiddenError):
        authorize_member_role(actual_role="unknown_role", required_role="resident")

    # Resident requesting manager_site is denied 403 before setting app.current_site_id.
    user_id = uuid4()
    site_id = uuid4()
    conn = _ScriptedConnection(
        responses=[
            None,  # set_config('app.current_user_id', ...)
            (site_id, "resident", "real"),  # membership lookup returns resident
        ]
    )
    stub_db = _StubDbBoundary(conn)
    ctx_mgr = TenantContextManager(stub_db)  # type: ignore[arg-type]

    with pytest.raises(ForbiddenError):
        with ctx_mgr.manager_site(user_id=user_id, site_id=site_id, read_only=False):
            pass

    guc_names = [params[0] for q, params in conn.executed if "set_config" in q]
    assert guc_names == ["app.current_user_id"]

    # Resident requesting read_only=False with required_role='resident' is blocked before any query.
    conn2 = _ScriptedConnection()
    ctx_mgr2 = TenantContextManager(_StubDbBoundary(conn2))  # type: ignore[arg-type]
    with pytest.raises(ForbiddenError):
        with ctx_mgr2.user_site(
            user_id=user_id, site_id=site_id, required_role="resident", read_only=False
        ):
            pass
    assert conn2.executed == []


def test_manager_site_context_sets_user_id_first_then_verified_site_id() -> None:
    user_id = uuid4()
    site_id = uuid4()
    conn = _ScriptedConnection(
        responses=[
            None,  # set_config('app.current_user_id', ...)
            (site_id, "manager", "real"),  # membership query
            None,  # set_config('app.current_site_id', ...)
        ]
    )
    stub_db = _StubDbBoundary(conn)
    ctx_mgr = TenantContextManager(stub_db)  # type: ignore[arg-type]

    with ctx_mgr.manager_site(user_id=user_id, site_id=site_id, read_only=False) as ctx:
        assert isinstance(ctx, AuthorizedSiteContext)
        assert ctx.is_manager is True
        assert ctx.site_id == site_id
        assert ctx.site_mode == "real"
        with pytest.raises(ForbiddenError) as sim_exc:
            ctx.require_simulation_mode()
        assert sim_exc.value.code == "SIMULATION_ONLY_ENDPOINT"

    guc_calls = [params for q, params in conn.executed if "set_config" in q]
    assert guc_calls == [
        ("app.current_user_id", str(user_id)),
        ("app.current_site_id", str(site_id)),
    ]
    assert stub_db.transactions[0]["committed"] is True


def test_device_lookup_and_device_site_contexts() -> None:
    device_id = uuid4()
    site_id = uuid4()

    # 1. Device lookup sets ONLY app.current_device_id in a read-only transaction.
    lookup_conn = _ScriptedConnection(
        responses=[
            None,
            {
                "id": device_id,
                "site_id": site_id,
                "device_kind": "esp32",
                "secret_hash": "a" * 64,
                "status": "active",
            },
        ]
    )
    lookup_db = _StubDbBoundary(lookup_conn)
    ctx_mgr = TenantContextManager(lookup_db)  # type: ignore[arg-type]

    with ctx_mgr.device_lookup(device_id) as lctx:
        assert isinstance(lctx, DeviceLookupContext)
        auth_rec = DeviceRepository.get_device_for_auth(lctx)

    assert auth_rec is not None
    assert auth_rec.id == device_id
    assert auth_rec.secret_hash == "a" * 64
    assert lookup_db.transactions[0]["read_only"] is True
    assert [p for q, p in lookup_conn.executed if "set_config" in q] == [
        ("app.current_device_id", str(device_id))
    ]

    # 2. Revoked device rejected with 401 without ever setting app.current_site_id.
    revoked_conn = _ScriptedConnection(
        responses=[
            None,
            (device_id, site_id, "esp32", "revoked"),
        ]
    )
    revoked_mgr = TenantContextManager(_StubDbBoundary(revoked_conn))  # type: ignore[arg-type]
    with pytest.raises(UnauthenticatedError):
        with revoked_mgr.device_site(device_id=device_id, expected_site_id=site_id):
            pass
    assert [p[0] for q, p in revoked_conn.executed if "set_config" in q] == [
        "app.current_device_id"
    ]

    # 3. Active device verifies site binding & mode before setting app.current_site_id.
    active_conn = _ScriptedConnection(
        responses=[
            None,
            (device_id, site_id, "esp32", "active"),
            None,
            ("real",),
        ]
    )
    active_db = _StubDbBoundary(active_conn)
    active_mgr = TenantContextManager(active_db)  # type: ignore[arg-type]
    with active_mgr.device_site(device_id=device_id, expected_site_id=site_id) as dctx:
        assert isinstance(dctx, DeviceSiteContext)
        assert dctx.device_id == device_id
        assert dctx.site_id == site_id
        assert dctx.site_mode == "real"

    assert [p for q, p in active_conn.executed if "set_config" in q] == [
        ("app.current_device_id", str(device_id)),
        ("app.current_site_id", str(site_id)),
    ]
    assert active_db.transactions[0]["committed"] is True


# ============================================================================
# 2. Repository Parameterization, RBAC Defense-in-Depth & Business Rules
# ============================================================================


def _make_site_ctx(
    conn: _ScriptedConnection,
    *,
    role: str = "manager",
    site_mode: str = "real",
    read_only: bool = False,
) -> AuthorizedSiteContext:
    return AuthorizedSiteContext(
        conn=conn,  # type: ignore[arg-type]
        user_id=uuid4(),
        site_id=uuid4(),
        role=role,  # type: ignore[arg-type]
        site_mode=site_mode,  # type: ignore[arg-type]
        read_only=read_only,
    )


def test_repositories_enforce_resident_403_defense_in_depth() -> None:
    conn = _ScriptedConnection()
    res_ctx = _make_site_ctx(conn, role="resident", read_only=True)

    with pytest.raises(ForbiddenError):
        SiteRepository.list_memberships(res_ctx)
    with pytest.raises(ForbiddenError):
        SiteRepository.update_site_settings(res_ctx, {"name": "Blocked"})
    with pytest.raises(ForbiddenError):
        DeviceRepository.list_devices(res_ctx)
    with pytest.raises(ForbiddenError):
        SupplyRepository.list_suppliers(res_ctx)
    with pytest.raises(ForbiddenError):
        ProcurementRepository.list_procurements(res_ctx)
    with pytest.raises(ForbiddenError):
        CommandRepository.list_commands(res_ctx)
    with pytest.raises(ForbiddenError):
        AgentRepository.list_runs(res_ctx)
    assert conn.executed == []


def test_repositories_reject_immutable_and_commissioning_fields_and_use_parameterized_sql() -> None:
    conn = _ScriptedConnection()
    mgr_ctx = _make_site_ctx(conn, role="manager", read_only=False)

    with pytest.raises(DomainValidationError, match="Site mode"):
        SiteRepository.update_site_settings(mgr_ctx, {"mode": "simulation"})

    with pytest.raises(DomainValidationError, match="Tank kind"):
        TankRepository.update_tank(mgr_ctx, tank_id=uuid4(), updates={"kind": "grey"})

    with pytest.raises(DomainValidationError, match="autonomous_allowed"):
        PumpRepository.update_pump(mgr_ctx, pump_id=uuid4(), updates={"autonomous_allowed": True})

    with pytest.raises(DomainValidationError, match="incompatible"):
        DeviceRepository.create_device(
            mgr_ctx, name="Bad Sim Device", device_kind="virtual", secret_hash="a" * 64
        )

    assert conn.executed == []

    # Valid update executes strictly parameterized SQL (user value in params, never in SQL).
    injected_name = "Tank'; DROP TABLE public.sites; --"
    now_utc = datetime.now(timezone.utc)
    tank_id = uuid4()
    conn.responses.append(
        {
            "id": tank_id,
            "site_id": mgr_ctx.site_id,
            "name": injected_name,
            "kind": "fresh",
            "capacity_liters": Decimal("500.00"),
            "is_calibrated": True,
            "calibration_metadata": {},
            "sensor_health": "ok",
            "sensor_health_observed_at": now_utc,
            "sensor_fault_reason": None,
            "created_at": now_utc,
            "updated_at": now_utc,
        }
    )
    updated = TankRepository.update_tank(
        mgr_ctx,
        tank_id=tank_id,
        updates={"name": injected_name, "capacity_liters": Decimal("500.00")},
    )
    assert updated is not None
    assert updated.name == injected_name
    query_str, params = conn.executed[0]
    assert "DROP TABLE" not in query_str
    assert "%s" in query_str
    assert injected_name in params


def test_procurement_supersession_and_idempotency_conflict() -> None:
    now_utc = datetime.now(timezone.utc)
    supplier_id = uuid4()
    prior_id = uuid4()
    new_id = uuid4()
    conn = _ScriptedConnection()
    mgr_ctx = _make_site_ctx(conn, role="manager", read_only=False)

    # Prior active draft has a different shortage_fingerprint -> must supersede and insert replacement.
    conn.responses = [
        {"id": mgr_ctx.site_id},  # SELECT id FROM public.sites ... FOR UPDATE
        None,  # idempotency lookup
        {  # active draft lookup
            "id": prior_id,
            "site_id": mgr_ctx.site_id,
            "supplier_id": supplier_id,
            "run_id": None,
            "liters": Decimal("100.00"),
            "estimated_cost_pkr": Decimal("250.00"),
            "shortfall_snapshot_liters": Decimal("90.00"),
            "shortage_fingerprint": "1" * 64,
            "arrival_feasibility": "feasible",
            "status": "draft",
            "supersedes_id": None,
            "rationale": "old",
            "approved_by": None,
            "approved_at": None,
            "decision_note": None,
            "idempotency_key": "k-old",
            "request_payload_hash": "2" * 64,
            "created_at": now_utc,
            "supplier_name": "Mock Tanker",
            "supplier_is_fictional": True,
        },
        1,  # UPDATE prior draft to 'superseded'
        {  # INSERT replacement draft
            "id": new_id,
            "site_id": mgr_ctx.site_id,
            "supplier_id": supplier_id,
            "run_id": None,
            "liters": Decimal("150.00"),
            "estimated_cost_pkr": Decimal("375.00"),
            "shortfall_snapshot_liters": Decimal("140.00"),
            "shortage_fingerprint": "3" * 64,
            "arrival_feasibility": "feasible",
            "status": "draft",
            "supersedes_id": prior_id,
            "rationale": "updated shortage",
            "approved_by": None,
            "approved_at": None,
            "decision_note": None,
            "idempotency_key": "k-new",
            "request_payload_hash": "4" * 64,
            "created_at": now_utc,
        },
    ]

    rec, replay, dup = ProcurementRepository.create_or_supersede_draft(
        mgr_ctx,
        supplier_id=supplier_id,
        liters=Decimal("150.00"),
        estimated_cost_pkr=Decimal("375.00"),
        shortfall_snapshot_liters=Decimal("140.00"),
        shortage_fingerprint="3" * 64,
        arrival_feasibility="feasible",
        rationale="updated shortage",
        idempotency_key="k-new",
        request_payload_hash="4" * 64,
    )
    assert rec.id == new_id
    assert rec.supersedes_id == prior_id
    assert replay is False
    assert dup is False
    assert "FOR UPDATE" in conn.executed[0][0]
    assert "SET status = 'superseded'" in conn.executed[3][0]

    # Idempotency key reused with different payload hash -> 409 IDEMPOTENCY_KEY_CONFLICT.
    conn2 = _ScriptedConnection(
        responses=[
            {"id": mgr_ctx.site_id},
            {
                "id": new_id,
                "site_id": mgr_ctx.site_id,
                "supplier_id": supplier_id,
                "run_id": None,
                "liters": Decimal("150.00"),
                "estimated_cost_pkr": Decimal("375.00"),
                "shortfall_snapshot_liters": Decimal("140.00"),
                "shortage_fingerprint": "3" * 64,
                "arrival_feasibility": "feasible",
                "status": "draft",
                "supersedes_id": None,
                "rationale": None,
                "approved_by": None,
                "approved_at": None,
                "decision_note": None,
                "idempotency_key": "k-new",
                "request_payload_hash": "4" * 64,
                "created_at": now_utc,
                "supplier_name": "Mock",
                "supplier_is_fictional": True,
            },
        ]
    )
    mgr_ctx2 = _make_site_ctx(conn2, role="manager", read_only=False)
    with pytest.raises(ConflictError) as conflict_exc:
        ProcurementRepository.create_or_supersede_draft(
            mgr_ctx2,
            supplier_id=supplier_id,
            liters=Decimal("160.00"),
            estimated_cost_pkr=Decimal("400.00"),
            shortfall_snapshot_liters=Decimal("150.00"),
            shortage_fingerprint="5" * 64,
            arrival_feasibility="feasible",
            idempotency_key="k-new",
            request_payload_hash="9" * 64,
        )
    assert conflict_exc.value.code == "IDEMPOTENCY_KEY_CONFLICT"


def test_command_stop_barrier_cancels_starts_and_rejects_late_ack_on_cancelled() -> None:
    now_utc = datetime.now(timezone.utc)
    pump_id = uuid4()
    cmd_id = uuid4()
    conn = _ScriptedConnection()
    mgr_ctx = _make_site_ctx(conn, role="manager", read_only=False)

    conn.responses = [
        {"id": pump_id, "stop_barrier_seq": 2},  # lock pump FOR UPDATE
        None,  # idempotency check
        {"stop_barrier_seq": 3},  # increment barrier
        1,  # cancel outstanding START commands
        {
            "id": cmd_id,
            "site_id": mgr_ctx.site_id,
            "pump_id": pump_id,
            "action": "stop",
            "duration_seconds": None,
            "expires_at": now_utc + timedelta(seconds=60),
            "status": "pending",
            "stop_barrier_seq": 3,
            "idempotency_key": "stop-1",
            "request_payload_hash": "a" * 64,
            "run_id": None,
            "issued_by": mgr_ctx.user_id,
            "dispatch_attempts": 0,
            "last_dispatched_at": None,
            "dispatch_lease_expires_at": None,
            "ack_reason": None,
            "acked_at": None,
            "created_at": now_utc,
        },
    ]

    cmd, replay = CommandRepository.enqueue_stop_command(
        mgr_ctx,
        pump_id=pump_id,
        expires_at=now_utc + timedelta(seconds=60),
        idempotency_key="stop-1",
        request_payload_hash="a" * 64,
        issued_by=mgr_ctx.user_id,
    )
    assert replay is False
    assert cmd.action == "stop"
    assert cmd.stop_barrier_seq == 3
    assert "stop_barrier_seq = stop_barrier_seq + 1" in conn.executed[2][0]
    assert "SET status = 'cancelled'" in conn.executed[3][0]

    # Device late 'accepted' ACK on a 'cancelled' START command must fail with 409 INVALID_COMMAND_TRANSITION.
    dev_conn = _ScriptedConnection(
        responses=[
            {
                "id": cmd_id,
                "site_id": mgr_ctx.site_id,
                "pump_id": pump_id,
                "action": "start",
                "duration_seconds": 10,
                "expires_at": now_utc,
                "status": "cancelled",
                "stop_barrier_seq": 2,
                "idempotency_key": "start-old",
                "request_payload_hash": "b" * 64,
                "run_id": None,
                "issued_by": mgr_ctx.user_id,
                "dispatch_attempts": 1,
                "last_dispatched_at": now_utc,
                "dispatch_lease_expires_at": now_utc,
                "ack_reason": "superseded_by_stop",
                "acked_at": None,
                "created_at": now_utc,
            }
        ]
    )
    dev_ctx = DeviceSiteContext(
        conn=dev_conn,  # type: ignore[arg-type]
        device_id=uuid4(),
        site_id=mgr_ctx.site_id,
        device_kind="esp32",
        site_mode="real",
        read_only=False,
    )
    with pytest.raises(ConflictError) as ack_exc:
        CommandRepository.ack_command_for_device(
            dev_ctx, command_id=cmd_id, status="accepted"
        )
    assert ack_exc.value.code == "INVALID_COMMAND_TRANSITION"


def test_reading_source_mode_isolation_and_recovery_settlement_window() -> None:
    now_utc = datetime.now(timezone.utc)
    conn = _ScriptedConnection()
    real_ctx = _make_site_ctx(conn, role="manager", site_mode="real", read_only=False)

    # Simulated reading rejected on real site before SQL executes.
    with pytest.raises(DomainValidationError, match="simulation"):
        TelemetryRepository.insert_reading(
            real_ctx,
            tank_id=uuid4(),
            liters=Decimal("10.00"),
            source="simulated",
            observed_at=now_utc,
        )

    # Sensor reading rejected on simulation site.
    sim_ctx = _make_site_ctx(conn, role="manager", site_mode="simulation", read_only=False)
    with pytest.raises(DomainValidationError, match="real"):
        TelemetryRepository.insert_reading(
            sim_ctx,
            tank_id=uuid4(),
            liters=Decimal("10.00"),
            source="sensor",
            observed_at=now_utc,
            device_id=uuid4(),
            event_id="evt-1",
        )
    assert conn.executed == []

    # Recovery run marks physical_completed_at and verify_after_utc = completed_at + 15s.
    cmd_id = uuid4()
    src_id = uuid4()
    dst_id = uuid4()
    run_id = uuid4()
    expected_verify_after = now_utc + timedelta(seconds=15)
    dev_conn = _ScriptedConnection(
        responses=[
            {
                "id": run_id,
                "site_id": real_ctx.site_id,
                "command_id": cmd_id,
                "source_tank_id": src_id,
                "destination_tank_id": dst_id,
                "source_before_liters": Decimal("40.00"),
                "source_after_liters": None,
                "destination_before_liters": Decimal("5.00"),
                "destination_after_liters": None,
                "verified_liters": None,
                "physical_completed_at": now_utc,
                "verify_after_utc": expected_verify_after,
                "status": "pending_verification",
                "verification_note": None,
                "verified_at": None,
                "created_at": now_utc,
            }
        ]
    )
    dev_ctx = DeviceSiteContext(
        conn=dev_conn,  # type: ignore[arg-type]
        device_id=uuid4(),
        site_id=real_ctx.site_id,
        device_kind="esp32",
        site_mode="real",
        read_only=False,
    )
    rec = RecoveryRunRepository.mark_physical_completed(
        dev_ctx, command_id=cmd_id, completed_at=now_utc, settlement_seconds=15
    )
    assert rec is not None
    assert rec.physical_completed_at == now_utc
    assert rec.verify_after_utc == expected_verify_after


# ============================================================================
# 3. Decimal, UTC Timestamp, Pagination & Payload Hash Hygiene
# ============================================================================


def test_decimal_and_utc_timestamp_validation_rules() -> None:
    # Decimal precision & rejection of float/bool/NaN/Infinity/negative.
    assert ensure_decimal(Decimal("12.345"), quant=Decimal("0.01")) == Decimal("12.35")
    assert ensure_decimal("250.5", quant=Decimal("0.01")) == Decimal("250.50")

    for bad_dec in (12.5, True, Decimal("NaN"), Decimal("Infinity"), Decimal("-1.0"), "abc"):
        with pytest.raises(DomainValidationError):
            ensure_decimal(bad_dec)  # type: ignore[arg-type]

    with pytest.raises(DomainValidationError):
        ensure_decimal(Decimal("0"), allow_zero=False)

    # UTC timestamp normalization & rejection of naive datetimes.
    pkt_tz = timezone(timedelta(hours=5))
    pkt_dt = datetime(2026, 11, 30, 15, 30, 0, tzinfo=pkt_tz)
    utc_dt = ensure_utc(pkt_dt)
    assert utc_dt.tzinfo == timezone.utc
    assert utc_dt.hour == 10
    assert format_utc_iso(pkt_dt) == "2026-11-30T10:30:00Z"

    with pytest.raises(DomainValidationError, match="timezone-aware"):
        ensure_utc(datetime(2026, 11, 30, 10, 0, 0))

    # Pagination bounds & deterministic payload hash.
    assert normalize_pagination(limit=20, offset=40, max_limit=100) == (20, 40)
    with pytest.raises(DomainValidationError):
        normalize_pagination(limit=0)
    with pytest.raises(DomainValidationError):
        normalize_pagination(limit=500, max_limit=100)
    with pytest.raises(DomainValidationError):
        normalize_pagination(offset=-1)

    uid = uuid4()
    h1 = compute_payload_hash({"b": Decimal("10.00"), "a": uid, "t": pkt_dt})
    h2 = compute_payload_hash({"a": uid, "b": Decimal("10.0"), "t": utc_dt})
    assert len(h1) == 64
    assert h1 == h2
