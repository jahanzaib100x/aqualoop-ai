-- ============================================================================
-- Migration 0003: Agent Runs, Tool Audit, Procurements, Incidents, Commands & Recovery
-- Project: AquaLoop AI (PostgreSQL 15+ / Supabase PostgreSQL 17.12)
-- Authoritative Contract: docs/DATABASE_SCHEMA.md (v1.0)
-- Location: db/migrations/0003_agent_and_operations.sql
-- Depends on: 0001_roles_and_core.sql, 0002_telemetry_and_supply.sql
--
-- Transaction boundary:
--   Managed by the outer migration transaction so 0001..0005 execute atomically.
--
-- Tables created (6 of 16; cumulative 16 of 16):
--  11. public.agent_runs
--  12. public.agent_actions (append-only tool audit ledger)
--  13. public.procurements
--  14. public.incidents
--  15. public.commands
--  16. public.recovery_runs
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 11. public.agent_runs
-- ----------------------------------------------------------------------------
CREATE TABLE public.agent_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    idempotency_key TEXT NOT NULL,
    request_payload_hash TEXT NOT NULL,
    triggered_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    model_name TEXT NULL,
    provider TEXT NULL,
    tool_calls_count INTEGER NOT NULL DEFAULT 0,
    summary TEXT NULL,
    error_code TEXT NULL,
    error_message TEXT NULL,
    started_at TIMESTAMPTZ NULL,
    completed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_agent_runs_site_id
        UNIQUE (site_id, id),
    CONSTRAINT uq_agent_runs_site_idempotency
        UNIQUE (site_id, idempotency_key),
    CONSTRAINT chk_agent_runs_trigger
        CHECK (
            trigger IN (
                'low_reserve',
                'supply_delay',
                'leak',
                'recovery_opportunity',
                'verify_recovery',
                'manual_review',
                'scheduled_check'
            )
        ),
    CONSTRAINT chk_agent_runs_status
        CHECK (status IN ('queued', 'running', 'completed', 'failed', 'timed_out', 'debounced')),
    CONSTRAINT chk_agent_runs_idempotency_key
        CHECK (char_length(trim(idempotency_key)) BETWEEN 1 AND 128),
    CONSTRAINT chk_agent_runs_request_payload_hash
        CHECK (char_length(request_payload_hash) = 64),
    CONSTRAINT chk_agent_runs_provider
        CHECK (provider IS NULL OR provider IN ('gemini_developer_api', 'vertex_ai')),
    CONSTRAINT chk_agent_runs_tool_calls_count
        CHECK (tool_calls_count BETWEEN 0 AND 8),
    -- SQL 3VL-safe lifecycle timestamp guards across all statuses.
    CONSTRAINT chk_agent_runs_lifecycle_timestamps
        CHECK (
            (
                status IN ('completed', 'failed', 'timed_out')
                AND started_at IS NOT NULL
                AND completed_at IS NOT NULL
                AND completed_at >= started_at
            )
            OR (
                status = 'running'
                AND started_at IS NOT NULL
                AND completed_at IS NULL
            )
            OR (
                status IN ('queued', 'debounced')
                AND started_at IS NULL
                AND completed_at IS NULL
            )
        )
);

-- ----------------------------------------------------------------------------
-- 12. public.agent_actions
-- ----------------------------------------------------------------------------
CREATE TABLE public.agent_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    run_id UUID NOT NULL,
    sequence_no INTEGER NOT NULL,
    tool TEXT NOT NULL,
    args JSONB NOT NULL DEFAULT '{}'::jsonb,
    result JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL,
    duration_ms INTEGER NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_agent_actions_run
        FOREIGN KEY (site_id, run_id) REFERENCES public.agent_runs(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT uq_agent_actions_run_seq
        UNIQUE (run_id, sequence_no),
    CONSTRAINT chk_agent_actions_sequence_no
        CHECK (sequence_no BETWEEN 1 AND 8),
    CONSTRAINT chk_agent_actions_tool
        CHECK (char_length(trim(tool)) BETWEEN 1 AND 80),
    CONSTRAINT chk_agent_actions_status
        CHECK (status IN ('succeeded', 'failed', 'denied')),
    CONSTRAINT chk_agent_actions_duration_ms
        CHECK (duration_ms IS NULL OR duration_ms >= 0)
);

