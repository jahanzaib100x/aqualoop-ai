---
trigger: model_decision
description: Apply when implementing or reviewing FastAPI endpoints, Python domain logic, Supabase auth, psycopg pooling, or PostgreSQL migrations and RLS policies.
---
# Backend & PostgreSQL Invariants

Reference contracts before editing: `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/API_CONTRACT.md`, `docs/AGENT_POLICY.md`.

- **DB Roles & Supavisor Pooling**: Runtime FastAPI uses `DATABASE_URL` (`aqualoop_app`, `NOBYPASSRLS`) with `psycopg` `prepare_threshold=None` and `autocommit=False`. Migrations and admin CLIs (`bootstrap-site`, `commission-pump`) use `DATABASE_MIGRATION_URL` only.
- **Membership-First Context**: Verify Supabase JWT via `SUPABASE_JWKS_URL`, set only `SET LOCAL app.current_user_id`, verify `memberships(site_id, user_id)` and role, and only then set `SET LOCAL app.current_site_id`. Always roll back/clear transaction-local context on request teardown.
- **Schema Safety**: Keep `FORCE ROW LEVEL SECURITY` on all operational tables, `ON DELETE RESTRICT` on composite tenant FKs, explicit `IS NOT NULL`/`IS NULL` guards in all nullable `CHECK` constraints (prevent SQL 3VL bypasses), and automatic commissioning invalidation triggers.
- **Numbers & Nulls**: Compute internally in `decimal.Decimal` / PostgreSQL `NUMERIC`; serialize API responses as finite JSON numbers. Never substitute `0` for `null`, missing, invalid, or disconnected readings; never display an older valid reading as current after `sensor_health` becomes `invalid`/`disconnected`.
- **Caching & Access Control**: Send `Cache-Control: no-store, max-age=0` on device command/credential and authenticated site responses; enforce resident `403` on all writes and manager-only diagnostics/agent audit endpoints.
