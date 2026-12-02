-- ============================================================================
-- Migration 0005: Query Indexes, FORCE Row-Level Security & Least-Privilege Grants
-- Project: AquaLoop AI (PostgreSQL 15+ / Supabase PostgreSQL 17.12)
-- Authoritative Contract: docs/DATABASE_SCHEMA.md (v1.0, Sections 1 & 5.1)
-- Location: db/migrations/0005_indexes_rls_and_grants.sql
-- Depends on: 0001_roles_and_core.sql, 0002_telemetry_and_supply.sql,
--             0003_agent_and_operations.sql, 0004_triggers_and_invariants.sql
--
-- Transaction boundary:
--   Managed by the outer migration transaction so 0001..0005 execute atomically.
--
-- Trusted-backend RLS security boundary:
--   - RLS policies bind to transaction-local GUCs (`SET LOCAL app.current_site_id`,
--     `SET LOCAL app.current_user_id`, `SET LOCAL app.current_device_id`).
--   - These GUCs MUST be established exclusively by the trusted FastAPI backend
--     AFTER verifying Supabase JWKS JWT + site membership (or device HMAC secret).
--   - RLS protects against application query bugs, missing WHERE clauses, and
--     cross-tenant leakage within trusted backend transactions; it does NOT defend
--     against an attacker holding raw SQL credentials for `aqualoop_app` (who
--     could execute arbitrary SET LOCAL statements). Runtime credentials must
--     remain strictly server-side.
--
-- Explicit object-scoped revocations (Supabase-safe):
--   - Revocations target ONLY AquaLoop's 16 application tables and 18 trigger
--     functions so unrelated Supabase-managed objects (such as pre-existing
--     `public.rls_auto_enable()`) are never altered.
--   - Narrow ALTER DEFAULT PRIVILEGES statements for the current migration role
--     (`postgres`) on TABLES and FUNCTIONS are intentionally retained to counter
--     Supabase's default ACL on `postgres`-created tables (`anon=Dxtm`,
--     `authenticated=Dxtm`) and PostgreSQL's default `PUBLIC` EXECUTE on functions.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Operational Query Indexes (docs/DATABASE_SCHEMA.md Section 5.1)
-- ----------------------------------------------------------------------------
CREATE INDEX idx_memberships_user_site
    ON public.memberships (user_id, site_id);

CREATE INDEX idx_readings_site_tank_observed
    ON public.readings (site_id, tank_id, observed_at DESC);

CREATE INDEX idx_device_events_device_boot_seq
    ON public.device_events (device_id, observed_at DESC, boot_id DESC, sequence DESC);

CREATE INDEX idx_commands_poll_queue
    ON public.commands (site_id, pump_id, created_at ASC)
    WHERE status IN ('pending', 'dispatched');

CREATE INDEX idx_incidents_site_status_created
    ON public.incidents (site_id, status, created_at DESC);

CREATE INDEX idx_supply_events_site_expected
    ON public.supply_events (site_id, expected_at ASC);

CREATE INDEX idx_agent_runs_site_created
    ON public.agent_runs (site_id, created_at DESC);

CREATE INDEX idx_procurements_site_status_created
    ON public.procurements (site_id, status, created_at DESC);

CREATE INDEX idx_recovery_runs_pending
    ON public.recovery_runs (site_id, verify_after_utc ASC)
    WHERE status = 'pending_verification' AND verify_after_utc IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 16 application tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sites FORCE ROW LEVEL SECURITY;

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.tanks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tanks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices FORCE ROW LEVEL SECURITY;

ALTER TABLE public.device_tanks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tanks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.pumps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pumps FORCE ROW LEVEL SECURITY;

ALTER TABLE public.device_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_events FORCE ROW LEVEL SECURITY;

ALTER TABLE public.readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.readings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.supply_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supply_events FORCE ROW LEVEL SECURITY;

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers FORCE ROW LEVEL SECURITY;

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_runs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.agent_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_actions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.procurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurements FORCE ROW LEVEL SECURITY;

ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents FORCE ROW LEVEL SECURITY;

ALTER TABLE public.commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commands FORCE ROW LEVEL SECURITY;

ALTER TABLE public.recovery_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_runs FORCE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. RLS Policies for aqualoop_app (fail-closed when GUCs are unset or empty)
-- Zero policies are created for anon, authenticated, or PUBLIC.
-- ----------------------------------------------------------------------------

