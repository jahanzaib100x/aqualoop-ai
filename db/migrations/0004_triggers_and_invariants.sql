-- ============================================================================
-- Migration 0004: Triggers & Database-Enforced Domain / Safety Invariants
-- Project: AquaLoop AI (PostgreSQL 15+ / Supabase PostgreSQL 17.12)
-- Authoritative Contract: docs/DATABASE_SCHEMA.md (v1.0, Section 4)
-- Location: db/migrations/0004_triggers_and_invariants.sql
-- Depends on: 0001_roles_and_core.sql, 0002_telemetry_and_supply.sql,
--             0003_agent_and_operations.sql
--
-- Transaction boundary:
--   Managed by the outer migration transaction so 0001..0005 execute atomically.
--
-- Trigger security policy (audited J15.4):
--   - SECURITY DEFINER (8 functions, strictly limited to contract-mandated
--     cross-table integrity and commissioning-invalidation triggers):
--       1. fn_memberships_preserve_last_manager
--       2. fn_tanks_safe_update
--       3. fn_devices_mode_isolation
--       4. fn_pumps_topology
--       5. fn_tanks_commissioning_invalidation
--       6. fn_device_tanks_commissioning_invalidation
--       7. fn_devices_commissioning_invalidation
--       8. fn_readings_integrity
--     Every SECURITY DEFINER function pins `SET search_path = public, pg_temp`,
--     schema-qualifies all table references, and executes zero dynamic SQL.
--   - SECURITY INVOKER (10 functions, used wherever cross-role bypass is not
--     required — including role-sensitive commissioning guards and same-site
--     BEFORE INSERT operational validators so RLS runs without cross-tenant
--     existence oracles):
--       1. fn_set_updated_at (SET search_path = pg_catalog)
--       2. fn_sites_immutable_mode
--       3. fn_pumps_runtime_commissioning_guard
--       4. fn_pumps_commissioning_invalidation
--       5. fn_append_only_ledger_guard
--       6. fn_agent_runs_state_transition
--       7. fn_procurements_lifecycle
--       8. fn_incidents_state_transition
--       9. fn_commands_integrity
--      10. fn_recovery_runs_integrity
--   - EXECUTE on all 18 trigger functions is explicitly revoked from PUBLIC,
--     anon, authenticated, and aqualoop_app in 0005_indexes_rls_and_grants.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Shared updated_at timestamp maintenance (SECURITY INVOKER)
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sites_set_updated_at
    BEFORE UPDATE ON public.sites
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_set_updated_at();

CREATE TRIGGER trg_tanks_set_updated_at
    BEFORE UPDATE ON public.tanks
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_set_updated_at();

CREATE TRIGGER trg_devices_set_updated_at
    BEFORE UPDATE ON public.devices
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_set_updated_at();

CREATE TRIGGER trg_pumps_set_updated_at
    BEFORE UPDATE ON public.pumps
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_set_updated_at();

CREATE TRIGGER trg_supply_events_set_updated_at
    BEFORE UPDATE ON public.supply_events
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_set_updated_at();

CREATE TRIGGER trg_suppliers_set_updated_at
    BEFORE UPDATE ON public.suppliers
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_set_updated_at();

-- ----------------------------------------------------------------------------
-- 1. trg_sites_immutable_mode (SECURITY INVOKER)
-- Blocks mutating sites.mode after site creation.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_sites_immutable_mode()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.mode IS DISTINCT FROM OLD.mode THEN
        RAISE EXCEPTION 'SITE_MODE_IMMUTABLE: sites.mode cannot be changed after creation'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sites_immutable_mode
    BEFORE UPDATE ON public.sites
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_sites_immutable_mode();

-- ----------------------------------------------------------------------------
-- 2. trg_memberships_preserve_last_manager (SECURITY DEFINER)
-- Locks parent sites row FOR UPDATE to serialize concurrent manager changes
-- and atomically prevents removing, moving, or demoting the final manager
-- (including under auth.users ON DELETE CASCADE without app.current_site_id).
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_memberships_preserve_last_manager()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_remaining_managers BIGINT;
BEGIN
    IF OLD.role = 'manager' AND (
        TG_OP = 'DELETE'
        OR NEW.role IS DISTINCT FROM 'manager'
        OR NEW.site_id IS DISTINCT FROM OLD.site_id
    ) THEN
        PERFORM 1
        FROM public.sites AS s
        WHERE s.id = OLD.site_id
        FOR UPDATE;

        SELECT COUNT(*)
        INTO v_remaining_managers
        FROM public.memberships AS m
        WHERE m.site_id = OLD.site_id
          AND m.role = 'manager'
          AND m.id <> OLD.id;

        IF v_remaining_managers < 1 THEN
            RAISE EXCEPTION 'LAST_MANAGER_PROTECTED: site % must retain at least one manager', OLD.site_id
                USING ERRCODE = 'restrict_violation';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_memberships_preserve_last_manager
    BEFORE UPDATE OR DELETE ON public.memberships
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_memberships_preserve_last_manager();

