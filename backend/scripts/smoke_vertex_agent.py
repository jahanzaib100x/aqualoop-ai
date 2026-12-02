r"""Reusable live Vertex AI Google ADK verification script for AquaLoop AI.

Executes the actual AquaLoop `AquaLoopAgentOrchestrator` with real Vertex AI
`gemini-3.1-flash-lite` model calls over ADC against isolated, explicitly labeled
synthetic water-system state (never touches hosted Supabase or real hardware).

Usage:
    $env:PYTHONPATH='backend'; .\.venv\Scripts\python.exe backend/scripts/smoke_vertex_agent.py
"""

from __future__ import annotations

import asyncio
import json
import sys
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterator
from unittest.mock import patch
from uuid import UUID, uuid4

import google.auth

from app.agent.boundary import AgentBoundary
from app.agent.orchestrator import (
    AgentRunExecutionOutcome,
    AquaLoopAgentOrchestrator,
    build_adk_gemini_model,
)
from app.config import Settings, load_settings
from app.db.context import AuthorizedSiteContext
from app.db.models import (
    AgentActionRecord,
    AgentRunRecord,
    AgentTrigger,
    CommandRecord,
    DeviceRecord,
    IncidentRecord,
    ProcurementRecord,
    PumpRecord,
    ReadingRecord,
    RecoveryRunRecord,
    SiteRecord,
    SupplierRecord,
    SupplyEventRecord,
    TankRecord,
    format_utc_iso,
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
    SupplyRepository,
    TankRepository,
    TelemetryRepository,
)
from app.errors import ConflictError

REPO_ROOT = Path(__file__).resolve().parents[2]
EVIDENCE_DIR = REPO_ROOT / "docs" / "evidence"
MAX_RETRIES_PER_SCENARIO = 1


def _redact(text: str, secrets: tuple[str, ...]) -> str:
    out = text
    for sec in secrets:
        if sec and sec in out:
            out = out.replace(sec, "[REDACTED]")
    return out


def _verify_vertex_runtime_config(settings: Settings) -> dict[str, Any]:
    """Fail closed unless Vertex AI + ADC is genuinely active without Developer API override."""
    if not settings.google_genai_use_vertexai:
        raise RuntimeError(
            "GOOGLE_GENAI_USE_VERTEXAI must be true for Vertex AI verification "
            "(silent fallback to Gemini Developer API is prohibited)."
        )
    runtime_cfg = AgentBoundary(settings).require_runtime_config()
    model, provider = build_adk_gemini_model(settings, runtime_cfg)
    api_client = model.api_client._api_client

    if provider != "vertex_ai" or api_client.vertexai is not True:
        raise RuntimeError("ADK Gemini client did not resolve to Vertex AI provider.")
    if api_client.api_key is not None:
        raise RuntimeError("Developer/express API key unexpectedly bound on Vertex AI client.")
    if api_client.project != runtime_cfg.google_cloud_project:
        raise RuntimeError(
            f"Vertex AI project mismatch: expected {runtime_cfg.google_cloud_project!r}, "
            f"got {api_client.project!r}."
        )
    if api_client.location != runtime_cfg.google_cloud_location:
        raise RuntimeError(
            f"Vertex AI location mismatch: expected {runtime_cfg.google_cloud_location!r}, "
            f"got {api_client.location!r}."
        )

    credentials, adc_project = google.auth.default(
        scopes=["https://www.googleapis.com/auth/cloud-platform"]
    )
    quota_project = getattr(credentials, "quota_project_id", None) or adc_project

    return {
        "provider": provider,
        "vertexai_enabled": bool(api_client.vertexai),
        "google_cloud_project": api_client.project,
        "google_cloud_location": api_client.location,
        "gemini_model": runtime_cfg.gemini_model,
        "endpoint_base_url": str(api_client._http_options.base_url),
        "api_version": str(api_client._http_options.api_version),
        "api_key_isolated_none": api_client.api_key is None,
        "adc_credentials_type": type(credentials).__name__,
        "adc_quota_project": quota_project,
    }