-- ----------------------------------------------------------------------------
-- 13. public.procurements
-- ----------------------------------------------------------------------------
CREATE TABLE public.procurements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    supplier_id UUID NOT NULL,
    run_id UUID NULL,
    liters NUMERIC(12,2) NOT NULL,
    estimated_cost_pkr NUMERIC(14,2) NOT NULL,
    shortfall_snapshot_liters NUMERIC(12,2) NOT NULL,
    shortage_fingerprint TEXT NOT NULL,
    arrival_feasibility TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    supersedes_id UUID NULL,
    rationale TEXT NULL,
    approved_by UUID NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    approved_at TIMESTAMPTZ NULL,
    decision_note TEXT NULL,
    idempotency_key TEXT NULL,
    request_payload_hash TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_procurements_site_id
        UNIQUE (site_id, id),
    CONSTRAINT fk_procurements_supplier
        FOREIGN KEY (site_id, supplier_id) REFERENCES public.suppliers(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_procurements_run
        FOREIGN KEY (site_id, run_id) REFERENCES public.agent_runs(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_procurements_supersedes
        FOREIGN KEY (site_id, supersedes_id) REFERENCES public.procurements(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_procurements_liters
        CHECK (liters > 0 AND liters < 'Infinity'::numeric),
    CONSTRAINT chk_procurements_estimated_cost_pkr
        CHECK (estimated_cost_pkr >= 0 AND estimated_cost_pkr < 'Infinity'::numeric),
    CONSTRAINT chk_procurements_shortfall_snapshot
        CHECK (shortfall_snapshot_liters > 0 AND shortfall_snapshot_liters < 'Infinity'::numeric),
    CONSTRAINT chk_procurements_shortage_fingerprint
        CHECK (char_length(shortage_fingerprint) = 64),
    CONSTRAINT chk_procurements_arrival_feasibility
        CHECK (arrival_feasibility IN ('feasible', 'too_late', 'unknown')),
    CONSTRAINT chk_procurements_status
        CHECK (status IN ('draft', 'approved', 'rejected', 'superseded')),
    CONSTRAINT chk_procurements_no_self_supersede
        CHECK (supersedes_id IS DISTINCT FROM id),
    CONSTRAINT chk_procurements_rationale_length
        CHECK (rationale IS NULL OR char_length(rationale) <= 1000),
    CONSTRAINT chk_procurements_decision_note_length
        CHECK (decision_note IS NULL OR char_length(decision_note) <= 500),
    CONSTRAINT chk_procurements_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(trim(idempotency_key)) BETWEEN 1 AND 128),
    CONSTRAINT chk_procurements_request_payload_hash_length
        CHECK (request_payload_hash IS NULL OR char_length(request_payload_hash) = 64),
    -- SQL 3VL-safe decision metadata invariant.
    CONSTRAINT chk_procurements_decision_fields
        CHECK (
            (
                status IN ('approved', 'rejected')
                AND approved_by IS NOT NULL
                AND approved_at IS NOT NULL
            )
            OR (
                status IN ('draft', 'superseded')
                AND approved_by IS NULL
                AND approved_at IS NULL
            )
        ),
    -- SQL 3VL-safe idempotency pairing invariant.
    CONSTRAINT chk_procurements_idempotency_pair
        CHECK (
            (idempotency_key IS NULL AND request_payload_hash IS NULL)
            OR (idempotency_key IS NOT NULL AND request_payload_hash IS NOT NULL)
        )
);

-- Conditional uniqueness constraints enforcing single active draft, linear supersession, and idempotency.
CREATE UNIQUE INDEX uq_procurements_one_active_draft
    ON public.procurements (site_id)
    WHERE status = 'draft';

CREATE UNIQUE INDEX uq_procurements_supersedes
    ON public.procurements (site_id, supersedes_id)
    WHERE supersedes_id IS NOT NULL;

CREATE UNIQUE INDEX uq_procurements_idempotency
    ON public.procurements (site_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 14. public.incidents
-- ----------------------------------------------------------------------------
CREATE TABLE public.incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    run_id UUID NULL,
    resolved_by UUID NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    resolution_note TEXT NULL,
    resolved_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_incidents_run
        FOREIGN KEY (site_id, run_id) REFERENCES public.agent_runs(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_incidents_type
        CHECK (
            type IN (
                'leak',
                'low_reserve',
                'supply_delay',
                'sensor_stale',
                'sensor_fault',
                'pump_fault',
                'recovery_unverified',
                'unauthorized_command',
                'agent_failure'
            )
        ),
    CONSTRAINT chk_incidents_severity
        CHECK (severity IN ('info', 'warning', 'critical')),
    CONSTRAINT chk_incidents_status
        CHECK (status IN ('open', 'resolved')),
    CONSTRAINT chk_incidents_details_object
        CHECK (jsonb_typeof(details) = 'object'),
    CONSTRAINT chk_incidents_resolution_note_length
        CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000),
    -- SQL 3VL-safe resolution metadata invariant.
    CONSTRAINT chk_incidents_resolution_fields
        CHECK (
            (
                status = 'resolved'
                AND resolved_at IS NOT NULL
                AND resolved_by IS NOT NULL
                AND resolution_note IS NOT NULL
                AND char_length(trim(resolution_note)) > 0
            )
            OR (
                status = 'open'
                AND resolved_at IS NULL
                AND resolved_by IS NULL
                AND resolution_note IS NULL
            )
        )
);

-- ----------------------------------------------------------------------------
-- 15. public.commands
-- ----------------------------------------------------------------------------
CREATE TABLE public.commands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    pump_id UUID NOT NULL,
    action TEXT NOT NULL,
    duration_seconds INTEGER NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    stop_barrier_seq BIGINT NOT NULL DEFAULT 0,
    idempotency_key TEXT NOT NULL,
    request_payload_hash TEXT NOT NULL,
    run_id UUID NULL,
    issued_by UUID NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    dispatch_attempts INTEGER NOT NULL DEFAULT 0,
    last_dispatched_at TIMESTAMPTZ NULL,
    dispatch_lease_expires_at TIMESTAMPTZ NULL,
    ack_reason TEXT NULL,
    acked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_commands_site_id
        UNIQUE (site_id, id),
    CONSTRAINT uq_commands_site_idempotency
        UNIQUE (site_id, idempotency_key),
    CONSTRAINT fk_commands_pump
        FOREIGN KEY (site_id, pump_id) REFERENCES public.pumps(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_commands_run
        FOREIGN KEY (site_id, run_id) REFERENCES public.agent_runs(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_commands_action
        CHECK (action IN ('start', 'stop')),
    CONSTRAINT chk_commands_status
        CHECK (
            status IN (
                'pending',
                'dispatched',
                'accepted',
                'rejected',
                'completed',
                'failed',
                'expired',
                'cancelled'
            )
        ),
    CONSTRAINT chk_commands_stop_barrier_seq
        CHECK (stop_barrier_seq >= 0),
    CONSTRAINT chk_commands_idempotency_key
        CHECK (char_length(trim(idempotency_key)) BETWEEN 1 AND 128),
    CONSTRAINT chk_commands_request_payload_hash
        CHECK (char_length(request_payload_hash) = 64),
    CONSTRAINT chk_commands_dispatch_attempts
        CHECK (dispatch_attempts >= 0),
    -- SQL 3VL-safe: START strictly requires non-NULL duration_seconds in [1, 600]; STOP requires NULL.
    CONSTRAINT chk_commands_action_duration
        CHECK (
            (action = 'stop' AND duration_seconds IS NULL)
            OR (action = 'start' AND duration_seconds IS NOT NULL AND duration_seconds BETWEEN 1 AND 600)
        ),
    -- SQL 3VL-safe: every command has exactly one issuer (human manager OR agent run).
    CONSTRAINT chk_commands_single_issuer
        CHECK (
            (issued_by IS NOT NULL AND run_id IS NULL)
            OR (issued_by IS NULL AND run_id IS NOT NULL)
        ),
    -- SQL 3VL-safe dispatch and ACK lifecycle invariant.
    CONSTRAINT chk_commands_dispatch_ack_state
        CHECK (
            (
                status IN ('accepted', 'rejected', 'completed', 'failed')
                AND acked_at IS NOT NULL
                AND last_dispatched_at IS NOT NULL
                AND dispatch_attempts >= 1
            )
            OR (
                status = 'dispatched'
                AND acked_at IS NULL
                AND last_dispatched_at IS NOT NULL
                AND dispatch_attempts >= 1
            )
            OR (
                status IN ('pending', 'expired', 'cancelled')
                AND acked_at IS NULL
            )
        )
);

-- ----------------------------------------------------------------------------
-- 16. public.recovery_runs
-- ----------------------------------------------------------------------------
CREATE TABLE public.recovery_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
    command_id UUID NOT NULL,
    source_tank_id UUID NOT NULL,
    destination_tank_id UUID NOT NULL,
    source_before_liters NUMERIC(12,2) NULL,
    source_after_liters NUMERIC(12,2) NULL,
    destination_before_liters NUMERIC(12,2) NULL,
    destination_after_liters NUMERIC(12,2) NULL,
    verified_liters NUMERIC(12,2) NULL,
    physical_completed_at TIMESTAMPTZ NULL,
    verify_after_utc TIMESTAMPTZ NULL,
    status TEXT NOT NULL DEFAULT 'pending_verification',
    verification_note TEXT NULL,
    verified_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT uq_recovery_runs_site_command
        UNIQUE (site_id, command_id),
    CONSTRAINT fk_recovery_runs_command
        FOREIGN KEY (site_id, command_id) REFERENCES public.commands(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_recovery_runs_source_tank
        FOREIGN KEY (site_id, source_tank_id) REFERENCES public.tanks(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_recovery_runs_destination_tank
        FOREIGN KEY (site_id, destination_tank_id) REFERENCES public.tanks(site_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_recovery_runs_distinct_tanks
        CHECK (source_tank_id <> destination_tank_id),
    CONSTRAINT chk_recovery_runs_source_before
        CHECK (
            source_before_liters IS NULL
            OR (source_before_liters >= 0 AND source_before_liters < 'Infinity'::numeric)
        ),
    CONSTRAINT chk_recovery_runs_source_after
        CHECK (
            source_after_liters IS NULL
            OR (source_after_liters >= 0 AND source_after_liters < 'Infinity'::numeric)
        ),
    CONSTRAINT chk_recovery_runs_destination_before
        CHECK (
            destination_before_liters IS NULL
            OR (destination_before_liters >= 0 AND destination_before_liters < 'Infinity'::numeric)
        ),
    CONSTRAINT chk_recovery_runs_destination_after
        CHECK (
            destination_after_liters IS NULL
            OR (destination_after_liters >= 0 AND destination_after_liters < 'Infinity'::numeric)
        ),
    CONSTRAINT chk_recovery_runs_verified_liters
        CHECK (
            verified_liters IS NULL
            OR (verified_liters >= 0 AND verified_liters < 'Infinity'::numeric)
        ),
    CONSTRAINT chk_recovery_runs_status
        CHECK (status IN ('pending_verification', 'verified', 'partial', 'unverified', 'failed')),
    -- SQL 3VL-safe settlement window invariant (verify_after_utc set strictly from physical completion).
    CONSTRAINT chk_recovery_runs_settlement_window
        CHECK (
            (physical_completed_at IS NULL AND verify_after_utc IS NULL)
            OR (
                physical_completed_at IS NOT NULL
                AND verify_after_utc IS NOT NULL
                AND verify_after_utc >= physical_completed_at
            )
        ),
    -- SQL 3VL-safe asynchronous verification lifecycle invariant (prevents premature verification).
    CONSTRAINT chk_recovery_runs_verification_state
        CHECK (
            (
                status IN ('verified', 'partial', 'unverified')
                AND verified_at IS NOT NULL
                AND physical_completed_at IS NOT NULL
                AND verify_after_utc IS NOT NULL
                AND verified_at >= verify_after_utc
            )
            OR (
                status = 'failed'
                AND verified_at IS NOT NULL
            )
            OR (
                status = 'pending_verification'
                AND verified_at IS NULL
            )
        )
);