-- ----------------------------------------------------------------------------
-- 3. trg_tanks_safe_update (SECURITY DEFINER)
-- Blocks changing tanks.site_id or tanks.kind; prevents lowering
-- capacity_liters below historical MAX(readings.liters).
-- Serializes against concurrent reading inserts via FOR SHARE OF t in
-- fn_readings_integrity() vs UPDATE's row lock on public.tanks.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_tanks_safe_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_max_historical_liters NUMERIC(12,2);
BEGIN
    IF NEW.site_id IS DISTINCT FROM OLD.site_id THEN
        RAISE EXCEPTION 'TANK_SITE_IMMUTABLE: tanks.site_id cannot be changed'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.kind IS DISTINCT FROM OLD.kind THEN
        RAISE EXCEPTION 'TANK_KIND_IMMUTABLE: tanks.kind cannot be changed after creation'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.capacity_liters < OLD.capacity_liters THEN
        SELECT COALESCE(MAX(r.liters), 0)
        INTO v_max_historical_liters
        FROM public.readings AS r
        WHERE r.site_id = NEW.site_id
          AND r.tank_id = NEW.id;

        IF NEW.capacity_liters < v_max_historical_liters THEN
            RAISE EXCEPTION
                'CAPACITY_BELOW_HISTORICAL_MAX: capacity_liters (%) is below historical max reading (%)',
                NEW.capacity_liters,
                v_max_historical_liters
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_tanks_safe_update
    BEFORE UPDATE ON public.tanks
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_tanks_safe_update();

-- ----------------------------------------------------------------------------
-- 4. trg_devices_mode_isolation (SECURITY DEFINER)
-- Enforces esp32 <-> real and virtual <-> simulation isolation and immutability.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_devices_mode_isolation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_site_mode TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.site_id IS DISTINCT FROM OLD.site_id THEN
            RAISE EXCEPTION 'DEVICE_SITE_IMMUTABLE: devices.site_id cannot be changed'
                USING ERRCODE = 'check_violation';
        END IF;

        IF NEW.device_kind IS DISTINCT FROM OLD.device_kind THEN
            RAISE EXCEPTION 'DEVICE_KIND_IMMUTABLE: devices.device_kind cannot be changed after creation'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    SELECT s.mode
    INTO v_site_mode
    FROM public.sites AS s
    WHERE s.id = NEW.site_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SITE_NOT_FOUND: referenced site does not exist'
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF v_site_mode = 'real' AND NEW.device_kind <> 'esp32' THEN
        RAISE EXCEPTION 'MODE_ISOLATION_VIOLATION: real sites only allow esp32 devices'
            USING ERRCODE = 'check_violation';
    END IF;

    IF v_site_mode = 'simulation' AND NEW.device_kind <> 'virtual' THEN
        RAISE EXCEPTION 'MODE_ISOLATION_VIOLATION: simulation sites only allow virtual devices'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_devices_mode_isolation
    BEFORE INSERT OR UPDATE ON public.devices
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_devices_mode_isolation();