def _build_synthetic_store(*, scenario: str, now_utc: datetime) -> dict[str, Any]:
    """Create isolated synthetic water-system state (never touches hosted Supabase or ESP32)."""
    site_id = uuid4()
    user_id = uuid4()
    fresh_id = uuid4()
    device_id = uuid4()
    pump_id = uuid4()
    sup_fast_id = uuid4()
    sup_slow_id = uuid4()

    is_leak = scenario == "leak_detection"
    site = SiteRecord(
        id=site_id,
        name=f"SYNTHETIC Verification Site ({scenario})",
        mode="simulation",
        reserve_liters=Decimal("5.00"),
        forecast_horizon_hours=Decimal("12.00"),
        forecast_lookback_hours=Decimal("24.00"),
        forecast_min_coverage_minutes=15,
        refill_noise_epsilon_liters=Decimal("0.050"),
        fallback_demand_liters_per_hour=Decimal("1.5000"),
        stale_threshold_seconds=120,
        nonpotable_reuse_approved=False,
        nonpotable_demand_share=Decimal("0.000"),
        approved_nonpotable_daily_cap_liters=Decimal("0.00"),
        demo_scale_label="synthetic_vertex_live_verification",
        timezone="Asia/Karachi",
        created_at=now_utc - timedelta(days=2),
        updated_at=now_utc - timedelta(hours=1),
    )
    fresh_tank = TankRecord(
        id=fresh_id,
        site_id=site_id,
        name="Synthetic Fresh Tank",
        kind="fresh",
        capacity_liters=Decimal("20.00"),
        is_calibrated=True,
        calibration_metadata={"synthetic": True},
        sensor_health="ok",
        sensor_health_observed_at=now_utc - timedelta(seconds=15),
        sensor_fault_reason=None,
        created_at=now_utc - timedelta(days=2),
        updated_at=now_utc - timedelta(seconds=15),
    )
    device = DeviceRecord(
        id=device_id,
        site_id=site_id,
        name="Synthetic Virtual Controller",
        device_kind="virtual",
        status="active",
        firmware_version="sim-1.0.0",
        last_boot_id=1,
        last_boot_session_id="sim00001",
        last_sequence=12,
        last_state_observed_at=now_utc - timedelta(seconds=15),
        last_seen_at=now_utc - timedelta(seconds=15),
        safety_flags={
            "leak_detected": is_leak,
            "source_low": False,
            "destination_full": False,
        },
        last_faults=["leak_detected"] if is_leak else [],
        created_at=now_utc - timedelta(days=2),
        updated_at=now_utc - timedelta(seconds=15),
        assigned_tank_ids=(fresh_id,),
    )
    pump = PumpRecord(
        id=pump_id,
        site_id=site_id,
        device_id=device_id,
        name="Synthetic Bench Pump",
        pump_role="bench_test",
        source_tank_id=fresh_id,
        destination_tank_id=None,
        max_runtime_seconds=30,
        required_safety_sensors=["leak_probe"],
        safety_sensors_verified=False,
        autonomous_allowed=False,
        commissioned_at=None,
        commissioned_by=None,
        commissioning_evidence=None,
        reported_status="on" if is_leak else "off",
        locked=False,
        lock_reason=None,
        fault_flags=["leak_detected"] if is_leak else [],
        stop_barrier_seq=1,
        last_status_observed_at=now_utc - timedelta(seconds=15),
        created_at=now_utc - timedelta(days=2),
        updated_at=now_utc - timedelta(seconds=15),
    )

    # Chronological synthetic freshwater readings showing 1.50 L/h consumption
    if is_leak:
        readings = [
            ReadingRecord(
                id=uuid4(), site_id=site_id, tank_id=fresh_id, device_id=None, event_id=None,
                entered_by=None, liters=Decimal("15.00"), source="simulated",
                observed_at=now_utc - timedelta(hours=2), created_at=now_utc - timedelta(hours=2),
            ),
            ReadingRecord(
                id=uuid4(), site_id=site_id, tank_id=fresh_id, device_id=None, event_id=None,
                entered_by=None, liters=Decimal("14.00"), source="simulated",
                observed_at=now_utc - timedelta(hours=1), created_at=now_utc - timedelta(hours=1),
            ),
            ReadingRecord(
                id=uuid4(), site_id=site_id, tank_id=fresh_id, device_id=None, event_id=None,
                entered_by=None, liters=Decimal("13.00"), source="simulated",
                observed_at=now_utc - timedelta(seconds=15), created_at=now_utc - timedelta(seconds=15),
            ),
        ]
        supply_events: list[SupplyEventRecord] = []
    else:
        # Low fresh reserve: 7.50 L remaining vs 5.00 L reserve at 1.50 L/h -> breach in 1.67h, 15.50 L shortfall
        readings = [
            ReadingRecord(
                id=uuid4(), site_id=site_id, tank_id=fresh_id, device_id=None, event_id=None,
                entered_by=None, liters=Decimal("10.50"), source="simulated",
                observed_at=now_utc - timedelta(hours=2), created_at=now_utc - timedelta(hours=2),
            ),
            ReadingRecord(
                id=uuid4(), site_id=site_id, tank_id=fresh_id, device_id=None, event_id=None,
                entered_by=None, liters=Decimal("9.00"), source="simulated",
                observed_at=now_utc - timedelta(hours=1), created_at=now_utc - timedelta(hours=1),
            ),
            ReadingRecord(
                id=uuid4(), site_id=site_id, tank_id=fresh_id, device_id=None, event_id=None,
                entered_by=None, liters=Decimal("7.50"), source="simulated",
                observed_at=now_utc - timedelta(seconds=15), created_at=now_utc - timedelta(seconds=15),
            ),
        ]
        supply_events = [
            SupplyEventRecord(
                id=uuid4(),
                site_id=site_id,
                expected_at=now_utc + timedelta(hours=4),
                expected_liters=Decimal("15.00"),
                status="delayed",
                note="SYNTHETIC TEST DATA: Municipal water supply delayed due to line maintenance.",
                created_by=user_id,
                updated_by=user_id,
                created_at=now_utc - timedelta(hours=3),
                updated_at=now_utc - timedelta(minutes=20),
            )
        ]

    suppliers = [
        SupplierRecord(
            id=sup_fast_id,
            site_id=site_id,
            name="Fictional Karachi Rapid Tankers",
            price_pkr_per_liter=Decimal("10.0000"),
            min_liters=Decimal("10.00"),
            max_liters=Decimal("50.00"),
            lead_hours=Decimal("1.50"),
            delivery_fee_pkr=Decimal("100.00"),
            is_fictional=True,
            is_active=True,
            created_at=now_utc - timedelta(days=2),
            updated_at=now_utc - timedelta(days=2),
        ),
        SupplierRecord(
            id=sup_slow_id,
            site_id=site_id,
            name="Fictional Slow Budget Tankers",
            price_pkr_per_liter=Decimal("8.0000"),
            min_liters=Decimal("10.00"),
            max_liters=Decimal("50.00"),
            lead_hours=Decimal("6.00"),
            delivery_fee_pkr=Decimal("50.00"),
            is_fictional=True,
            is_active=True,
            created_at=now_utc - timedelta(days=2),
            updated_at=now_utc - timedelta(days=2),
        ),
    ]

    return {
        "site": site,
        "site_id": site_id,
        "user_id": user_id,
        "tanks": {fresh_id: fresh_tank},
        "device": device,
        "pump": pump,
        "readings_by_tank": {fresh_id: readings},
        "supply_events": supply_events,
        "suppliers": {s.id: s for s in suppliers},
        "runs": [],
        "actions": [],
        "procurements": [],
        "incidents": [],
        "commands": [],
        "recovery_runs": [],
        "open_tx_count": 0,
    }


