"""Minimal parameterized SQL execution helpers for typed AquaLoop repositories.

Intentionally avoids generic CRUD base classes so every repository method
explicitly encodes AquaLoop's domain rules, role boundaries, and site isolation.
"""

from __future__ import annotations

from typing import Any, Mapping, Sequence

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from app.errors import DomainValidationError

QueryType = str | sql.SQL | sql.Composed


def fetch_one_dict(
    conn: psycopg.Connection[Any],
    query: QueryType,
    params: Sequence[Any] = (),
) -> dict[str, Any] | None:
    """Execute a parameterized query and return a single row as a dict, or None."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(query, params)
        row = cur.fetchone()
    return dict(row) if row is not None else None


def fetch_all_dicts(
    conn: psycopg.Connection[Any],
    query: QueryType,
    params: Sequence[Any] = (),
) -> list[dict[str, Any]]:
    """Execute a parameterized query and return all rows as dicts."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(query, params)
        rows = cur.fetchall()
    return [dict(row) for row in rows]


def execute_rowcount(
    conn: psycopg.Connection[Any],
    query: QueryType,
    params: Sequence[Any] = (),
) -> int:
    """Execute a parameterized DML statement and return affected row count."""
    with conn.cursor() as cur:
        cur.execute(query, params)
        return int(cur.rowcount)


def build_allowlisted_set_clause(
    updates: Mapping[str, Any],
    *,
    allowed_columns: frozenset[str],
    rejected_columns: Mapping[str, str] | None = None,
) -> tuple[sql.Composed, list[Any]]:
    """Construct a parameterized `col = %s, ...` SQL fragment strictly from an allowlist.

    Rejects unknown or explicitly forbidden fields (such as immutable `mode`,
    `kind`, or commissioning flags) with DomainValidationError (422).
    """
    if not updates:
        raise DomainValidationError("At least one updatable field must be provided.")

    assignments: list[sql.Composed] = []
    values: list[Any] = []
    for key, value in updates.items():
        if rejected_columns and key in rejected_columns:
            raise DomainValidationError(rejected_columns[key])
        if key not in allowed_columns:
            raise DomainValidationError(f"Field {key!r} is not updatable.")
        assignments.append(sql.SQL("{} = %s").format(sql.Identifier(key)))
        values.append(value)

    return sql.SQL(", ").join(assignments), values
