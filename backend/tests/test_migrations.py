"""Static validation tests for AquaLoop PostgreSQL migrations (0001..0005).

NOTE: These tests validate SQL structure, directory location, contract alignment,
dependency order, finite numeric & SQL 3VL check guards, trigger security modes,
RLS policies, and explicit object-scoped privilege rules locally without mutating
any hosted database. Static checks are NOT equivalent to live PostgreSQL execution.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"
DEPRECATED_BACKEND_DB_DIR = REPO_ROOT / "backend" / "db"

EXPECTED_MIGRATION_FILES = [
    "0001_roles_and_core.sql",
    "0002_telemetry_and_supply.sql",
    "0003_agent_and_operations.sql",
    "0004_triggers_and_invariants.sql",
    "0005_indexes_rls_and_grants.sql",
]

EXPECTED_TABLES_BY_FILE: dict[str, list[str]] = {
    "0001_roles_and_core.sql": [
        "sites",
        "memberships",
        "tanks",
        "devices",
        "device_tanks",
        "pumps",
    ],
    "0002_telemetry_and_supply.sql": [
        "device_events",
        "readings",
        "supply_events",
        "suppliers",
    ],
    "0003_agent_and_operations.sql": [
        "agent_runs",
        "agent_actions",
        "procurements",
        "incidents",
        "commands",
        "recovery_runs",
    ],
    "0004_triggers_and_invariants.sql": [],
    "0005_indexes_rls_and_grants.sql": [],
}

ALL_16_TABLES: list[str] = [
    table for tables in EXPECTED_TABLES_BY_FILE.values() for table in tables
]

EXPECTED_COLUMNS: dict[str, set[str]] = {
    "sites": {
        "id",
        "name",
        "mode",
        "reserve_liters",
        "forecast_horizon_hours",
        "forecast_lookback_hours",
        "forecast_min_coverage_minutes",
        "refill_noise_epsilon_liters",
        "fallback_demand_liters_per_hour",
        "stale_threshold_seconds",
        "nonpotable_reuse_approved",
        "nonpotable_demand_share",
        "approved_nonpotable_daily_cap_liters",
        "demo_scale_label",
        "timezone",
        "created_at",
        "updated_at",
    },
    "memberships": {"id", "site_id", "user_id", "role", "created_at"},
    "tanks": {
        "id",
        "site_id",
        "name",
        "kind",
        "capacity_liters",
        "is_calibrated",
        "calibration_metadata",
        "sensor_health",
        "sensor_health_observed_at",
        "sensor_fault_reason",
        "created_at",
        "updated_at",
    },
    "devices": {
        "id",
        "site_id",
        "name",
        "device_kind",
        "secret_hash",
        "status",
        "firmware_version",
        "last_boot_id",
        "last_boot_session_id",
        "last_sequence",
        "last_state_observed_at",
        "last_seen_at",
        "safety_flags",
        "last_faults",
        "created_at",
        "updated_at",
    },
    "device_tanks": {"site_id", "device_id", "tank_id", "sensor_channel", "created_at"},
    "pumps": {
        "id",
        "site_id",
        "device_id",
        "name",
        "pump_role",
        "source_tank_id",
        "destination_tank_id",
        "max_runtime_seconds",
        "required_safety_sensors",
        "safety_sensors_verified",
        "autonomous_allowed",
        "commissioned_at",
        "commissioned_by",
        "commissioning_evidence",
        "reported_status",
        "locked",
        "lock_reason",
        "fault_flags",
        "stop_barrier_seq",
        "last_status_observed_at",
        "created_at",
        "updated_at",
    },
    "device_events": {
        "id",
        "site_id",
        "device_id",
        "event_id",
        "boot_id",
        "boot_session_id",
        "sequence",
        "payload",
        "observed_at",
        "received_at",
    },
    "readings": {
        "id",
        "site_id",
        "tank_id",
        "device_id",
        "event_id",
        "entered_by",
        "liters",
        "source",
        "observed_at",
        "created_at",
    },
    "supply_events": {
        "id",
        "site_id",
        "expected_at",
        "expected_liters",
        "status",
        "note",
        "created_by",
        "updated_by",
        "created_at",
        "updated_at",
    },
    "suppliers": {
        "id",
        "site_id",
        "name",
        "price_pkr_per_liter",
        "min_liters",
        "max_liters",
        "lead_hours",
        "delivery_fee_pkr",
        "is_fictional",
        "is_active",
        "created_at",
        "updated_at",
    },
    "agent_runs": {
        "id",
        "site_id",
        "trigger",
        "status",
        "idempotency_key",
        "request_payload_hash",
        "triggered_by",
        "model_name",
        "provider",
        "tool_calls_count",
        "summary",
        "error_code",
        "error_message",
        "started_at",
        "completed_at",
        "created_at",
    },
    "agent_actions": {
        "id",
        "site_id",
        "run_id",
        "sequence_no",
        "tool",
        "args",
        "result",
        "status",
        "duration_ms",
        "created_at",
    },
    "procurements": {
        "id",
        "site_id",
        "supplier_id",
        "run_id",
        "liters",
        "estimated_cost_pkr",
        "shortfall_snapshot_liters",
        "shortage_fingerprint",
        "arrival_feasibility",
        "status",
        "supersedes_id",
        "rationale",
        "approved_by",
        "approved_at",
        "decision_note",
        "idempotency_key",
        "request_payload_hash",
        "created_at",
    },
    "incidents": {
        "id",
        "site_id",
        "type",
        "severity",
        "status",
        "details",
        "run_id",
        "resolved_by",
        "resolution_note",
        "resolved_at",
        "created_at",
    },
    "commands": {
        "id",
        "site_id",
        "pump_id",
        "action",
        "duration_seconds",
        "expires_at",
        "status",
        "stop_barrier_seq",
        "idempotency_key",
        "request_payload_hash",
        "run_id",
        "issued_by",
        "dispatch_attempts",
        "last_dispatched_at",
        "dispatch_lease_expires_at",
        "ack_reason",
        "acked_at",
        "created_at",
    },
    "recovery_runs": {
        "id",
        "site_id",
        "command_id",
        "source_tank_id",
        "destination_tank_id",
        "source_before_liters",
        "source_after_liters",
        "destination_before_liters",
        "destination_after_liters",
        "verified_liters",
        "physical_completed_at",
        "verify_after_utc",
        "status",
        "verification_note",
        "verified_at",
        "created_at",
    },
}


def _strip_sql_comments(sql: str) -> str:
    """Remove -- line comments while preserving single-quoted literals."""
    lines = []
    for line in sql.splitlines():
        in_single = False
        cut = len(line)
        i = 0
        while i < len(line):
            ch = line[i]
            if ch == "'":
                if in_single and i + 1 < len(line) and line[i + 1] == "'":
                    i += 2
                    continue
                in_single = not in_single
            elif not in_single and ch == "-" and i + 1 < len(line) and line[i + 1] == "-":
                cut = i
                break
            i += 1
        lines.append(line[:cut])
    return "\n".join(lines)


def _strip_single_quoted_literals(sql: str) -> str:
    """Replace single-quoted string literals with '' so keyword checks ignore enum values."""
    return re.sub(r"'(?:''|[^'])*'", "''", sql)


def _strip_dollar_quoted_bodies(sql: str) -> str:
    """Remove $$...$$ PL/pgSQL bodies so top-level transaction checks ignore PL/pgSQL BEGIN."""
    return re.sub(r"\$\$[\s\S]*?\$\$", "$$BODY$$", sql)


def _read_all_migrations() -> dict[str, str]:
    return {
        name: (MIGRATIONS_DIR / name).read_text(encoding="utf-8")
        for name in EXPECTED_MIGRATION_FILES
    }


def _extract_table_blocks(sql: str) -> dict[str, str]:
    """Extract `CREATE TABLE public.<name> ( ... );` bodies using parenthesis depth."""
    cleaned = _strip_sql_comments(sql)
    blocks: dict[str, str] = {}
    for match in re.finditer(r"CREATE\s+TABLE\s+public\.([a-z_]+)\s*\(", cleaned):
        table_name = match.group(1)
        idx = match.end()
        depth = 1
        in_single = False
        while idx < len(cleaned) and depth > 0:
            ch = cleaned[idx]
            if ch == "'":
                if in_single and idx + 1 < len(cleaned) and cleaned[idx + 1] == "'":
                    idx += 2
                    continue
                in_single = not in_single
            elif not in_single:
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
            idx += 1
        assert depth == 0, f"Unbalanced parentheses in CREATE TABLE public.{table_name}"
        blocks[table_name] = cleaned[match.end() : idx - 1]
    return blocks


def test_approved_top_level_migration_directory_and_no_duplicates() -> None:
    assert MIGRATIONS_DIR.is_dir(), f"Missing approved migrations directory: {MIGRATIONS_DIR}"
    assert not DEPRECATED_BACKEND_DB_DIR.exists(), (
        f"Duplicate legacy directory must not exist: {DEPRECATED_BACKEND_DB_DIR}"
    )
    actual = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql"))
    assert actual == EXPECTED_MIGRATION_FILES


@pytest.mark.parametrize("filename", EXPECTED_MIGRATION_FILES)
def test_migration_lexical_integrity_atomicity_and_hygiene(filename: str) -> None:
    raw = (MIGRATIONS_DIR / filename).read_text(encoding="utf-8")
    cleaned = _strip_sql_comments(raw).strip()

    # Balanced dollar quotes ($$)
    assert cleaned.count("$$") % 2 == 0, f"Unbalanced $$ delimiters in {filename}"

    # No top-level BEGIN/COMMIT/ROLLBACK or non-transactional DDL so 0001..0005
    # can execute inside a single outer atomic transaction (and support rollback rehearsal).
    top_level = _strip_single_quoted_literals(_strip_dollar_quoted_bodies(cleaned))
    for tx_pattern in (
        r"\bBEGIN\s*;",
        r"\bCOMMIT\s*;",
        r"\bROLLBACK\s*;",
        r"\bCONCURRENTLY\b",
        r"\bVACUUM\b",
        r"\bCREATE\s+DATABASE\b",
    ):
        assert not re.search(tx_pattern, top_level, re.IGNORECASE), (
            f"Transaction-breaking statement {tx_pattern!r} found at top level of {filename}"
        )

    # Balanced single quotes and parentheses outside string literals
    in_single = False
    paren_depth = 0
    i = 0
    while i < len(cleaned):
        ch = cleaned[i]
        if ch == "'":
            if in_single and i + 1 < len(cleaned) and cleaned[i + 1] == "'":
                i += 2
                continue
            in_single = not in_single
        elif not in_single:
            if ch == "(":
                paren_depth += 1
            elif ch == ")":
                paren_depth -= 1
                assert paren_depth >= 0, f"Extra closing parenthesis in {filename}"
        i += 1
    assert not in_single, f"Unclosed single-quoted string in {filename}"
    assert paren_depth == 0, f"Unclosed parenthesis in {filename}"

    # No destructive DDL, no embedded passwords/secrets, no indiscriminate IF NOT EXISTS
    forbidden_patterns = [
        r"\bDROP\s+(?:TABLE|SCHEMA|ROLE|FUNCTION|TRIGGER|POLICY)\b",
        r"\bTRUNCATE\b",
        r"\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b",
        r"\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b",
        r"\bPASSWORD\s+'",
        r"postgresql://",
        r"sb_secret_",
        r"AIza[0-9A-Za-z\-_]{10,}",
    ]
    for pattern in forbidden_patterns:
        assert not re.search(pattern, cleaned, re.IGNORECASE), (
            f"Forbidden pattern {pattern!r} matched in {filename}"
        )

    # No binary floating-point SQL types (outside quoted string literals such as mode = 'real')
    no_literals = _strip_single_quoted_literals(cleaned)
    assert not re.search(
        r"\b(?:FLOAT|FLOAT4|FLOAT8|REAL|DOUBLE\s+PRECISION)\b",
        no_literals,
        re.IGNORECASE,
    ), f"Binary floating-point SQL type detected in {filename}"


def test_exact_16_tables_and_contract_columns_across_migrations() -> None:
    migrations = _read_all_migrations()
    seen_tables: list[str] = []
    all_blocks: dict[str, str] = {}

    for filename, expected_tables in EXPECTED_TABLES_BY_FILE.items():
        blocks = _extract_table_blocks(migrations[filename])
        assert list(blocks.keys()) == expected_tables, (
            f"{filename} tables mismatch: expected {expected_tables}, got {list(blocks.keys())}"
        )
        seen_tables.extend(blocks.keys())
        all_blocks.update(blocks)

    assert len(seen_tables) == 16
    assert set(seen_tables) == set(ALL_16_TABLES)

    for table_name, body in all_blocks.items():
        columns: set[str] = set()
        depth = 0
        for raw_line in body.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if depth == 0 and not re.match(
                r"^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b",
                line,
                re.IGNORECASE,
            ):
                col_match = re.match(r"^([a-z_][a-z0-9_]*)\s+", line)
                if col_match:
                    columns.add(col_match.group(1))
            depth += line.count("(") - line.count(")")
        assert columns == EXPECTED_COLUMNS[table_name], (
            f"Columns mismatch for public.{table_name}: "
            f"missing={EXPECTED_COLUMNS[table_name] - columns}, "
            f"extra={columns - EXPECTED_COLUMNS[table_name]}"
        )


def test_foreign_key_order_composite_targets_and_delete_actions() -> None:
    migrations = _read_all_migrations()
    defined_so_far: set[str] = set()
    unique_site_id_tables: set[str] = set()

    for filename in EXPECTED_MIGRATION_FILES[:3]:
        blocks = _extract_table_blocks(migrations[filename])
        for table_name, body in blocks.items():
            defined_so_far.add(table_name)
            if re.search(r"UNIQUE\s*\(\s*site_id\s*,\s*id\s*\)", body):
                unique_site_id_tables.add(table_name)

            for fk_match in re.finditer(
                r"FOREIGN\s+KEY\s*\(\s*site_id\s*,\s*([a-z_]+)\s*\)\s*"
                r"REFERENCES\s+public\.([a-z_]+)\s*\(\s*site_id\s*,\s*id\s*\)\s*"
                r"ON\s+DELETE\s+(RESTRICT|CASCADE|SET\s+NULL)",
                body,
                re.IGNORECASE,
            ):
                child_col, parent_table, on_delete = fk_match.groups()
                assert parent_table in defined_so_far, (
                    f"{table_name}.{child_col} references future table public.{parent_table}"
                )
                assert parent_table in unique_site_id_tables, (
                    f"public.{parent_table} lacks UNIQUE (site_id, id) required by FK from {table_name}"
                )
                assert on_delete.upper() == "RESTRICT", (
                    f"Composite tenant FK {table_name}.(site_id, {child_col}) must use ON DELETE RESTRICT"
                )

            for ref_match in re.finditer(
                r"REFERENCES\s+public\.([a-z_]+)\s*\(", body, re.IGNORECASE
            ):
                parent_table = ref_match.group(1)
                assert parent_table in defined_so_far, (
                    f"public.{table_name} references public.{parent_table} before creation"
                )


def test_finite_numeric_and_sql_3vl_check_guards_present() -> None:
    migrations = _read_all_migrations()
    schema_sql = _strip_sql_comments(
        migrations["0001_roles_and_core.sql"]
        + "\n"
        + migrations["0002_telemetry_and_supply.sql"]
        + "\n"
        + migrations["0003_agent_and_operations.sql"]
    )
    normalized = re.sub(r"\s+", " ", schema_sql)

    # All 20 lower-bound-only NUMERIC columns must guard against PostgreSQL NaN and Infinity
    finite_guarded_columns = [
        "reserve_liters >= 0 AND reserve_liters < 'Infinity'::numeric",
        "refill_noise_epsilon_liters >= 0 AND refill_noise_epsilon_liters < 'Infinity'::numeric",
        "fallback_demand_liters_per_hour > 0 AND fallback_demand_liters_per_hour < 'Infinity'::numeric",
        "approved_nonpotable_daily_cap_liters >= 0 AND approved_nonpotable_daily_cap_liters < 'Infinity'::numeric",
        "capacity_liters > 0 AND capacity_liters < 'Infinity'::numeric",
        "liters >= 0 AND liters < 'Infinity'::numeric",
        "expected_liters > 0 AND expected_liters < 'Infinity'::numeric",
        "price_pkr_per_liter > 0 AND price_pkr_per_liter < 'Infinity'::numeric",
        "min_liters > 0 AND min_liters < 'Infinity'::numeric",
        "max_liters >= min_liters AND max_liters < 'Infinity'::numeric",
        "lead_hours >= 0 AND lead_hours < 'Infinity'::numeric",
        "delivery_fee_pkr >= 0 AND delivery_fee_pkr < 'Infinity'::numeric",
        "liters > 0 AND liters < 'Infinity'::numeric",
        "estimated_cost_pkr >= 0 AND estimated_cost_pkr < 'Infinity'::numeric",
        "shortfall_snapshot_liters > 0 AND shortfall_snapshot_liters < 'Infinity'::numeric",
        "source_before_liters >= 0 AND source_before_liters < 'Infinity'::numeric",
        "source_after_liters >= 0 AND source_after_liters < 'Infinity'::numeric",
        "destination_before_liters >= 0 AND destination_before_liters < 'Infinity'::numeric",
        "destination_after_liters >= 0 AND destination_after_liters < 'Infinity'::numeric",
        "verified_liters >= 0 AND verified_liters < 'Infinity'::numeric",
    ]
    for guard in finite_guarded_columns:
        assert guard in normalized, f"Missing finite NUMERIC guard: {guard}"

    required_3vl_guards = [
        "action = 'start' AND duration_seconds IS NOT NULL AND duration_seconds BETWEEN 1 AND 600",
        "action = 'stop' AND duration_seconds IS NULL",
        "sensor_health IN ('invalid', 'disconnected') AND sensor_health_observed_at IS NOT NULL",
        "source_tank_id IS DISTINCT FROM destination_tank_id",
        "commissioned_at IS NULL AND commissioned_by IS NULL AND commissioning_evidence IS NULL",
        "NOT autonomous_allowed OR ( pump_role = 'recovery' AND safety_sensors_verified = true AND commissioned_at IS NOT NULL )",
        "source = 'sensor' AND device_id IS NOT NULL AND event_id IS NOT NULL",
        "source = 'manual' AND device_id IS NULL AND event_id IS NULL AND entered_by IS NOT NULL",
        "status IN ('completed', 'failed', 'timed_out') AND started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= started_at",
        "supersedes_id IS DISTINCT FROM id",
        "status IN ('approved', 'rejected') AND approved_by IS NOT NULL AND approved_at IS NOT NULL",
        "idempotency_key IS NULL AND request_payload_hash IS NULL",
        "status = 'resolved' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution_note IS NOT NULL",
        "physical_completed_at IS NOT NULL AND verify_after_utc IS NOT NULL AND verify_after_utc >= physical_completed_at",
        "status IN ('verified', 'partial', 'unverified') AND verified_at IS NOT NULL AND physical_completed_at IS NOT NULL AND verify_after_utc IS NOT NULL AND verified_at >= verify_after_utc",
    ]
    for guard in required_3vl_guards:
        assert guard in normalized, f"Missing expected SQL 3VL guard: {guard}"


def test_role_supabase_compatibility_rls_and_scoped_privileges() -> None:
    migrations = _read_all_migrations()
    sql_0001 = _strip_sql_comments(migrations["0001_roles_and_core.sql"])
    sql_0005 = _strip_sql_comments(migrations["0005_indexes_rls_and_grants.sql"])

    # Supabase PG17 non-superuser compatibility: ALTER ROLE must not invoke NOSUPERUSER/NOREPLICATION
    assert not re.search(r"ALTER\s+ROLE\s+aqualoop_app[^;]*\b(?:NO)?SUPERUSER\b", sql_0001, re.IGNORECASE)
    assert not re.search(r"ALTER\s+ROLE\s+aqualoop_app[^;]*\b(?:NO)?REPLICATION\b", sql_0001, re.IGNORECASE)

    # Role creation/altering enforces non-privileged attributes AND verifies all 7 attributes + 0 memberships
    for attr in ("LOGIN", "NOCREATEDB", "NOCREATEROLE", "NOINHERIT", "NOBYPASSRLS"):
        assert re.search(rf"\b{attr}\b", sql_0001), f"Missing role attribute {attr} in 0001"
    for catalog_col in (
        "rolcanlogin",
        "rolsuper",
        "rolcreatedb",
        "rolcreaterole",
        "rolinherit",
        "rolreplication",
        "rolbypassrls",
    ):
        assert catalog_col in sql_0001, f"Missing fail-closed role audit check for {catalog_col}"
    assert "pg_catalog.pg_auth_members" in sql_0001

    # ENABLE + FORCE ROW LEVEL SECURITY on all 16 tables
    for table in ALL_16_TABLES:
        assert re.search(
            rf"ALTER\s+TABLE\s+public\.{table}\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\s*;",
            sql_0005,
        ), f"Missing ENABLE ROW LEVEL SECURITY on public.{table}"
        assert re.search(
            rf"ALTER\s+TABLE\s+public\.{table}\s+FORCE\s+ROW\s+LEVEL\s+SECURITY\s*;",
            sql_0005,
        ), f"Missing FORCE ROW LEVEL SECURITY on public.{table}"

    # All policies target aqualoop_app only (zero policies for anon/authenticated/PUBLIC)
    policy_targets = re.findall(
        r"CREATE\s+POLICY\s+[a-z0-9_]+[\s\S]*?TO\s+([a-z0-9_,\s]+?)\s+(?:USING|WITH\s+CHECK)",
        sql_0005,
    )
    assert len(policy_targets) >= 22
    for target in policy_targets:
        assert target.strip() == "aqualoop_app", f"Unexpected policy role target: {target!r}"

    # memberships SELECT policy must never query sites (zero RLS recursion)
    memberships_select = re.search(
        r"CREATE\s+POLICY\s+memberships_select_aqualoop_app([\s\S]*?);",
        sql_0005,
    )
    assert memberships_select is not None
    assert "sites" not in memberships_select.group(1).lower()

    # No overbroad schema-wide REVOKE ALL ON ALL ... that could alter Supabase-managed objects
    assert not re.search(r"REVOKE\s+ALL\s+ON\s+ALL\s+(?:TABLES|SEQUENCES|FUNCTIONS)\s+IN\s+SCHEMA\s+public", sql_0005, re.IGNORECASE)

    # Explicit revocation covers all 16 application tables
    revoke_tables_match = re.search(
        r"REVOKE\s+ALL\s+ON\s+TABLE([\s\S]*?)FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*aqualoop_app;",
        sql_0005,
    )
    assert revoke_tables_match is not None
    for table in ALL_16_TABLES:
        assert f"public.{table}" in revoke_tables_match.group(1), (
            f"Missing explicit REVOKE on table public.{table}"
        )

    # Narrow default-privilege hardening retained for TABLES and FUNCTIONS
    assert re.search(
        r"ALTER\s+DEFAULT\s+PRIVILEGES\s+IN\s+SCHEMA\s+public\s+REVOKE\s+ALL\s+ON\s+TABLES\s+FROM\s+PUBLIC,\s*anon,\s*authenticated;",
        sql_0005,
    )
    assert re.search(
        r"ALTER\s+DEFAULT\s+PRIVILEGES\s+IN\s+SCHEMA\s+public\s+REVOKE\s+ALL\s+ON\s+FUNCTIONS\s+FROM\s+PUBLIC,\s*anon,\s*authenticated;",
        sql_0005,
    )

    # Least-privilege table grants for aqualoop_app
    assert "REVOKE CREATE ON SCHEMA public FROM aqualoop_app;" in sql_0005
    assert "GRANT USAGE ON SCHEMA public TO aqualoop_app;" in sql_0005
    assert "GRANT SELECT, UPDATE ON TABLE public.sites TO aqualoop_app;" in sql_0005
    assert "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.memberships TO aqualoop_app;" in sql_0005
    assert "GRANT SELECT, INSERT, DELETE ON TABLE public.device_tanks TO aqualoop_app;" in sql_0005
    for append_only in ("device_events", "readings", "agent_actions"):
        assert not re.search(
            rf"GRANT\s+[^;]*(?:UPDATE|DELETE)[^;]*public\.{append_only}\b",
            sql_0005,
        ), f"Append-only table public.{append_only} must never grant UPDATE or DELETE"


def test_trigger_function_security_minimization_and_references() -> None:
    migrations = _read_all_migrations()
    sql_0004 = _strip_sql_comments(migrations["0004_triggers_and_invariants.sql"])
    sql_0005 = _strip_sql_comments(migrations["0005_indexes_rls_and_grants.sql"])

    fn_defs = list(
        re.finditer(
            r"CREATE\s+FUNCTION\s+public\.([a-z0-9_]+)\s*\(\s*\)\s*"
            r"RETURNS\s+TRIGGER\s*"
            r"LANGUAGE\s+plpgsql\s*"
            r"SECURITY\s+(DEFINER|INVOKER)\s*"
            r"SET\s+search_path\s*=\s*([a-z_,\s]+?)\s+AS\s+\$\$",
            sql_0004,
            re.IGNORECASE,
        )
    )
    fn_map = {m.group(1): (m.group(2).upper(), m.group(3).strip()) for m in fn_defs}
    assert len(fn_map) == len(re.findall(r"CREATE\s+FUNCTION\s+", sql_0004)) == 18

    expected_definer = {
        "fn_memberships_preserve_last_manager",
        "fn_tanks_safe_update",
        "fn_devices_mode_isolation",
        "fn_pumps_topology",
        "fn_tanks_commissioning_invalidation",
        "fn_device_tanks_commissioning_invalidation",
        "fn_devices_commissioning_invalidation",
        "fn_readings_integrity",
    }
    expected_invoker = {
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

    actual_definer = {name for name, (mode, _sp) in fn_map.items() if mode == "DEFINER"}
    actual_invoker = {name for name, (mode, _sp) in fn_map.items() if mode == "INVOKER"}
    assert actual_definer == expected_definer
    assert actual_invoker == expected_invoker

    for fn_name, (_mode, search_path) in fn_map.items():
        if fn_name == "fn_set_updated_at":
            assert search_path == "pg_catalog"
        else:
            assert search_path == "public, pg_temp"

        assert (
            f"REVOKE ALL ON FUNCTION public.{fn_name}() FROM PUBLIC, anon, authenticated, aqualoop_app;"
            in sql_0005
        ), f"Missing explicit REVOKE on function public.{fn_name}() in 0005"

    # Verify hardened STOP barrier exact match and pump FOR SHARE lock in fn_commands_integrity
    assert "NEW.stop_barrier_seq <> v_pump_stop_barrier_seq" in sql_0004
    assert "FOR SHARE;" in sql_0004

    # Every trigger must target one of the 16 tables and execute a declared function
    triggers = re.findall(
        r"CREATE\s+TRIGGER\s+([a-z0-9_]+)[\s\S]*?ON\s+public\.([a-z0-9_]+)[\s\S]*?EXECUTE\s+FUNCTION\s+public\.([a-z0-9_]+)\(\)\s*;",
        sql_0004,
    )
    assert len(triggers) >= 23
    for trg_name, table_name, fn_name in triggers:
        assert table_name in ALL_16_TABLES, f"Trigger {trg_name} references unknown table {table_name}"
        assert fn_name in fn_map, f"Trigger {trg_name} references undeclared function {fn_name}"


def test_all_contract_indexes_present() -> None:
    migrations = _read_all_migrations()
    all_sql = "\n".join(_strip_sql_comments(sql) for sql in migrations.values())

    expected_indexes = [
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
    ]
    for index_name in expected_indexes:
        assert re.search(rf"CREATE\s+(?:UNIQUE\s+)?INDEX\s+{index_name}\b", all_sql), (
            f"Missing contract index: {index_name}"
        )


def test_api_contract_enums_match_schema_checks() -> None:
    migrations = _read_all_migrations()
    schema_sql = _strip_sql_comments(
        migrations["0001_roles_and_core.sql"]
        + "\n"
        + migrations["0002_telemetry_and_supply.sql"]
        + "\n"
        + migrations["0003_agent_and_operations.sql"]
    )
    normalized = re.sub(r"\s+", " ", schema_sql)

    expected_enums = [
        "mode IN ('real', 'simulation')",
        "role IN ('manager', 'resident')",
        "kind IN ('fresh', 'grey', 'recovered')",
        "sensor_health IN ('ok', 'invalid', 'disconnected', 'unknown')",
        "device_kind IN ('esp32', 'virtual')",
        "status IN ('active', 'revoked')",
        "pump_role IN ('bench_test', 'transfer', 'recovery')",
        "reported_status IN ('off', 'on', 'unknown')",
        "source IN ('sensor', 'manual', 'simulated')",
        "status IN ('scheduled', 'confirmed', 'delayed', 'arrived', 'cancelled')",
        "trigger IN ( 'low_reserve', 'supply_delay', 'leak', 'recovery_opportunity', 'verify_recovery', 'manual_review', 'scheduled_check' )",
        "status IN ('queued', 'running', 'completed', 'failed', 'timed_out', 'debounced')",
        "provider IN ('gemini_developer_api', 'vertex_ai')",
        "status IN ('succeeded', 'failed', 'denied')",
        "arrival_feasibility IN ('feasible', 'too_late', 'unknown')",
        "status IN ('draft', 'approved', 'rejected', 'superseded')",
        "type IN ( 'leak', 'low_reserve', 'supply_delay', 'sensor_stale', 'sensor_fault', 'pump_fault', 'recovery_unverified', 'unauthorized_command', 'agent_failure' )",
        "severity IN ('info', 'warning', 'critical')",
        "status IN ('open', 'resolved')",
        "action IN ('start', 'stop')",
        "status IN ( 'pending', 'dispatched', 'accepted', 'rejected', 'completed', 'failed', 'expired', 'cancelled' )",
        "status IN ('pending_verification', 'verified', 'partial', 'unverified', 'failed')",
    ]
    for enum_expr in expected_enums:
        assert enum_expr in normalized, f"Missing or drifted API contract enum: {enum_expr}"


def test_apply_migrations_script_requires_explicit_confirm_and_reads_approved_dir() -> None:
    import importlib.util

    script_path = REPO_ROOT / "backend" / "scripts" / "apply_migrations.py"
    spec = importlib.util.spec_from_file_location("apply_migrations", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    # Loads exact 5 files from approved top-level db/migrations/
    loaded = module.load_migration_sql()
    assert [name for name, _sql in loaded] == EXPECTED_MIGRATION_FILES
    assert module.MIGRATIONS_DIR == MIGRATIONS_DIR

    # Refuses --commit without explicit --confirm-apply before touching any DB connection
    assert module.main(["--commit"]) == 2

