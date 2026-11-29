---
name: postgres-migrations-security
description: >-
  Guides PostgreSQL schema migrations, role privileges, FORCE RLS policies, SQL 3VL CHECK audits,
  triggers, and transaction tests for AquaLoop AI on Supabase. Use when authoring, reviewing, or
  verifying files under db/migrations/ or database repository transactions.
---

# AquaLoop PostgreSQL Migrations & Tenant Security Skill

## Contracts to Read First
- `docs/DATABASE_SCHEMA.md` (all 16 tables, migration order `0001..0005`, roles, RLS, triggers, transactions)
- `docs/ACCEPTANCE_TESTS.md` (§1.1 DB, RLS, and concurrency test matrix)

## Implementation Procedure
1. **Strict Role Separation**:
   - Author idempotent/ordered SQL migrations `db/migrations/0001..0005` intended for execution solely via `DATABASE_MIGRATION_URL` (owner/admin role).
   - Runtime application uses `aqualoop_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`) via `DATABASE_URL` on Supavisor transaction pooling (`prepare_threshold=None`).
   - Revoke all operational table/sequence/function privileges from `anon` and `authenticated`.
2. **RLS & Non-Recursive Policies**:
   - Apply `ENABLE` and `FORCE ROW LEVEL SECURITY` on all 16 operational tables.
   - Ensure `memberships` SELECT policy never queries `sites` (zero recursion), and all operational policies bind strictly to `SET LOCAL app.current_site_id` (plus `app.current_user_id` / `app.current_device_id` only for pre-resolution lookups).
3. **Constraint & Trigger Correctness**:
   - Use `ON DELETE RESTRICT` on all composite tenant FKs `(site_id, child_id)` so mandatory `site_id` can never be nullified.
   - Audit every `CHECK` constraint referencing nullable columns for **SQL three-valued logic (3VL)** (`UNKNOWN` passes `CHECK`): explicitly include `IS NOT NULL` / `IS NULL` / `IS DISTINCT FROM` (e.g., `action = 'start'` MUST check `duration_seconds IS NOT NULL AND duration_seconds BETWEEN 1 AND 600`).
   - Implement `SECURITY DEFINER SET search_path = public, pg_temp` for cross-table integrity triggers (`trg_memberships_preserve_last_manager`, `trg_tanks_safe_update`, `trg_devices_mode_isolation`, `trg_pumps_topology`, `trg_commissioning_invalidation`, `trg_readings_integrity`) and `SECURITY INVOKER` for `trg_pumps_runtime_commissioning_guard`.
   - Enforce `pumps.stop_barrier_seq` + cancelling outstanding `START` commands on `STOP`, `device_tanks` sensor assignment, `tanks.sensor_health` tracking, and `procurements.supersedes_id` single-active-draft constraint.

## Verification
- Never expose or print `DATABASE_URL` or `DATABASE_MIGRATION_URL`.
- Verify against a test/Supabase database: `anon`/`authenticated` denial, cross-site RLS isolation, pooled connection context reset, SQL 3VL `START` `NULL` duration failure, concurrent last-manager lock, commissioning auto-invalidation, and atomic telemetry/command/procurement transactions.
- Report exact commands, outputs, and blockers; do not commit or push without approval.