-- ----------------------------------------------------------------------------
-- 5a. trg_pumps_topology (SECURITY DEFINER)
-- Blocks grey/recovered -> fresh cross-connections, enforces grey -> recovered
-- for recovery pumps, keeps site_id immutable, and keeps stop_barrier_seq
-- monotonically non-decreasing.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_pumps_topology()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_source_kind TEXT;
    v_dest_kind TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.site_id IS DISTINCT FROM OLD.site_id THEN
            RAISE EXCEPTION 'PUMP_SITE_IMMUTABLE: pumps.site_id cannot be changed'
                USING ERRCODE = 'check_violation';
        END IF;

        IF NEW.stop_barrier_seq < OLD.stop_barrier_seq THEN
            RAISE EXCEPTION 'STOP_BARRIER_REGRESSION: pumps.stop_barrier_seq cannot decrease'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    IF NEW.source_tank_id IS NOT NULL THEN
        SELECT t.kind
        INTO v_source_kind
        FROM public.tanks AS t
        WHERE t.site_id = NEW.site_id
          AND t.id = NEW.source_tank_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'SOURCE_TANK_NOT_FOUND: source tank does not belong to target site'
                USING ERRCODE = 'foreign_key_violation';
        END IF;
    END IF;

    IF NEW.destination_tank_id IS NOT NULL THEN
        SELECT t.kind
        INTO v_dest_kind
        FROM public.tanks AS t
        WHERE t.site_id = NEW.site_id
          AND t.id = NEW.destination_tank_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'DESTINATION_TANK_NOT_FOUND: destination tank does not belong to target site'
                USING ERRCODE = 'foreign_key_violation';
        END IF;
    END IF;

    IF v_source_kind IN ('grey', 'recovered') AND v_dest_kind = 'fresh' THEN
        RAISE EXCEPTION
            'POTABLE_CROSS_CONNECTION_FORBIDDEN: cannot connect % source tank to fresh destination tank',
            v_source_kind
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.pump_role = 'recovery' THEN
        IF v_source_kind IS DISTINCT FROM 'grey' OR v_dest_kind IS DISTINCT FROM 'recovered' THEN
            RAISE EXCEPTION
                'INVALID_RECOVERY_TOPOLOGY: recovery pumps require a grey source tank and recovered destination tank'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pumps_topology
    BEFORE INSERT OR UPDATE ON public.pumps
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_pumps_topology();

-- ----------------------------------------------------------------------------
-- 5b. trg_pumps_runtime_commissioning_guard (SECURITY INVOKER)
-- Evaluates current_user = 'aqualoop_app' against the actual runtime role.
-- Forbids the runtime role from enabling autonomous_allowed, verifying safety
-- sensors, or setting/altering commissioning evidence; allows disarming and
-- normal telemetry/stop_barrier_seq updates on already-commissioned pumps.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_pumps_runtime_commissioning_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF current_user = 'aqualoop_app' THEN
        IF TG_OP = 'INSERT' THEN
            IF NEW.autonomous_allowed IS TRUE
               OR NEW.safety_sensors_verified IS TRUE
               OR NEW.commissioned_at IS NOT NULL
               OR NEW.commissioned_by IS NOT NULL
               OR NEW.commissioning_evidence IS NOT NULL
            THEN
                RAISE EXCEPTION
                    'COMMISSIONING_CLI_REQUIRED: runtime role aqualoop_app cannot create commissioned or autonomous pumps'
                    USING ERRCODE = 'insufficient_privilege';
            END IF;
        ELSIF TG_OP = 'UPDATE' THEN
            IF (NEW.autonomous_allowed IS TRUE AND OLD.autonomous_allowed IS DISTINCT FROM TRUE)
               OR (NEW.safety_sensors_verified IS TRUE AND OLD.safety_sensors_verified IS DISTINCT FROM TRUE)
               OR (NEW.commissioned_at IS NOT NULL AND NEW.commissioned_at IS DISTINCT FROM OLD.commissioned_at)
               OR (NEW.commissioned_by IS NOT NULL AND NEW.commissioned_by IS DISTINCT FROM OLD.commissioned_by)
               OR (NEW.commissioning_evidence IS NOT NULL AND NEW.commissioning_evidence IS DISTINCT FROM OLD.commissioning_evidence)
            THEN
                RAISE EXCEPTION
                    'COMMISSIONING_CLI_REQUIRED: runtime role aqualoop_app cannot arm autonomous_allowed or modify commissioning fields'
                    USING ERRCODE = 'insufficient_privilege';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pumps_runtime_commissioning_guard
    BEFORE INSERT OR UPDATE ON public.pumps
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_pumps_runtime_commissioning_guard();

-- ----------------------------------------------------------------------------
-- 5c. trg_commissioning_invalidation
--   - On public.pumps: SECURITY INVOKER (single-row BEFORE UPDATE; no table
--     queries; evaluates current_user accurately to cooperate with 5b).
--   - On public.tanks, public.device_tanks, public.devices: SECURITY DEFINER
--     (cross-table AFTER triggers that deterministically disarm linked pumps).
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_pumps_commissioning_invalidation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_safety_config_changed BOOLEAN;
    v_was_or_is_commissioned BOOLEAN;
    v_runtime_attempting_commission_write BOOLEAN;
    v_fresh_admin_recommission BOOLEAN;
