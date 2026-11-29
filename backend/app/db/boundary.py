"""Fail-closed PostgreSQL integration boundary for AquaLoop AI.

Enforces Supavisor transaction-pooler invariants from docs/ARCHITECTURE.md:
- Runtime FastAPI uses DATABASE_URL (restricted aqualoop_app role) only.
- prepare_threshold=None and autocommit=False on all runtime connections.
- Never fakes database connectivity when credentials are absent or unreachable.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Any, Iterator

import psycopg

from app.config import Settings
from app.errors import ServiceUnavailableError

logger = logging.getLogger(__name__)


class DatabaseBoundary:
    """Minimal, fail-closed database boundary ready for Gate 1b/1c repository wiring."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    @property
    def is_configured(self) -> bool:
        """Return True only when a non-placeholder runtime DATABASE_URL is configured."""
        return self._settings.is_database_configured()

    def pool_connection_kwargs(self) -> dict[str, Any]:
        """Return Supavisor-safe psycopg connection kwargs without exposing credentials."""
        return {
            "autocommit": False,
            "prepare_threshold": None,
            "connect_timeout": max(1, int(round(self._settings.db_connect_timeout_seconds))),
        }

    def require_configured(self) -> None:
        """Fail closed with ConfigurationError (503) if DATABASE_URL is missing."""
        self._settings.require_database_url()

    @contextmanager
    def connection(self) -> Iterator[psycopg.Connection[Any]]:
        """Open a short-lived, Supavisor-safe connection or fail closed if unconfigured."""
        dsn = self._settings.require_database_url().get_secret_value()
        kwargs = self.pool_connection_kwargs()
        conn: psycopg.Connection[Any] | None = None
        try:
            conn = psycopg.connect(dsn, **kwargs)
            yield conn
        except psycopg.Error as exc:
            logger.warning("Database connection failed (%s)", type(exc).__name__)
            raise ServiceUnavailableError(
                "Database service is currently unavailable.",
                service="database",
            ) from exc
        finally:
            if conn is not None:
                try:
                    conn.rollback()
                except Exception:
                    pass
                conn.close()

    def check_reachability(self) -> bool:
        """Perform an honest read-only reachability check; never fakes True."""
        if not self.is_configured:
            return False

        dsn = self._settings.require_database_url().get_secret_value()
        kwargs = self.pool_connection_kwargs()
        try:
            with psycopg.connect(dsn, **kwargs) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
                    row = cur.fetchone()
                conn.rollback()
                return bool(row and row[0] == 1)
        except Exception as exc:
            logger.warning("Database health probe unreachable (%s)", type(exc).__name__)
            return False

    def close(self) -> None:
        """Release any managed database resources on application shutdown."""
        return None
