-- ============================================================================
-- Migration 0001: Restricted Runtime Role & Core Domain Tables
-- Project: AquaLoop AI (PostgreSQL 15+ / Supabase PostgreSQL 17.12)
-- Authoritative Contract: docs/DATABASE_SCHEMA.md (v1.0)
-- Location: db/migrations/0001_roles_and_core.sql
--
-- Transaction boundary:
--   Top-level BEGIN/COMMIT statements are intentionally omitted so the entire
--   0001..0005 initial migration set can execute inside one single atomic
--   transaction (e.g., via backend/scripts/apply_migrations.py or
--   `psql --single-transaction -v ON_ERROR_STOP=1`).
--
-- Supabase-managed PostgreSQL 17.12 compatibility notes:
--   - Executed exclusively by the migration/admin role (DATABASE_MIGRATION_URL).
--     On hosted Supabase, `postgres` is a non-superuser holding CREATEROLE,
--     CREATEDB, and BYPASSRLS (verified via read-only catalog inspection).
--   - In PostgreSQL 16/17, non-superusers cannot pass explicit SUPERUSER /
--     NOSUPERUSER or unheld REPLICATION / NOREPLICATION clauses to ALTER ROLE.
--     Therefore `aqualoop_app` is created/altered with LOGIN NOCREATEDB
--     NOCREATEROLE NOINHERIT NOBYPASSRLS (relying on PostgreSQL's built-in
--     false defaults for rolsuper/rolreplication), followed by a fail-closed
--     pg_roles + pg_auth_members assertion verifying ALL security attributes.
--   - Runtime password for `aqualoop_app` is NEVER embedded in migrations and
--     is provisioned out-of-band after migration commit.
--   - `pgcrypto` is pre-installed in schema `extensions` on Supabase;
--     `gen_random_uuid()` is also built into `pg_catalog` (PostgreSQL 13+).
--
-- Tables created (6 of 16):
--   1. public.sites
--   2. public.memberships
--   3. public.tanks
--   4. public.devices
--   5. public.device_tanks
--   6. public.pumps
-- ============================================================================

-- Ensure pgcrypto is available (harmless NOTICE on Supabase where extensions.pgcrypto exists).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Restricted runtime application role: aqualoop_app
-- No password is set here; credentials are provisioned separately after review.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'aqualoop_app'
    ) THEN
        CREATE ROLE aqualoop_app
            LOGIN
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOBYPASSRLS;
    END IF;
END
$$;

ALTER ROLE aqualoop_app WITH
    LOGIN
    NOCREATEDB
    NOCREATEROLE
    NOINHERIT
    NOBYPASSRLS;

-- Fail-closed assertion: verify all 7 role attributes and zero unintended memberships.
DO $$
DECLARE
    v_role RECORD;
    v_membership_count BIGINT;
