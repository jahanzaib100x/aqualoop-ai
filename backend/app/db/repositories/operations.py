"""Repositories for incidents, agent runs/actions, procurements, commands, and recovery runs."""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any, Literal, Mapping
from uuid import UUID

from psycopg.types.json import Jsonb

from app.db.context import (
    AuthorizedSiteContext,
    DeviceSiteContext,
    SiteScopedContext,
    coerce_uuid,
)
from app.db.models import (
    LITERS_QUANT,
    PKR_QUANT,
    AgentActionRecord,
    AgentActionStatus,
    AgentProvider,
    AgentRunRecord,
    AgentRunStatus,
    AgentTrigger,
    ArrivalFeasibility,
    CommandRecord,
    CommandStatus,
    IncidentRecord,
    IncidentSeverity,
    IncidentStatus,
    IncidentType,
    ProcurementRecord,
    ProcurementStatus,
    RecoveryRunRecord,
    RecoveryRunStatus,
    ensure_decimal,
    ensure_optional_decimal,
    ensure_optional_utc,
    ensure_utc,
    normalize_pagination,
)
from app.db.repositories.base import (
    execute_rowcount,
    fetch_all_dicts,
    fetch_one_dict,
)
from app.errors import ConflictError, DomainValidationError, NotFoundError

_INCIDENT_COLUMNS = """
    id, site_id, type, severity, status, details, run_id,
    resolved_by, resolution_note, resolved_at, created_at
"""

_AGENT_RUN_COLUMNS = """
    id, site_id, trigger, status, idempotency_key, request_payload_hash,
    triggered_by, model_name, provider, tool_calls_count, summary,
    error_code, error_message, started_at, completed_at, created_at
"""

_AGENT_ACTION_COLUMNS = """
    id, site_id, run_id, sequence_no, tool, args, result, status, duration_ms, created_at
"""

_PROCUREMENT_COLUMNS = """
    p.id, p.site_id, p.supplier_id, p.run_id, p.liters, p.estimated_cost_pkr,
    p.shortfall_snapshot_liters, p.shortage_fingerprint, p.arrival_feasibility,
    p.status, p.supersedes_id, p.rationale, p.approved_by, p.approved_at,
    p.decision_note, p.idempotency_key, p.request_payload_hash, p.created_at
"""

_COMMAND_COLUMNS = """
    id, site_id, pump_id, action, duration_seconds, expires_at, status,
    stop_barrier_seq, idempotency_key, request_payload_hash, run_id, issued_by,
    dispatch_attempts, last_dispatched_at, dispatch_lease_expires_at,
    ack_reason, acked_at, created_at
"""

_RECOVERY_RUN_COLUMNS = """
    id, site_id, command_id, source_tank_id, destination_tank_id,
    source_before_liters, source_after_liters, destination_before_liters,
    destination_after_liters, verified_liters, physical_completed_at,
    verify_after_utc, status, verification_note, verified_at, created_at
"""

_VALID_INCIDENT_TYPES: frozenset[str] = frozenset(
    {
        "leak",
        "low_reserve",
        "supply_delay",
        "sensor_stale",
        "sensor_fault",
        "pump_fault",
        "recovery_unverified",
        "unauthorized_command",
        "agent_failure",
    }
)
_VALID_INCIDENT_SEVERITIES: frozenset[str] = frozenset({"info", "warning", "critical"})
_VALID_INCIDENT_STATUSES: frozenset[str] = frozenset({"open", "resolved"})
_VALID_AGENT_TRIGGERS: frozenset[str] = frozenset(
    {
        "low_reserve",
        "supply_delay",
        "leak",
        "recovery_opportunity",
        "verify_recovery",
        "manual_review",
        "scheduled_check",
    }
)
_VALID_AGENT_RUN_STATUSES: frozenset[str] = frozenset(
    {"queued", "running", "completed", "failed", "timed_out", "debounced"}
)
_VALID_AGENT_ACTION_STATUSES: frozenset[str] = frozenset({"succeeded", "failed", "denied"})
_VALID_AGENT_PROVIDERS: frozenset[str] = frozenset({"gemini_developer_api", "vertex_ai"})
_VALID_PROCUREMENT_STATUSES: frozenset[str] = frozenset(
    {"draft", "approved", "rejected", "superseded"}
)
_VALID_ARRIVAL_FEASIBILITY: frozenset[str] = frozenset({"feasible", "too_late", "unknown"})
_VALID_COMMAND_STATUSES: frozenset[str] = frozenset(
    {"pending", "dispatched", "accepted", "rejected", "completed", "failed", "expired", "cancelled"}
)
_VALID_DEVICE_ACK_STATUSES: frozenset[str] = frozenset(
    {"accepted", "rejected", "completed", "failed"}
)
_TERMINAL_DEVICE_ACK_STATUSES: frozenset[str] = frozenset({"rejected", "completed", "failed"})
_LEGAL_ACK_TRANSITIONS: dict[str, frozenset[str]] = {
    "dispatched": frozenset({"accepted", "rejected", "completed", "failed"}),
    "accepted": frozenset({"completed", "failed"}),
}
_VALID_VERIFICATION_STATUSES: frozenset[str] = frozenset({"verified", "partial", "unverified", "failed"})


def _validate_sha256_hex(value: str, *, field_name: str) -> str:
    if not isinstance(value, str) or len(value) != 64:
        raise DomainValidationError(f"{field_name} must be a 64-character SHA-256 hex string.")
    return value


def _validate_idempotency_key(value: str) -> str:
    cleaned = value.strip() if isinstance(value, str) else ""
    if not (1 <= len(cleaned) <= 128):
        raise DomainValidationError("idempotency_key must be between 1 and 128 characters.")
    return cleaned


