"""Opt-in live PostgreSQL security, RLS, pooler, invariant, and concurrency tests.

SAFETY GUARDS:
  - Skipped unconditionally unless AQUALOOP_RUN_LIVE_DB_TESTS=1 is set.
  - Mutating fixture tests additionally require AQUALOOP_ALLOW_LIVE_DB_MUTATIONS=1.
  - Single-session invariant and append-only tests use rollback-only transactions
    so zero rows are ever committed to append-only ledgers (device_events,
    readings, agent_actions) or undeletable final-manager rows.
  - Multi-session runtime (aqualoop_app) and concurrency tests use uniquely
    tagged synthetic fixtures (`[SYNTHETIC_J15_6:<run_id>]`) with exact recorded
    UUIDs and guaranteed try/finally cleanup in reverse FK order.
  - Never prints credentials, passwords, or connection URLs.
"""

from __future__ import annotations

import os
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

import psycopg
from psycopg import sql
from psycopg_pool import ConnectionPool
import pytest
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = REPO_ROOT / ".env"

RUN_LIVE_TESTS = os.getenv("AQUALOOP_RUN_LIVE_DB_TESTS") == "1"
ALLOW_LIVE_MUTATIONS = os.getenv("AQUALOOP_ALLOW_LIVE_DB_MUTATIONS") == "1"

EXPECTED_16_TABLES = frozenset(
    {
        "sites",
        "memberships",
        "tanks",
        "devices",
        "device_tanks",
        "pumps",
        "device_events",
        "readings",
        "supply_events",
        "suppliers",
        "agent_runs",
        "agent_actions",
        "procurements",
        "incidents",
        "commands",
        "recovery_runs",
    }
)

EXPECTED_13_INDEXES = frozenset(
    {
        "uq_readings_device_event_tank",
        "uq_procurements_one_active_draft",
        "uq_procurements_supersedes",
        "uq_procurements_idempotency",
        "idx_memberships_user_site",
        "idx_readings_site_tank_observed",
        "idx_device_events_device_boot_seq",
        "idx_commands_poll_queue",
        "idx_incidents_site_status_created",
        "idx_supply_events_site_expected",
        "idx_agent_runs_site_created",
        "idx_procurements_site_status_created",
        "idx_recovery_runs_pending",
    }
)

EXPECTED_8_DEFINER_FUNCTIONS = frozenset(
    {
        "fn_memberships_preserve_last_manager",
        "fn_tanks_safe_update",
        "fn_devices_mode_isolation",
        "fn_pumps_topology",
        "fn_tanks_commissioning_invalidation",
        "fn_device_tanks_commissioning_invalidation",
        "fn_devices_commissioning_invalidation",
        "fn_readings_integrity",
    }
)

EXPECTED_10_INVOKER_FUNCTIONS = frozenset(
    {
        "fn_set_updated_at",
        "fn_sites_immutable_mode",
        "fn_pumps_runtime_commissioning_guard",
        "fn_pumps_commissioning_invalidation",
        "fn_append_only_ledger_guard",
        "fn_agent_runs_state_transition",
        "fn_procurements_lifecycle",
        "fn_incidents_state_transition",
        "fn_commands_integrity",
        "fn_recovery_runs_integrity",
    }
)

EXPECTED_18_FUNCTIONS = EXPECTED_8_DEFINER_FUNCTIONS | EXPECTED_10_INVOKER_FUNCTIONS

pytestmark = pytest.mark.skipif(
    not RUN_LIVE_TESTS,
    reason="Opt-in live PostgreSQL tests disabled (set AQUALOOP_RUN_LIVE_DB_TESTS=1).",
)


def _get_migration_dsn() -> str:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    dsn = os.getenv("DATABASE_MIGRATION_URL", "").strip()
    if not dsn or "replace-migration-password" in dsn or "your-project-ref" in dsn:
        pytest.fail("DATABASE_MIGRATION_URL must be configured for live DB verification.")
    return dsn


def _get_runtime_dsn() -> str:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    dsn = os.getenv("DATABASE_URL", "").strip()
    if not dsn or "replace-runtime-password" in dsn or "your-project-ref" in dsn:
        pytest.fail("DATABASE_URL (aqualoop_app) must be configured for live DB verification.")
    return dsn


def _require_mutation_opt_in() -> None:
    if not ALLOW_LIVE_MUTATIONS:
        pytest.skip(
            "Mutating live DB tests require AQUALOOP_ALLOW_LIVE_DB_MUTATIONS=1."
        )


def _configure_bounded_timeouts(cur: psycopg.Cursor[Any]) -> None:
    """Apply bounded per-transaction lock and statement timeouts."""
    cur.execute("SET LOCAL lock_timeout = '8s'")
    cur.execute("SET LOCAL statement_timeout = '15s'")


@contextmanager
def _admin_rollback_conn() -> Iterator[psycopg.Connection[Any]]:
    """Open an admin connection that ALWAYS rolls back on exit."""
    with psycopg.connect(
        _get_migration_dsn(),
        autocommit=False,
        prepare_threshold=None,
        connect_timeout=15,
    ) as conn:
        try:
            yield conn
        finally:
            conn.rollback()


@contextmanager
def _runtime_conn() -> Iterator[psycopg.Connection[Any]]:
    """Open a restricted aqualoop_app Supavisor transaction-pooler connection."""
    with psycopg.connect(
        _get_runtime_dsn(),
        autocommit=False,
        prepare_threshold=None,
        connect_timeout=15,
    ) as conn:
        try:
            yield conn
        finally:
            conn.rollback()


def _seed_synthetic_auth_user(cur: psycopg.Cursor[Any], run_tag: str, label: str) -> uuid.UUID:
    user_id = uuid.uuid4()
    cur.execute(
        """
        INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
        VALUES (%s, 'authenticated', 'authenticated', %s, now(), now())
        """,
        (user_id, f"synthetic-{run_tag}-{label}-{user_id.hex[:8]}@example.invalid"),
    )
    return user_id