BEGIN
    v_safety_config_changed := (
        NEW.device_id IS DISTINCT FROM OLD.device_id
        OR NEW.pump_role IS DISTINCT FROM OLD.pump_role
        OR NEW.source_tank_id IS DISTINCT FROM OLD.source_tank_id
        OR NEW.destination_tank_id IS DISTINCT FROM OLD.destination_tank_id
        OR NEW.required_safety_sensors IS DISTINCT FROM OLD.required_safety_sensors
        OR NEW.max_runtime_seconds IS DISTINCT FROM OLD.max_runtime_seconds
    );

    IF NOT v_safety_config_changed THEN
        RETURN NEW;
    END IF;

    v_was_or_is_commissioned := (
        OLD.autonomous_allowed IS TRUE
        OR OLD.safety_sensors_verified IS TRUE
        OR OLD.commissioned_at IS NOT NULL
        OR OLD.commissioned_by IS NOT NULL
        OR OLD.commissioning_evidence IS NOT NULL
        OR NEW.autonomous_allowed IS TRUE
        OR NEW.safety_sensors_verified IS TRUE
        OR NEW.commissioned_at IS NOT NULL
        OR NEW.commissioned_by IS NOT NULL
        OR NEW.commissioning_evidence IS NOT NULL
    );

    -- If aqualoop_app attempts an illegal commissioning write alongside a safety
    -- config edit, pass NEW through so trg_pumps_runtime_commissioning_guard
    -- (which sorts alphabetically after this trigger) raises insufficient_privilege.
    v_runtime_attempting_commission_write := (
        current_user = 'aqualoop_app'
        AND (
            (NEW.autonomous_allowed IS TRUE AND OLD.autonomous_allowed IS DISTINCT FROM TRUE)
            OR (NEW.safety_sensors_verified IS TRUE AND OLD.safety_sensors_verified IS DISTINCT FROM TRUE)
            OR (NEW.commissioned_at IS NOT NULL AND NEW.commissioned_at IS DISTINCT FROM OLD.commissioned_at)
            OR (NEW.commissioned_by IS NOT NULL AND NEW.commissioned_by IS DISTINCT FROM OLD.commissioned_by)
            OR (NEW.commissioning_evidence IS NOT NULL AND NEW.commissioning_evidence IS DISTINCT FROM OLD.commissioning_evidence)
        )
    );

    -- Admin CLI re-commissioning is permitted only with a fresh commissioned_at timestamp.
    v_fresh_admin_recommission := (
        current_user <> 'aqualoop_app'
        AND NEW.commissioned_at IS NOT NULL
        AND NEW.commissioned_at IS DISTINCT FROM OLD.commissioned_at
    );

    IF v_was_or_is_commissioned
       AND NOT v_runtime_attempting_commission_write
       AND NOT v_fresh_admin_recommission
    THEN
        NEW.autonomous_allowed := false;
        NEW.safety_sensors_verified := false;
        NEW.commissioned_at := NULL;
        NEW.commissioned_by := NULL;
        NEW.commissioning_evidence := NULL;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_commissioning_invalidation
    BEFORE UPDATE ON public.pumps
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_pumps_commissioning_invalidation();

CREATE FUNCTION public.fn_tanks_commissioning_invalidation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.is_calibrated IS DISTINCT FROM OLD.is_calibrated
       OR NEW.calibration_metadata IS DISTINCT FROM OLD.calibration_metadata
       OR NEW.capacity_liters IS DISTINCT FROM OLD.capacity_liters
    THEN
        UPDATE public.pumps AS p
        SET autonomous_allowed = false,
            safety_sensors_verified = false,
            commissioned_at = NULL,
            commissioned_by = NULL,
            commissioning_evidence = NULL,
            updated_at = now()
        WHERE p.site_id = NEW.site_id
          AND (p.source_tank_id = NEW.id OR p.destination_tank_id = NEW.id)
          AND (
              p.autonomous_allowed IS TRUE
              OR p.safety_sensors_verified IS TRUE
              OR p.commissioned_at IS NOT NULL
              OR p.commissioned_by IS NOT NULL
              OR p.commissioning_evidence IS NOT NULL
          );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_commissioning_invalidation
    AFTER UPDATE ON public.tanks
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_tanks_commissioning_invalidation();