BEGIN
    SELECT
        rolcanlogin,
        rolsuper,
        rolcreatedb,
        rolcreaterole,
        rolinherit,
        rolreplication,
        rolbypassrls
    INTO v_role
    FROM pg_catalog.pg_roles
    WHERE rolname = 'aqualoop_app';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROLE_AUDIT_FAILED: role aqualoop_app does not exist';
    END IF;

    IF v_role.rolcanlogin IS NOT TRUE
       OR v_role.rolsuper IS TRUE
       OR v_role.rolcreatedb IS TRUE
       OR v_role.rolcreaterole IS TRUE
       OR v_role.rolinherit IS TRUE
       OR v_role.rolreplication IS TRUE
       OR v_role.rolbypassrls IS TRUE
    THEN
        RAISE EXCEPTION
            'ROLE_AUDIT_FAILED: aqualoop_app has unsafe attributes (login=%, super=%, createdb=%, createrole=%, inherit=%, replication=%, bypassrls=%)',
            v_role.rolcanlogin,
            v_role.rolsuper,
            v_role.rolcreatedb,
            v_role.rolcreaterole,
            v_role.rolinherit,
            v_role.rolreplication,
            v_role.rolbypassrls;
    END IF;

    SELECT COUNT(*)
    INTO v_membership_count
    FROM pg_catalog.pg_auth_members AS am
    JOIN pg_catalog.pg_roles AS m ON m.oid = am.member
    WHERE m.rolname = 'aqualoop_app';

    IF v_membership_count > 0 THEN
        RAISE EXCEPTION
            'ROLE_AUDIT_FAILED: aqualoop_app must not be a member of any other role (found % memberships)',
            v_membership_count;
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. public.sites
-- ----------------------------------------------------------------------------
CREATE TABLE public.sites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    mode TEXT NOT NULL,
    reserve_liters NUMERIC(12,2) NOT NULL DEFAULT 0,
    forecast_horizon_hours NUMERIC(6,2) NOT NULL DEFAULT 24,
    forecast_lookback_hours NUMERIC(6,2) NOT NULL DEFAULT 24,
    forecast_min_coverage_minutes INTEGER NOT NULL DEFAULT 15,
    refill_noise_epsilon_liters NUMERIC(10,3) NOT NULL DEFAULT 0.050,
    fallback_demand_liters_per_hour NUMERIC(10,4) NULL,
    stale_threshold_seconds INTEGER NOT NULL DEFAULT 120,
    nonpotable_reuse_approved BOOLEAN NOT NULL DEFAULT false,
    nonpotable_demand_share NUMERIC(4,3) NOT NULL DEFAULT 0.000,
    approved_nonpotable_daily_cap_liters NUMERIC(12,2) NOT NULL DEFAULT 0,
    demo_scale_label TEXT NOT NULL DEFAULT 'bench_demo',
    timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_sites_name
        CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
    CONSTRAINT chk_sites_mode
        CHECK (mode IN ('real', 'simulation')),
    -- Finite numeric guards (< 'Infinity'::numeric rejects both Infinity and NaN in PG 14+).
    CONSTRAINT chk_sites_reserve_liters
        CHECK (reserve_liters >= 0 AND reserve_liters < 'Infinity'::numeric),
    CONSTRAINT chk_sites_forecast_horizon_hours
        CHECK (forecast_horizon_hours > 0 AND forecast_horizon_hours <= 168),
    CONSTRAINT chk_sites_forecast_lookback_hours
        CHECK (forecast_lookback_hours > 0 AND forecast_lookback_hours <= 168),
    CONSTRAINT chk_sites_forecast_min_coverage_minutes
        CHECK (forecast_min_coverage_minutes BETWEEN 5 AND 1440),
    CONSTRAINT chk_sites_refill_noise_epsilon_liters
        CHECK (refill_noise_epsilon_liters >= 0 AND refill_noise_epsilon_liters < 'Infinity'::numeric),
    CONSTRAINT chk_sites_fallback_demand_lph
        CHECK (
            fallback_demand_liters_per_hour IS NULL
            OR (
                fallback_demand_liters_per_hour > 0
                AND fallback_demand_liters_per_hour < 'Infinity'::numeric
            )
        ),
    CONSTRAINT chk_sites_stale_threshold_seconds
        CHECK (stale_threshold_seconds BETWEEN 10 AND 86400),
    CONSTRAINT chk_sites_nonpotable_demand_share
        CHECK (nonpotable_demand_share >= 0 AND nonpotable_demand_share <= 1),
    CONSTRAINT chk_sites_approved_nonpotable_daily_cap
        CHECK (
            approved_nonpotable_daily_cap_liters >= 0
            AND approved_nonpotable_daily_cap_liters < 'Infinity'::numeric
        ),
    CONSTRAINT chk_sites_demo_scale_label
        CHECK (char_length(trim(demo_scale_label)) BETWEEN 1 AND 64),
    CONSTRAINT chk_sites_timezone
        CHECK (char_length(trim(timezone)) BETWEEN 1 AND 64)
);