def _seed_two_site_rows(
    cur: psycopg.Cursor[Any],
    *,
    run_tag: str,
    membership_role: str = "resident",
) -> dict[str, Any]:
    """Insert uniquely tagged synthetic two-site fixture (Site A=real, Site B=simulation)."""
    user_a = _seed_synthetic_auth_user(cur, run_tag, "user_a")
    user_b = _seed_synthetic_auth_user(cur, run_tag, "user_b")

    cur.execute(
        "INSERT INTO public.sites (name, mode) VALUES (%s, 'real') RETURNING id",
        (f"[SYNTHETIC_J15_6:{run_tag}] Site A Real",),
    )
    site_a = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO public.sites (name, mode) VALUES (%s, 'simulation') RETURNING id",
        (f"[SYNTHETIC_J15_6:{run_tag}] Site B Sim",),
    )
    site_b = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO public.memberships (site_id, user_id, role) VALUES (%s, %s, %s) RETURNING id",
        (site_a, user_a, membership_role),
    )
    mem_a = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO public.memberships (site_id, user_id, role) VALUES (%s, %s, %s) RETURNING id",
        (site_b, user_b, membership_role),
    )
    mem_b = cur.fetchone()[0]

    # Site A tanks: fresh, grey, recovered
    cur.execute(
        "INSERT INTO public.tanks (site_id, name, kind, capacity_liters, is_calibrated) "
        "VALUES (%s, 'Fresh A', 'fresh', 500.00, true) RETURNING id",
        (site_a,),
    )
    tank_a_fresh = cur.fetchone()[0]
    cur.execute(
        "INSERT INTO public.tanks (site_id, name, kind, capacity_liters, is_calibrated) "
        "VALUES (%s, 'Grey A', 'grey', 200.00, true) RETURNING id",
        (site_a,),
    )
    tank_a_grey = cur.fetchone()[0]
    cur.execute(
        "INSERT INTO public.tanks (site_id, name, kind, capacity_liters, is_calibrated) "
        "VALUES (%s, 'Recovered A', 'recovered', 200.00, true) RETURNING id",
        (site_a,),
    )
    tank_a_recovered = cur.fetchone()[0]

    # Site B tank: fresh
    cur.execute(
        "INSERT INTO public.tanks (site_id, name, kind, capacity_liters, is_calibrated) "
        "VALUES (%s, 'Fresh B', 'fresh', 300.00, true) RETURNING id",
        (site_b,),
    )
    tank_b_fresh = cur.fetchone()[0]

    secret_hash = "a" * 64
    cur.execute(
        "INSERT INTO public.devices (site_id, name, device_kind, secret_hash) "
        "VALUES (%s, 'ESP32 A', 'esp32', %s) RETURNING id",
        (site_a, secret_hash),
    )
    dev_a = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO public.devices (site_id, name, device_kind, secret_hash) "
        "VALUES (%s, 'Virtual B', 'virtual', %s) RETURNING id",
        (site_b, secret_hash),
    )
    dev_b = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO public.device_tanks (site_id, device_id, tank_id, sensor_channel) "
        "VALUES (%s, %s, %s, 'ch_fresh_a')",
        (site_a, dev_a, tank_a_fresh),
    )

    cur.execute(
        "INSERT INTO public.pumps (site_id, device_id, name, pump_role, source_tank_id, destination_tank_id, max_runtime_seconds) "
        "VALUES (%s, %s, 'Recovery Pump A', 'recovery', %s, %s, 30) RETURNING id",
        (site_a, dev_a, tank_a_grey, tank_a_recovered),
    )
    pump_a_recovery = cur.fetchone()[0]

    cur.execute(
        "INSERT INTO public.pumps (site_id, device_id, name, pump_role, source_tank_id, max_runtime_seconds) "
        "VALUES (%s, %s, 'Bench Pump B', 'bench_test', %s, 30) RETURNING id",
        (site_b, dev_b, tank_b_fresh),
    )
    pump_b_bench = cur.fetchone()[0]

    return {
        "run_tag": run_tag,
        "user_a": user_a,
        "user_b": user_b,
        "site_a": site_a,
        "site_b": site_b,
        "mem_a": mem_a,
        "mem_b": mem_b,
        "tank_a_fresh": tank_a_fresh,
        "tank_a_grey": tank_a_grey,
        "tank_a_recovered": tank_a_recovered,
        "tank_b_fresh": tank_b_fresh,
        "dev_a": dev_a,
        "dev_b": dev_b,
        "pump_a_recovery": pump_a_recovery,
        "pump_b_bench": pump_b_bench,
    }


@contextmanager
def _committed_two_site_fixture() -> Iterator[dict[str, Any]]:
    """Create a committed synthetic two-site fixture (resident memberships only, zero append-only rows)
    and guarantee targeted cleanup in reverse FK order using exact recorded UUIDs.
    """
    run_tag = uuid.uuid4().hex[:10]
    fx: dict[str, Any] = {}
    with psycopg.connect(
        _get_migration_dsn(),
        autocommit=False,
        prepare_threshold=None,
        connect_timeout=15,
    ) as setup_conn:
        with setup_conn.cursor() as cur:
            _configure_bounded_timeouts(cur)
            fx = _seed_two_site_rows(cur, run_tag=run_tag, membership_role="resident")
        setup_conn.commit()

    site_ids = [fx["site_a"], fx["site_b"]]
    user_ids = [fx["user_a"], fx["user_b"]]

    try:
        yield fx
    finally:
        with psycopg.connect(
            _get_migration_dsn(),
            autocommit=False,
            prepare_threshold=None,
            connect_timeout=15,
        ) as cleanup_conn:
            with cleanup_conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                # Strict reverse FK order targeting ONLY this fixture's recorded site_ids/user_ids.
                # Append-only ledgers (device_events, readings, agent_actions) are never committed
                # by tests using this fixture; assert 0 rows before cleanup.
                for append_tbl in ("device_events", "readings", "agent_actions"):
                    cur.execute(
                        sql.SQL("SELECT COUNT(*) FROM public.{} WHERE site_id = ANY(%s)").format(
                            sql.Identifier(append_tbl)
                        ),
                        (site_ids,),
                    )
                    assert cur.fetchone()[0] == 0, f"Unexpected committed rows in append-only {append_tbl}"

                for tbl in (
                    "recovery_runs",
                    "commands",
                    "incidents",
                    "procurements",
                    "agent_runs",
                    "suppliers",
                    "supply_events",
                    "pumps",
                    "device_tanks",
                    "devices",
                    "tanks",
                    "memberships",
                ):
                    cur.execute(
                        sql.SQL("DELETE FROM public.{} WHERE site_id = ANY(%s)").format(
                            sql.Identifier(tbl)
                        ),
                        (site_ids,),
                    )
                cur.execute("DELETE FROM public.sites WHERE id = ANY(%s)", (site_ids,))
                cur.execute("DELETE FROM auth.users WHERE id = ANY(%s)", (user_ids,))
            cleanup_conn.commit()


# ============================================================================
# 1. Structure, Permissions, Triggers, Functions, Policies & Role Attributes
# ============================================================================


