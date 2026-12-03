"""Incidents, agent history, procurements, pump commands, recovery runs, and reports."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Query, Request, Response, status

from app.agent.orchestrator import AquaLoopAgentOrchestrator
from app.auth.dependencies import AgentRunPrincipal, get_agent_run_principal, get_current_user
from app.db.context import AuthenticatedUser, TenantContextManager
from app.db.models import (
    AgentActionRecord,
    AgentRunRecord,
    CommandRecord,
    CommandStatus,
    IncidentRecord,
    IncidentStatus,
    ProcurementRecord,
    ProcurementStatus,
    RecoveryRunRecord,
    compute_payload_hash,
)
from app.db.repositories import (
    AgentRepository,
    CommandRepository,
    DeviceRepository,
    IncidentRepository,
    ProcurementRepository,
    PumpRepository,
    RecoveryRunRepository,
    SiteRepository,
    TankRepository,
    TelemetryRepository,
)
from app.db.repositories.base import fetch_one_dict
from app.errors import ConflictError, DomainValidationError, ForbiddenError, NotFoundError
from app.schemas import (
    AgentActionOut,
    AgentRunCreateRequest,
    AgentRunDetailResponse,
    AgentRunExecutionResponse,
    AgentRunOut,
    AgentRunsListResponse,
    DataProvenanceOut,
    IncidentManagerOut,
    IncidentResidentOut,
    IncidentResolveRequest,
    IncidentsListResponse,
    ProcurementDecisionRequest,
    ProcurementOut,
    ProcurementsListResponse,
    PumpCommandCreateRequest,
    PumpCommandOut,
    PumpCommandsListResponse,
    RecoveryRunOut,
    RecoveryRunsListResponse,
    SiteReportResponse,
)
from app.services.intelligence import compute_site_consumption

router = APIRouter(prefix="/sites/{site_id}", tags=["operations"])

DEFAULT_COMMAND_TTL_SECONDS = 60


def _to_incident_manager(rec: IncidentRecord) -> IncidentManagerOut:
    return IncidentManagerOut(
        id=rec.id,
        type=rec.type,
        severity=rec.severity,
        status=rec.status,
        details=rec.details,
        run_id=rec.run_id,
        resolved_by=rec.resolved_by,
        resolution_note=rec.resolution_note,
        resolved_at=rec.resolved_at,
        created_at=rec.created_at,
    )


def _to_incident_resident(rec: IncidentRecord) -> IncidentResidentOut:
    return IncidentResidentOut(
        id=rec.id,
        type=rec.type,
        severity=rec.severity,
        status=rec.status,
        resolved_at=rec.resolved_at,
        created_at=rec.created_at,
    )


def _to_agent_run(rec: AgentRunRecord) -> AgentRunOut:
    return AgentRunOut(
        id=rec.id,
        site_id=rec.site_id,
        trigger=rec.trigger,
        status=rec.status,
        idempotency_key=rec.idempotency_key,
        triggered_by=rec.triggered_by,
        model_name=rec.model_name,
        provider=rec.provider,
        tool_calls_count=rec.tool_calls_count,
        summary=rec.summary,
        error_code=rec.error_code,
        error_message=rec.error_message,
        started_at=rec.started_at,
        completed_at=rec.completed_at,
        created_at=rec.created_at,
    )


def _to_agent_action(rec: AgentActionRecord) -> AgentActionOut:
    return AgentActionOut(
        id=rec.id,
        run_id=rec.run_id,
        sequence_no=rec.sequence_no,
        tool=rec.tool,
        args=rec.args,
        result=rec.result,
        status=rec.status,
        duration_ms=rec.duration_ms,
        created_at=rec.created_at,
    )


def _to_procurement(rec: ProcurementRecord) -> ProcurementOut:
    return ProcurementOut(
        id=rec.id,
        site_id=rec.site_id,
        supplier_id=rec.supplier_id,
        supplier_name=rec.supplier_name,
        supplier_is_fictional=rec.supplier_is_fictional,
        run_id=rec.run_id,
        liters=rec.liters,
        estimated_cost_pkr=rec.estimated_cost_pkr,
        shortfall_snapshot_liters=rec.shortfall_snapshot_liters,
        shortage_fingerprint=rec.shortage_fingerprint,
        arrival_feasibility=rec.arrival_feasibility,
        status=rec.status,
        supersedes_id=rec.supersedes_id,
        rationale=rec.rationale,
        approved_by=rec.approved_by,
        approved_at=rec.approved_at,
        decision_note=rec.decision_note,
        created_at=rec.created_at,
    )


def _to_pump_command(rec: CommandRecord, *, replay: bool = False) -> PumpCommandOut:
    return PumpCommandOut(
        id=rec.id,
        pump_id=rec.pump_id,
        action=rec.action,
        duration_seconds=rec.duration_seconds,
        expires_at=rec.expires_at,
        status=rec.status,
        stop_barrier_seq=rec.stop_barrier_seq,
        dispatch_attempts=rec.dispatch_attempts,
        last_dispatched_at=rec.last_dispatched_at,
        ack_reason=rec.ack_reason,
        acked_at=rec.acked_at,
        issued_by=rec.issued_by,
        run_id=rec.run_id,
        created_at=rec.created_at,
        idempotent_replay=replay,
    )


def _to_recovery_run(rec: RecoveryRunRecord) -> RecoveryRunOut:
    return RecoveryRunOut(
        id=rec.id,
        command_id=rec.command_id,
        source_tank_id=rec.source_tank_id,
        destination_tank_id=rec.destination_tank_id,
        source_before_liters=rec.source_before_liters,
        source_after_liters=rec.source_after_liters,
        destination_before_liters=rec.destination_before_liters,
        destination_after_liters=rec.destination_after_liters,
        verified_liters=rec.verified_liters,
        physical_completed_at=rec.physical_completed_at,
        verify_after_utc=rec.verify_after_utc,
        status=rec.status,
        verification_note=rec.verification_note,
        verified_at=rec.verified_at,
        created_at=rec.created_at,
    )


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------


@router.get("/incidents", response_model=IncidentsListResponse)
async def list_incidents(
    site_id: UUID,
    request: Request,
    status_filter: IncidentStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(get_current_user),
) -> IncidentsListResponse:
    """List incidents (full operational view for managers; sanitized summary for residents)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> tuple[bool, list[IncidentRecord]]:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            return ctx.is_manager, IncidentRepository.list_incidents(
                ctx, status=status_filter, limit=limit, offset=offset
            )

    is_manager, records = await anyio.to_thread.run_sync(_run)
    if is_manager:
        return IncidentsListResponse(incidents=[_to_incident_manager(r) for r in records])
    return IncidentsListResponse(incidents=[_to_incident_resident(r) for r in records])


