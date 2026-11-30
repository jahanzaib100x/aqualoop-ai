"""Unit tests for DatabaseBoundary pool lifecycle, timeouts, rollback, cleanup, and safe error translation."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator

import psycopg
from psycopg import errors as pg_errors
from psycopg.pq import TransactionStatus
import psycopg_pool
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.db.boundary import DatabaseBoundary
from app.db.errors import translate_db_error
from app.errors import (
    AppError,
    ConflictError,
    DomainValidationError,
    ForbiddenError,
    ServiceUnavailableError,
)
from app.main import create_app


class _FakeInfo:
    def __init__(self, status: TransactionStatus = TransactionStatus.IDLE) -> None:
        self.transaction_status = status


class _FakeCursor:
    def __init__(self, conn: "_FakeConnection") -> None:
        self._conn = conn
        self._result: Any = None

    def __enter__(self) -> "_FakeCursor":
        return self

    def __exit__(self, *_args: object) -> None:
        return None

    def execute(self, query: Any, params: Any = None) -> "_FakeCursor":
        self._conn.executed.append((str(query), params))
        self._conn.info.transaction_status = TransactionStatus.INTRANS
        if self._conn.raise_on_execute is not None:
            exc = self._conn.raise_on_execute
            self._conn.raise_on_execute = None
            raise exc
        if "SELECT 1" in str(query):
            self._result = (1,)
        return self

    def fetchone(self) -> Any:
        return self._result


class _FakeConnection:
    def __init__(self) -> None:
        self.autocommit = False
        self.prepare_threshold: int | None = None
        self.closed = False
        self.info = _FakeInfo(TransactionStatus.IDLE)
        self.executed: list[tuple[str, Any]] = []
        self.commits = 0
        self.rollbacks = 0
        self.raise_on_execute: Exception | None = None

    def cursor(self, **_kwargs: Any) -> _FakeCursor:
        return _FakeCursor(self)

    def commit(self) -> None:
        self.commits += 1
        self.info.transaction_status = TransactionStatus.IDLE

    def rollback(self) -> None:
        self.rollbacks += 1
        self.info.transaction_status = TransactionStatus.IDLE


class _FakePool:
    def __init__(
        self,
        *,
        conn: _FakeConnection | None = None,
        raise_on_checkout: Exception | None = None,
        reset_cb: Any = None,
    ) -> None:
        self.conn = conn or _FakeConnection()
        self.raise_on_checkout = raise_on_checkout
        self.reset_cb = reset_cb
        self.closed = False
        self.opened = False
        self.open_wait: bool | None = None
        self.close_calls = 0
        self.checkouts = 0
        self.returns = 0
        self.last_timeout: float | None = None

    def open(self, wait: bool = False) -> None:
        self.opened = True
        self.open_wait = wait

    @contextmanager
    def connection(self, timeout: float | None = None) -> Iterator[_FakeConnection]:
        self.last_timeout = timeout
        if self.raise_on_checkout is not None:
            raise self.raise_on_checkout
        self.checkouts += 1
        try:
            yield self.conn
        finally:
            self.returns += 1
            if self.reset_cb is not None:
                self.reset_cb(self.conn)

    def close(self, timeout: float = 5.0) -> None:  # noqa: ARG002
        self.closed = True
        self.close_calls += 1


def _configured_settings(**overrides: Any) -> Settings:
    defaults: dict[str, Any] = {
        "database_url": "postgresql://aqualoop_app:TestSecretPass123@pooler.example.com:6543/postgres?sslmode=require",
        "db_pool_min_size": 1,
        "db_pool_max_size": 4,
        "db_pool_timeout_seconds": 4.0,
        "db_connect_timeout_seconds": 2.0,
        "db_statement_timeout_ms": 9000,
        "db_lock_timeout_ms": 4000,
    }
    defaults.update(overrides)
    return Settings(_env_file=None, **defaults)


def test_settings_pool_bounds_validation() -> None:
    cfg = _configured_settings()
    assert cfg.db_pool_min_size == 1
    assert cfg.db_pool_max_size == 4
    assert cfg.db_statement_timeout_ms == 9000
    assert cfg.db_lock_timeout_ms == 4000

    with pytest.raises(ValidationError):
        _configured_settings(db_pool_min_size=6, db_pool_max_size=2)


def test_pool_lifecycle_managed_by_fastapi_lifespan(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_pool = _FakePool()
    settings = _configured_settings()

    def _fake_build_pool(self: DatabaseBoundary) -> Any:
        fake_pool.reset_cb = self._reset_connection
        return fake_pool

    monkeypatch.setattr(DatabaseBoundary, "_build_pool", _fake_build_pool)
    app = create_app(settings)

    assert app.state.db.is_pool_open is False
    with TestClient(app) as client:
        assert app.state.db.is_pool_open is True
        assert fake_pool.opened is True
        assert fake_pool.open_wait is False
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200
        assert resp.json()["db_reachable"] is True
        assert fake_pool.checkouts == 1
        assert fake_pool.returns == 1
        assert fake_pool.conn.rollbacks >= 1
        assert fake_pool.conn.commits == 0

    assert fake_pool.closed is True
    assert fake_pool.close_calls == 1
    assert app.state.db.is_pool_open is False

    # Calling close() again is an idempotent no-op.
    app.state.db.close()
    assert fake_pool.close_calls == 1


def test_unconfigured_db_lifespan_never_creates_pool() -> None:
    settings = Settings(_env_file=None, database_url=None)
    app = create_app(settings)

    with TestClient(app) as client:
        assert app.state.db.is_pool_open is False
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200
        assert resp.json()["db_reachable"] is False

    assert app.state.db.is_pool_open is False


def test_transaction_commits_on_write_and_rolls_back_on_read_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake_pool = _FakePool()
    db = DatabaseBoundary(_configured_settings())
    monkeypatch.setattr(db, "_build_pool", lambda: fake_pool)
    db.open()

    # Read-write transaction sets statement/lock timeouts and commits once.
    with db.transaction(read_only=False) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1")

    assert fake_pool.conn.commits == 1
    assert fake_pool.conn.rollbacks == 0
    assert any(
        "set_config('statement_timeout'" in q and params == ("9000ms", "4000ms")
        for q, params in fake_pool.conn.executed
    )
    assert not any("SET TRANSACTION READ ONLY" in q for q, _ in fake_pool.conn.executed)

    # Read-only transaction sets READ ONLY and rolls back cleanly instead of committing.
    fake_pool.conn.executed.clear()
    with db.transaction(read_only=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1")

    assert fake_pool.conn.commits == 1
    assert fake_pool.conn.rollbacks == 1
    assert fake_pool.conn.executed[0][0] == "SET TRANSACTION READ ONLY"
    assert fake_pool.conn.info.transaction_status == TransactionStatus.IDLE


def test_transaction_rolls_back_and_cleans_pool_after_failed_operation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake_pool = _FakePool()
    db = DatabaseBoundary(_configured_settings())
    fake_pool.reset_cb = db._reset_connection
    monkeypatch.setattr(db, "_build_pool", lambda: fake_pool)
    db.open()

    # 1. Application exception triggers rollback and returns healthy connection to pool.
    with pytest.raises(RuntimeError, match="boom"):
        with db.transaction(read_only=False) as conn:
            with conn.cursor() as cur:
                cur.execute("UPDATE public.sites SET name = %s WHERE id = %s", ("X", "id"))
            raise RuntimeError("boom")

    assert fake_pool.conn.commits == 0
    assert fake_pool.conn.rollbacks == 1
    assert fake_pool.returns == 1
    assert fake_pool.conn.info.transaction_status == TransactionStatus.IDLE

    # 2. Psycopg error triggers rollback, translates safely, and next operation succeeds.
    fake_pool.conn.raise_on_execute = psycopg.OperationalError(
        "connection to postgresql://aqualoop_app:TestSecretPass123@pooler.example.com:6543 failed"
    )
    with pytest.raises(ServiceUnavailableError) as exc_info:
        with db.transaction(read_only=False) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")

    assert exc_info.value.status_code == 503
    assert "TestSecretPass123" not in exc_info.value.message
    assert fake_pool.returns == 2
    assert fake_pool.conn.info.transaction_status == TransactionStatus.IDLE

    # 3. Subsequent operation reuses the cleaned pooled connection cleanly.
    with db.transaction(read_only=False) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
    assert fake_pool.conn.commits == 1
    assert fake_pool.returns == 3


def test_connection_failure_and_pool_timeout_sanitized(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = DatabaseBoundary(_configured_settings())
    timeout_pool = _FakePool(raise_on_checkout=psycopg_pool.PoolTimeout("pool exhausted"))
    monkeypatch.setattr(db, "_build_pool", lambda: timeout_pool)
    db.open()

    with pytest.raises(ServiceUnavailableError) as exc_info:
        with db.transaction():
            pass

    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "SERVICE_UNAVAILABLE"
    assert exc_info.value.details == {"service": "database", "reason": "pool_unavailable"}
    assert db.check_reachability() is False


def test_reset_connection_enforces_supavisor_safe_flags() -> None:
    conn = _FakeConnection()
    conn.info.transaction_status = TransactionStatus.INTRANS
    conn.autocommit = True
    conn.prepare_threshold = 5

    DatabaseBoundary._reset_connection(conn)  # type: ignore[arg-type]

    assert conn.rollbacks == 1
    assert conn.info.transaction_status == TransactionStatus.IDLE
    assert conn.autocommit is False
    assert conn.prepare_threshold is None


@dataclass
class _StubDiag:
    constraint_name: str | None = None
    message_primary: str | None = None


def _make_pg_error(
    exc_cls: type[psycopg.Error],
    *,
    constraint: str | None = None,
    message: str = "raw internal pg detail SELECT secret FROM private_table",
) -> psycopg.Error:
    err = exc_cls(message)
    err._diag = _StubDiag(constraint_name=constraint, message_primary=message)  # type: ignore[attr-defined]
    # Patch property on instance via subclass so `.diag` works cleanly
    class _Wrapped(exc_cls):  # type: ignore[misc,valid-type]
        @property
        def diag(self) -> _StubDiag:
            return _StubDiag(constraint_name=constraint, message_primary=message)

    return _Wrapped(message)


def test_safe_error_translation_matrix_never_leaks_raw_sql_or_internals() -> None:
    cases: list[tuple[Exception, int, str]] = [
        (psycopg_pool.PoolTimeout("secret dsn"), 503, "SERVICE_UNAVAILABLE"),
        (psycopg_pool.PoolClosed("closed"), 503, "SERVICE_UNAVAILABLE"),
        (pg_errors.QueryCanceled("canceling statement due to statement timeout"), 503, "SERVICE_UNAVAILABLE"),
        (pg_errors.LockNotAvailable("could not obtain lock on relation"), 503, "SERVICE_UNAVAILABLE"),
        (psycopg.OperationalError("FATAL password auth failed for secret"), 503, "SERVICE_UNAVAILABLE"),
        (pg_errors.SerializationFailure("could not serialize access"), 409, "CONFLICT"),
        (pg_errors.DeadlockDetected("deadlock detected"), 409, "CONFLICT"),
        (
            _make_pg_error(pg_errors.UniqueViolation, constraint="uq_commands_site_idempotency"),
            409,
            "IDEMPOTENCY_KEY_CONFLICT",
        ),
        (
            _make_pg_error(pg_errors.UniqueViolation, constraint="uq_memberships_site_user"),
            409,
            "CONFLICT",
        ),
        (
            _make_pg_error(
                pg_errors.RestrictViolation,
                message="LAST_MANAGER_PROTECTED: site 1234 must retain at least one manager",
            ),
            409,
            "LAST_MANAGER_PROTECTED",
        ),
        (
            _make_pg_error(
                pg_errors.CheckViolation,
                message="CAPACITY_BELOW_HISTORICAL_MAX: capacity_liters (10) < (20)",
            ),
            409,
            "CAPACITY_BELOW_HISTORICAL_MAX",
        ),
        (
            _make_pg_error(
                pg_errors.CheckViolation,
                message="POTABLE_CROSS_CONNECTION_FORBIDDEN: cannot connect grey to fresh",
            ),
            422,
            "VALIDATION_ERROR",
        ),
        (
            _make_pg_error(
                pg_errors.CheckViolation,
                message="INVALID_COMMAND_TRANSITION: cannot transition cancelled to accepted",
            ),
            409,
            "INVALID_COMMAND_TRANSITION",
        ),
        (
            _make_pg_error(
                pg_errors.CheckViolation,
                message="DEVICE_TANK_UNASSIGNED: device not assigned",
            ),
            403,
            "FORBIDDEN",
        ),
        (
            _make_pg_error(
                pg_errors.InsufficientPrivilege,
                message="COMMISSIONING_CLI_REQUIRED: aqualoop_app cannot arm pump",
            ),
            403,
            "FORBIDDEN",
        ),
        (
            _make_pg_error(pg_errors.InsufficientPrivilege, message="permission denied for table readings"),
            403,
            "FORBIDDEN",
        ),
        (
            _make_pg_error(pg_errors.ForeignKeyViolation, message="Key (tank_id)=(abc) not present"),
            422,
            "VALIDATION_ERROR",
        ),
        (
            _make_pg_error(pg_errors.CheckViolation, message="some unknown internal SQL detail"),
            422,
            "VALIDATION_ERROR",
        ),
        (psycopg.DatabaseError("raw unmapped internal db error"), 500, "INTERNAL_SERVER_ERROR"),
    ]

    for exc, expected_status, expected_code in cases:
        translated = translate_db_error(exc)
        assert isinstance(translated, AppError)
        assert translated.status_code == expected_status
        assert translated.code == expected_code
        # Must never echo internal SQL or raw diagnostic details.
        assert "SELECT secret" not in translated.message
        assert "raw unmapped" not in translated.message
        assert "password auth" not in translated.message
        assert "private_table" not in translated.message