def test_live_structure_indexes_functions_triggers_grants_and_rls_catalog() -> None:
    with _admin_rollback_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            _configure_bounded_timeouts(cur)

            # 16 application tables
            cur.execute("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public'")
            public_tables = {r[0] for r in cur.fetchall()}
            assert EXPECTED_16_TABLES.issubset(public_tables)
            assert len(EXPECTED_16_TABLES.intersection(public_tables)) == 16

            # 13 contract indexes (4 partial unique + 9 query)
            cur.execute(
                "SELECT indexname FROM pg_catalog.pg_indexes WHERE schemaname = 'public'"
            )
            present_indexes = {r[0] for r in cur.fetchall()}
            assert EXPECTED_13_INDEXES.issubset(present_indexes)

            # 18 trigger functions: exact 8 SECURITY DEFINER + 10 SECURITY INVOKER + safe search_path
            cur.execute(
                """
                SELECT p.proname, p.prosecdef, p.proconfig
                FROM pg_catalog.pg_proc p
                JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND p.proname = ANY(%s)
                """,
                (sorted(EXPECTED_18_FUNCTIONS),),
            )
            fn_rows = {name: (secdef, cfg or []) for name, secdef, cfg in cur.fetchall()}
            assert set(fn_rows.keys()) == EXPECTED_18_FUNCTIONS
            for name in EXPECTED_8_DEFINER_FUNCTIONS:
                secdef, cfg = fn_rows[name]
                assert secdef is True, f"{name} must be SECURITY DEFINER"
                assert any("search_path=public, pg_temp" in c for c in cfg), f"Unsafe search_path on {name}: {cfg}"
            for name in EXPECTED_10_INVOKER_FUNCTIONS:
                secdef, cfg = fn_rows[name]
                assert secdef is False, f"{name} must be SECURITY INVOKER"
                assert any("search_path=" in c for c in cfg), f"Missing search_path on {name}: {cfg}"

            # Trigger functions must have EXECUTE revoked from public, anon, authenticated, aqualoop_app
            cur.execute(
                """
                SELECT f, r
                FROM unnest(%s::text[]) AS f
                CROSS JOIN unnest(ARRAY['public', 'anon', 'authenticated', 'aqualoop_app']) AS r
                WHERE has_function_privilege(r, format('public.%%I()', f), 'EXECUTE')
                """,
                (sorted(EXPECTED_18_FUNCTIONS),),
            )
            leaked_fn_privs = cur.fetchall()
            assert leaked_fn_privs == [], f"Unexpected function EXECUTE privileges: {leaked_fn_privs}"

            # Expected enabled user triggers exist (>= 23)
            cur.execute(
                """
                SELECT t.tgname, c.relname
                FROM pg_catalog.pg_trigger t
                JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND NOT t.tgisinternal AND t.tgenabled = 'O'
                """
            )
            triggers = cur.fetchall()
            assert len(triggers) >= 23

            # ENABLE + FORCE RLS on all 16 tables
            cur.execute(
                """
                SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
                FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND c.relname = ANY(%s)
                """,
                (sorted(EXPECTED_16_TABLES),),
            )
            rls_rows = cur.fetchall()
            assert len(rls_rows) == 16
            assert all(enabled and forced for _name, enabled, forced in rls_rows)

            # RLS policies target aqualoop_app exclusively (zero policies for anon/authenticated/PUBLIC)
            cur.execute(
                """
                SELECT tablename, policyname, roles
                FROM pg_catalog.pg_policies
                WHERE schemaname = 'public' AND tablename = ANY(%s)
                """,
                (sorted(EXPECTED_16_TABLES),),
            )
            policies = cur.fetchall()
            assert len(policies) >= 22
            for _tbl, pname, roles in policies:
                assert roles == ["aqualoop_app"], f"Policy {pname} targets unexpected roles: {roles}"

            # aqualoop_app role attributes, memberships, schema privs, and exact table privilege matrix
            cur.execute(
                """
                SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
                       rolinherit, rolreplication, rolbypassrls
                FROM pg_catalog.pg_roles
                WHERE rolname = 'aqualoop_app'
                """
            )
            assert cur.fetchone() == (True, False, False, False, False, False, False)

            cur.execute(
                """
                SELECT COUNT(*)
                FROM pg_catalog.pg_auth_members am
                JOIN pg_catalog.pg_roles m ON m.oid = am.member
                WHERE m.rolname = 'aqualoop_app'
                """
            )
            assert cur.fetchone()[0] == 0

            cur.execute("SELECT has_schema_privilege('aqualoop_app', 'public', 'USAGE')")
            assert cur.fetchone()[0] is True
            cur.execute("SELECT has_schema_privilege('aqualoop_app', 'public', 'CREATE')")
            assert cur.fetchone()[0] is False
            cur.execute("SELECT has_schema_privilege('aqualoop_app', 'auth', 'USAGE')")
            assert cur.fetchone()[0] is False

            expected_privs: dict[str, tuple[bool, bool, bool, bool]] = {
                # (SELECT, INSERT, UPDATE, DELETE)
                "sites": (True, False, True, False),
                "memberships": (True, True, True, True),
                "device_tanks": (True, True, False, True),
                "device_events": (True, True, False, False),
                "readings": (True, True, False, False),
                "agent_actions": (True, True, False, False),
            }
            for tbl in (
                "tanks",
                "devices",
                "pumps",
                "supply_events",
                "suppliers",
                "agent_runs",
                "procurements",
                "incidents",
                "commands",
                "recovery_runs",
            ):
                expected_privs[tbl] = (True, True, True, False)

            for tbl, expected in expected_privs.items():
                cur.execute(
                    """
                    SELECT
                        has_table_privilege('aqualoop_app', %s, 'SELECT'),
                        has_table_privilege('aqualoop_app', %s, 'INSERT'),
                        has_table_privilege('aqualoop_app', %s, 'UPDATE'),
                        has_table_privilege('aqualoop_app', %s, 'DELETE')
                    """,
                    (f"public.{tbl}",) * 4,
                )
                assert cur.fetchone() == expected, f"Privilege matrix mismatch on public.{tbl}"