CREATE FUNCTION public.fn_device_tanks_commissioning_invalidation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        UPDATE public.pumps AS p
        SET autonomous_allowed = false,
            safety_sensors_verified = false,
            commissioned_at = NULL,
            commissioned_by = NULL,
            commissioning_evidence = NULL,
            updated_at = now()
        WHERE p.site_id = NEW.site_id
          AND (
              p.device_id = NEW.device_id
              OR p.source_tank_id = NEW.tank_id
              OR p.destination_tank_id = NEW.tank_id
          )
          AND (
              p.autonomous_allowed IS TRUE
              OR p.safety_sensors_verified IS TRUE
              OR p.commissioned_at IS NOT NULL
              OR p.commissioned_by IS NOT NULL
              OR p.commissioning_evidence IS NOT NULL
          );
    END IF;

    IF TG_OP IN ('DELETE', 'UPDATE') THEN
        UPDATE public.pumps AS p
        SET autonomous_allowed = false,
            safety_sensors_verified = false,
            commissioned_at = NULL,
            commissioned_by = NULL,
            commissioning_evidence = NULL,
            updated_at = now()
        WHERE p.site_id = OLD.site_id
          AND (
              p.device_id = OLD.device_id
              OR p.source_tank_id = OLD.tank_id
              OR p.destination_tank_id = OLD.tank_id
          )
          AND (
              p.autonomous_allowed IS TRUE
              OR p.safety_sensors_verified IS TRUE
              OR p.commissioned_at IS NOT NULL
              OR p.commissioned_by IS NOT NULL
              OR p.commissioning_evidence IS NOT NULL
          );
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_commissioning_invalidation
    AFTER INSERT OR UPDATE OR DELETE ON public.device_tanks
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_device_tanks_commissioning_invalidation();

CREATE FUNCTION public.fn_devices_commissioning_invalidation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.status = 'revoked' AND OLD.status IS DISTINCT FROM 'revoked' THEN
        UPDATE public.pumps AS p
        SET autonomous_allowed = false,
            safety_sensors_verified = false,
            commissioned_at = NULL,
            commissioned_by = NULL,
            commissioning_evidence = NULL,
            updated_at = now()
        WHERE p.site_id = NEW.site_id
          AND p.device_id = NEW.id
          AND (
              p.autonomous_allowed IS TRUE
              OR p.safety_sensors_verified IS TRUE
              OR p.commissioned_at IS NOT NULL
              OR p.commissioned_by IS NOT NULL
              OR p.commissioning_evidence IS NOT NULL
          );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_commissioning_invalidation
    AFTER UPDATE ON public.devices
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_devices_commissioning_invalidation();

-- ----------------------------------------------------------------------------
-- 6. trg_readings_integrity (SECURITY DEFINER)
-- Enforces liters <= tank.capacity_liters (with FOR SHARE OF t to serialize
-- against concurrent tank capacity decreases), real/simulation mode isolation,
-- and device_tanks assignment when device_id IS NOT NULL.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_readings_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_capacity_liters NUMERIC(12,2);
    v_site_mode TEXT;
    v_assigned BOOLEAN;
BEGIN
    SELECT t.capacity_liters, s.mode
    INTO v_capacity_liters, v_site_mode
    FROM public.tanks AS t
    JOIN public.sites AS s ON s.id = t.site_id
    WHERE t.site_id = NEW.site_id
      AND t.id = NEW.tank_id
    FOR SHARE OF t;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'TANK_NOT_FOUND: tank does not belong to target site'
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.liters > v_capacity_liters THEN
        RAISE EXCEPTION 'READING_EXCEEDS_TANK_CAPACITY: liters (%) exceeds tank capacity (%)',
            NEW.liters, v_capacity_liters
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.source = 'sensor' AND v_site_mode <> 'real' THEN
        RAISE EXCEPTION 'MODE_ISOLATION_VIOLATION: sensor readings are only permitted on real sites'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.source = 'simulated' AND v_site_mode <> 'simulation' THEN
        RAISE EXCEPTION 'MODE_ISOLATION_VIOLATION: simulated readings are only permitted on simulation sites'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.device_id IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1
            FROM public.device_tanks AS dt
            WHERE dt.site_id = NEW.site_id
              AND dt.device_id = NEW.device_id
              AND dt.tank_id = NEW.tank_id
        )
        INTO v_assigned;

        IF NOT v_assigned THEN
            RAISE EXCEPTION 'DEVICE_TANK_UNASSIGNED: device is not assigned to target tank'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_readings_integrity
    BEFORE INSERT ON public.readings
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_readings_integrity();

