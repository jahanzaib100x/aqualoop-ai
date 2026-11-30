"""Production PostgreSQL connection pool boundary for AquaLoop AI.

Enforces Supavisor transaction-pooler and security invariants from
docs/ARCHITECTURE.md and docs/DATABASE_SCHEMA.md:
- Runtime FastAPI uses DATABASE_URL (restricted aqualoop_app role) exclusively.
- psycopg_pool.ConnectionPool managed by FastAPI lifespan (open/close).
- autocommit=False and prepare_threshold=None on every pooled connection.
- Bounded connect, pool acquisition, statement, and lock timeouts.
- Explicit short-lived transaction ownership with guaranteed rollback on error.
- Never hold a database transaction open during Gemini API calls.
- Sanitized error translation that never leaks credentials, SQL, or internals.
"""

from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from typing import Any, Iterator

import psycopg
from psycopg.pq import TransactionStatus
import psycopg_pool

from app.config import Settings
from app.db.errors import POOL_EXCEPTIONS, translate_db_error
from app.errors import AppError

logger = logging.getLogger(__name__)


class DatabaseBoundary:
    """Lifespan-managed, fail-closed PostgreSQL pool boundary for runtime FastAPI."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = threading.Lock()
        self._pool: psycopg_pool.ConnectionPool[Any] | None = None

    @property
    def is_configured(self) -> bool:
        """Return True only when a non-placeholder runtime DATABASE_URL is configured."""
        return self._settings.is_database_configured()

    @property
    def is_pool_open(self) -> bool:
        """Return True if the managed connection pool is currently initialized and open."""
        pool = self._pool
        return pool is not None and not pool.closed

    def pool_connection_kwargs(self) -> dict[str, Any]:
        """Return Supavisor-safe psycopg connection kwargs without exposing credentials."""
        return {
            "autocommit": False,
            "prepare_threshold": None,
            "connect_timeout": max(1, int(round(self._settings.db_connect_timeout_seconds))),
        }

    def pool_config(self) -> dict[str, Any]:
        """Return non-secret pool tuning parameters for observability and testing."""
        return {
            "min_size": self._settings.db_pool_min_size,
            "max_size": self._settings.db_pool_max_size,
            "timeout_seconds": self._settings.db_pool_timeout_seconds,
            "connect_timeout_seconds": self._settings.db_connect_timeout_seconds,
            "statement_timeout_ms": self._settings.db_statement_timeout_ms,
            "lock_timeout_ms": self._settings.db_lock_timeout_ms,
            "max_lifetime_seconds": 1800.0,
            "max_idle_seconds": 300.0,
            "num_workers": 2,
        }

    def require_configured(self) -> None:
        """Fail closed with ConfigurationError (503) if DATABASE_URL is missing."""
        self._settings.require_database_url()

    @staticmethod
    def _reset_connection(conn: psycopg.Connection[Any]) -> None:
        """Ensure pooled connections are returned idle with Supavisor-safe flags.

        Because runtime code exclusively sets transaction-local GUCs via
        `set_config(..., true)` (SET LOCAL), rolling back any open transaction
        automatically clears all `app.current_*` and timeout settings.
        """
        if conn.info.transaction_status != TransactionStatus.IDLE:
            conn.rollback()
        if conn.autocommit:
            conn.autocommit = False
        if conn.prepare_threshold is not None:
            conn.prepare_threshold = None

    def _build_pool(self) -> psycopg_pool.ConnectionPool[Any]:
        dsn = self._settings.require_database_url().get_secret_value()
        return psycopg_pool.ConnectionPool(
            conninfo=dsn,
            min_size=self._settings.db_pool_min_size,
            max_size=self._settings.db_pool_max_size,
            timeout=self._settings.db_pool_timeout_seconds,
            max_lifetime=1800.0,
            max_idle=300.0,
            num_workers=2,
            open=False,
            kwargs=self.pool_connection_kwargs(),
            check=psycopg_pool.ConnectionPool.check_connection,
            reset=self._reset_connection,
            name="aqualoop-runtime",
        )

    def open(self) -> None:
        """Initialize the connection pool during FastAPI lifespan startup.

        Does nothing when DATABASE_URL is unconfigured so local bootstrap and
        /api/v1/health continue to operate fail-closed. Uses non-blocking
        `open(wait=False)` so transient upstream outages do not crash startup.
        """
        if not self.is_configured:
            return
        with self._lock:
            if self._pool is not None and not self._pool.closed:
                return
            pool = self._build_pool()
            pool.open(wait=False)
            self._pool = pool
            logger.info("Database connection pool initialized: %s", self.pool_config())

    def _ensure_pool(self) -> psycopg_pool.ConnectionPool[Any]:
        """Return the open pool, failing closed if unconfigured or lazily opening."""
        self.require_configured()
        with self._lock:
            if self._pool is None or self._pool.closed:
                pool = self._build_pool()
                pool.open(wait=False)
                self._pool = pool
            return self._pool

    def apply_transaction_timeouts(
        self,
        conn: psycopg.Connection[Any],
        *,
        read_only: bool = False,
    ) -> None:
        """Apply optional READ ONLY mode and bounded transaction-local timeouts."""
        with conn.cursor() as cur:
            if read_only:
                cur.execute("SET TRANSACTION READ ONLY")
            cur.execute(
                "SELECT set_config('statement_timeout', %s, true), "
                "set_config('lock_timeout', %s, true)",
                (
                    f"{self._settings.db_statement_timeout_ms}ms",
                    f"{self._settings.db_lock_timeout_ms}ms",
                ),
            )

    @contextmanager
    def connection(self) -> Iterator[psycopg.Connection[Any]]:
        """Check out a pooled connection with guaranteed rollback on exit or error.

        Callers using `connection()` directly own explicit commit/rollback; any
        uncommitted work is rolled back automatically before pool return.
        Prefer `transaction()` or tenant context managers for application work.
        """
        pool = self._ensure_pool()
        try:
            with pool.connection(timeout=self._settings.db_pool_timeout_seconds) as conn:
                try:
                    yield conn
                finally:
                    if not conn.closed and conn.info.transaction_status != TransactionStatus.IDLE:
                        try:
                            conn.rollback()
                        except Exception:
                            logger.warning("Failed rolling back pooled connection on exit")
        except AppError:
            raise
        except (psycopg.Error, *POOL_EXCEPTIONS) as exc:
            raise translate_db_error(exc) from exc

    @contextmanager
    def transaction(self, *, read_only: bool = False) -> Iterator[psycopg.Connection[Any]]:
        """Execute a short-lived, bounded explicit transaction on a pooled connection.

        - Applies `SET TRANSACTION READ ONLY` when `read_only=True`.
        - Applies transaction-local `statement_timeout` and `lock_timeout`.
        - Commits on normal exit for read-write transactions; rolls back cleanly
          for read-only transactions and on ANY exception.
        - Translates psycopg / pool failures into sanitized AppError instances.
        """
        pool = self._ensure_pool()
        try:
            with pool.connection(timeout=self._settings.db_pool_timeout_seconds) as conn:
                try:
                    self.apply_transaction_timeouts(conn, read_only=read_only)
                    yield conn
                    if read_only:
                        conn.rollback()
                    else:
                        conn.commit()
                except BaseException:
                    if not conn.closed:
                        try:
                            conn.rollback()
                        except Exception:
                            logger.warning("Rollback after transaction exception failed")
                    raise
        except AppError:
            raise
        except (psycopg.Error, *POOL_EXCEPTIONS) as exc:
            raise translate_db_error(exc) from exc

    def check_reachability(self) -> bool:
        """Perform an honest read-only reachability check; never fakes True."""
        if not self.is_configured:
            return False

        probe_timeout = min(
            self._settings.db_connect_timeout_seconds,
            self._settings.db_pool_timeout_seconds,
        )
        pool = self._pool
        try:
            if pool is not None and not pool.closed:
                with pool.connection(timeout=probe_timeout) as conn:
                    try:
                        self.apply_transaction_timeouts(conn, read_only=True)
                        with conn.cursor() as cur:
                            cur.execute("SELECT 1")
                            row = cur.fetchone()
                        return bool(row and row[0] == 1)
                    finally:
                        if not conn.closed:
                            conn.rollback()

            # Fallback when called outside FastAPI lifespan without spawning pool workers.
            dsn = self._settings.require_database_url().get_secret_value()
            kwargs = self.pool_connection_kwargs()
            with psycopg.connect(dsn, **kwargs) as conn:
                try:
                    self.apply_transaction_timeouts(conn, read_only=True)
                    with conn.cursor() as cur:
                        cur.execute("SELECT 1")
                        row = cur.fetchone()
                    return bool(row and row[0] == 1)
                finally:
                    if not conn.closed:
                        conn.rollback()
        except Exception as exc:
            logger.warning("Database health probe unreachable (%s)", type(exc).__name__)
            return False

    def close(self) -> None:
        """Close the managed connection pool cleanly on application shutdown."""
        with self._lock:
            pool = self._pool
            self._pool = None
        if pool is not None and not pool.closed:
            try:
                pool.close(timeout=2.0)
            except Exception as exc:
                logger.warning("Error closing database pool (%s)", type(exc).__name__)