def test_live_anon_and_authenticated_denied_direct_access() -> None:
    with _admin_rollback_conn() as conn:
        with conn.cursor() as cur:
            _configure_bounded_timeouts(cur)
            for role_name in ("anon", "authenticated"):
                for tbl in sorted(EXPECTED_16_TABLES):
                    # Verify catalog reports zero privileges
                    cur.execute(
                        """
                        SELECT
                            has_table_privilege(%s, %s, 'SELECT'),
                            has_table_privilege(%s, %s, 'INSERT'),
                            has_table_privilege(%s, %s, 'UPDATE'),
                            has_table_privilege(%s, %s, 'DELETE'),
                            has_table_privilege(%s, %s, 'TRUNCATE')
                        """,
                        (
                            role_name, f"public.{tbl}",
                            role_name, f"public.{tbl}",
                            role_name, f"public.{tbl}",
                            role_name, f"public.{tbl}",
                            role_name, f"public.{tbl}",
                        ),
                    )
                    assert cur.fetchone() == (False, False, False, False, False)

                    # Verify actual SQL execution is denied under SET LOCAL ROLE
                    cur.execute("SAVEPOINT sp_role")
                    cur.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(role_name)))
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        cur.execute(sql.SQL("SELECT 1 FROM public.{} LIMIT 1").format(sql.Identifier(tbl)))
                    cur.execute("ROLLBACK TO SAVEPOINT sp_role")
                    cur.execute("RELEASE SAVEPOINT sp_role")


# ============================================================================
# 2. Live Two-Site Tenant Isolation & Runtime Authorization (real DATABASE_URL)
# ============================================================================