-- ----------------------------------------------------------------------------
-- 7. Append-only ledger guards (SECURITY INVOKER, defense-in-depth with grants)
-- Blocks UPDATE unconditionally on device_events, readings, and agent_actions,
-- and blocks runtime aqualoop_app DELETE attempts in addition to revoked grants.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_append_only_ledger_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'APPEND_ONLY_VIOLATION: table %.% is append-only and cannot be updated',
            TG_TABLE_SCHEMA, TG_TABLE_NAME
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF TG_OP = 'DELETE' AND current_user = 'aqualoop_app' THEN
        RAISE EXCEPTION 'APPEND_ONLY_VIOLATION: runtime role aqualoop_app cannot delete from %.%',
            TG_TABLE_SCHEMA, TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN OLD;
END;
$$;

CREATE TRIGGER trg_device_events_append_only
    BEFORE UPDATE OR DELETE ON public.device_events
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_append_only_ledger_guard();

CREATE TRIGGER trg_readings_append_only
    BEFORE UPDATE OR DELETE ON public.readings
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_append_only_ledger_guard();

CREATE TRIGGER trg_agent_actions_append_only
    BEFORE UPDATE OR DELETE ON public.agent_actions
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_append_only_ledger_guard();

-- ----------------------------------------------------------------------------
-- 8. Operational lifecycle & state-transition invariants (all SECURITY INVOKER)
-- Running as SECURITY INVOKER ensures BEFORE INSERT checks respect FORCE RLS
-- under aqualoop_app without creating cross-tenant existence oracles, while
-- continuing to operate cleanly under the BYPASSRLS admin role.
-- ----------------------------------------------------------------------------
CREATE FUNCTION public.fn_agent_runs_state_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.site_id IS DISTINCT FROM OLD.site_id
       OR NEW.trigger IS DISTINCT FROM OLD.trigger
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_payload_hash IS DISTINCT FROM OLD.request_payload_hash
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'AGENT_RUN_IMMUTABLE_FIELD: immutable agent_runs metadata cannot be modified'
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status IN ('completed', 'failed', 'timed_out', 'debounced')
       AND NEW.status IS DISTINCT FROM OLD.status
    THEN
        RAISE EXCEPTION 'INVALID_AGENT_RUN_TRANSITION: cannot transition terminal status % to %',
            OLD.status, NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'running' AND NEW.status IN ('queued', 'debounced') THEN
        RAISE EXCEPTION 'INVALID_AGENT_RUN_TRANSITION: cannot regress running status to %', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_agent_runs_state_transition
    BEFORE UPDATE ON public.agent_runs
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_agent_runs_state_transition();

CREATE FUNCTION public.fn_procurements_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prior_status TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.supersedes_id IS NOT NULL THEN
            SELECT p.status
            INTO v_prior_status
            FROM public.procurements AS p
            WHERE p.site_id = NEW.site_id
              AND p.id = NEW.supersedes_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'SUPERSEDED_PROCUREMENT_NOT_FOUND: superseded procurement not found in authorized site'
                    USING ERRCODE = 'foreign_key_violation';
            END IF;

            IF v_prior_status <> 'superseded' THEN
                RAISE EXCEPTION
                    'INVALID_PROCUREMENT_SUPERSESSION: prior procurement must be marked superseded before inserting replacement'
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- UPDATE path
    IF NEW.site_id IS DISTINCT FROM OLD.site_id
       OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
       OR NEW.run_id IS DISTINCT FROM OLD.run_id
       OR NEW.liters IS DISTINCT FROM OLD.liters
       OR NEW.estimated_cost_pkr IS DISTINCT FROM OLD.estimated_cost_pkr
       OR NEW.shortfall_snapshot_liters IS DISTINCT FROM OLD.shortfall_snapshot_liters
       OR NEW.shortage_fingerprint IS DISTINCT FROM OLD.shortage_fingerprint
       OR NEW.arrival_feasibility IS DISTINCT FROM OLD.arrival_feasibility
       OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_payload_hash IS DISTINCT FROM OLD.request_payload_hash
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'PROCUREMENT_IMMUTABLE_FIELD: procurement terms cannot be altered after creation'
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status IN ('approved', 'rejected', 'superseded') THEN
        RAISE EXCEPTION 'PROCUREMENT_ALREADY_DECIDED: procurement in terminal status % cannot be modified',
            OLD.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'draft' AND NEW.status NOT IN ('draft', 'approved', 'rejected', 'superseded') THEN
        RAISE EXCEPTION 'INVALID_PROCUREMENT_TRANSITION: invalid transition from % to %',
            OLD.status, NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_procurements_lifecycle
    BEFORE INSERT OR UPDATE ON public.procurements
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_procurements_lifecycle();