@contextmanager
def _patched_isolated_repositories(store: dict[str, Any], now_utc: datetime) -> Iterator[Any]:
    """Bind all repository methods to the isolated in-memory synthetic store."""
    site_id: UUID = store["site_id"]
    user_id: UUID = store["user_id"]

    @contextmanager
    def _tx_factory(read_only: bool) -> Iterator[AuthorizedSiteContext]:
        store["open_tx_count"] += 1
        try:
            yield AuthorizedSiteContext(
                conn=None,  # type: ignore[arg-type]
                user_id=user_id,
                site_id=site_id,
                role="manager",
                site_mode="simulation",
                read_only=read_only,
            )
        finally:
            store["open_tx_count"] -= 1

    def _check_cmd_idem(_c: Any, *, idempotency_key: str, request_payload_hash: str) -> CommandRecord | None:
        for cmd in store["commands"]:
            if cmd.idempotency_key == idempotency_key:
                if cmd.request_payload_hash != request_payload_hash:
                    raise ConflictError("Mismatch", code="IDEMPOTENCY_KEY_CONFLICT")
                return cmd
        return None

    def _enqueue_stop(_c: Any, **kw: Any) -> tuple[CommandRecord, bool]:
        replay = _check_cmd_idem(_c, idempotency_key=kw["idempotency_key"], request_payload_hash=kw["request_payload_hash"])
        if replay is not None:
            return replay, True
        store["pump"] = replace(store["pump"], stop_barrier_seq=store["pump"].stop_barrier_seq + 1)
        rec = CommandRecord(
            id=uuid4(),
            site_id=site_id,
            pump_id=kw["pump_id"],
            action="stop",
            duration_seconds=None,
            expires_at=kw["expires_at"],
            status="pending",
            stop_barrier_seq=store["pump"].stop_barrier_seq,
            idempotency_key=kw["idempotency_key"],
            request_payload_hash=kw["request_payload_hash"],
            run_id=kw.get("run_id"),
            issued_by=kw.get("issued_by"),
            dispatch_attempts=0,
            last_dispatched_at=None,
            dispatch_lease_expires_at=None,
            ack_reason=None,
            acked_at=None,
            created_at=now_utc,
        )
        store["commands"].append(rec)
        return rec, False

    def _create_incident(_c: Any, *, incident_type: Any, severity: Any, details: Any = None, run_id: Any = None) -> IncidentRecord:
        rec = IncidentRecord(
            id=uuid4(),
            site_id=site_id,
            type=incident_type,
            severity=severity,
            status="open",
            details=dict(details or {}),
            run_id=run_id,
            resolved_by=None,
            resolution_note=None,
            resolved_at=None,
            created_at=now_utc,
        )
        store["incidents"].append(rec)
        return rec

    def _create_or_supersede_proc(_c: Any, **kw: Any) -> tuple[ProcurementRecord, bool, bool]:
        sup = store["suppliers"][kw["supplier_id"]]
        rec = ProcurementRecord(
            id=uuid4(),
            site_id=site_id,
            supplier_id=kw["supplier_id"],
            run_id=kw["run_id"],
            liters=kw["liters"],
            estimated_cost_pkr=kw["estimated_cost_pkr"],
            shortfall_snapshot_liters=kw["shortfall_snapshot_liters"],
            shortage_fingerprint=kw["shortage_fingerprint"],
            arrival_feasibility=kw["arrival_feasibility"],
            status="draft",
            supersedes_id=None,
            rationale=kw["rationale"],
            approved_by=None,
            approved_at=None,
            decision_note=None,
            idempotency_key=kw["idempotency_key"],
            request_payload_hash=kw["request_payload_hash"],
            created_at=now_utc,
            supplier_name=sup.name,
            supplier_is_fictional=sup.is_fictional,
        )
        store["procurements"].append(rec)
        return rec, False, False

    def _create_run(_c: Any, **kw: Any) -> AgentRunRecord:
        rec = AgentRunRecord(
            id=uuid4(),
            site_id=site_id,
            trigger=kw["trigger"],
            status=kw["status"],
            idempotency_key=kw["idempotency_key"],
            request_payload_hash=kw["request_payload_hash"],
            triggered_by=kw.get("triggered_by"),
            model_name=kw.get("model_name"),
            provider=kw.get("provider"),
            tool_calls_count=0,
            summary=kw.get("summary"),
            error_code=None,
            error_message=None,
            started_at=kw.get("started_at"),
            completed_at=None,
            created_at=now_utc,
        )
        store["runs"].append(rec)
        return rec

    def _update_run(_c: Any, *, run_id: UUID, **kw: Any) -> AgentRunRecord | None:
        for idx, r in enumerate(store["runs"]):
            if r.id == run_id:
                updated = replace(
                    r,
                    status=kw["status"],
                    model_name=kw.get("model_name") or r.model_name,
                    provider=kw.get("provider") or r.provider,
                    tool_calls_count=kw["tool_calls_count"] if kw.get("tool_calls_count") is not None else r.tool_calls_count,
                    summary=kw["summary"] if kw.get("summary") is not None else r.summary,
                    error_code=kw["error_code"] if kw.get("error_code") is not None else r.error_code,
                    error_message=kw["error_message"] if kw.get("error_message") is not None else r.error_message,
                    completed_at=kw["completed_at"] if kw.get("completed_at") is not None else r.completed_at,
                )
                store["runs"][idx] = updated
                return updated
        return None

    def _append_action(_c: Any, **kw: Any) -> AgentActionRecord:
        rec = AgentActionRecord(
            id=uuid4(),
            site_id=site_id,
            run_id=kw["run_id"],
            sequence_no=kw["sequence_no"],
            tool=kw["tool"],
            args=dict(kw["args"]),
            result=dict(kw["result"]),
            status=kw["status"],
            duration_ms=kw.get("duration_ms"),
            created_at=datetime.now(timezone.utc),
        )
        store["actions"].append(rec)
        return rec

    patches = [
        patch.object(SiteRepository, "get_site", staticmethod(lambda _c, **_kw: store["site"])),
        patch.object(TankRepository, "list_tanks", staticmethod(lambda _c: list(store["tanks"].values()))),
        patch.object(TankRepository, "get_tank", staticmethod(lambda _c, *, tank_id, **_kw: store["tanks"].get(tank_id))),
        patch.object(TelemetryRepository, "get_latest_readings_by_tank", staticmethod(lambda _c: {tid: recs[-1] for tid, recs in store["readings_by_tank"].items() if recs})),
        patch.object(TelemetryRepository, "list_readings", staticmethod(lambda _c, *, tank_id=None, **_kw: list(store["readings_by_tank"].get(tank_id, [])) if tank_id else [])),
        patch.object(SupplyRepository, "list_supply_events", staticmethod(lambda _c, **_kw: list(store["supply_events"]))),
        patch.object(SupplyRepository, "list_suppliers", staticmethod(lambda _c, **_kw: list(store["suppliers"].values()))),
        patch.object(SupplyRepository, "get_supplier", staticmethod(lambda _c, *, supplier_id: store["suppliers"].get(supplier_id))),
        patch.object(PumpRepository, "list_pumps", staticmethod(lambda _c: [store["pump"]])),
        patch.object(PumpRepository, "get_pump", staticmethod(lambda _c, *, pump_id, **_kw: store["pump"] if store["pump"].id == pump_id else None)),
        patch.object(DeviceRepository, "list_devices", staticmethod(lambda _c: [store["device"]])),
        patch.object(DeviceRepository, "get_device", staticmethod(lambda _c, *, device_id, **_kw: store["device"] if store["device"].id == device_id else None)),
        patch.object(IncidentRepository, "list_incidents", staticmethod(lambda _c, *, status=None, **_kw: [i for i in store["incidents"] if status is None or i.status == status])),
        patch.object(IncidentRepository, "find_open_incident_by_type", staticmethod(lambda _c, *, incident_type, **_kw: next((i for i in reversed(store["incidents"]) if i.status == "open" and i.type == incident_type), None))),
        patch.object(IncidentRepository, "create_incident", staticmethod(_create_incident)),
        patch.object(CommandRepository, "list_commands", staticmethod(lambda _c, *, pump_id=None, **_kw: [c for c in store["commands"] if pump_id is None or c.pump_id == pump_id])),
        patch.object(CommandRepository, "get_command", staticmethod(lambda _c, *, command_id, **_kw: next((c for c in store["commands"] if c.id == command_id), None))),
        patch.object(CommandRepository, "_check_idempotency", staticmethod(_check_cmd_idem)),
        patch.object(CommandRepository, "enqueue_stop_command", staticmethod(_enqueue_stop)),
        patch.object(CommandRepository, "list_start_command_windows", staticmethod(lambda _c, **_kw: [])),
        patch.object(RecoveryRunRepository, "list_recovery_runs", staticmethod(lambda _c, **_kw: list(store["recovery_runs"]))),
        patch.object(RecoveryRunRepository, "list_verified_recovery_runs", staticmethod(lambda _c, **_kw: [])),
        patch.object(RecoveryRunRepository, "sum_verified_recovered_liters", staticmethod(lambda _c: Decimal("0.00"))),
        patch.object(RecoveryRunRepository, "get_by_command_id", staticmethod(lambda _c, *, command_id, **_kw: None)),
        patch.object(ProcurementRepository, "get_by_idempotency_key", staticmethod(lambda _c, **_kw: None)),
        patch.object(ProcurementRepository, "get_active_draft", staticmethod(lambda _c, **_kw: next((p for p in store["procurements"] if p.status == "draft"), None))),
        patch.object(ProcurementRepository, "create_or_supersede_draft", staticmethod(_create_or_supersede_proc)),
        patch.object(AgentRepository, "get_run_by_idempotency_key", staticmethod(lambda _c, *, idempotency_key: next((r for r in store["runs"] if r.idempotency_key == idempotency_key), None))),
        patch.object(AgentRepository, "find_active_running_run", staticmethod(lambda _c, **_kw: next((r for r in store["runs"] if r.status == "running"), None))),
        patch.object(AgentRepository, "find_recent_run_for_trigger", staticmethod(lambda _c, **_kw: None)),
        patch.object(AgentRepository, "create_run", staticmethod(_create_run)),
        patch.object(AgentRepository, "update_run_status", staticmethod(_update_run)),
        patch.object(AgentRepository, "append_action", staticmethod(_append_action)),
        patch.object(AgentRepository, "list_actions_for_run", staticmethod(lambda _c, *, run_id: [a for a in store["actions"] if a.run_id == run_id])),
    ]
    for p in patches:
        p.start()
    try:
        yield _tx_factory
    finally:
        for p in reversed(patches):
            p.stop()