-- 3.1 memberships (non-recursive: never queries sites)
CREATE POLICY memberships_select_aqualoop_app
    ON public.memberships
    FOR SELECT
    TO aqualoop_app
    USING (
        user_id = nullif(current_setting('app.current_user_id', true), '')::uuid
        OR site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

CREATE POLICY memberships_insert_aqualoop_app
    ON public.memberships
    FOR INSERT
    TO aqualoop_app
    WITH CHECK (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

CREATE POLICY memberships_update_aqualoop_app
    ON public.memberships
    FOR UPDATE
    TO aqualoop_app
    USING (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    )
    WITH CHECK (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

CREATE POLICY memberships_delete_aqualoop_app
    ON public.memberships
    FOR DELETE
    TO aqualoop_app
    USING (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

-- 3.2 sites (SELECT allows site discovery via memberships; UPDATE requires site context)
CREATE POLICY sites_select_aqualoop_app
    ON public.sites
    FOR SELECT
    TO aqualoop_app
    USING (
        id = nullif(current_setting('app.current_site_id', true), '')::uuid
        OR EXISTS (
            SELECT 1
            FROM public.memberships AS m
            WHERE m.site_id = public.sites.id
              AND m.user_id = nullif(current_setting('app.current_user_id', true), '')::uuid
        )
    );

CREATE POLICY sites_update_aqualoop_app
    ON public.sites
    FOR UPDATE
    TO aqualoop_app
    USING (
        id = nullif(current_setting('app.current_site_id', true), '')::uuid
    )
    WITH CHECK (
        id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

-- 3.3 devices (SELECT allows single-device pre-auth lookup by app.current_device_id)
CREATE POLICY devices_select_aqualoop_app
    ON public.devices
    FOR SELECT
    TO aqualoop_app
    USING (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
        OR id = nullif(current_setting('app.current_device_id', true), '')::uuid
    );

CREATE POLICY devices_insert_aqualoop_app
    ON public.devices
    FOR INSERT
    TO aqualoop_app
    WITH CHECK (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

CREATE POLICY devices_update_aqualoop_app
    ON public.devices
    FOR UPDATE
    TO aqualoop_app
    USING (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    )
    WITH CHECK (
        site_id = nullif(current_setting('app.current_site_id', true), '')::uuid
    );

-- 3.4 All other 13 tenant-scoped operational tables
-- Note: table-level GRANTs in Section 5 further restrict write verbs (e.g., no
-- UPDATE/DELETE on append-only ledgers; no DELETE on mutable operational tables).
CREATE POLICY tanks_tenant_isolation_aqualoop_app
    ON public.tanks
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY device_tanks_tenant_isolation_aqualoop_app
    ON public.device_tanks
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY pumps_tenant_isolation_aqualoop_app
    ON public.pumps
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY device_events_tenant_isolation_aqualoop_app
    ON public.device_events
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY readings_tenant_isolation_aqualoop_app
    ON public.readings
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY supply_events_tenant_isolation_aqualoop_app
    ON public.supply_events
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY suppliers_tenant_isolation_aqualoop_app
    ON public.suppliers
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY agent_runs_tenant_isolation_aqualoop_app
    ON public.agent_runs
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY agent_actions_tenant_isolation_aqualoop_app
    ON public.agent_actions
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY procurements_tenant_isolation_aqualoop_app
    ON public.procurements
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY incidents_tenant_isolation_aqualoop_app
    ON public.incidents
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY commands_tenant_isolation_aqualoop_app
    ON public.commands
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

CREATE POLICY recovery_runs_tenant_isolation_aqualoop_app
    ON public.recovery_runs
    FOR ALL
    TO aqualoop_app
    USING (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid)
    WITH CHECK (site_id = nullif(current_setting('app.current_site_id', true), '')::uuid);

-- ----------------------------------------------------------------------------
-- 4. Explicit Application-Object Revocations (PostgREST default-deny)
-- Scoped strictly to AquaLoop's 16 tables and 18 trigger functions so unrelated
-- Supabase-managed objects (e.g., public.rls_auto_enable()) remain untouched.
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
    public.sites,
    public.memberships,
    public.tanks,
    public.devices,
    public.device_tanks,
    public.pumps,
    public.device_events,
    public.readings,
    public.supply_events,
    public.suppliers,
    public.agent_runs,
    public.agent_actions,
    public.procurements,
    public.incidents,
    public.commands,
    public.recovery_runs
    FROM PUBLIC, anon, authenticated, aqualoop_app;

REVOKE ALL ON FUNCTION public.fn_set_updated_at() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_sites_immutable_mode() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_memberships_preserve_last_manager() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_tanks_safe_update() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_devices_mode_isolation() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_pumps_topology() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_pumps_runtime_commissioning_guard() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_pumps_commissioning_invalidation() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_tanks_commissioning_invalidation() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_device_tanks_commissioning_invalidation() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_devices_commissioning_invalidation() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_readings_integrity() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_append_only_ledger_guard() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_agent_runs_state_transition() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_procurements_lifecycle() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_incidents_state_transition() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_commands_integrity() FROM PUBLIC, anon, authenticated, aqualoop_app;
REVOKE ALL ON FUNCTION public.fn_recovery_runs_integrity() FROM PUBLIC, anon, authenticated, aqualoop_app;

-- Intentionally retained default-privilege hardening for objects created in
-- public by the current migration role (`postgres`):
--   1. Counters Supabase's default ACL on `postgres`-created tables
--      (`anon=Dxtm`, `authenticated=Dxtm`).
--   2. Prevents PostgreSQL's default `PUBLIC` EXECUTE grant on future functions
--      created by `postgres`.
-- Does not alter `supabase_admin` default privileges or existing managed objects.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Explicit Least-Privilege Grants for restricted runtime role aqualoop_app
-- ----------------------------------------------------------------------------
REVOKE CREATE ON SCHEMA public FROM aqualoop_app;
GRANT USAGE ON SCHEMA public TO aqualoop_app;

-- sites: SELECT, UPDATE only (no INSERT/DELETE; site creation via admin CLI)
GRANT SELECT, UPDATE ON TABLE public.sites TO aqualoop_app;

-- memberships: SELECT, INSERT, UPDATE, DELETE (last manager protected by trigger)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.memberships TO aqualoop_app;

-- device_tanks: SELECT, INSERT, DELETE (manager sensor-to-tank mapping)
GRANT SELECT, INSERT, DELETE ON TABLE public.device_tanks TO aqualoop_app;

-- Operational mutable tables: SELECT, INSERT, UPDATE only (no DELETE)
GRANT SELECT, INSERT, UPDATE ON TABLE
    public.tanks,
    public.devices,
    public.pumps,
    public.supply_events,
    public.suppliers,
    public.agent_runs,
    public.procurements,
    public.incidents,
    public.commands,
    public.recovery_runs
    TO aqualoop_app;

-- Append-only immutable telemetry & audit ledgers: SELECT, INSERT only
GRANT SELECT, INSERT ON TABLE
    public.device_events,
    public.readings,
    public.agent_actions
    TO aqualoop_app;