CREATE FUNCTION public.fn_incidents_state_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.site_id IS DISTINCT FROM OLD.site_id
       OR NEW.type IS DISTINCT FROM OLD.type
       OR NEW.run_id IS DISTINCT FROM OLD.run_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'INCIDENT_IMMUTABLE_FIELD: immutable incident fields cannot be modified'
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'resolved' THEN
        RAISE EXCEPTION 'INCIDENT_ALREADY_RESOLVED: resolved incident cannot be modified or reopened'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_incidents_state_transition
    BEFORE UPDATE ON public.incidents
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_incidents_state_transition();

CREATE FUNCTION public.fn_commands_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_max_runtime_seconds INTEGER;
    v_pump_stop_barrier_seq BIGINT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        -- FOR SHARE serializes against concurrent STOP barrier increments on public.pumps
        -- while remaining compatible with an existing FOR UPDATE lock in the same transaction.
        SELECT p.max_runtime_seconds, p.stop_barrier_seq
        INTO v_max_runtime_seconds, v_pump_stop_barrier_seq
        FROM public.pumps AS p
        WHERE p.site_id = NEW.site_id
          AND p.id = NEW.pump_id
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'PUMP_NOT_FOUND: pump not found in authorized site'
                USING ERRCODE = 'foreign_key_violation';
        END IF;

        IF NEW.action = 'start' AND NEW.duration_seconds > v_max_runtime_seconds THEN
            RAISE EXCEPTION
                'COMMAND_DURATION_EXCEEDS_PUMP_LIMIT: duration_seconds (%) exceeds pump max_runtime_seconds (%)',
                NEW.duration_seconds,
                v_max_runtime_seconds
                USING ERRCODE = 'check_violation';
        END IF;

        -- Exact equality prevents both stale STARTs (<) and forged future barriers (>)
        -- that would bypass subsequent STOP invalidation on the ESP32.
        IF NEW.stop_barrier_seq <> v_pump_stop_barrier_seq THEN
            RAISE EXCEPTION
                'STOP_BARRIER_SEQ_MISMATCH: command stop_barrier_seq (%) must match current pump stop_barrier_seq (%)',
                NEW.stop_barrier_seq,
                v_pump_stop_barrier_seq
                USING ERRCODE = 'check_violation';
        END IF;

        RETURN NEW;
    END IF;

    -- UPDATE path
    IF NEW.site_id IS DISTINCT FROM OLD.site_id
       OR NEW.pump_id IS DISTINCT FROM OLD.pump_id
       OR NEW.action IS DISTINCT FROM OLD.action
       OR NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds
       OR NEW.stop_barrier_seq IS DISTINCT FROM OLD.stop_barrier_seq
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_payload_hash IS DISTINCT FROM OLD.request_payload_hash
       OR NEW.run_id IS DISTINCT FROM OLD.run_id
       OR NEW.issued_by IS DISTINCT FROM OLD.issued_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'COMMAND_IMMUTABLE_FIELD: immutable command fields cannot be modified'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.dispatch_attempts < OLD.dispatch_attempts THEN
        RAISE EXCEPTION 'COMMAND_DISPATCH_REGRESSION: dispatch_attempts cannot decrease'
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status IN ('rejected', 'completed', 'failed', 'expired', 'cancelled')
       AND NEW.status IS DISTINCT FROM OLD.status
    THEN
        RAISE EXCEPTION 'INVALID_COMMAND_TRANSITION: cannot transition terminal command status % to %',
            OLD.status, NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'pending'
       AND NEW.status NOT IN ('pending', 'dispatched', 'expired', 'cancelled')
    THEN
        RAISE EXCEPTION 'INVALID_COMMAND_TRANSITION: cannot transition command from pending to %', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'dispatched'
       AND NEW.status NOT IN ('dispatched', 'accepted', 'rejected', 'completed', 'failed', 'expired', 'cancelled')
    THEN
        RAISE EXCEPTION 'INVALID_COMMAND_TRANSITION: cannot transition command from dispatched to %', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'accepted'
       AND NEW.status NOT IN ('accepted', 'completed', 'failed')
    THEN
        RAISE EXCEPTION 'INVALID_COMMAND_TRANSITION: cannot transition command from accepted to %', NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_commands_integrity
    BEFORE INSERT OR UPDATE ON public.commands
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_commands_integrity();