@router.post("/incidents/{incident_id}/resolve", response_model=IncidentManagerOut)
async def resolve_incident(
    site_id: UUID,
    incident_id: UUID,
    body: IncidentResolveRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> IncidentManagerOut:
    """Resolve an open incident (manager-only; never clears physical pump interlocks)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> IncidentRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return IncidentRepository.resolve_incident(
                ctx, incident_id=incident_id, resolution_note=body.note
            )

    record = await anyio.to_thread.run_sync(_run)
    return _to_incident_manager(record)


# ---------------------------------------------------------------------------
# Agent Runs & Execution (Manager JWT or Authenticated Scheduler)
# ---------------------------------------------------------------------------

_SCHEDULER_ALLOWED_TRIGGERS: frozenset[str] = frozenset({"scheduled_check", "verify_recovery"})


@router.post(
    "/agent-runs",
    response_model=AgentRunExecutionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_agent_run(
    site_id: UUID,
    body: AgentRunCreateRequest,
    request: Request,
    response: Response,
    principal: AgentRunPrincipal = Depends(get_agent_run_principal),
) -> AgentRunExecutionResponse:
    """Execute a bounded Gemini ADK agent run (max 8 tool attempts, 60s timeout, 300s debounce)."""
    if principal.kind == "scheduler" and body.trigger not in _SCHEDULER_ALLOWED_TRIGGERS:
        raise ForbiddenError(
            "Scheduler authentication is only permitted for 'scheduled_check' and 'verify_recovery' triggers.",
            code="SCHEDULER_TRIGGER_FORBIDDEN",
        )

    orchestrator: AquaLoopAgentOrchestrator = request.app.state.agent_orchestrator
    db_ctx: TenantContextManager = request.app.state.db_context

    outcome = await orchestrator.execute_run(
        site_id=site_id,
        trigger=body.trigger,
        idempotency_key=body.idempotency_key,
        actor_user_id=principal.user_id,
        db_context=db_ctx,
    )
    if outcome.idempotent_replay or outcome.debounced:
        response.status_code = status.HTTP_200_OK
    return AgentRunExecutionResponse(
        run=_to_agent_run(outcome.run),
        actions=[_to_agent_action(a) for a in outcome.actions],
        idempotent_replay=outcome.idempotent_replay,
    )


@router.get("/agent-runs", response_model=AgentRunsListResponse)
async def list_agent_runs(
    site_id: UUID,
    request: Request,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(get_current_user),
) -> AgentRunsListResponse:
    """List persisted agent run history (manager-only; residents receive 403)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[AgentRunRecord]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            return AgentRepository.list_runs(ctx, limit=limit, offset=offset)

    records = await anyio.to_thread.run_sync(_run)
    return AgentRunsListResponse(runs=[_to_agent_run(r) for r in records])


@router.get("/agent-runs/{run_id}", response_model=AgentRunDetailResponse)
async def get_agent_run_detail(
    site_id: UUID,
    run_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> AgentRunDetailResponse:
    """Retrieve a single agent run and its sanitized tool actions (manager-only)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> tuple[AgentRunRecord, list[AgentActionRecord]]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            run = AgentRepository.get_run(ctx, run_id=run_id)
            if run is None:
                raise NotFoundError("Agent run not found.")
            actions = AgentRepository.list_actions_for_run(ctx, run_id=run.id)
            return run, actions

    run, actions = await anyio.to_thread.run_sync(_run)
    return AgentRunDetailResponse(
        run=_to_agent_run(run),
        actions=[_to_agent_action(a) for a in actions],
    )


# ---------------------------------------------------------------------------
# Procurements (Manager-Only)
# ---------------------------------------------------------------------------


@router.get("/procurements", response_model=ProcurementsListResponse)
async def list_procurements(
    site_id: UUID,
    request: Request,
    status_filter: ProcurementStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(get_current_user),
) -> ProcurementsListResponse:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[ProcurementRecord]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            return ProcurementRepository.list_procurements(
                ctx, status=status_filter, limit=limit, offset=offset
            )

    records = await anyio.to_thread.run_sync(_run)
    return ProcurementsListResponse(procurements=[_to_procurement(r) for r in records])


@router.post("/procurements/{procurement_id}/decision", response_model=ProcurementOut)
async def decide_procurement(
    site_id: UUID,
    procurement_id: UUID,
    body: ProcurementDecisionRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ProcurementOut:
    """Record manager approval/rejection intent (never places external orders or payments)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> ProcurementRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return ProcurementRepository.decide_procurement(
                ctx,
                procurement_id=procurement_id,
                decision=body.decision,
                decision_note=body.note,
            )

    record = await anyio.to_thread.run_sync(_run)
    return _to_procurement(record)


# ---------------------------------------------------------------------------
# Pump Commands (Manager-Only, Strict V1 Safety Gating & STOP Barriers)
# ---------------------------------------------------------------------------


@router.get("/pump-commands", response_model=PumpCommandsListResponse)
async def list_pump_commands(
    site_id: UUID,
    request: Request,
    pump_id: UUID | None = Query(default=None),
    status_filter: CommandStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpCommandsListResponse:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[CommandRecord]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            return CommandRepository.list_commands(
                ctx, pump_id=pump_id, status=status_filter, limit=limit, offset=offset
            )

    records = await anyio.to_thread.run_sync(_run)
    return PumpCommandsListResponse(commands=[_to_pump_command(r) for r in records])


@router.get("/pump-commands/{command_id}", response_model=PumpCommandOut)
async def get_pump_command(
    site_id: UUID,
    command_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpCommandOut:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> CommandRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            cmd = CommandRepository.get_command(ctx, command_id=command_id)
            if cmd is None:
                raise NotFoundError("Pump command not found.")
            return cmd

    record = await anyio.to_thread.run_sync(_run)
    return _to_pump_command(record)


@router.post(
    "/pump-commands",
    response_model=PumpCommandOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_pump_command(
    site_id: UUID,
    body: PumpCommandCreateRequest,
    request: Request,
    response: Response,
    user: AuthenticatedUser = Depends(get_current_user),
) -> PumpCommandOut:
    """Enqueue a manager pump command enforcing STOP barriers and strict START safety gates."""
    if body.action == "stop" and body.duration_seconds is not None:
        raise DomainValidationError("duration_seconds must be omitted or null for STOP commands.")
    if body.action == "start" and body.duration_seconds is None:
        raise DomainValidationError("duration_seconds is required for START commands.")

    payload_hash = compute_payload_hash(
        {
            "pump_id": body.pump_id,
            "action": body.action,
            "duration_seconds": body.duration_seconds,
        }
    )
    now_utc = datetime.now(timezone.utc)
    expires_at = now_utc + timedelta(seconds=DEFAULT_COMMAND_TTL_SECONDS)
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> tuple[CommandRecord, bool]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            if body.action == "stop":
                return CommandRepository.enqueue_stop_command(
                    ctx,
                    pump_id=body.pump_id,
                    expires_at=expires_at,
                    idempotency_key=body.idempotency_key,
                    request_payload_hash=payload_hash,
                    issued_by=ctx.user_id,
                )

            # START command: lock pump first, handle idempotent replay, then enforce all safety gates.
            pump = PumpRepository.get_pump(ctx, pump_id=body.pump_id, for_update=True)
            if pump is None:
                raise NotFoundError("Pump not found.")

            replay = CommandRepository._check_idempotency(
                ctx,
                idempotency_key=body.idempotency_key.strip(),
                request_payload_hash=payload_hash,
            )
            if replay is not None:
                return replay, True

            if pump.locked:
                raise ConflictError(
                    "Pump is locked by a safety interlock and cannot be started.",
                    code="PUMP_LOCKED",
                    details={"lock_reason": pump.lock_reason},
                )

            device = DeviceRepository.get_device(ctx, device_id=pump.device_id)
            if device is None or device.status != "active":
                raise DomainValidationError(
                    "Pump controller device is not active.",
                    code="SAFETY_PRECONDITION_FAILED",
                )

            site = SiteRepository.get_site(ctx)
            if site is None:
                raise NotFoundError("Site not found.")

            # Active safety flags reported by device or open leak incident block START.
            safety_flags = device.safety_flags or {}
            if safety_flags.get("leak_detected") or safety_flags.get("source_low") or safety_flags.get("destination_full"):
                raise DomainValidationError(
                    "Active hardware safety fault prevents pump START.",
                    code="SAFETY_PRECONDITION_FAILED",
                )
            open_blocking = fetch_one_dict(
                ctx.conn,
                """
                SELECT id, type
                FROM public.incidents
                WHERE site_id = %s
                  AND status = 'open'
                  AND type IN ('leak', 'pump_fault')
                LIMIT 1
                """,
                (ctx.site_id,),
            )
            if open_blocking is not None:
                raise DomainValidationError(
                    f"Open {open_blocking['type']} incident blocks pump START.",
                    code="SAFETY_PRECONDITION_FAILED",
                )

            # Verify linked tanks have healthy, fresh telemetry (never start blind).
            latest_readings = TelemetryRepository.get_latest_readings_by_tank(ctx)
            linked_tank_ids = [
                tid for tid in (pump.source_tank_id, pump.destination_tank_id) if tid is not None
            ]
            for tid in linked_tank_ids:
                tank = TankRepository.get_tank(ctx, tank_id=tid)
                if tank is None:
                    raise DomainValidationError(
                        "Linked tank could not be resolved.",
                        code="SAFETY_PRECONDITION_FAILED",
                    )
                latest = latest_readings.get(tank.id)
                if tank.sensor_health in ("invalid", "disconnected"):
                    raise DomainValidationError(
                        f"Linked tank {tank.name!r} sensor_health is {tank.sensor_health!r}; must be 'ok' for START.",
                        code="SAFETY_PRECONDITION_FAILED",
                    )
                if tank.sensor_health != "ok":
                    # Supervised Smart V1 bench_test pumps may operate with a fresh manual
                    # tank reading when no ultrasonic sensor is installed (sensor_health='unknown').
                    # Recovery and transfer pumps strictly require calibrated healthy sensors ('ok').
                    allow_manual_bench = (
                        pump.pump_role == "bench_test"
                        and tank.sensor_health == "unknown"
                        and latest is not None
                        and latest.source == "manual"
                    )
                    if not allow_manual_bench:
                        raise DomainValidationError(
                            f"Linked tank {tank.name!r} sensor_health is {tank.sensor_health!r}; must be 'ok' for START.",
                            code="SAFETY_PRECONDITION_FAILED",
                        )
                if latest is None:
                    raise DomainValidationError(
                        f"Linked tank {tank.name!r} has no telemetry reading.",
                        code="SAFETY_PRECONDITION_FAILED",
                    )
                if (now_utc - latest.observed_at).total_seconds() > site.stale_threshold_seconds:
                    raise DomainValidationError(
                        f"Linked tank {tank.name!r} telemetry is stale.",
                        code="SAFETY_PRECONDITION_FAILED",
                    )

            # Reject conflicting active START command on the same pump.
            active_start = fetch_one_dict(
                ctx.conn,
                """
                SELECT id
                FROM public.commands
                WHERE site_id = %s
                  AND pump_id = %s
                  AND action = 'start'
                  AND status IN ('pending', 'dispatched', 'accepted')
                  AND expires_at > now()
                LIMIT 1
                """,
                (ctx.site_id, pump.id),
            )
            if active_start is not None:
                raise ConflictError(
                    "Another START command is already active for this pump.",
                    code="CONFLICT",
                )

            assert body.duration_seconds is not None
            cmd, is_replay = CommandRepository.enqueue_start_command(
                ctx,
                pump_id=pump.id,
                duration_seconds=body.duration_seconds,
                expires_at=expires_at,
                idempotency_key=body.idempotency_key,
                request_payload_hash=payload_hash,
                issued_by=ctx.user_id,
            )

            if (
                not is_replay
                and pump.pump_role == "recovery"
                and pump.source_tank_id is not None
                and pump.destination_tank_id is not None
            ):
                src_reading = latest_readings.get(pump.source_tank_id)
                dst_reading = latest_readings.get(pump.destination_tank_id)
                RecoveryRunRepository.create_recovery_run(
                    ctx,
                    command_id=cmd.id,
                    source_tank_id=pump.source_tank_id,
                    destination_tank_id=pump.destination_tank_id,
                    source_before_liters=src_reading.liters if src_reading else None,
                    destination_before_liters=dst_reading.liters if dst_reading else None,
                )

            return cmd, is_replay

    record, is_replay = await anyio.to_thread.run_sync(_run)
    if is_replay:
        response.status_code = status.HTTP_200_OK
    return _to_pump_command(record, replay=is_replay)


# ---------------------------------------------------------------------------
# Recovery Runs & Reports (Manager / Resident Read-Only)
# ---------------------------------------------------------------------------


@router.get("/recovery-runs", response_model=RecoveryRunsListResponse)
async def list_recovery_runs(
    site_id: UUID,
    request: Request,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(get_current_user),
) -> RecoveryRunsListResponse:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[RecoveryRunRecord]:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            return RecoveryRunRepository.list_recovery_runs(ctx, limit=limit, offset=offset)

    records = await anyio.to_thread.run_sync(_run)
    return RecoveryRunsListResponse(recovery_runs=[_to_recovery_run(r) for r in records])


@router.get("/reports", response_model=SiteReportResponse)
async def get_site_report(
    site_id: UUID,
    request: Request,
    from_utc: datetime | None = Query(default=None, alias="from"),
    to_utc: datetime | None = Query(default=None, alias="to"),
    user: AuthenticatedUser = Depends(get_current_user),
) -> SiteReportResponse:
    """Return honest DB-backed operational report over the requested UTC window.

    Uses deterministic refill- and noise-excluding consumption analytics for
    `fresh_consumption_liters`, returning `null` when insufficient valid
    historical intervals exist in the period.
    """
    now_utc = datetime.now(timezone.utc)
    period_end = to_utc.astimezone(timezone.utc) if to_utc is not None else now_utc
    period_start = (
        from_utc.astimezone(timezone.utc)
        if from_utc is not None
        else period_end - timedelta(hours=24)
    )
    if (from_utc is not None and from_utc.tzinfo is None) or (
        to_utc is not None and to_utc.tzinfo is None
    ):
        raise DomainValidationError("Report timestamps must be timezone-aware UTC ISO8601.")
    if period_start > period_end:
        raise DomainValidationError("Report 'from' timestamp must not be after 'to'.")

    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> SiteReportResponse:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            site = SiteRepository.get_site(ctx)
            if site is None:
                raise NotFoundError("Site not found.")

            rec_agg = fetch_one_dict(
                ctx.conn,
                """
                SELECT
                    COALESCE(SUM(verified_liters) FILTER (WHERE status IN ('verified', 'partial')), 0) AS verified_liters,
                    COUNT(*) FILTER (WHERE status IN ('unverified', 'failed'))::int AS unverified_attempts
                FROM public.recovery_runs
                WHERE site_id = %s
                  AND created_at >= %s
                  AND created_at <= %s
                """,
                (ctx.site_id, period_start, period_end),
            )
            inc_agg = fetch_one_dict(
                ctx.conn,
                """
                SELECT
                    COUNT(*) FILTER (WHERE status = 'open')::int AS open_cnt,
                    COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved_cnt
                FROM public.incidents
                WHERE site_id = %s
                  AND created_at >= %s
                  AND created_at <= %s
                """,
                (ctx.site_id, period_start, period_end),
            )
            proc_agg = fetch_one_dict(
                ctx.conn,
                """
                SELECT
                    COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_cnt,
                    COALESCE(SUM(liters) FILTER (WHERE status = 'approved'), 0) AS approved_liters,
                    COALESCE(SUM(estimated_cost_pkr) FILTER (WHERE status = 'approved'), 0) AS approved_pkr
                FROM public.procurements
                WHERE site_id = %s
                  AND created_at >= %s
                  AND created_at <= %s
                """,
                (ctx.site_id, period_start, period_end),
            )
            provenance = TelemetryRepository.count_readings_by_source(
                ctx, from_utc=period_start, to_utc=period_end
            )
            consumption = compute_site_consumption(
                ctx,
                window_start_utc=period_start,
                window_end_utc=period_end,
                now_utc=now_utc,
                site=site,
                target_tank_kinds=("fresh",),
            )

            return SiteReportResponse(
                site_id=site.id,
                mode=site.mode,
                demo_scale_label=site.demo_scale_label,
                period_start=period_start,
                period_end=period_end,
                fresh_consumption_liters=consumption.measured_consumption_liters,
                verified_recovered_liters=Decimal(str((rec_agg or {}).get("verified_liters", 0))),
                unverified_recovery_attempts=int((rec_agg or {}).get("unverified_attempts", 0)),
                open_incidents=int((inc_agg or {}).get("open_cnt", 0)),
                resolved_incidents=int((inc_agg or {}).get("resolved_cnt", 0)),
                procurements_approved_count=int((proc_agg or {}).get("approved_cnt", 0)),
                procurements_approved_liters=Decimal(
                    str((proc_agg or {}).get("approved_liters", 0))
                ),
                procurements_estimated_pkr=Decimal(str((proc_agg or {}).get("approved_pkr", 0))),
                data_provenance=DataProvenanceOut(
                    sensor_readings=provenance["sensor"],
                    manual_readings=provenance["manual"],
                    simulated_readings=provenance["simulated"],
                ),
            )

    return await anyio.to_thread.run_sync(_run)