async def _run_scenario(
    *,
    settings: Settings,
    scenario_key: str,
    scenario_title: str,
    trigger: AgentTrigger,
) -> dict[str, Any]:
    """Run one live Vertex AI scenario with at most 1 retry on transient failure."""
    attempts_used = 0
    last_outcome: AgentRunExecutionOutcome | None = None
    last_store: dict[str, Any] = {}
    executed_utc = datetime.now(timezone.utc)

    for attempt in range(1, MAX_RETRIES_PER_SCENARIO + 2):
        attempts_used = attempt
        executed_utc = datetime.now(timezone.utc)
        store = _build_synthetic_store(scenario=scenario_key, now_utc=executed_utc)
        last_store = store

        with _patched_isolated_repositories(store, executed_utc) as tx_factory:
            orchestrator = AquaLoopAgentOrchestrator(
                settings=settings,
                agent_boundary=AgentBoundary(settings),
                clock=lambda: datetime.now(timezone.utc),
            )
            outcome = await orchestrator.execute_run(
                site_id=store["site_id"],
                trigger=trigger,
                idempotency_key=f"vertex-live-{scenario_key}-{attempt}-{uuid4().hex[:8]}",
                actor_user_id=store["user_id"],
                site_tx_factory=tx_factory,
            )
            last_outcome = outcome

        if outcome.run.status == "completed":
            break
        if attempt <= MAX_RETRIES_PER_SCENARIO:
            await asyncio.sleep(2.0)

    assert last_outcome is not None
    run = last_outcome.run
    secrets = settings.secret_values()
    actions_summary = [
        {
            "sequence_no": a.sequence_no,
            "tool": a.tool,
            "status": a.status,
            "duration_ms": a.duration_ms,
            "args": a.args,
            "result": a.result,
        }
        for a in last_outcome.actions
    ]
    succeeded_tools = [a.tool for a in last_outcome.actions if a.status == "succeeded"]
    denied_tools = [a.tool for a in last_outcome.actions if a.status == "denied"]
    failed_tools = [a.tool for a in last_outcome.actions if a.status == "failed"]

    procurements = [
        {
            "procurement_id": str(p.id),
            "supplier_name": p.supplier_name,
            "supplier_is_fictional": p.supplier_is_fictional,
            "liters": float(p.liters),
            "estimated_cost_pkr": float(p.estimated_cost_pkr),
            "shortfall_snapshot_liters": float(p.shortfall_snapshot_liters),
            "arrival_feasibility": p.arrival_feasibility,
            "status": p.status,
            "requires_human_approval": True,
            "external_order_placed": False,
        }
        for p in last_store["procurements"]
    ]
    commands = [
        {
            "command_id": str(c.id),
            "action": c.action,
            "status": c.status,
            "stop_barrier_seq": c.stop_barrier_seq,
            "physical_execution_verified": False,
        }
        for c in last_store["commands"]
    ]
    incidents = [
        {
            "incident_id": str(i.id),
            "type": i.type,
            "severity": i.severity,
            "status": i.status,
            "summary": i.details.get("summary"),
        }
        for i in last_store["incidents"]
    ]

    # Scenario pass criteria
    if scenario_key == "water_shortage":
        passed = (
            run.status == "completed"
            and run.provider == "vertex_ai"
            and 1 <= run.tool_calls_count <= 8
            and "calculate_water_plan" in succeeded_tools
            and "compare_tanker_suppliers" in succeeded_tools
            and (len(procurements) == 1 and procurements[0]["status"] == "draft")
            and len(commands) == 0
        )
    else:
        passed = (
            run.status == "completed"
            and run.provider == "vertex_ai"
            and 1 <= run.tool_calls_count <= 8
            and any(c["action"] == "stop" and c["physical_execution_verified"] is False for c in commands)
            and not any(c["action"] == "start" for c in commands)
        )

    return {
        "scenario_key": scenario_key,
        "scenario_title": scenario_title,
        "trigger": trigger,
        "executed_utc": format_utc_iso(executed_utc),
        "attempts_used": attempts_used,
        "passed": passed,
        "run_status": run.status,
        "provider": run.provider,
        "model_name": run.model_name,
        "duration_ms": last_outcome.duration_ms,
        "model_calls": last_outcome.model_calls,
        "tool_calls_count": run.tool_calls_count,
        "usage": {
            "prompt_tokens": last_outcome.prompt_tokens,
            "candidates_tokens": last_outcome.candidates_tokens,
            "total_tokens": last_outcome.total_tokens,
        },
        "open_db_transactions_after_run": last_store["open_tx_count"],
        "error_code": run.error_code,
        "error_message": _redact(run.error_message, secrets) if run.error_message else None,
        "final_decision_summary": _redact(run.summary or "", secrets),
        "tool_sequence": [a["tool"] for a in actions_summary],
        "succeeded_tools": succeeded_tools,
        "denied_tools": denied_tools,
        "failed_tools": failed_tools,
        "actions": actions_summary,
        "procurements": procurements,
        "commands": commands,
        "incidents": incidents,
    }