-- ----------------------------------------------------------------------------
-- 2. public.memberships
-- ----------------------------------------------------------------------------
CREATE TABLE public.memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_memberships_site_user
        UNIQUE (site_id, user_id),
    CONSTRAINT chk_memberships_role
        CHECK (role IN ('manager', 'resident'))
);

-- ----------------------------------------------------------------------------
-- 3. public.tanks
-- ----------------------------------------------------------------------------
CREATE TABLE public.tanks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    capacity_liters NUMERIC(12,2) NOT NULL,
    is_calibrated BOOLEAN NOT NULL DEFAULT false,
    calibration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    sensor_health TEXT NOT NULL DEFAULT 'unknown',
    sensor_health_observed_at TIMESTAMPTZ NULL,
    sensor_fault_reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_tanks_site_id
        UNIQUE (site_id, id),
    CONSTRAINT chk_tanks_name
        CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
    CONSTRAINT chk_tanks_kind
        CHECK (kind IN ('fresh', 'grey', 'recovered')),
    CONSTRAINT chk_tanks_capacity_liters
        CHECK (capacity_liters > 0 AND capacity_liters < 'Infinity'::numeric),
    CONSTRAINT chk_tanks_calibration_metadata_object
        CHECK (jsonb_typeof(calibration_metadata) = 'object'),
    CONSTRAINT chk_tanks_sensor_health
        CHECK (sensor_health IN ('ok', 'invalid', 'disconnected', 'unknown')),
    -- SQL 3VL-safe: invalid/disconnected states strictly require observed timestamp.
    CONSTRAINT chk_tanks_sensor_health_observed_at
        CHECK (
            (sensor_health IN ('invalid', 'disconnected') AND sensor_health_observed_at IS NOT NULL)
            OR sensor_health IN ('ok', 'unknown')
        )
);

-- ----------------------------------------------------------------------------
-- 4. public.devices
-- ----------------------------------------------------------------------------
CREATE TABLE public.devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    device_kind TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    firmware_version TEXT NULL,
    last_boot_id BIGINT NOT NULL DEFAULT 0,
    last_boot_session_id TEXT NULL,
    last_sequence BIGINT NOT NULL DEFAULT 0,
    last_state_observed_at TIMESTAMPTZ NULL,
    last_seen_at TIMESTAMPTZ NULL,
    safety_flags JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_faults JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_devices_site_id
        UNIQUE (site_id, id),
    CONSTRAINT chk_devices_name
        CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
    CONSTRAINT chk_devices_kind
        CHECK (device_kind IN ('esp32', 'virtual')),
    CONSTRAINT chk_devices_secret_hash_length
        CHECK (char_length(secret_hash) = 64),
    CONSTRAINT chk_devices_status
        CHECK (status IN ('active', 'revoked')),
    CONSTRAINT chk_devices_last_boot_id
        CHECK (last_boot_id >= 0),
    CONSTRAINT chk_devices_last_sequence
        CHECK (last_sequence >= 0),
    CONSTRAINT chk_devices_safety_flags_object
        CHECK (jsonb_typeof(safety_flags) = 'object'),
    CONSTRAINT chk_devices_last_faults_array
        CHECK (jsonb_typeof(last_faults) = 'array')
);