def test_live_two_site_tenant_isolation_and_runtime_authorization() -> None:
    _require_mutation_opt_in()
    with _committed_two_site_fixture() as fx:
        with _runtime_conn() as conn:
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT current_user")
                assert cur.fetchone()[0] == "aqualoop_app"

                # 1. Missing and empty application context deny access to all tenant rows
                for tbl in ("sites", "memberships", "tanks", "devices", "device_tanks", "pumps"):
                    cur.execute(sql.SQL("SELECT COUNT(*) FROM public.{}").format(sql.Identifier(tbl)))
                    assert cur.fetchone()[0] == 0, f"Row leaked with missing context on {tbl}"

                cur.execute("SELECT set_config('app.current_site_id', '', true)")
                cur.execute("SELECT COUNT(*) FROM public.tanks")
                assert cur.fetchone()[0] == 0
            conn.rollback()

            # 2. Membership-first discovery (user_a only, no site_id): sees only Site A, cannot mutate memberships
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_user_id', %s, true)", (str(fx["user_a"]),))
                cur.execute("SELECT id FROM public.sites")
                assert [r[0] for r in cur.fetchall()] == [fx["site_a"]]
                cur.execute("SELECT site_id, user_id FROM public.memberships")
                assert cur.fetchall() == [(fx["site_a"], fx["user_a"])]
                # Operational tables stay completely hidden without app.current_site_id
                cur.execute("SELECT COUNT(*) FROM public.tanks")
                assert cur.fetchone()[0] == 0
                # Unauthorized membership insert without site_id rejected
                cur.execute("SAVEPOINT sp_unauth_mem")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute(
                        "INSERT INTO public.memberships (site_id, user_id, role) VALUES (%s, %s, 'resident')",
                        (fx["site_a"], fx["user_b"]),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_unauth_mem")
                # Runtime role cannot INSERT or DELETE sites
                cur.execute("SAVEPOINT sp_site_ins")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute("INSERT INTO public.sites (name, mode) VALUES ('Unauthorized', 'real')")
                cur.execute("ROLLBACK TO SAVEPOINT sp_site_ins")
            conn.rollback()

            # 3. Device pre-auth lookup (dev_a only, no site_id): sees only dev_a; UPDATE affects 0 rows
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_device_id', %s, true)", (str(fx["dev_a"]),))
                cur.execute("SELECT id FROM public.devices")
                assert [r[0] for r in cur.fetchall()] == [fx["dev_a"]]
                cur.execute(
                    "UPDATE public.devices SET firmware_version = '0.1.9' WHERE id = %s",
                    (fx["dev_a"],),
                )
                assert cur.rowcount == 0
                cur.execute("SELECT COUNT(*) FROM public.tanks")
                assert cur.fetchone()[0] == 0
            conn.rollback()

            # 4. Site A isolation: reads ONLY Site A, cannot read/insert/update/move Site B
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                cur.execute("SELECT DISTINCT site_id FROM public.tanks")
                assert [r[0] for r in cur.fetchall()] == [fx["site_a"]]
                cur.execute("SELECT id FROM public.devices")
                assert [r[0] for r in cur.fetchall()] == [fx["dev_a"]]
                cur.execute("SELECT id FROM public.pumps")
                assert [r[0] for r in cur.fetchall()] == [fx["pump_a_recovery"]]

                # Cross-tenant UPDATE against Site B row affects 0 rows
                cur.execute("UPDATE public.tanks SET name = 'Tamper B' WHERE id = %s", (fx["tank_b_fresh"],))
                assert cur.rowcount == 0
                cur.execute("DELETE FROM public.memberships WHERE id = %s", (fx["mem_b"],))
                assert cur.rowcount == 0

                # Cross-tenant INSERT into Site B rejected by RLS WITH CHECK
                cur.execute("SAVEPOINT sp_cross_ins")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute(
                        "INSERT INTO public.tanks (site_id, name, kind, capacity_liters) "
                        "VALUES (%s, 'Cross B', 'fresh', 50.00)",
                        (fx["site_b"],),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_cross_ins")

                # Moving a Site A row to Site B rejected by RLS WITH CHECK
                cur.execute(
                    "INSERT INTO public.supply_events (site_id, expected_at, expected_liters, status) "
                    "VALUES (%s, now() + interval '2 hours', 100.00, 'scheduled') RETURNING id",
                    (fx["site_a"],),
                )
                se_id = cur.fetchone()[0]
                cur.execute("SAVEPOINT sp_move_site")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute(
                        "UPDATE public.supply_events SET site_id = %s WHERE id = %s",
                        (fx["site_b"], se_id),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_move_site")
            conn.rollback()

            # 5. Bidirectional check — Site B isolation: reads ONLY Site B, cannot read/touch Site A
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_b"]),))
                cur.execute("SELECT id FROM public.tanks")
                assert [r[0] for r in cur.fetchall()] == [fx["tank_b_fresh"]]
                cur.execute("SELECT id FROM public.devices")
                assert [r[0] for r in cur.fetchall()] == [fx["dev_b"]]
                cur.execute("SELECT id FROM public.pumps")
                assert [r[0] for r in cur.fetchall()] == [fx["pump_b_bench"]]
                cur.execute("UPDATE public.tanks SET name = 'Tamper A' WHERE id = %s", (fx["tank_a_fresh"],))
                assert cur.rowcount == 0
                cur.execute("SAVEPOINT sp_b_into_a")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute(
                        "INSERT INTO public.memberships (site_id, user_id, role) VALUES (%s, %s, 'manager')",
                        (fx["site_a"], fx["user_b"]),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_b_into_a")
            conn.rollback()

            # 6. Runtime commissioning protection & append-only UPDATE/DELETE denial on aqualoop_app
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))

                # aqualoop_app cannot arm autonomous_allowed or write commissioning fields
                cur.execute("SAVEPOINT sp_rt_arm")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute(
                        """
                        UPDATE public.pumps
                        SET safety_sensors_verified = true,
                            autonomous_allowed = true,
                            commissioned_at = now(),
                            commissioned_by = %s,
                            commissioning_evidence = '{"witness":"forged_runtime"}'::jsonb
                        WHERE id = %s
                        """,
                        (fx["user_a"], fx["pump_a_recovery"]),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_rt_arm")

                # aqualoop_app CAN insert a valid reading (rolled back, never committed), and
                # is DENIED UPDATE/DELETE on all 3 append-only tables by privilege matrix
                cur.execute(
                    """
                    INSERT INTO public.readings (site_id, tank_id, device_id, event_id, liters, source, observed_at)
                    VALUES (%s, %s, %s, 'evt-j15-6-rb-1', 120.00, 'sensor', now())
                    """,
                    (fx["site_a"], fx["tank_a_fresh"], fx["dev_a"]),
                )
                for append_tbl in ("device_events", "readings", "agent_actions"):
                    cur.execute("SAVEPOINT sp_ao_upd")
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        cur.execute(
                            sql.SQL("UPDATE public.{} SET site_id = site_id WHERE false").format(
                                sql.Identifier(append_tbl)
                            )
                        )
                    cur.execute("ROLLBACK TO SAVEPOINT sp_ao_upd")
                    cur.execute("SAVEPOINT sp_ao_del")
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        cur.execute(
                            sql.SQL("DELETE FROM public.{} WHERE false").format(
                                sql.Identifier(append_tbl)
                            )
                        )
                    cur.execute("ROLLBACK TO SAVEPOINT sp_ao_del")
            conn.rollback()


# ============================================================================
# 3. Safety Invariants (Rollback-Isolated Live Verification — Zero Leftovers)
# ============================================================================


def test_live_safety_invariants_rollback_isolated() -> None:
    _require_mutation_opt_in()
    run_tag = uuid.uuid4().hex[:10]
    now_utc = datetime.now(timezone.utc)
    payload_hash = "b" * 64

    with _admin_rollback_conn() as conn:
        with conn.cursor() as cur:
            _configure_bounded_timeouts(cur)
            fx = _seed_two_site_rows(cur, run_tag=run_tag, membership_role="manager")
            mgr_a2 = _seed_synthetic_auth_user(cur, run_tag, "mgr_a2")
            cur.execute(
                "INSERT INTO public.memberships (site_id, user_id, role) VALUES (%s, %s, 'manager') RETURNING id",
                (fx["site_a"], mgr_a2),
            )
            mem_a2 = cur.fetchone()[0]

            # A. Cross-tenant composite FK rejected even under admin role
            cur.execute("SAVEPOINT sp_fk")
            with pytest.raises(psycopg.errors.ForeignKeyViolation):
                cur.execute(
                    "INSERT INTO public.device_tanks (site_id, device_id, tank_id) VALUES (%s, %s, %s)",
                    (fx["site_a"], fx["dev_a"], fx["tank_b_fresh"]),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_fk")

            # B. Last-manager protection: delete 1 of 2 succeeds, delete/demote/move final fails
            cur.execute("DELETE FROM public.memberships WHERE id = %s", (mem_a2,))
            for bad_sql, params in (
                ("DELETE FROM public.memberships WHERE id = %s", (fx["mem_a"],)),
                ("UPDATE public.memberships SET role = 'resident' WHERE id = %s", (fx["mem_a"],)),
                ("UPDATE public.memberships SET site_id = %s WHERE id = %s", (fx["site_b"], fx["mem_a"])),
            ):
                cur.execute("SAVEPOINT sp_lm")
                with pytest.raises(psycopg.errors.RestrictViolation):
                    cur.execute(bad_sql, params)
                cur.execute("ROLLBACK TO SAVEPOINT sp_lm")

            # C. Real vs simulation isolation & immutability
            cur.execute("SAVEPOINT sp_mode_imm")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute("UPDATE public.sites SET mode = 'simulation' WHERE id = %s", (fx["site_a"],))
            cur.execute("ROLLBACK TO SAVEPOINT sp_mode_imm")

            cur.execute("SAVEPOINT sp_virt_on_real")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO public.devices (site_id, name, device_kind, secret_hash) "
                    "VALUES (%s, 'Bad Virtual', 'virtual', %s)",
                    (fx["site_a"], "c" * 64),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_virt_on_real")

            cur.execute("SAVEPOINT sp_esp_on_sim")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO public.devices (site_id, name, device_kind, secret_hash) "
                    "VALUES (%s, 'Bad ESP32', 'esp32', %s)",
                    (fx["site_b"], "d" * 64),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_esp_on_sim")

            cur.execute("SAVEPOINT sp_sim_read_real")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO public.readings (site_id, tank_id, liters, source, observed_at) "
                    "VALUES (%s, %s, 10.00, 'simulated', %s)",
                    (fx["site_a"], fx["tank_a_fresh"], now_utc),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_sim_read_real")

            cur.execute("SAVEPOINT sp_sens_read_sim")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO public.readings (site_id, tank_id, device_id, event_id, liters, source, observed_at) "
                    "VALUES (%s, %s, %s, 'evt-bad-sim', 10.00, 'sensor', %s)",
                    (fx["site_b"], fx["tank_b_fresh"], fx["dev_b"], now_utc),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_sens_read_sim")

            # D. Device-to-tank assignment & tank capacity preservation & append-only UPDATE guard
            cur.execute("SAVEPOINT sp_unassigned")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO public.readings (site_id, tank_id, device_id, event_id, liters, source, observed_at) "
                    "VALUES (%s, %s, %s, 'evt-unassigned', 20.00, 'sensor', %s)",
                    (fx["site_a"], fx["tank_a_grey"], fx["dev_a"], now_utc),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_unassigned")

            cur.execute("SAVEPOINT sp_over_cap")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO public.readings (site_id, tank_id, entered_by, liters, source, observed_at) "
                    "VALUES (%s, %s, %s, 500.01, 'manual', %s)",
                    (fx["site_a"], fx["tank_a_fresh"], fx["user_a"], now_utc),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_over_cap")

            cur.execute(
                "INSERT INTO public.readings (site_id, tank_id, entered_by, liters, source, observed_at) "
                "VALUES (%s, %s, %s, 250.00, 'manual', %s) RETURNING id",
                (fx["site_a"], fx["tank_a_fresh"], fx["user_a"], now_utc),
            )
            reading_id = cur.fetchone()[0]

            cur.execute("SAVEPOINT sp_lower_cap")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "UPDATE public.tanks SET capacity_liters = 200.00 WHERE id = %s",
                    (fx["tank_a_fresh"],),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_lower_cap")

            cur.execute("SAVEPOINT sp_ao_admin_upd")
            with pytest.raises(psycopg.errors.RestrictViolation):
                cur.execute("UPDATE public.readings SET liters = 100.00 WHERE id = %s", (reading_id,))
            cur.execute("ROLLBACK TO SAVEPOINT sp_ao_admin_upd")

            # E. Pump topology & potable isolation
            for bad_src, bad_dst, role in (
                (fx["tank_a_grey"], fx["tank_a_fresh"], "transfer"),
                (fx["tank_a_recovered"], fx["tank_a_fresh"], "transfer"),
                (fx["tank_a_fresh"], fx["tank_a_recovered"], "recovery"),
            ):
                cur.execute("SAVEPOINT sp_topo")
                with pytest.raises(psycopg.errors.CheckViolation):
                    cur.execute(
                        "INSERT INTO public.pumps (site_id, device_id, name, pump_role, source_tank_id, destination_tank_id) "
                        "VALUES (%s, %s, 'Illegal Pump', %s, %s, %s)",
                        (fx["site_a"], fx["dev_a"], role, bad_src, bad_dst),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_topo")

            # F. Commissioning invalidation across all 4 triggers (pumps, tanks, device_tanks, devices)
            def _commission() -> None:
                cur.execute(
                    """
                    UPDATE public.pumps
                    SET safety_sensors_verified = true,
                        autonomous_allowed = true,
                        commissioned_at = now(),
                        commissioned_by = %s,
                        commissioning_evidence = '{"witness":"j15_6"}'::jsonb
                    WHERE id = %s
                    """,
                    (fx["user_a"], fx["pump_a_recovery"]),
                )

            def _assert_disarmed() -> None:
                cur.execute(
                    "SELECT autonomous_allowed, safety_sensors_verified, commissioned_at "
                    "FROM public.pumps WHERE id = %s",
                    (fx["pump_a_recovery"],),
                )
                assert cur.fetchone() == (False, False, None)

            # 1) pumps.max_runtime_seconds change (and RETURNING reflects disarmed state)
            _commission()
            cur.execute(
                "UPDATE public.pumps SET max_runtime_seconds = 25 WHERE id = %s "
                "RETURNING autonomous_allowed, safety_sensors_verified, commissioned_at",
                (fx["pump_a_recovery"],),
            )
            assert cur.fetchone() == (False, False, None)
            # 2) tanks.is_calibrated change
            _commission()
            cur.execute("UPDATE public.tanks SET is_calibrated = false WHERE id = %s", (fx["tank_a_grey"],))
            _assert_disarmed()
            # 3) device_tanks insert/delete
            _commission()
            cur.execute(
                "INSERT INTO public.device_tanks (site_id, device_id, tank_id, sensor_channel) "
                "VALUES (%s, %s, %s, 'ch_grey')",
                (fx["site_a"], fx["dev_a"], fx["tank_a_grey"]),
            )
            _assert_disarmed()
            # 4) devices.status = 'revoked'
            _commission()
            cur.execute("UPDATE public.devices SET status = 'revoked' WHERE id = %s", (fx["dev_a"],))
            _assert_disarmed()

            # G. Invalid START commands (SQL 3VL NULL, > max_runtime, forged future stop_barrier_seq) & late ACK
            for bad_action, bad_dur, bad_seq in (
                ("start", None, 0),
                ("start", 0, 0),
                ("start", 26, 0),  # exceeds pump max_runtime_seconds (25)
                ("stop", 10, 0),
                ("start", 10, 99),  # forged future stop_barrier_seq > 0
            ):
                cur.execute("SAVEPOINT sp_bad_cmd")
                with pytest.raises(psycopg.errors.CheckViolation):
                    cur.execute(
                        """
                        INSERT INTO public.commands
                            (site_id, pump_id, action, duration_seconds, expires_at,
                             stop_barrier_seq, idempotency_key, request_payload_hash, issued_by)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            fx["site_a"],
                            fx["pump_a_recovery"],
                            bad_action,
                            bad_dur,
                            now_utc + timedelta(seconds=60),
                            bad_seq,
                            f"bad-{uuid.uuid4().hex[:8]}",
                            payload_hash,
                            fx["user_a"],
                        ),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_bad_cmd")

            # STOP barrier regression blocked
            cur.execute("UPDATE public.pumps SET stop_barrier_seq = 2 WHERE id = %s", (fx["pump_a_recovery"],))
            cur.execute("SAVEPOINT sp_bar_reg")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute("UPDATE public.pumps SET stop_barrier_seq = 1 WHERE id = %s", (fx["pump_a_recovery"],))
            cur.execute("ROLLBACK TO SAVEPOINT sp_bar_reg")

            # H. Recovery runs volume bounds, premature verification rejection, and terminal lock
            cur.execute(
                """
                INSERT INTO public.commands
                    (site_id, pump_id, action, duration_seconds, expires_at,
                     stop_barrier_seq, idempotency_key, request_payload_hash, issued_by)
                VALUES (%s, %s, 'start', 10, %s, 2, 'cmd-rec-1', %s, %s)
                RETURNING id
                """,
                (fx["site_a"], fx["pump_a_recovery"], now_utc + timedelta(seconds=60), payload_hash, fx["user_a"]),
            )
            rec_cmd_id = cur.fetchone()[0]
            cur.execute(
                """
                INSERT INTO public.recovery_runs
                    (site_id, command_id, source_tank_id, destination_tank_id,
                     source_before_liters, destination_before_liters)
                VALUES (%s, %s, %s, %s, 80.00, 20.00)
                RETURNING id
                """,
                (fx["site_a"], rec_cmd_id, fx["tank_a_grey"], fx["tank_a_recovered"]),
            )
            rec_run_id = cur.fetchone()[0]

            # Premature verification (verified_at < verify_after_utc) rejected
            cur.execute("SAVEPOINT sp_premature")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    """
                    UPDATE public.recovery_runs
                    SET physical_completed_at = %s,
                        verify_after_utc = %s,
                        verified_at = %s,
                        status = 'verified',
                        verified_liters = 10.00
                    WHERE id = %s
                    """,
                    (
                        now_utc,
                        now_utc + timedelta(seconds=15),
                        now_utc + timedelta(seconds=5),
                        rec_run_id,
                    ),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_premature")

            # Volume exceeding destination tank capacity (200 L) rejected
            cur.execute("SAVEPOINT sp_rec_vol")
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    """
                    UPDATE public.recovery_runs
                    SET physical_completed_at = %s,
                        verify_after_utc = %s,
                        verified_at = %s,
                        status = 'verified',
                        verified_liters = 250.00
                    WHERE id = %s
                    """,
                    (
                        now_utc,
                        now_utc + timedelta(seconds=15),
                        now_utc + timedelta(seconds=20),
                        rec_run_id,
                    ),
                )
            cur.execute("ROLLBACK TO SAVEPOINT sp_rec_vol")

            # I. Non-finite NUMERIC values ('NaN', 'Infinity', '-Infinity') rejected
            # 'NaN' is rejected by our < 'Infinity'::numeric CHECK; 'Infinity'/-'Infinity'
            # are rejected by PostgreSQL typmod NumericValueOutOfRange (both fail closed).
            for bad_num, expected_exc in (
                ("'NaN'::numeric", psycopg.errors.CheckViolation),
                ("'Infinity'::numeric", psycopg.errors.NumericValueOutOfRange),
                ("'-Infinity'::numeric", psycopg.errors.NumericValueOutOfRange),
            ):
                cur.execute("SAVEPOINT sp_nonfinite")
                with pytest.raises(expected_exc):
                    cur.execute(
                        f"INSERT INTO public.tanks (site_id, name, kind, capacity_liters) "
                        f"VALUES (%s, 'Bad Num', 'fresh', {bad_num})",
                        (fx["site_a"],),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_nonfinite")


# ============================================================================
# 4. Transaction Pooler Isolation & Context Cleanup (real DATABASE_URL pool)
# ============================================================================


def test_live_supavisor_transaction_pooler_isolation_and_failed_tx_recovery() -> None:
    _require_mutation_opt_in()
    with _committed_two_site_fixture() as fx:
        # Force min_size=1, max_size=1 so ALL requests reuse the exact same physical connection
        pool = ConnectionPool(
            conninfo=_get_runtime_dsn(),
            min_size=1,
            max_size=1,
            kwargs={
                "autocommit": False,
                "prepare_threshold": None,
                "connect_timeout": 15,
            },
            open=True,
        )
        try:
            # Request 1: Site A context + COMMIT
            with pool.connection() as conn:
                with conn.cursor() as cur:
                    _configure_bounded_timeouts(cur)
                    cur.execute("SELECT current_user")
                    assert cur.fetchone()[0] == "aqualoop_app"
                    cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                    cur.execute("SELECT COUNT(*) FROM public.tanks")
                    assert cur.fetchone()[0] == 3  # fresh, grey, recovered
                conn.commit()

            # Request 2 (same connection, NO SET LOCAL): context must be cleared after COMMIT
            with pool.connection() as conn:
                with conn.cursor() as cur:
                    _configure_bounded_timeouts(cur)
                    cur.execute("SELECT nullif(current_setting('app.current_site_id', true), '')")
                    assert cur.fetchone()[0] is None
                    cur.execute("SELECT COUNT(*) FROM public.tanks")
                    assert cur.fetchone()[0] == 0
                conn.commit()

            # Request 3: Site B context + ROLLBACK
            with pool.connection() as conn:
                with conn.cursor() as cur:
                    _configure_bounded_timeouts(cur)
                    cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_b"]),))
                    cur.execute("SELECT id FROM public.tanks")
                    assert [r[0] for r in cur.fetchall()] == [fx["tank_b_fresh"]]
                conn.rollback()

            # Request 4: Failed transaction with Site A context -> rollback -> clean recovery on Request 5
            with pool.connection() as conn:
                with conn.cursor() as cur:
                    _configure_bounded_timeouts(cur)
                    cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        cur.execute(
                            "INSERT INTO public.tanks (site_id, name, kind, capacity_liters) "
                            "VALUES (%s, 'Fail Cross', 'fresh', 10.00)",
                            (fx["site_b"],),
                        )
                conn.rollback()

            # Request 5 + repeated parameterized calls verifying prepare_threshold=None stability
            with pool.connection() as conn:
                with conn.cursor() as cur:
                    _configure_bounded_timeouts(cur)
                    cur.execute("SELECT nullif(current_setting('app.current_site_id', true), '')")
                    assert cur.fetchone()[0] is None
                    cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                    for _ in range(12):
                        cur.execute("SELECT COUNT(*) FROM public.tanks WHERE kind = %s", ("fresh",))
                        assert cur.fetchone()[0] == 1
                conn.rollback()
        finally:
            pool.close()


# ============================================================================
# 5. Bounded Multi-Session Concurrency Verification (Guaranteed Cleanup)
# ============================================================================


def test_live_concurrency_stop_vs_start_and_late_ack_rejection() -> None:
    """Two live aqualoop_app sessions race on STOP vs START on the same pump."""
    _require_mutation_opt_in()
    payload_hash = "e" * 64
    now_utc = datetime.now(timezone.utc)

    with _committed_two_site_fixture() as fx:
        pump_locked = threading.Event()
        start_attempt_started = threading.Event()
        results: dict[str, Any] = {}

        def session_stop() -> None:
            try:
                with _runtime_conn() as conn:
                    with conn.cursor() as cur:
                        _configure_bounded_timeouts(cur)
                        cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                        # Lock pump row FOR UPDATE per docs/DATABASE_SCHEMA.md §5.2 #2
                        cur.execute(
                            "SELECT stop_barrier_seq FROM public.pumps WHERE id = %s FOR UPDATE",
                            (fx["pump_a_recovery"],),
                        )
                        old_seq = cur.fetchone()[0]
                        assert old_seq == 0
                        pump_locked.set()
                        # Wait briefly so Session 2 reaches fn_commands_integrity's FOR SHARE lock
                        start_attempt_started.wait(timeout=5.0)
                        time.sleep(0.4)

                        new_seq = old_seq + 1
                        cur.execute(
                            "UPDATE public.pumps SET stop_barrier_seq = %s WHERE id = %s",
                            (new_seq, fx["pump_a_recovery"]),
                        )
                        cur.execute(
                            """
                            INSERT INTO public.commands
                                (site_id, pump_id, action, duration_seconds, expires_at,
                                 stop_barrier_seq, idempotency_key, request_payload_hash, issued_by)
                            VALUES (%s, %s, 'stop', NULL, %s, %s, 'conc-stop-1', %s, %s)
                            """,
                            (
                                fx["site_a"],
                                fx["pump_a_recovery"],
                                now_utc + timedelta(seconds=60),
                                new_seq,
                                payload_hash,
                                fx["user_a"],
                            ),
                        )
                    conn.commit()
                results["stop"] = "committed"
            except Exception as exc:
                results["stop"] = f"error:{type(exc).__name__}:{exc}"

        def session_stale_start() -> None:
            try:
                assert pump_locked.wait(timeout=8.0), "Timed out waiting for STOP lock"
                with _runtime_conn() as conn:
                    with conn.cursor() as cur:
                        _configure_bounded_timeouts(cur)
                        cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                        start_attempt_started.set()
                        # Attempts START with pre-STOP barrier (0); blocks on FOR SHARE until STOP commits
                        cur.execute(
                            """
                            INSERT INTO public.commands
                                (site_id, pump_id, action, duration_seconds, expires_at,
                                 stop_barrier_seq, idempotency_key, request_payload_hash, issued_by)
                            VALUES (%s, %s, 'start', 10, %s, 0, 'conc-start-stale', %s, %s)
                            """,
                            (
                                fx["site_a"],
                                fx["pump_a_recovery"],
                                now_utc + timedelta(seconds=60),
                                payload_hash,
                                fx["user_a"],
                            ),
                        )
                    conn.commit()
                results["start"] = "unexpected_commit"
            except psycopg.errors.CheckViolation as exc:
                results["start"] = f"rejected:{exc.diag.message_primary}"
            except Exception as exc:
                results["start"] = f"error:{type(exc).__name__}:{exc}"

        t1 = threading.Thread(target=session_stop)
        t2 = threading.Thread(target=session_stale_start)
        t1.start()
        t2.start()
        t1.join(timeout=20.0)
        t2.join(timeout=20.0)
        assert not t1.is_alive() and not t2.is_alive()

        assert results.get("stop") == "committed", f"STOP failed: {results}"
        assert str(results.get("start", "")).startswith("rejected:STOP_BARRIER_SEQ_MISMATCH"), (
            f"Stale START was not rejected by STOP barrier: {results}"
        )

        # Verify committed state and test STOP cancellation blocking a concurrent late ACK
        with _runtime_conn() as conn:
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                cur.execute(
                    "INSERT INTO public.commands "
                    "(site_id, pump_id, action, duration_seconds, expires_at, status, "
                    " stop_barrier_seq, idempotency_key, request_payload_hash, issued_by, "
                    " dispatch_attempts, last_dispatched_at) "
                    "VALUES (%s, %s, 'start', 10, %s, 'dispatched', 1, 'conc-disp-start', %s, %s, 1, now()) "
                    "RETURNING id",
                    (
                        fx["site_a"],
                        fx["pump_a_recovery"],
                        now_utc + timedelta(seconds=60),
                        payload_hash,
                        fx["user_a"],
                    ),
                )
                disp_cmd_id = cur.fetchone()[0]
            conn.commit()

        # Cancel dispatched START on new STOP, then verify late ACK is rejected
        with _runtime_conn() as conn:
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                cur.execute(
                    "UPDATE public.pumps SET stop_barrier_seq = 2 WHERE id = %s",
                    (fx["pump_a_recovery"],),
                )
                cur.execute(
                    "UPDATE public.commands SET status = 'cancelled', ack_reason = 'superseded_by_stop', "
                    "expires_at = LEAST(expires_at, now()) WHERE id = %s",
                    (disp_cmd_id,),
                )
            conn.commit()

        with _runtime_conn() as conn:
            with conn.cursor() as cur:
                _configure_bounded_timeouts(cur)
                cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                with pytest.raises(psycopg.errors.CheckViolation):
                    cur.execute(
                        "UPDATE public.commands SET status = 'accepted', acked_at = now() WHERE id = %s",
                        (disp_cmd_id,),
                    )
            conn.rollback()


def test_live_concurrency_commissioning_vs_runtime_config_edit() -> None:
    """Admin commissioning racing with runtime aqualoop_app max_runtime_seconds edit never leaves stale commissioning."""
    _require_mutation_opt_in()
    with _committed_two_site_fixture() as fx:
        pump_locked = threading.Event()
        edit_started = threading.Event()
        results: dict[str, Any] = {}

        def admin_commission() -> None:
            try:
                with psycopg.connect(
                    _get_migration_dsn(),
                    autocommit=False,
                    prepare_threshold=None,
                    connect_timeout=15,
                ) as conn:
                    with conn.cursor() as cur:
                        _configure_bounded_timeouts(cur)
                        cur.execute(
                            "SELECT id FROM public.pumps WHERE id = %s FOR UPDATE",
                            (fx["pump_a_recovery"],),
                        )
                        pump_locked.set()
                        edit_started.wait(timeout=5.0)
                        time.sleep(0.4)
                        cur.execute(
                            """
                            UPDATE public.pumps
                            SET safety_sensors_verified = true,
                                autonomous_allowed = true,
                                commissioned_at = now(),
                                commissioned_by = %s,
                                commissioning_evidence = '{"witness":"conc_j15_6"}'::jsonb
                            WHERE id = %s
                            """,
                            (fx["user_a"], fx["pump_a_recovery"]),
                        )
                    conn.commit()
                results["commission"] = "committed"
            except Exception as exc:
                results["commission"] = f"error:{type(exc).__name__}:{exc}"

        def runtime_edit_max_runtime() -> None:
            try:
                assert pump_locked.wait(timeout=8.0)
                with _runtime_conn() as conn:
                    with conn.cursor() as cur:
                        _configure_bounded_timeouts(cur)
                        cur.execute("SELECT set_config('app.current_site_id', %s, true)", (str(fx["site_a"]),))
                        edit_started.set()
                        cur.execute(
                            "UPDATE public.pumps SET max_runtime_seconds = 20 WHERE id = %s "
                            "RETURNING max_runtime_seconds, autonomous_allowed, safety_sensors_verified, commissioned_at",
                            (fx["pump_a_recovery"],),
                        )
                        results["returning"] = cur.fetchone()
                    conn.commit()
                results["edit"] = "committed"
            except Exception as exc:
                results["edit"] = f"error:{type(exc).__name__}:{exc}"

        t1 = threading.Thread(target=admin_commission)
        t2 = threading.Thread(target=runtime_edit_max_runtime)
        t1.start()
        t2.start()
        t1.join(timeout=20.0)
        t2.join(timeout=20.0)
        assert not t1.is_alive() and not t2.is_alive()

        assert results.get("commission") == "committed", f"Commissioning failed: {results}"
        assert results.get("edit") == "committed", f"Runtime edit failed: {results}"
        assert results.get("returning") == (20, False, False, None), (
            f"Stale commissioning survived concurrent runtime edit: {results}"
        )