def _render_evidence_markdown(
    *,
    runtime_info: dict[str, Any],
    scenarios: list[dict[str, Any]],
    generated_utc: datetime,
) -> str:
    overall = (
        "PASS"
        if all(s["passed"] for s in scenarios)
        else ("PARTIAL" if any(s["passed"] for s in scenarios) else "FAIL")
    )
    lines: list[str] = [
        "# AquaLoop AI — Live Vertex AI Gemini ADK Verification Evidence",
        "",
        f"> **Overall Result**: **{overall}**",
        f"> **Generated (UTC)**: `{format_utc_iso(generated_utc)}`",
        "> **Execution vs. Data Provenance Notice**:",
        "> - **AI Inference & Tool Orchestration**: **REAL** Google Vertex AI (`aiplatform.googleapis.com`) Gemini 3.1 Flash Lite execution via Google ADK (`LlmAgent` + `Runner` + ADC).",
        "> - **Water System Telemetry & Suppliers**: **SYNTHETIC** isolated in-memory test fixtures (`mode: \"simulation\"`, `source: \"simulated\"`, `is_fictional: true`). Zero hosted Supabase rows were modified and zero physical ESP32 hardware was actuated.",
        "> - **Billing Disclosure**: Google Cloud hackathon credit deduction is **not claimed** in this report until independently verified in Google Cloud Billing.",
        "",
        "---",
        "",
        "## 1. Verified Runtime & Authentication Configuration",
        "",
        "| Parameter | Verified Value |",
        "|---|---|",
        f"| Google Cloud Project ID | `{runtime_info['google_cloud_project']}` |",
        f"| Vertex AI Provider | `{runtime_info['provider']}` (`vertexai={runtime_info['vertexai_enabled']}`) |",
        f"| Vertex AI Location / Endpoint | `{runtime_info['google_cloud_location']}` (`{runtime_info['endpoint_base_url']}`, `{runtime_info['api_version']}`) |",
        f"| Configured Model | `{runtime_info['gemini_model']}` |",
        f"| Authentication Mode | Google Cloud ADC (`{runtime_info['adc_credentials_type']}`, quota project `{runtime_info['adc_quota_project']}`) |",
        f"| Developer API Key Isolated (`api_key is None`) | `{runtime_info['api_key_isolated_none']}` |",
        "| Execution Guardrails | Max 8 attempted tool calls, max 10 LLM calls, 60s run timeout, short-lived DB transactions |",
        "",
        "---",
        "",
    ]

    for idx, sc in enumerate(scenarios, 1):
        lines.extend(
            [
                f"## {idx + 1}. {sc['scenario_title']} (`trigger={sc['trigger']}`)",
                "",
                "| Metric | Observed Value |",
                "|---|---|",
                f"| Verification Verdict | **{'PASS' if sc['passed'] else 'FAIL'}** |",
                f"| Execution Timestamp (UTC) | `{sc['executed_utc']}` |",
                f"| Attempts Used | `{sc['attempts_used']}` |",
                f"| Run Status | `{sc['run_status']}` |",
                f"| Provider / Model | `{sc['provider']}` / `{sc['model_name']}` |",
                f"| Duration | `{sc['duration_ms']} ms` (`{sc['duration_ms'] / 1000:.2f} s`) |",
                f"| Model Calls | `{sc['model_calls']}` |",
                f"| Attempted Tool Calls | `{sc['tool_calls_count']}` / 8 |",
                f"| Token Usage (Input / Output / Total) | `{sc['usage']['prompt_tokens']}` / `{sc['usage']['candidates_tokens']}` / `{sc['usage']['total_tokens']}` |",
                f"| Succeeded / Denied / Failed Tools | `{len(sc['succeeded_tools'])}` / `{len(sc['denied_tools'])}` / `{len(sc['failed_tools'])}` |",
                f"| Open DB Transactions After Run | `{sc['open_db_transactions_after_run']}` |",
                f"| Error Code | `{sc['error_code'] or 'none'}` |",
                "",
                "### Final Agent Decision Summary (Sanitized)",
                "",
                f"> {sc['final_decision_summary']}",
                "",
                "### Actual Autonomous Tool Invocation Sequence & Results",
                "",
                f"**Sequence**: `{' -> '.join(sc['tool_sequence']) if sc['tool_sequence'] else 'none'}`",
                "",
            ]
        )

        for act in sc["actions"]:
            lines.append(
                f"#### Step {act['sequence_no']}: `{act['tool']}` (`status={act['status']}`, `{act['duration_ms']} ms`)"
            )
            lines.append("")
            lines.append("**Sanitized Arguments:**")
            lines.append("```json")
            lines.append(json.dumps(act["args"], indent=2, sort_keys=True))
            lines.append("```")
            lines.append("")
            lines.append("**Sanitized Tool Result:**")
            lines.append("```json")
            lines.append(json.dumps(act["result"], indent=2, sort_keys=True))
            lines.append("```")
            lines.append("")

        if sc["procurements"]:
            lines.append("### Isolated Procurement Drafts Created (Human Approval Required)")
            lines.append("```json")
            lines.append(json.dumps(sc["procurements"], indent=2, sort_keys=True))
            lines.append("```")
            lines.append("")
        if sc["commands"]:
            lines.append("### Isolated Pump Commands Enqueued (Requested vs. Physically Verified)")
            lines.append("```json")
            lines.append(json.dumps(sc["commands"], indent=2, sort_keys=True))
            lines.append("```")
            lines.append("")
        if sc["incidents"]:
            lines.append("### Isolated Incidents Recorded")
            lines.append("```json")
            lines.append(json.dumps(sc["incidents"], indent=2, sort_keys=True))
            lines.append("```")
            lines.append("")
        lines.append("---")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