class IncidentRepository:
    """Typed repository for `incidents`."""

    @staticmethod
    def list_incidents(
        ctx: SiteScopedContext,
        *,
        status: IncidentStatus | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[IncidentRecord]:
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=200
        )
        conditions = ["site_id = %s"]
        params: list[Any] = [ctx.site_id]
        if status is not None:
            if status not in _VALID_INCIDENT_STATUSES:
                raise DomainValidationError("Incident status must be 'open' or 'resolved'.")
            conditions.append("status = %s")
            params.append(status)

        params.extend([bounded_limit, bounded_offset])
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_INCIDENT_COLUMNS}
            FROM public.incidents
            WHERE {' AND '.join(conditions)}
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            params,
        )
        return [IncidentRecord.from_row(row) for row in rows]

    @staticmethod
    def count_open_incidents(ctx: SiteScopedContext) -> int:
        row = fetch_one_dict(
            ctx.conn,
            """
            SELECT COUNT(*)::int AS cnt
            FROM public.incidents
            WHERE site_id = %s
              AND status = 'open'
            """,
            (ctx.site_id,),
        )
        return int(row["cnt"]) if row is not None else 0

    @staticmethod
    def get_incident(
        ctx: SiteScopedContext,
        *,
        incident_id: UUID | str,
        for_update: bool = False,
    ) -> IncidentRecord | None:
        target_id = coerce_uuid(incident_id, field_name="incident_id")
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_INCIDENT_COLUMNS}
            FROM public.incidents
            WHERE site_id = %s
              AND id = %s{lock_clause}
            """,
            (ctx.site_id, target_id),
        )
        return IncidentRecord.from_row(row) if row is not None else None

    @staticmethod
    def find_open_incident_by_type(
        ctx: SiteScopedContext,
        *,
        incident_type: IncidentType,
        run_id: UUID | str | None = None,
    ) -> IncidentRecord | None:
        """Find the latest open incident of `incident_type` in the site (optionally scoped to `run_id`)."""
        if incident_type not in _VALID_INCIDENT_TYPES:
            raise DomainValidationError("Invalid incident type.")
        conditions = ["site_id = %s", "status = 'open'", "type = %s"]
        params: list[Any] = [ctx.site_id, incident_type]
        if run_id is not None:
            conditions.append("run_id = %s")
            params.append(coerce_uuid(run_id, field_name="run_id"))
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_INCIDENT_COLUMNS}
            FROM public.incidents
            WHERE {' AND '.join(conditions)}
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """,
            params,
        )
        return IncidentRecord.from_row(row) if row is not None else None

    @staticmethod
    def create_incident(
        ctx: SiteScopedContext,
        *,
        incident_type: IncidentType,
        severity: IncidentSeverity,
        details: Mapping[str, Any] | None = None,
        run_id: UUID | str | None = None,
    ) -> IncidentRecord:
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_writable_manager()
        else:
            ctx.require_writable()
        if incident_type not in _VALID_INCIDENT_TYPES:
            raise DomainValidationError("Invalid incident type.")
        if severity not in _VALID_INCIDENT_SEVERITIES:
            raise DomainValidationError("Invalid incident severity.")
        linked_run = coerce_uuid(run_id, field_name="run_id") if run_id is not None else None

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.incidents (site_id, type, severity, status, details, run_id)
            VALUES (%s, %s, %s, 'open', %s, %s)
            RETURNING {_INCIDENT_COLUMNS}
            """,
            (
                ctx.site_id,
                incident_type,
                severity,
                Jsonb(dict(details) if details is not None else {}),
                linked_run,
            ),
        )
        assert row is not None
        return IncidentRecord.from_row(row)

    @staticmethod
    def resolve_incident(
        ctx: AuthorizedSiteContext,
        *,
        incident_id: UUID | str,
        resolution_note: str,
    ) -> IncidentRecord:
        """Resolve an open incident (manager-only; never clears physical pump interlocks)."""
        ctx.require_writable_manager()
        target_id = coerce_uuid(incident_id, field_name="incident_id")
        cleaned_note = resolution_note.strip() if isinstance(resolution_note, str) else ""
        if not (1 <= len(cleaned_note) <= 1000):
            raise DomainValidationError(
                "resolution_note must be a non-empty string up to 1000 characters."
            )

        existing = IncidentRepository.get_incident(ctx, incident_id=target_id, for_update=True)
        if existing is None:
            raise NotFoundError("Incident not found.")
        if existing.status == "resolved":
            raise ConflictError("Incident has already been resolved.")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.incidents
            SET status = 'resolved',
                resolved_by = %s,
                resolution_note = %s,
                resolved_at = now()
            WHERE site_id = %s
              AND id = %s
            RETURNING {_INCIDENT_COLUMNS}
            """,
            (ctx.user_id, cleaned_note, ctx.site_id, target_id),
        )
        assert row is not None
        return IncidentRecord.from_row(row)


class AgentRepository:
    """Typed repository for `agent_runs` and append-only `agent_actions`."""

    @staticmethod
    def list_runs(
        ctx: AuthorizedSiteContext,
        *,
        limit: int = 20,
        offset: int = 0,
    ) -> list[AgentRunRecord]:
        ctx.require_manager()
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=100
        )
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_AGENT_RUN_COLUMNS}
            FROM public.agent_runs
            WHERE site_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (ctx.site_id, bounded_limit, bounded_offset),
        )
        return [AgentRunRecord.from_row(row) for row in rows]

    @staticmethod
    def get_run(
        ctx: AuthorizedSiteContext,
        *,
        run_id: UUID | str,
    ) -> AgentRunRecord | None:
        ctx.require_manager()
        target_id = coerce_uuid(run_id, field_name="run_id")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_AGENT_RUN_COLUMNS}
            FROM public.agent_runs
            WHERE site_id = %s
              AND id = %s
            """,
            (ctx.site_id, target_id),
        )
        return AgentRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def get_run_by_idempotency_key(
        ctx: AuthorizedSiteContext,
        *,
        idempotency_key: str,
    ) -> AgentRunRecord | None:
        ctx.require_manager()
        cleaned_key = _validate_idempotency_key(idempotency_key)
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_AGENT_RUN_COLUMNS}
            FROM public.agent_runs
            WHERE site_id = %s
              AND idempotency_key = %s
            """,
            (ctx.site_id, cleaned_key),
        )
        return AgentRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def find_recent_run_for_trigger(
        ctx: AuthorizedSiteContext,
        *,
        trigger: AgentTrigger,
        within_seconds: int = 300,
    ) -> AgentRunRecord | None:
        ctx.require_manager()
        if trigger not in _VALID_AGENT_TRIGGERS:
            raise DomainValidationError("Invalid agent trigger.")
        if within_seconds < 1 or within_seconds > 86400:
            raise DomainValidationError("within_seconds must be between 1 and 86400.")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_AGENT_RUN_COLUMNS}
            FROM public.agent_runs
            WHERE site_id = %s
              AND trigger = %s
              AND status IN ('queued', 'running', 'completed')
              AND created_at >= now() - (%s * interval '1 second')
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """,
            (ctx.site_id, trigger, within_seconds),
        )
        return AgentRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def find_active_running_run(
        ctx: AuthorizedSiteContext,
        *,
        within_seconds: int = 90,
    ) -> AgentRunRecord | None:
        """Return an in-flight running agent run for this site to prevent overlapping runs."""
        ctx.require_manager()
        if within_seconds < 1 or within_seconds > 3600:
            raise DomainValidationError("within_seconds must be between 1 and 3600.")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_AGENT_RUN_COLUMNS}
            FROM public.agent_runs
            WHERE site_id = %s
              AND status = 'running'
              AND started_at >= now() - (%s * interval '1 second')
            ORDER BY started_at DESC, id DESC
            LIMIT 1
            """,
            (ctx.site_id, within_seconds),
        )
        return AgentRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def create_run(
        ctx: AuthorizedSiteContext,
        *,
        trigger: AgentTrigger,
        idempotency_key: str,
        request_payload_hash: str,
        status: AgentRunStatus = "queued",
        triggered_by: UUID | str | None = None,
        model_name: str | None = None,
        provider: AgentProvider | None = None,
        summary: str | None = None,
        started_at: datetime | None = None,
    ) -> AgentRunRecord:
        ctx.require_writable_manager()
        if trigger not in _VALID_AGENT_TRIGGERS:
            raise DomainValidationError("Invalid agent trigger.")
        if status not in _VALID_AGENT_RUN_STATUSES:
            raise DomainValidationError("Invalid agent run status.")
        if provider is not None and provider not in _VALID_AGENT_PROVIDERS:
            raise DomainValidationError("Invalid agent provider.")
        cleaned_key = _validate_idempotency_key(idempotency_key)
        payload_hash = _validate_sha256_hex(
            request_payload_hash, field_name="request_payload_hash"
        )
        actor = coerce_uuid(triggered_by, field_name="triggered_by") if triggered_by is not None else None
        start_utc = ensure_optional_utc(started_at, field_name="started_at")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.agent_runs (
                site_id, trigger, status, idempotency_key, request_payload_hash,
                triggered_by, model_name, provider, summary, started_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING {_AGENT_RUN_COLUMNS}
            """,
            (
                ctx.site_id,
                trigger,
                status,
                cleaned_key,
                payload_hash,
                actor,
                model_name,
                provider,
                summary,
                start_utc,
            ),
        )
        assert row is not None
        return AgentRunRecord.from_row(row)

    @staticmethod
    def update_run_status(
        ctx: AuthorizedSiteContext,
        *,
        run_id: UUID | str,
        status: AgentRunStatus,
        model_name: str | None = None,
        provider: AgentProvider | None = None,
        tool_calls_count: int | None = None,
        summary: str | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
        started_at: datetime | None = None,
        completed_at: datetime | None = None,
    ) -> AgentRunRecord | None:
        ctx.require_writable_manager()
        target_id = coerce_uuid(run_id, field_name="run_id")
        if status not in _VALID_AGENT_RUN_STATUSES:
            raise DomainValidationError("Invalid agent run status.")
        if provider is not None and provider not in _VALID_AGENT_PROVIDERS:
            raise DomainValidationError("Invalid agent provider.")
        if tool_calls_count is not None and not (0 <= tool_calls_count <= 8):
            raise DomainValidationError("tool_calls_count must be between 0 and 8.")
        start_utc = ensure_optional_utc(started_at, field_name="started_at")
        end_utc = ensure_optional_utc(completed_at, field_name="completed_at")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.agent_runs
            SET status = %s,
                model_name = COALESCE(%s, model_name),
                provider = COALESCE(%s, provider),
                tool_calls_count = COALESCE(%s, tool_calls_count),
                summary = COALESCE(%s, summary),
                error_code = COALESCE(%s, error_code),
                error_message = COALESCE(%s, error_message),
                started_at = COALESCE(%s, started_at),
                completed_at = COALESCE(%s, completed_at)
            WHERE site_id = %s
              AND id = %s
            RETURNING {_AGENT_RUN_COLUMNS}
            """,
            (
                status,
                model_name,
                provider,
                tool_calls_count,
                summary,
                error_code,
                error_message,
                start_utc,
                end_utc,
                ctx.site_id,
                target_id,
            ),
        )
        return AgentRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def append_action(
        ctx: AuthorizedSiteContext,
        *,
        run_id: UUID | str,
        sequence_no: int,
        tool: str,
        args: Mapping[str, Any],
        result: Mapping[str, Any],
        status: AgentActionStatus,
        duration_ms: int | None = None,
    ) -> AgentActionRecord:
        """Append a single immutable tool execution audit record (sequence_no 1..8)."""
        ctx.require_writable_manager()
        target_run_id = coerce_uuid(run_id, field_name="run_id")
        if isinstance(sequence_no, bool) or not isinstance(sequence_no, int) or not (1 <= sequence_no <= 8):
            raise DomainValidationError("sequence_no must be an integer between 1 and 8.")
        cleaned_tool = tool.strip() if isinstance(tool, str) else ""
        if not (1 <= len(cleaned_tool) <= 80):
            raise DomainValidationError("tool name must be between 1 and 80 characters.")
        if status not in _VALID_AGENT_ACTION_STATUSES:
            raise DomainValidationError("Invalid agent action status.")
        if duration_ms is not None and (isinstance(duration_ms, bool) or duration_ms < 0):
            raise DomainValidationError("duration_ms must be a non-negative integer.")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.agent_actions (
                site_id, run_id, sequence_no, tool, args, result, status, duration_ms
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING {_AGENT_ACTION_COLUMNS}
            """,
            (
                ctx.site_id,
                target_run_id,
                sequence_no,
                cleaned_tool,
                Jsonb(dict(args)),
                Jsonb(dict(result)),
                status,
                duration_ms,
            ),
        )
        assert row is not None
        return AgentActionRecord.from_row(row)

    @staticmethod
    def list_actions_for_run(
        ctx: AuthorizedSiteContext,
        *,
        run_id: UUID | str,
    ) -> list[AgentActionRecord]:
        ctx.require_manager()
        target_run_id = coerce_uuid(run_id, field_name="run_id")
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_AGENT_ACTION_COLUMNS}
            FROM public.agent_actions
            WHERE site_id = %s
              AND run_id = %s
            ORDER BY sequence_no ASC, id ASC
            """,
            (ctx.site_id, target_run_id),
        )
        return [AgentActionRecord.from_row(row) for row in rows]