-- ----------------------------------------------------------------------------
-- 5. public.device_tanks (Device-to-Tank Authorization Assignment)
-- ----------------------------------------------------------------------------
CREATE TABLE public.device_tanks (
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    device_id UUID NOT NULL,
    tank_id UUID NOT NULL,
    sensor_channel TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT pk_device_tanks
        PRIMARY KEY (site_id, device_id, tank_id),
    CONSTRAINT uq_device_tanks_site_tank
        UNIQUE (site_id, tank_id),
    CONSTRAINT fk_device_tanks_device
        FOREIGN KEY (site_id, device_id) REFERENCES public.devices(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_device_tanks_tank
        FOREIGN KEY (site_id, tank_id) REFERENCES public.tanks(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_device_tanks_sensor_channel
        CHECK (sensor_channel IS NULL OR char_length(trim(sensor_channel)) BETWEEN 1 AND 40)
);

-- ----------------------------------------------------------------------------
-- 6. public.pumps
-- ----------------------------------------------------------------------------
CREATE TABLE public.pumps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    device_id UUID NOT NULL,
    name TEXT NOT NULL,
    pump_role TEXT NOT NULL,
    source_tank_id UUID NULL,
    destination_tank_id UUID NULL,
    max_runtime_seconds INTEGER NOT NULL DEFAULT 30,
    required_safety_sensors JSONB NOT NULL DEFAULT '["leak_probe"]'::jsonb,
    safety_sensors_verified BOOLEAN NOT NULL DEFAULT false,
    autonomous_allowed BOOLEAN NOT NULL DEFAULT false,
    commissioned_at TIMESTAMPTZ NULL,
    commissioned_by UUID NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    commissioning_evidence JSONB NULL,
    reported_status TEXT NOT NULL DEFAULT 'unknown',
    locked BOOLEAN NOT NULL DEFAULT false,
    lock_reason TEXT NULL,
    fault_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    stop_barrier_seq BIGINT NOT NULL DEFAULT 0,
    last_status_observed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_pumps_site_id
        UNIQUE (site_id, id),
    CONSTRAINT fk_pumps_device
        FOREIGN KEY (site_id, device_id) REFERENCES public.devices(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_pumps_source_tank
        FOREIGN KEY (site_id, source_tank_id) REFERENCES public.tanks(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_pumps_destination_tank
        FOREIGN KEY (site_id, destination_tank_id) REFERENCES public.tanks(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_pumps_name
        CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
    CONSTRAINT chk_pumps_role
        CHECK (pump_role IN ('bench_test', 'transfer', 'recovery')),
    CONSTRAINT chk_pumps_max_runtime_seconds
        CHECK (max_runtime_seconds BETWEEN 1 AND 600),
    CONSTRAINT chk_pumps_required_safety_sensors_array
        CHECK (jsonb_typeof(required_safety_sensors) = 'array'),
    CONSTRAINT chk_pumps_reported_status
        CHECK (reported_status IN ('off', 'on', 'unknown')),
    CONSTRAINT chk_pumps_fault_flags_array
        CHECK (jsonb_typeof(fault_flags) = 'array'),
    CONSTRAINT chk_pumps_stop_barrier_seq
        CHECK (stop_barrier_seq >= 0),
    CONSTRAINT chk_pumps_tank_attached
        CHECK (source_tank_id IS NOT NULL OR destination_tank_id IS NOT NULL),
    CONSTRAINT chk_pumps_distinct_tanks
        CHECK (source_tank_id IS DISTINCT FROM destination_tank_id),
    -- SQL 3VL-safe: all three commissioning fields are either all NULL or all non-empty valid values.
    CONSTRAINT chk_pumps_commissioning_tuple
        CHECK (
            (commissioned_at IS NULL AND commissioned_by IS NULL AND commissioning_evidence IS NULL)
            OR (
                commissioned_at IS NOT NULL
                AND commissioned_by IS NOT NULL
                AND commissioning_evidence IS NOT NULL
                AND jsonb_typeof(commissioning_evidence) = 'object'
                AND commissioning_evidence <> '{}'::jsonb
            )
        ),
    -- SQL 3VL-safe: autonomous START requires recovery role + verified safety sensors + commissioning.
    CONSTRAINT chk_pumps_autonomous_requires_commissioning
        CHECK (
            NOT autonomous_allowed
            OR (
                pump_role = 'recovery'
                AND safety_sensors_verified = true
                AND commissioned_at IS NOT NULL
            )
        )
);