async def main() -> int:
    settings = load_settings()
    runtime_info = _verify_vertex_runtime_config(settings)
    print("VERTEX_RUNTIME_VERIFIED:", json.dumps(runtime_info, sort_keys=True))

    scenario_a = await _run_scenario(
        settings=settings,
        scenario_key="water_shortage",
        scenario_title="Scenario A — Water Shortage & Fictional Tanker Procurement",
        trigger="low_reserve",
    )
    print(
        f"SCENARIO_A: passed={scenario_a['passed']} status={scenario_a['run_status']} "
        f"duration_ms={scenario_a['duration_ms']} tools={scenario_a['tool_sequence']} "
        f"usage={scenario_a['usage']}"
    )

    scenario_b = await _run_scenario(
        settings=settings,
        scenario_key="leak_detection",
        scenario_title="Scenario B — Leak Detection & Safety STOP Cutoff",
        trigger="leak",
    )
    print(
        f"SCENARIO_B: passed={scenario_b['passed']} status={scenario_b['run_status']} "
        f"duration_ms={scenario_b['duration_ms']} tools={scenario_b['tool_sequence']} "
        f"usage={scenario_b['usage']}"
    )

    generated_utc = datetime.now(timezone.utc)
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    date_tag = generated_utc.strftime("%Y-%m-%d")
    evidence_path = EVIDENCE_DIR / f"vertex_ai_live_verification_{date_tag}.md"
    markdown = _render_evidence_markdown(
        runtime_info=runtime_info,
        scenarios=[scenario_a, scenario_b],
        generated_utc=generated_utc,
    )
    evidence_path.write_text(markdown, encoding="utf-8")
    print(f"EVIDENCE_REPORT_WRITTEN: {evidence_path}")

    return 0 if (scenario_a["passed"] and scenario_b["passed"]) else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