class ProcurementRepository:
    """Typed repository for `procurements` with site-locked single-active-draft semantics."""

    @staticmethod
    def list_procurements(
        ctx: AuthorizedSiteContext,
        *,
        status: ProcurementStatus | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[ProcurementRecord]:
        ctx.require_manager()
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=200
        )
        conditions = ["p.site_id = %s"]
        params: list[Any] = [ctx.site_id]
        if status is not None:
            if status not in _VALID_PROCUREMENT_STATUSES:
                raise DomainValidationError("Invalid procurement status filter.")
            conditions.append("p.status = %s")
            params.append(status)

        params.extend([bounded_limit, bounded_offset])
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_PROCUREMENT_COLUMNS},
                   s.name AS supplier_name,
                   s.is_fictional AS supplier_is_fictional
            FROM public.procurements AS p
            JOIN public.suppliers AS s
              ON s.site_id = p.site_id
             AND s.id = p.supplier_id
            WHERE {' AND '.join(conditions)}
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT %s OFFSET %s
            """,
            params,
        )
        return [ProcurementRecord.from_row(row) for row in rows]

    @staticmethod
    def get_procurement(
        ctx: AuthorizedSiteContext,
        *,
        procurement_id: UUID | str,
        for_update: bool = False,
    ) -> ProcurementRecord | None:
        ctx.require_manager()
        target_id = coerce_uuid(procurement_id, field_name="procurement_id")
        lock_clause = " FOR UPDATE OF p" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_PROCUREMENT_COLUMNS},
                   s.name AS supplier_name,
                   s.is_fictional AS supplier_is_fictional
            FROM public.procurements AS p
            JOIN public.suppliers AS s
              ON s.site_id = p.site_id
             AND s.id = p.supplier_id
            WHERE p.site_id = %s
              AND p.id = %s{lock_clause}
            """,
            (ctx.site_id, target_id),
        )
        return ProcurementRecord.from_row(row) if row is not None else None

    @staticmethod
    def get_active_draft(
        ctx: AuthorizedSiteContext,
        *,
        for_update: bool = False,
    ) -> ProcurementRecord | None:
        ctx.require_manager()
        lock_clause = " FOR UPDATE OF p" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_PROCUREMENT_COLUMNS},
                   s.name AS supplier_name,
                   s.is_fictional AS supplier_is_fictional
            FROM public.procurements AS p
            JOIN public.suppliers AS s
              ON s.site_id = p.site_id
             AND s.id = p.supplier_id
            WHERE p.site_id = %s
              AND p.status = 'draft'{lock_clause}
            """,
            (ctx.site_id,),
        )
        return ProcurementRecord.from_row(row) if row is not None else None

    @staticmethod
    def get_by_idempotency_key(
        ctx: AuthorizedSiteContext,
        *,
        idempotency_key: str,
    ) -> ProcurementRecord | None:
        ctx.require_manager()
        cleaned_key = _validate_idempotency_key(idempotency_key)
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_PROCUREMENT_COLUMNS},
                   s.name AS supplier_name,
                   s.is_fictional AS supplier_is_fictional
            FROM public.procurements AS p
            JOIN public.suppliers AS s
              ON s.site_id = p.site_id
             AND s.id = p.supplier_id
            WHERE p.site_id = %s
              AND p.idempotency_key = %s
            """,
            (ctx.site_id, cleaned_key),
        )
        return ProcurementRecord.from_row(row) if row is not None else None

    @staticmethod
    def create_or_supersede_draft(
        ctx: AuthorizedSiteContext,
        *,
        supplier_id: UUID | str,
        liters: Decimal | int | str,
        estimated_cost_pkr: Decimal | int | str,
        shortfall_snapshot_liters: Decimal | int | str,
        shortage_fingerprint: str,
        arrival_feasibility: ArrivalFeasibility,
        rationale: str | None = None,
        run_id: UUID | str | None = None,
        idempotency_key: str | None = None,
        request_payload_hash: str | None = None,
    ) -> tuple[ProcurementRecord, bool, bool]:
        """Atomically create a procurement draft or supersede an outdated draft.

        Follows docs/DATABASE_SCHEMA.md §5.2 #5:
        1. Locks `public.sites` row `FOR UPDATE` to serialize active drafts per site.
        2. Checks `(site_id, idempotency_key)` + `request_payload_hash`.
        3. If an active `draft` has the same `shortage_fingerprint`, returns it with
           `duplicate_prevented=True`.
        4. Otherwise marks the prior draft `superseded` and inserts a replacement draft
           pointing `supersedes_id` to the prior draft ID.

        Returns `(record, idempotent_replay, duplicate_prevented)`.
        """
        ctx.require_writable_manager()
        sup_id = coerce_uuid(supplier_id, field_name="supplier_id")
        linked_run = coerce_uuid(run_id, field_name="run_id") if run_id is not None else None
        qty = ensure_decimal(liters, field_name="liters", quant=LITERS_QUANT, allow_zero=False)
        cost = ensure_decimal(
            estimated_cost_pkr, field_name="estimated_cost_pkr", quant=PKR_QUANT
        )
        shortfall = ensure_decimal(
            shortfall_snapshot_liters,
            field_name="shortfall_snapshot_liters",
            quant=LITERS_QUANT,
            allow_zero=False,
        )
        fingerprint = _validate_sha256_hex(
            shortage_fingerprint, field_name="shortage_fingerprint"
        )
        if arrival_feasibility not in _VALID_ARRIVAL_FEASIBILITY:
            raise DomainValidationError("Invalid arrival_feasibility.")
        if rationale is not None and len(rationale) > 1000:
            raise DomainValidationError("rationale must not exceed 1000 characters.")

        cleaned_idem: str | None = None
        cleaned_hash: str | None = None
        if (idempotency_key is None) != (request_payload_hash is None):
            raise DomainValidationError(
                "idempotency_key and request_payload_hash must be provided together."
            )
        if idempotency_key is not None and request_payload_hash is not None:
            cleaned_idem = _validate_idempotency_key(idempotency_key)
            cleaned_hash = _validate_sha256_hex(
                request_payload_hash, field_name="request_payload_hash"
            )

        # Serialize concurrent procurement draft updates for this site.
        site_lock = fetch_one_dict(
            ctx.conn,
            "SELECT id FROM public.sites WHERE id = %s FOR UPDATE",
            (ctx.site_id,),
        )
        if site_lock is None:
            raise NotFoundError("Site not found.")

        if cleaned_idem is not None:
            existing_idem = fetch_one_dict(
                ctx.conn,
                f"""
                SELECT {_PROCUREMENT_COLUMNS},
                       s.name AS supplier_name,
                       s.is_fictional AS supplier_is_fictional
                FROM public.procurements AS p
                JOIN public.suppliers AS s
                  ON s.site_id = p.site_id
                 AND s.id = p.supplier_id
                WHERE p.site_id = %s
                  AND p.idempotency_key = %s
                """,
                (ctx.site_id, cleaned_idem),
            )
            if existing_idem is not None:
                if existing_idem["request_payload_hash"] != cleaned_hash:
                    raise ConflictError(
                        "Idempotency key was already used with a different payload.",
                        code="IDEMPOTENCY_KEY_CONFLICT",
                    )
                return ProcurementRecord.from_row(existing_idem), True, False

        active_draft = ProcurementRepository.get_active_draft(ctx, for_update=True)
        supersedes_id: UUID | None = None
        if active_draft is not None:
            if active_draft.shortage_fingerprint == fingerprint:
                return active_draft, False, True
            execute_rowcount(
                ctx.conn,
                """
                UPDATE public.procurements
                SET status = 'superseded'
                WHERE site_id = %s
                  AND id = %s
                """,
                (ctx.site_id, active_draft.id),
            )
            supersedes_id = active_draft.id

        inserted = fetch_one_dict(
            ctx.conn,
            """
            INSERT INTO public.procurements (
                site_id, supplier_id, run_id, liters, estimated_cost_pkr,
                shortfall_snapshot_liters, shortage_fingerprint, arrival_feasibility,
                status, supersedes_id, rationale, idempotency_key, request_payload_hash
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'draft', %s, %s, %s, %s)
            RETURNING id, site_id, supplier_id, run_id, liters, estimated_cost_pkr,
                      shortfall_snapshot_liters, shortage_fingerprint, arrival_feasibility,
                      status, supersedes_id, rationale, approved_by, approved_at,
                      decision_note, idempotency_key, request_payload_hash, created_at
            """,
            (
                ctx.site_id,
                sup_id,
                linked_run,
                qty,
                cost,
                shortfall,
                fingerprint,
                arrival_feasibility,
                supersedes_id,
                rationale,
                cleaned_idem,
                cleaned_hash,
            ),
        )
        assert inserted is not None
        return ProcurementRecord.from_row(inserted), False, False

    @staticmethod
    def decide_procurement(
        ctx: AuthorizedSiteContext,
        *,
        procurement_id: UUID | str,
        decision: Literal["approve", "reject"],
        decision_note: str | None = None,
    ) -> ProcurementRecord:
        """Record manager approval or rejection of a draft procurement (never orders externally)."""
        ctx.require_writable_manager()
        target_id = coerce_uuid(procurement_id, field_name="procurement_id")
        if decision not in ("approve", "reject"):
            raise DomainValidationError("decision must be 'approve' or 'reject'.")
        if decision_note is not None and len(decision_note) > 500:
            raise DomainValidationError("decision_note must not exceed 500 characters.")

        existing = ProcurementRepository.get_procurement(
            ctx, procurement_id=target_id, for_update=True
        )
        if existing is None:
            raise NotFoundError("Procurement request not found.")
        if existing.status != "draft":
            raise ConflictError("Procurement request has already been decided or superseded.")

        new_status = "approved" if decision == "approve" else "rejected"
        updated = fetch_one_dict(
            ctx.conn,
            """
            UPDATE public.procurements
            SET status = %s,
                approved_by = %s,
                approved_at = now(),
                decision_note = %s
            WHERE site_id = %s
              AND id = %s
            RETURNING id, site_id, supplier_id, run_id, liters, estimated_cost_pkr,
                      shortfall_snapshot_liters, shortage_fingerprint, arrival_feasibility,
                      status, supersedes_id, rationale, approved_by, approved_at,
                      decision_note, idempotency_key, request_payload_hash, created_at
            """,
            (new_status, ctx.user_id, decision_note, ctx.site_id, target_id),
        )
        assert updated is not None
        updated["supplier_name"] = existing.supplier_name
        updated["supplier_is_fictional"] = existing.supplier_is_fictional
        return ProcurementRecord.from_row(updated)