CREATE FUNCTION public.fn_recovery_runs_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_cmd_action TEXT;
    v_pump_role TEXT;
    v_pump_source_tank_id UUID;
    v_pump_dest_tank_id UUID;
    v_source_kind TEXT;
    v_source_capacity NUMERIC(12,2);
    v_dest_kind TEXT;
    v_dest_capacity NUMERIC(12,2);
BEGIN
    IF TG_OP = 'INSERT' THEN
        -- Validate command & recovery pump topology at creation time so later pump
        -- reconfiguration cannot trap an in-flight recovery run in pending_verification.
        SELECT c.action, p.pump_role, p.source_tank_id, p.destination_tank_id
        INTO v_cmd_action, v_pump_role, v_pump_source_tank_id, v_pump_dest_tank_id
        FROM public.commands AS c
        JOIN public.pumps AS p
          ON p.site_id = c.site_id
         AND p.id = c.pump_id
        WHERE c.site_id = NEW.site_id
          AND c.id = NEW.command_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'RECOVERY_COMMAND_NOT_FOUND: command not found in authorized site'
                USING ERRCODE = 'foreign_key_violation';
        END IF;

        IF v_cmd_action <> 'start' OR v_pump_role <> 'recovery' THEN
            RAISE EXCEPTION 'INVALID_RECOVERY_COMMAND: recovery_runs require a start command on a recovery pump'
                USING ERRCODE = 'check_violation';
        END IF;

        IF NEW.source_tank_id IS DISTINCT FROM v_pump_source_tank_id
           OR NEW.destination_tank_id IS DISTINCT FROM v_pump_dest_tank_id
        THEN
            RAISE EXCEPTION 'RECOVERY_TANK_MISMATCH: recovery_runs tanks must match the recovery pump topology'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        -- UPDATE path
        IF NEW.site_id IS DISTINCT FROM OLD.site_id
           OR NEW.command_id IS DISTINCT FROM OLD.command_id
           OR NEW.source_tank_id IS DISTINCT FROM OLD.source_tank_id
           OR NEW.destination_tank_id IS DISTINCT FROM OLD.destination_tank_id
           OR NEW.created_at IS DISTINCT FROM OLD.created_at
        THEN
            RAISE EXCEPTION 'RECOVERY_RUN_IMMUTABLE_FIELD: immutable recovery_runs identity fields cannot be modified'
                USING ERRCODE = 'check_violation';
        END IF;

        IF OLD.status IN ('verified', 'partial', 'unverified', 'failed')
           AND NEW.status IS DISTINCT FROM OLD.status
        THEN
            RAISE EXCEPTION 'INVALID_RECOVERY_TRANSITION: cannot transition terminal recovery status % to %',
                OLD.status, NEW.status
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    SELECT t.kind, t.capacity_liters
    INTO v_source_kind, v_source_capacity
    FROM public.tanks AS t
    WHERE t.site_id = NEW.site_id
      AND t.id = NEW.source_tank_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'RECOVERY_SOURCE_TANK_NOT_FOUND: source tank not found in authorized site'
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    SELECT t.kind, t.capacity_liters
    INTO v_dest_kind, v_dest_capacity
    FROM public.tanks AS t
    WHERE t.site_id = NEW.site_id
      AND t.id = NEW.destination_tank_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'RECOVERY_DEST_TANK_NOT_FOUND: destination tank not found in authorized site'
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF v_source_kind IS DISTINCT FROM 'grey' OR v_dest_kind IS DISTINCT FROM 'recovered' THEN
        RAISE EXCEPTION 'INVALID_RECOVERY_TOPOLOGY: recovery_runs require grey source and recovered destination tanks'
            USING ERRCODE = 'check_violation';
    END IF;

    IF (NEW.source_before_liters IS NOT NULL AND NEW.source_before_liters > v_source_capacity)
       OR (NEW.source_after_liters IS NOT NULL AND NEW.source_after_liters > v_source_capacity)
       OR (NEW.destination_before_liters IS NOT NULL AND NEW.destination_before_liters > v_dest_capacity)
       OR (NEW.destination_after_liters IS NOT NULL AND NEW.destination_after_liters > v_dest_capacity)
       OR (NEW.verified_liters IS NOT NULL AND NEW.verified_liters > v_dest_capacity)
    THEN
        RAISE EXCEPTION 'RECOVERY_VOLUME_EXCEEDS_CAPACITY: measured recovery volume exceeds tank capacity'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_recovery_runs_integrity
    BEFORE INSERT OR UPDATE ON public.recovery_runs
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_recovery_runs_integrity();
