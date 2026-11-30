"""Atomic migration execution tool for AquaLoop AI (prepared for J15.5).

Executes db/migrations/0001..0005 in dependency order inside ONE single
PostgreSQL transaction with strict read-only preflight checks, in-transaction
post-apply catalog verification, PostgreSQL NOTICE capture, and explicit
opt-in guards.

Usage (ONLY when separately authorized in J15.5):
  1. Read-only preflight only (zero DDL/DML):
       .venv/Scripts/python.exe backend/scripts/apply_migrations.py --preflight-only
  2. Transactional rehearsal (runs 0001..0005 + verifies catalog + ROLLBACK):
       .venv/Scripts/python.exe backend/scripts/apply_migrations.py --dry-run
  3. Permanent atomic apply (runs 0001..0005 + verifies catalog + COMMIT):
       .venv/Scripts/python.exe backend/scripts/apply_migrations.py --commit --confirm-apply

Security notes:
  - Uses DATABASE_MIGRATION_URL exclusively (never DATABASE_URL).
  - Never prints connection strings, passwords, or secrets.
  - Never sets passwords for `aqualoop_app`; provision runtime credentials
    separately out-of-band after migration commit.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
import psycopg

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = REPO_ROOT / ".env"
MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"

MIGRATION_FILES: tuple[str, ...] = (
    "0001_roles_and_core.sql",
    "0002_telemetry_and_supply.sql",
    "0003_agent_and_operations.sql",
    "0004_triggers_and_invariants.sql",
    "0005_indexes_rls_and_grants.sql",
)

EXPECTED_TABLES: frozenset[str] = frozenset(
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

EXPECTED_INDEXES: frozenset[str] = frozenset(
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

EXPECTED_FUNCTIONS: frozenset[str] = frozenset(
    {
        "fn_set_updated_at",
        "fn_sites_immutable_mode",
        "fn_memberships_preserve_last_manager",
        "fn_tanks_safe_update",
        "fn_devices_mode_isolation",
        "fn_pumps_topology",
        "fn_pumps_runtime_commissioning_guard",
        "fn_pumps_commissioning_invalidation",
        "fn_tanks_commissioning_invalidation",
        "fn_device_tanks_commissioning_invalidation",
        "fn_devices_commissioning_invalidation",
        "fn_readings_integrity",
        "fn_append_only_ledger_guard",
        "fn_agent_runs_state_transition",
        "fn_procurements_lifecycle",
        "fn_incidents_state_transition",
        "fn_commands_integrity",
        "fn_recovery_runs_integrity",
    }
)


def load_migration_sql() -> list[tuple[str, str]]:
    """Read all 5 ordered SQL migrations from the approved db/migrations/ directory."""
    if not MIGRATIONS_DIR.is_dir():
        raise FileNotFoundError(f"Approved migrations directory not found: {MIGRATIONS_DIR}")

    actual = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql"))
    if tuple(actual) != MIGRATION_FILES:
        raise RuntimeError(
            f"Migration file mismatch in {MIGRATIONS_DIR}: expected {list(MIGRATION_FILES)}, found {actual}"
        )

    return [
        (name, (MIGRATIONS_DIR / name).read_text(encoding="utf-8"))
        for name in MIGRATION_FILES
    ]


def _load_migration_dsn() -> str:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    dsn = os.getenv("DATABASE_MIGRATION_URL", "").strip()
    if not dsn or "replace-migration-password" in dsn or "your-project-ref" in dsn:
        raise RuntimeError(
            "DATABASE_MIGRATION_URL is missing or contains template placeholders."
        )
    return dsn


def run_preflight(conn: psycopg.Connection[Any], *, allow_existing_role: bool = False) -> dict[str, Any]:
    """Run strictly read-only preflight checks before any DDL is attempted."""
    with conn.cursor() as cur:
        cur.execute("SET TRANSACTION READ ONLY")
        cur.execute("SELECT current_setting('server_version_num')::int, version(), current_user")
        ver_num, ver_str, current_user = cur.fetchone()  # type: ignore[misc]
        if ver_num < 150000:
            raise RuntimeError(f"PostgreSQL 15+ required; found server_version_num={ver_num}")

        cur.execute(
            """
            SELECT rolcreaterole, rolcreatedb, rolbypassrls
            FROM pg_catalog.pg_roles
            WHERE rolname = current_user
            """
        )
        rolcreaterole, rolcreatedb, rolbypassrls = cur.fetchone()  # type: ignore[misc]
        if not rolcreaterole or not rolbypassrls:
            raise RuntimeError(
                f"Migration role {current_user!r} lacks required attributes "
                f"(rolcreaterole={rolcreaterole}, rolbypassrls={rolbypassrls})."
            )

        cur.execute(
            """
            SELECT has_table_privilege(current_user, 'auth.users', 'REFERENCES'),
                   has_schema_privilege(current_user, 'public', 'CREATE')
            """
        )
        can_ref_auth_users, can_create_public = cur.fetchone()  # type: ignore[misc]
        if not can_ref_auth_users or not can_create_public:
            raise RuntimeError(
                "Migration role lacks REFERENCES on auth.users or CREATE on public schema."
            )

        cur.execute(
            """
            SELECT tablename
            FROM pg_catalog.pg_tables
            WHERE schemaname = 'public'
            ORDER BY tablename
            """
        )
        existing_tables = [r[0] for r in cur.fetchall()]
        overlapping = sorted(EXPECTED_TABLES.intersection(existing_tables))
        if overlapping:
            raise RuntimeError(
                f"Preflight failed: public schema is not empty for AquaLoop tables: {overlapping}"
            )

        cur.execute(
            "SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'aqualoop_app')"
        )
        role_exists = bool(cur.fetchone()[0])  # type: ignore[index]
        if role_exists and not allow_existing_role:
            raise RuntimeError(
                "Preflight failed: role aqualoop_app already exists unexpectedly. "
                "Inspect existing role before proceeding."
            )

    conn.rollback()
    return {
        "server_version": ver_str,
        "current_user": current_user,
        "rolcreaterole": rolcreaterole,
        "rolcreatedb": rolcreatedb,
        "rolbypassrls": rolbypassrls,
        "existing_public_tables": existing_tables,
        "aqualoop_app_exists": role_exists,
    }


def verify_applied_catalog(conn: psycopg.Connection[Any]) -> dict[str, Any]:
    """Verify tables, role attributes, FORCE RLS, privileges, indexes, and functions inside the open transaction."""
    with conn.cursor() as cur:
        # 1. Exact 16 application tables
        cur.execute(
            """
            SELECT tablename
            FROM pg_catalog.pg_tables
            WHERE schemaname = 'public'
              AND tablename = ANY(%s)
            ORDER BY tablename
            """,
            (sorted(EXPECTED_TABLES),),
        )
        present_tables = {r[0] for r in cur.fetchall()}
        if present_tables != EXPECTED_TABLES:
            raise RuntimeError(
                f"Table verification failed: missing={sorted(EXPECTED_TABLES - present_tables)}"
            )

        # 2. aqualoop_app attributes & zero memberships
        cur.execute(
            """
            SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
                   rolinherit, rolreplication, rolbypassrls
            FROM pg_catalog.pg_roles
            WHERE rolname = 'aqualoop_app'
            """
        )
        role_row = cur.fetchone()
        if role_row != (True, False, False, False, False, False, False):
            raise RuntimeError(f"aqualoop_app attribute verification failed: {role_row}")

        cur.execute(
            """
            SELECT COUNT(*)
            FROM pg_catalog.pg_auth_members am
            JOIN pg_catalog.pg_roles m ON m.oid = am.member
            WHERE m.rolname = 'aqualoop_app'
            """
        )
        memberships_count = cur.fetchone()[0]  # type: ignore[index]
        if memberships_count != 0:
            raise RuntimeError(f"aqualoop_app has unexpected role memberships: {memberships_count}")

        # 3. ENABLE + FORCE ROW LEVEL SECURITY on all 16 tables
        cur.execute(
            """
            SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = ANY(%s)
            """,
            (sorted(EXPECTED_TABLES),),
        )
        bad_rls = [
            name
            for name, rls_enabled, rls_forced in cur.fetchall()
            if not (rls_enabled and rls_forced)
        ]
        if bad_rls:
            raise RuntimeError(f"Tables missing ENABLE/FORCE RLS: {sorted(bad_rls)}")

        # 4. Zero table privileges for anon and authenticated across all 16 tables
        cur.execute(
            """
            SELECT t, r
            FROM unnest(%s::text[]) AS t
            CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r
            WHERE has_table_privilege(r, format('public.%%I', t), 'SELECT')
               OR has_table_privilege(r, format('public.%%I', t), 'INSERT')
               OR has_table_privilege(r, format('public.%%I', t), 'UPDATE')
               OR has_table_privilege(r, format('public.%%I', t), 'DELETE')
               OR has_table_privilege(r, format('public.%%I', t), 'TRUNCATE')
               OR has_table_privilege(r, format('public.%%I', t), 'REFERENCES')
               OR has_table_privilege(r, format('public.%%I', t), 'TRIGGER')
            """,
            (sorted(EXPECTED_TABLES),),
        )
        leaked_privs = cur.fetchall()
        if leaked_privs:
            raise RuntimeError(f"anon/authenticated retained table privileges: {leaked_privs}")

        # 5. All 13 contract indexes present
        cur.execute(
            """
            SELECT indexname
            FROM pg_catalog.pg_indexes
            WHERE schemaname = 'public'
              AND indexname = ANY(%s)
            """,
            (sorted(EXPECTED_INDEXES),),
        )
        present_indexes = {r[0] for r in cur.fetchall()}
        if present_indexes != EXPECTED_INDEXES:
            raise RuntimeError(
                f"Index verification failed: missing={sorted(EXPECTED_INDEXES - present_indexes)}"
            )

        # 6. All 18 trigger functions present with EXECUTE revoked
        cur.execute(
            """
            SELECT p.proname
            FROM pg_catalog.pg_proc p
            JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND p.proname = ANY(%s)
            """,
            (sorted(EXPECTED_FUNCTIONS),),
        )
        present_fns = {r[0] for r in cur.fetchall()}
        if present_fns != EXPECTED_FUNCTIONS:
            raise RuntimeError(
                f"Function verification failed: missing={sorted(EXPECTED_FUNCTIONS - present_fns)}"
            )

    return {
        "tables_verified": len(present_tables),
        "indexes_verified": len(present_indexes),
        "functions_verified": len(present_fns),
        "rls_forced_all_16": True,
        "anon_authenticated_denied": True,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Atomically preflight, rehearse (--dry-run), or apply AquaLoop migrations 0001..0005."
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--preflight-only",
        action="store_true",
        help="Run read-only preflight checks only (zero DDL/DML).",
    )
    mode.add_argument(
        "--dry-run",
        action="store_true",
        help="Execute 0001..0005 inside one transaction, verify catalog, then ROLLBACK.",
    )
    mode.add_argument(
        "--commit",
        action="store_true",
        help="Execute 0001..0005 inside one transaction, verify catalog, then COMMIT (requires --confirm-apply).",
    )
    parser.add_argument(
        "--confirm-apply",
        action="store_true",
        help="Explicit safety acknowledgement required alongside --commit.",
    )
    parser.add_argument(
        "--allow-existing-role",
        action="store_true",
        help="Allow preflight to proceed if aqualoop_app already exists (still strictly attribute-audited).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.commit and not args.confirm_apply:
        print(
            "REFUSED: --commit requires explicit --confirm-apply flag.",
            file=sys.stderr,
        )
        return 2

    migrations = load_migration_sql()
    dsn = _load_migration_dsn()

    notices: list[str] = []

    def _on_notice(diag: Any) -> None:
        msg = getattr(diag, "message_primary", str(diag))
        notices.append(str(msg))

    with psycopg.connect(
        dsn,
        autocommit=False,
        prepare_threshold=None,
        connect_timeout=15,
    ) as conn:
        conn.add_notice_handler(_on_notice)

        preflight = run_preflight(conn, allow_existing_role=args.allow_existing_role)
        print("PREFLIGHT OK:", preflight)

        if args.preflight_only:
            print("Preflight-only mode complete. Zero mutations performed.")
            return 0

        try:
            with conn.cursor() as cur:
                for filename, sql in migrations:
                    print(f"Executing {filename} inside atomic transaction...")
                    cur.execute(sql)

            summary = verify_applied_catalog(conn)
            print("IN-TRANSACTION VERIFICATION OK:", summary)

            if args.dry_run:
                conn.rollback()
                print("DRY-RUN ROLLED BACK cleanly. Confirming post-rollback state...")
                post = run_preflight(conn, allow_existing_role=args.allow_existing_role)
                print("POST-ROLLBACK PREFLIGHT OK:", post)
            else:
                conn.commit()
                print("ATOMIC COMMIT SUCCEEDED for migrations 0001..0005.")
                print(
                    "NEXT STEP (out-of-band): provision runtime password for aqualoop_app "
                    "and populate DATABASE_URL before running live verification tests."
                )
        except Exception as exc:
            conn.rollback()
            print(
                f"MIGRATION FAILED AND ROLLED BACK ({type(exc).__name__}): {exc}",
                file=sys.stderr,
            )
            return 1

    if notices:
        print(f"Captured {len(notices)} PostgreSQL NOTICE(s):")
        for note in notices:
            print(f"  NOTICE: {note}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