class CommandRepository:
    """Typed repository for `commands` enforcing STOP barriers, leases, and ACK state machine."""

    @staticmethod
    def list_commands(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str | None = None,
        status: CommandStatus | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> list[CommandRecord]:
        ctx.require_manager()
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=100
        )
        conditions = ["site_id = %s"]
        params: list[Any] = [ctx.site_id]
        if pump_id is not None:
            conditions.append("pump_id = %s")
            params.append(coerce_uuid(pump_id, field_name="pump_id"))
        if status is not None:
            if status not in _VALID_COMMAND_STATUSES:
                raise DomainValidationError("Invalid command status filter.")
            conditions.append("status = %s")
            params.append(status)

        params.extend([bounded_limit, bounded_offset])
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_COMMAND_COLUMNS}
            FROM public.commands
            WHERE {' AND '.join(conditions)}
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            params,
        )
        return [CommandRecord.from_row(row) for row in rows]

    @staticmethod
    def list_start_command_windows(
        ctx: SiteScopedContext,
        *,
        since_utc: datetime | None = None,
        until_utc: datetime | None = None,
        limit: int = 200,
    ) -> list[tuple[UUID, datetime, datetime]]:
        """Narrow server-side analytics helper returning `(pump_id, start_utc, end_utc)` windows.

        Scoped strictly to `ctx.site_id` (enforced by FORCE RLS after membership verification)
        and intentionally omits all privileged command metadata (IDs, actors, reasons, keys)
        so manager and resident consumption/forecast calculations remain identical without
        exposing command audit logs to residents.
        """
        bounded_limit, _ = normalize_pagination(limit=limit, offset=0, max_limit=500)
        conditions = [
            "c.site_id = %s",
            "c.action = 'start'",
            "c.status IN ('dispatched', 'accepted', 'completed', 'failed')",
        ]
        params: list[Any] = [ctx.site_id]
        if since_utc is not None:
            since = ensure_utc(since_utc, field_name="since_utc")
            conditions.append("COALESCE(c.acked_at, c.last_dispatched_at, c.created_at) >= %s")
            params.append(since)
        if until_utc is not None:
            until = ensure_utc(until_utc, field_name="until_utc")
            conditions.append("COALESCE(c.last_dispatched_at, c.created_at) <= %s")
            params.append(until)
        params.append(bounded_limit)
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT c.pump_id,
                   c.duration_seconds,
                   c.last_dispatched_at,
                   c.created_at,
                   c.acked_at,
                   p.max_runtime_seconds
            FROM public.commands AS c
            JOIN public.pumps AS p
              ON p.site_id = c.site_id
             AND p.id = c.pump_id
            WHERE {' AND '.join(conditions)}
            ORDER BY COALESCE(c.last_dispatched_at, c.created_at) ASC, c.id ASC
            LIMIT %s
            """,
            params,
        )
        windows: list[tuple[UUID, datetime, datetime]] = []
        for row in rows:
            pump_id = coerce_uuid(row["pump_id"], field_name="pump_id")
            start_ts = ensure_utc(
                row["last_dispatched_at"] or row["created_at"],
                field_name="command_start",
            )
            duration = int(row["duration_seconds"] or row["max_runtime_seconds"] or 0)
            end_ts = ensure_utc(
                row["acked_at"] or (start_ts + timedelta(seconds=duration)),
                field_name="command_end",
            )
            if end_ts < start_ts:
                end_ts = start_ts
            windows.append((pump_id, start_ts, end_ts))
        return windows

    @staticmethod
    def get_command(
        ctx: SiteScopedContext,
        *,
        command_id: UUID | str,
        for_update: bool = False,
    ) -> CommandRecord | None:
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_manager()
        target_id = coerce_uuid(command_id, field_name="command_id")
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_COMMAND_COLUMNS}
            FROM public.commands
            WHERE site_id = %s
              AND id = %s{lock_clause}
            """,
            (ctx.site_id, target_id),
        )
        return CommandRecord.from_row(row) if row is not None else None

    @staticmethod
    def _check_idempotency(
        ctx: AuthorizedSiteContext,
        *,
        idempotency_key: str,
        request_payload_hash: str,
    ) -> CommandRecord | None:
        existing = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_COMMAND_COLUMNS}
            FROM public.commands
            WHERE site_id = %s
              AND idempotency_key = %s
            """,
            (ctx.site_id, idempotency_key),
        )
        if existing is None:
            return None
        if existing["request_payload_hash"] != request_payload_hash:
            raise ConflictError(
                "Idempotency key was already used with a different command payload.",
                code="IDEMPOTENCY_KEY_CONFLICT",
            )
        return CommandRecord.from_row(existing)

    @staticmethod
    def enqueue_stop_command(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
        expires_at: datetime,
        idempotency_key: str,
        request_payload_hash: str,
        issued_by: UUID | str | None = None,
        run_id: UUID | str | None = None,
    ) -> tuple[CommandRecord, bool]:
        """Atomically increment `pumps.stop_barrier_seq`, cancel active STARTs, and enqueue STOP."""
        ctx.require_writable_manager()
        target_pump_id = coerce_uuid(pump_id, field_name="pump_id")
        exp_utc = ensure_utc(expires_at, field_name="expires_at")
        cleaned_key = _validate_idempotency_key(idempotency_key)
        payload_hash = _validate_sha256_hex(
            request_payload_hash, field_name="request_payload_hash"
        )
        actor_id = coerce_uuid(issued_by, field_name="issued_by") if issued_by is not None else None
        linked_run = coerce_uuid(run_id, field_name="run_id") if run_id is not None else None
        if (actor_id is None) == (linked_run is None):
            raise DomainValidationError(
                "Command must specify exactly one of issued_by or run_id."
            )

        pump_row = fetch_one_dict(
            ctx.conn,
            """
            SELECT id, stop_barrier_seq
            FROM public.pumps
            WHERE site_id = %s
              AND id = %s
            FOR UPDATE
            """,
            (ctx.site_id, target_pump_id),
        )
        if pump_row is None:
            raise NotFoundError("Pump not found.")

        replay = CommandRepository._check_idempotency(
            ctx, idempotency_key=cleaned_key, request_payload_hash=payload_hash
        )
        if replay is not None:
            return replay, True

        updated_pump = fetch_one_dict(
            ctx.conn,
            """
            UPDATE public.pumps
            SET stop_barrier_seq = stop_barrier_seq + 1
            WHERE site_id = %s
              AND id = %s
            RETURNING stop_barrier_seq
            """,
            (ctx.site_id, target_pump_id),
        )
        assert updated_pump is not None
        new_barrier_seq = int(updated_pump["stop_barrier_seq"])

        execute_rowcount(
            ctx.conn,
            """
            UPDATE public.commands
            SET status = 'cancelled',
                ack_reason = 'superseded_by_stop',
                expires_at = LEAST(expires_at, now())
            WHERE site_id = %s
              AND pump_id = %s
              AND action = 'start'
              AND status IN ('pending', 'dispatched')
            """,
            (ctx.site_id, target_pump_id),
        )

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.commands (
                site_id, pump_id, action, duration_seconds, expires_at,
                status, stop_barrier_seq, idempotency_key, request_payload_hash,
                run_id, issued_by
            )
            VALUES (%s, %s, 'stop', NULL, %s, 'pending', %s, %s, %s, %s, %s)
            RETURNING {_COMMAND_COLUMNS}
            """,
            (
                ctx.site_id,
                target_pump_id,
                exp_utc,
                new_barrier_seq,
                cleaned_key,
                payload_hash,
                linked_run,
                actor_id,
            ),
        )
        assert row is not None
        return CommandRecord.from_row(row), False

    @staticmethod
    def enqueue_start_command(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
        duration_seconds: int,
        expires_at: datetime,
        idempotency_key: str,
        request_payload_hash: str,
        issued_by: UUID | str | None = None,
        run_id: UUID | str | None = None,
    ) -> tuple[CommandRecord, bool]:
        """Lock pump row, verify idempotency and duration bounds, and enqueue START."""
        ctx.require_writable_manager()
        target_pump_id = coerce_uuid(pump_id, field_name="pump_id")
        if (
            isinstance(duration_seconds, bool)
            or not isinstance(duration_seconds, int)
            or not (1 <= duration_seconds <= 600)
        ):
            raise DomainValidationError("duration_seconds must be an integer between 1 and 600.")
        exp_utc = ensure_utc(expires_at, field_name="expires_at")
        cleaned_key = _validate_idempotency_key(idempotency_key)
        payload_hash = _validate_sha256_hex(
            request_payload_hash, field_name="request_payload_hash"
        )
        actor_id = coerce_uuid(issued_by, field_name="issued_by") if issued_by is not None else None
        linked_run = coerce_uuid(run_id, field_name="run_id") if run_id is not None else None
        if (actor_id is None) == (linked_run is None):
            raise DomainValidationError(
                "Command must specify exactly one of issued_by or run_id."
            )

        pump_row = fetch_one_dict(
            ctx.conn,
            """
            SELECT id, max_runtime_seconds, stop_barrier_seq
            FROM public.pumps
            WHERE site_id = %s
              AND id = %s
            FOR UPDATE
            """,
            (ctx.site_id, target_pump_id),
        )
        if pump_row is None:
            raise NotFoundError("Pump not found.")

        replay = CommandRepository._check_idempotency(
            ctx, idempotency_key=cleaned_key, request_payload_hash=payload_hash
        )
        if replay is not None:
            return replay, True

        if duration_seconds > int(pump_row["max_runtime_seconds"]):
            raise DomainValidationError(
                "Requested duration_seconds exceeds pump max_runtime_seconds."
            )

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.commands (
                site_id, pump_id, action, duration_seconds, expires_at,
                status, stop_barrier_seq, idempotency_key, request_payload_hash,
                run_id, issued_by
            )
            VALUES (%s, %s, 'start', %s, %s, 'pending', %s, %s, %s, %s, %s)
            RETURNING {_COMMAND_COLUMNS}
            """,
            (
                ctx.site_id,
                target_pump_id,
                duration_seconds,
                exp_utc,
                int(pump_row["stop_barrier_seq"]),
                cleaned_key,
                payload_hash,
                linked_run,
                actor_id,
            ),
        )
        assert row is not None
        return CommandRecord.from_row(row), False

    @staticmethod
    def poll_next_command_for_device(
        ctx: DeviceSiteContext,
        *,
        lease_seconds: int = 10,
    ) -> CommandRecord | None:
        """Expire overdue commands and lease the next eligible command (`STOP` prioritized)."""
        ctx.require_writable()
        if lease_seconds < 1 or lease_seconds > 120:
            raise DomainValidationError("lease_seconds must be between 1 and 120.")

        # 1. Expire overdue pending/dispatched commands for this device's pumps.
        execute_rowcount(
            ctx.conn,
            """
            UPDATE public.commands AS c
            SET status = 'expired'
            FROM public.pumps AS p
            WHERE c.site_id = %s
              AND p.site_id = c.site_id
              AND p.id = c.pump_id
              AND p.device_id = %s
              AND c.status IN ('pending', 'dispatched')
              AND c.expires_at <= now()
            """,
            (ctx.site_id, ctx.device_id),
        )

        # 2. Select next eligible pending or lease-expired dispatched command.
        candidate = fetch_one_dict(
            ctx.conn,
            """
            SELECT c.id
            FROM public.commands AS c
            JOIN public.pumps AS p
              ON p.site_id = c.site_id
             AND p.id = c.pump_id
            WHERE c.site_id = %s
              AND p.device_id = %s
              AND c.expires_at > now()
              AND (
                  c.status = 'pending'
                  OR (
                      c.status = 'dispatched'
                      AND (
                          c.dispatch_lease_expires_at IS NULL
                          OR c.dispatch_lease_expires_at <= now()
                      )
                  )
              )
            ORDER BY CASE WHEN c.action = 'stop' THEN 0 ELSE 1 END ASC,
                     c.created_at ASC,
                     c.id ASC
            LIMIT 1
            FOR UPDATE OF c SKIP LOCKED
            """,
            (ctx.site_id, ctx.device_id),
        )
        if candidate is None:
            return None

        dispatched = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.commands
            SET status = 'dispatched',
                dispatch_attempts = dispatch_attempts + 1,
                last_dispatched_at = now(),
                dispatch_lease_expires_at = now() + (%s * interval '1 second')
            WHERE site_id = %s
              AND id = %s
            RETURNING {_COMMAND_COLUMNS}
            """,
            (lease_seconds, ctx.site_id, candidate["id"]),
        )
        return CommandRecord.from_row(dispatched) if dispatched is not None else None

    @staticmethod
    def ack_command_for_device(
        ctx: DeviceSiteContext,
        *,
        command_id: UUID | str,
        status: Literal["accepted", "rejected", "completed", "failed"],
        reason: str | None = None,
    ) -> tuple[CommandRecord, bool]:
        """Validate and apply a device command ACK; returns `(record, deduplicated)`."""
        ctx.require_writable()
        target_id = coerce_uuid(command_id, field_name="command_id")
        if status not in _VALID_DEVICE_ACK_STATUSES:
            raise DomainValidationError("Invalid device ACK status.")

        existing = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT c.id, c.site_id, c.pump_id, c.action, c.duration_seconds, c.expires_at,
                   c.status, c.stop_barrier_seq, c.idempotency_key, c.request_payload_hash,
                   c.run_id, c.issued_by, c.dispatch_attempts, c.last_dispatched_at,
                   c.dispatch_lease_expires_at, c.ack_reason, c.acked_at, c.created_at
            FROM public.commands AS c
            JOIN public.pumps AS p
              ON p.site_id = c.site_id
             AND p.id = c.pump_id
            WHERE c.site_id = %s
              AND c.id = %s
              AND p.device_id = %s
            FOR UPDATE OF c
            """,
            (ctx.site_id, target_id, ctx.device_id),
        )
        if existing is None:
            raise NotFoundError("Command not found for this device.")

        current_status = str(existing["status"])
        if current_status == status and status in _TERMINAL_DEVICE_ACK_STATUSES:
            return CommandRecord.from_row(existing), True

        allowed_next = _LEGAL_ACK_TRANSITIONS.get(current_status, frozenset())
        if status not in allowed_next:
            raise ConflictError(
                f"Cannot transition command from {current_status!r} to {status!r}.",
                code="INVALID_COMMAND_TRANSITION",
            )

        updated = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.commands
            SET status = %s,
                ack_reason = %s,
                acked_at = now()
            WHERE site_id = %s
              AND id = %s
            RETURNING {_COMMAND_COLUMNS}
            """,
            (status, reason, ctx.site_id, target_id),
        )
        assert updated is not None
        return CommandRecord.from_row(updated), False

    @staticmethod
    def find_active_command_for_pump(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
        for_update: bool = True,
    ) -> CommandRecord | None:
        """Find the next active command for a pump (`STOP` prioritized over `START`)."""
        ctx.require_manager()
        target_pump_id = coerce_uuid(pump_id, field_name="pump_id")
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_COMMAND_COLUMNS}
            FROM public.commands
            WHERE site_id = %s
              AND pump_id = %s
              AND status IN ('pending', 'dispatched', 'accepted')
            ORDER BY CASE WHEN action = 'stop' THEN 0 ELSE 1 END ASC,
                     created_at ASC,
                     id ASC
            LIMIT 1{lock_clause}
            """,
            (ctx.site_id, target_pump_id),
        )
        return CommandRecord.from_row(row) if row is not None else None

    @staticmethod
    def list_superseded_accepted_starts(
        ctx: AuthorizedSiteContext,
        *,
        pump_id: UUID | str,
        stop_barrier_seq: int,
    ) -> list[CommandRecord]:
        """Find accepted START commands on a pump superseded by a newer STOP barrier."""
        ctx.require_manager()
        target_pump_id = coerce_uuid(pump_id, field_name="pump_id")
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_COMMAND_COLUMNS}
            FROM public.commands
            WHERE site_id = %s
              AND pump_id = %s
              AND action = 'start'
              AND status = 'accepted'
              AND stop_barrier_seq < %s
            ORDER BY created_at ASC, id ASC
            FOR UPDATE
            """,
            (ctx.site_id, target_pump_id, stop_barrier_seq),
        )
        return [CommandRecord.from_row(row) for row in rows]

    @staticmethod
    def expire_command_for_simulation(
        ctx: AuthorizedSiteContext,
        *,
        command_id: UUID | str,
        reason: str = "simulated_command_expired",
    ) -> CommandRecord:
        """Expire a pending/dispatched command strictly on a `simulation` site."""
        ctx.require_writable_manager()
        ctx.require_simulation_mode()
        target_id = coerce_uuid(command_id, field_name="command_id")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.commands
            SET status = 'expired',
                ack_reason = %s
            WHERE site_id = %s
              AND id = %s
              AND status IN ('pending', 'dispatched')
            RETURNING {_COMMAND_COLUMNS}
            """,
            (reason, ctx.site_id, target_id),
        )
        if row is None:
            raise ConflictError(
                "Command cannot be expired from its current status.",
                code="INVALID_COMMAND_TRANSITION",
            )
        return CommandRecord.from_row(row)

    @staticmethod
    def transition_command_for_virtual_device(
        ctx: AuthorizedSiteContext,
        *,
        command_id: UUID | str,
        status: Literal["accepted", "rejected", "completed", "failed"],
        reason: str | None = None,
        acked_at: datetime | None = None,
    ) -> tuple[CommandRecord, bool]:
        """Legally dispatch and ACK a command for a virtual device on a `simulation` site.

        Strictly enforces:
        - `mode = 'simulation'` and `devices.device_kind = 'virtual'` (never touches ESP32).
        - Legal trigger transitions (`pending -> dispatched -> <ack>` or `accepted -> completed/failed`).
        - Idempotent terminal replay when already in the same terminal status.
        """
        ctx.require_writable_manager()
        ctx.require_simulation_mode()
        target_id = coerce_uuid(command_id, field_name="command_id")
        if status not in _VALID_DEVICE_ACK_STATUSES:
            raise DomainValidationError("Invalid virtual device ACK status.")
        ack_utc = ensure_optional_utc(acked_at, field_name="acked_at")

        existing = fetch_one_dict(
            ctx.conn,
            """
            SELECT c.id, c.site_id, c.pump_id, c.action, c.duration_seconds, c.expires_at,
                   c.status, c.stop_barrier_seq, c.idempotency_key, c.request_payload_hash,
                   c.run_id, c.issued_by, c.dispatch_attempts, c.last_dispatched_at,
                   c.dispatch_lease_expires_at, c.ack_reason, c.acked_at, c.created_at,
                   d.device_kind
            FROM public.commands AS c
            JOIN public.pumps AS p
              ON p.site_id = c.site_id
             AND p.id = c.pump_id
            JOIN public.devices AS d
              ON d.site_id = p.site_id
             AND d.id = p.device_id
            WHERE c.site_id = %s
              AND c.id = %s
            FOR UPDATE OF c
            """,
            (ctx.site_id, target_id),
        )
        if existing is None:
            raise NotFoundError("Command not found.")
        if str(existing["device_kind"]) != "virtual":
            raise DomainValidationError(
                "Virtual command transitions are permitted only for virtual devices.",
                code="SIMULATION_ONLY_ENDPOINT",
            )

        current_status = str(existing["status"])
        if current_status == status and status in _TERMINAL_DEVICE_ACK_STATUSES:
            return CommandRecord.from_row(existing), True

        if current_status == "pending":
            dispatched_row = fetch_one_dict(
                ctx.conn,
                f"""
                UPDATE public.commands
                SET status = 'dispatched',
                    dispatch_attempts = dispatch_attempts + 1,
                    last_dispatched_at = COALESCE(%s, now()),
                    dispatch_lease_expires_at = COALESCE(%s, now()) + interval '10 seconds'
                WHERE site_id = %s
                  AND id = %s
                RETURNING {_COMMAND_COLUMNS}
                """,
                (ack_utc, ack_utc, ctx.site_id, target_id),
            )
            assert dispatched_row is not None
            current_status = str(dispatched_row["status"])

        allowed_next = _LEGAL_ACK_TRANSITIONS.get(current_status, frozenset())
        if status not in allowed_next:
            raise ConflictError(
                f"Cannot transition command from {current_status!r} to {status!r}.",
                code="INVALID_COMMAND_TRANSITION",
            )

        updated = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.commands
            SET status = %s,
                ack_reason = %s,
                acked_at = COALESCE(%s, now())
            WHERE site_id = %s
              AND id = %s
            RETURNING {_COMMAND_COLUMNS}
            """,
            (status, reason, ack_utc, ctx.site_id, target_id),
        )
        assert updated is not None
        return CommandRecord.from_row(updated), False


class RecoveryRunRepository:
    """Typed repository for `recovery_runs` (Circular V2 asynchronous verification)."""

    @staticmethod
    def list_recovery_runs(
        ctx: SiteScopedContext,
        *,
        limit: int = 20,
        offset: int = 0,
    ) -> list[RecoveryRunRecord]:
        bounded_limit, bounded_offset = normalize_pagination(
            limit=limit, offset=offset, max_limit=100
        )
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_RECOVERY_RUN_COLUMNS}
            FROM public.recovery_runs
            WHERE site_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (ctx.site_id, bounded_limit, bounded_offset),
        )
        return [RecoveryRunRecord.from_row(row) for row in rows]

    @staticmethod
    def sum_verified_recovered_liters(ctx: SiteScopedContext) -> Decimal:
        """Return cumulative verified recovered water volume (strictly verified/partial runs)."""
        row = fetch_one_dict(
            ctx.conn,
            """
            SELECT COALESCE(SUM(verified_liters), 0) AS total_verified
            FROM public.recovery_runs
            WHERE site_id = %s
              AND status IN ('verified', 'partial')
              AND verified_liters IS NOT NULL
            """,
            (ctx.site_id,),
        )
        if row is None or row["total_verified"] is None:
            return Decimal("0.00")
        return ensure_decimal(
            row["total_verified"],
            field_name="total_verified",
            quant=LITERS_QUANT,
        )

    @staticmethod
    def list_verified_recovery_runs(
        ctx: SiteScopedContext,
        *,
        limit: int = 500,
    ) -> list[RecoveryRunRecord]:
        """List verified/partial recovery runs chronologically ascending for multi-day accounting."""
        bounded_limit, _ = normalize_pagination(limit=limit, offset=0, max_limit=500)
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_RECOVERY_RUN_COLUMNS}
            FROM public.recovery_runs
            WHERE site_id = %s
              AND status IN ('verified', 'partial')
              AND verified_liters IS NOT NULL
              AND verified_liters > 0
            ORDER BY COALESCE(physical_completed_at, verified_at, created_at) ASC, id ASC
            LIMIT %s
            """,
            (ctx.site_id, bounded_limit),
        )
        return [RecoveryRunRecord.from_row(row) for row in rows]

    @staticmethod
    def get_by_command_id(
        ctx: SiteScopedContext,
        *,
        command_id: UUID | str,
        for_update: bool = False,
    ) -> RecoveryRunRecord | None:
        target_cmd = coerce_uuid(command_id, field_name="command_id")
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"""
            SELECT {_RECOVERY_RUN_COLUMNS}
            FROM public.recovery_runs
            WHERE site_id = %s
              AND command_id = %s{lock_clause}
            """,
            (ctx.site_id, target_cmd),
        )
        return RecoveryRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def list_due_pending_verifications(
        ctx: SiteScopedContext,
        *,
        as_of_utc: datetime,
        limit: int = 20,
    ) -> list[RecoveryRunRecord]:
        """List recovery runs past their post-completion settlement window."""
        bounded_limit, _ = normalize_pagination(limit=limit, offset=0, max_limit=100)
        cutoff = ensure_utc(as_of_utc, field_name="as_of_utc")
        rows = fetch_all_dicts(
            ctx.conn,
            f"""
            SELECT {_RECOVERY_RUN_COLUMNS}
            FROM public.recovery_runs
            WHERE site_id = %s
              AND status = 'pending_verification'
              AND verify_after_utc IS NOT NULL
              AND verify_after_utc <= %s
            ORDER BY verify_after_utc ASC, id ASC
            LIMIT %s
            """,
            (ctx.site_id, cutoff, bounded_limit),
        )
        return [RecoveryRunRecord.from_row(row) for row in rows]

    @staticmethod
    def create_recovery_run(
        ctx: AuthorizedSiteContext,
        *,
        command_id: UUID | str,
        source_tank_id: UUID | str,
        destination_tank_id: UUID | str,
        source_before_liters: Decimal | int | str | None,
        destination_before_liters: Decimal | int | str | None,
    ) -> RecoveryRunRecord:
        """Create pending recovery run with physical_completed_at=NULL and verify_after_utc=NULL."""
        ctx.require_writable_manager()
        cmd_id = coerce_uuid(command_id, field_name="command_id")
        src_id = coerce_uuid(source_tank_id, field_name="source_tank_id")
        dst_id = coerce_uuid(destination_tank_id, field_name="destination_tank_id")
        src_before = ensure_optional_decimal(
            source_before_liters, field_name="source_before_liters", quant=LITERS_QUANT
        )
        dst_before = ensure_optional_decimal(
            destination_before_liters,
            field_name="destination_before_liters",
            quant=LITERS_QUANT,
        )

        row = fetch_one_dict(
            ctx.conn,
            f"""
            INSERT INTO public.recovery_runs (
                site_id, command_id, source_tank_id, destination_tank_id,
                source_before_liters, destination_before_liters,
                physical_completed_at, verify_after_utc, status
            )
            VALUES (%s, %s, %s, %s, %s, %s, NULL, NULL, 'pending_verification')
            RETURNING {_RECOVERY_RUN_COLUMNS}
            """,
            (ctx.site_id, cmd_id, src_id, dst_id, src_before, dst_before),
        )
        assert row is not None
        return RecoveryRunRecord.from_row(row)

    @staticmethod
    def mark_physical_completed(
        ctx: SiteScopedContext,
        *,
        command_id: UUID | str,
        completed_at: datetime,
        settlement_seconds: int = 15,
    ) -> RecoveryRunRecord | None:
        """Set `physical_completed_at` and `verify_after_utc` upon device `completed` ACK.

        On `real` sites, ONLY an authenticated `DeviceSiteContext` may call this method.
        On `simulation` sites, a writable manager `AuthorizedSiteContext` may also call it
        exclusively through the simulation virtual-device completion path.
        """
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_writable_manager()
            ctx.require_simulation_mode()
        else:
            ctx.require_writable()
        cmd_id = coerce_uuid(command_id, field_name="command_id")
        done_utc = ensure_utc(completed_at, field_name="completed_at")
        if settlement_seconds < 0 or settlement_seconds > 600:
            raise DomainValidationError("settlement_seconds must be between 0 and 600.")
        verify_after = done_utc + timedelta(seconds=settlement_seconds)

        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.recovery_runs
            SET physical_completed_at = %s,
                verify_after_utc = %s
            WHERE site_id = %s
              AND command_id = %s
              AND status = 'pending_verification'
            RETURNING {_RECOVERY_RUN_COLUMNS}
            """,
            (done_utc, verify_after, ctx.site_id, cmd_id),
        )
        return RecoveryRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def mark_failed(
        ctx: SiteScopedContext,
        *,
        command_id: UUID | str,
        failed_at: datetime,
        verification_note: str | None = None,
    ) -> RecoveryRunRecord | None:
        if isinstance(ctx, AuthorizedSiteContext):
            ctx.require_writable_manager()
        else:
            ctx.require_writable()
        cmd_id = coerce_uuid(command_id, field_name="command_id")
        fail_utc = ensure_utc(failed_at, field_name="failed_at")
        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.recovery_runs
            SET status = 'failed',
                verified_at = %s,
                verification_note = %s
            WHERE site_id = %s
              AND command_id = %s
              AND status = 'pending_verification'
            RETURNING {_RECOVERY_RUN_COLUMNS}
            """,
            (fail_utc, verification_note, ctx.site_id, cmd_id),
        )
        return RecoveryRunRecord.from_row(row) if row is not None else None

    @staticmethod
    def record_verification_result(
        ctx: AuthorizedSiteContext,
        *,
        recovery_run_id: UUID | str,
        status: RecoveryRunStatus,
        source_after_liters: Decimal | int | str | None,
        destination_after_liters: Decimal | int | str | None,
        verified_liters: Decimal | int | str | None,
        verified_at: datetime,
        verification_note: str | None = None,
    ) -> RecoveryRunRecord | None:
        ctx.require_writable_manager()
        target_id = coerce_uuid(recovery_run_id, field_name="recovery_run_id")
        if status not in _VALID_VERIFICATION_STATUSES:
            raise DomainValidationError("Invalid terminal recovery verification status.")
        src_after = ensure_optional_decimal(
            source_after_liters, field_name="source_after_liters", quant=LITERS_QUANT
        )
        dst_after = ensure_optional_decimal(
            destination_after_liters,
            field_name="destination_after_liters",
            quant=LITERS_QUANT,
        )
        verified_qty = ensure_optional_decimal(
            verified_liters, field_name="verified_liters", quant=LITERS_QUANT
        )
        ver_utc = ensure_utc(verified_at, field_name="verified_at")

        row = fetch_one_dict(
            ctx.conn,
            f"""
            UPDATE public.recovery_runs
            SET status = %s,
                source_after_liters = %s,
                destination_after_liters = %s,
                verified_liters = %s,
                verified_at = %s,
                verification_note = %s
            WHERE site_id = %s
              AND id = %s
              AND status = 'pending_verification'
            RETURNING {_RECOVERY_RUN_COLUMNS}
            """,
            (
                status,
                src_after,
                dst_after,
                verified_qty,
                ver_utc,
                verification_note,
                ctx.site_id,
                target_id,
            ),
        )
        return RecoveryRunRecord.from_row(row) if row is not None else None
