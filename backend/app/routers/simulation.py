"""Isolated simulation event endpoint (`simulation` sites ONLY; 403 on `real` sites)."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Request

from app.auth.dependencies import get_current_user
from app.db.context import AuthenticatedUser, TenantContextManager
from app.db.repositories import (
    IncidentRepository,
    PumpRepository,
    SupplyRepository,
    TankRepository,
    TelemetryRepository,
)
from app.db.repositories.base import execute_rowcount
from app.errors import DomainValidationError, NotFoundError
from app.schemas import SimulationEventRequest, SimulationEventResponse

router = APIRouter(prefix="/sites/{site_id}/simulation", tags=["simulation"])


@router.post("/events", response_model=SimulationEventResponse)
async def trigger_simulation_event(
    site_id: UUID,
    body: SimulationEventRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SimulationEventResponse:
    """Execute a simulated operational event strictly on `mode = 'simulation'` sites.

    Returns `403 SIMULATION_ONLY_ENDPOINT` on any `real` site and never touches
    physical ESP32 devices.
    """
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> dict[str, Any]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            ctx.require_simulation_mode()
            now_utc = datetime.now(timezone.utc)

            if body.type in ("consume", "refill"):
                if body.tank_id is None or body.liters is None:
                    raise DomainValidationError(
                        f"Simulation event {body.type!r} requires tank_id and liters."
                    )
                tank = TankRepository.get_tank(ctx, tank_id=body.tank_id, for_update=True)
                if tank is None:
                    raise NotFoundError("Tank not found.")
                latest = TelemetryRepository.get_latest_readings_by_tank(ctx).get(tank.id)
                base_liters = latest.liters if latest is not None else Decimal("0.00")
                if body.type == "consume":
                    next_liters = max(Decimal("0.00"), base_liters - body.liters)
                else:
                    next_liters = min(tank.capacity_liters, base_liters + body.liters)
                reading = TelemetryRepository.insert_reading(
                    ctx,
                    tank_id=tank.id,
                    liters=next_liters,
                    source="simulated",
                    observed_at=now_utc,
                )
                TankRepository.update_tank_sensor_health(
                    ctx,
                    tank_id=tank.id,
                    sensor_health="ok",
                    observed_at=now_utc,
                    sensor_fault_reason=None,
                )
                return {
                    "reading_id": str(reading.id),
                    "tank_id": str(tank.id),
                    "liters": float(reading.liters),
                    "source": "simulated",
                }

            if body.type == "sensor_disconnect":
                if body.tank_id is None:
                    raise DomainValidationError("sensor_disconnect requires tank_id.")
                tank = TankRepository.update_tank_sensor_health(
                    ctx,
                    tank_id=body.tank_id,
                    sensor_health="disconnected",
                    observed_at=now_utc,
                    sensor_fault_reason="simulated_sensor_disconnect",
                )
                if tank is None:
                    raise NotFoundError("Tank not found.")
                incident = IncidentRepository.create_incident(
                    ctx,
                    incident_type="sensor_fault",
                    severity="warning",
                    details={"simulated": True, "tank_id": str(tank.id), **body.details},
                )
                return {
                    "tank_id": str(tank.id),
                    "sensor_health": "disconnected",
                    "incident_id": str(incident.id),
                }

            if body.type == "leak":
                locked_pumps: list[str] = []
                if body.pump_id is not None:
                    pump = PumpRepository.get_pump(ctx, pump_id=body.pump_id, for_update=True)
                    if pump is None:
                        raise NotFoundError("Pump not found.")
                    execute_rowcount(
                        ctx.conn,
                        """
                        UPDATE public.pumps
                        SET reported_status = 'off',
                            locked = true,
                            lock_reason = 'simulated_leak_detected',
                            last_status_observed_at = %s
                        WHERE site_id = %s
                          AND id = %s
                        """,
                        (now_utc, ctx.site_id, pump.id),
                    )
                    locked_pumps.append(str(pump.id))
                incident = IncidentRepository.create_incident(
                    ctx,
                    incident_type="leak",
                    severity="critical",
                    details={"simulated": True, "locked_pumps": locked_pumps, **body.details},
                )
                return {"incident_id": str(incident.id), "locked_pumps": locked_pumps}

            if body.type == "clear_fault":
                if body.pump_id is None:
                    raise DomainValidationError("clear_fault requires pump_id.")
                pump = PumpRepository.get_pump(ctx, pump_id=body.pump_id, for_update=True)
                if pump is None:
                    raise NotFoundError("Pump not found.")
                execute_rowcount(
                    ctx.conn,
                    """
                    UPDATE public.pumps
                    SET locked = false,
                        lock_reason = NULL,
                        fault_flags = '[]'::jsonb,
                        last_status_observed_at = %s
                    WHERE site_id = %s
                      AND id = %s
                    """,
                    (now_utc, ctx.site_id, pump.id),
                )
                return {"pump_id": str(pump.id), "locked": False}

            if body.type == "supply_delay":
                events = SupplyRepository.list_supply_events(ctx, status="scheduled", limit=1)
                if not events:
                    events = SupplyRepository.list_supply_events(ctx, status="confirmed", limit=1)
                updated_event_id: str | None = None
                if events:
                    updated = SupplyRepository.update_supply_event(
                        ctx, event_id=events[0].id, updates={"status": "delayed"}
                    )
                    if updated is not None:
                        updated_event_id = str(updated.id)
                incident = IncidentRepository.create_incident(
                    ctx,
                    incident_type="supply_delay",
                    severity="warning",
                    details={
                        "simulated": True,
                        "supply_event_id": updated_event_id,
                        **body.details,
                    },
                )
                return {
                    "supply_event_id": updated_event_id,
                    "incident_id": str(incident.id),
                }

            if body.type in ("pump_complete", "pump_fail"):
                if body.pump_id is None:
                    raise DomainValidationError(f"{body.type} requires pump_id.")
                pump = PumpRepository.get_pump(ctx, pump_id=body.pump_id, for_update=True)
                if pump is None:
                    raise NotFoundError("Pump not found.")
                failed = body.type == "pump_fail"
                execute_rowcount(
                    ctx.conn,
                    """
                    UPDATE public.pumps
                    SET reported_status = 'off',
                        locked = %s,
                        lock_reason = %s,
                        last_status_observed_at = %s
                    WHERE site_id = %s
                      AND id = %s
                    """,
                    (
                        failed,
                        "simulated_pump_failure" if failed else None,
                        now_utc,
                        ctx.site_id,
                        pump.id,
                    ),
                )
                result: dict[str, Any] = {"pump_id": str(pump.id), "status": "off", "locked": failed}
                if failed:
                    inc = IncidentRepository.create_incident(
                        ctx,
                        incident_type="pump_fault",
                        severity="critical",
                        details={"simulated": True, "pump_id": str(pump.id), **body.details},
                    )
                    result["incident_id"] = str(inc.id)
                return result

            raise DomainValidationError(f"Unsupported simulation event type: {body.type!r}.")

    summary = await anyio.to_thread.run_sync(_run)
    return SimulationEventResponse(
        accepted=True,
        mode="simulation",
        type=body.type,
        site_id=site_id,
        server_utc=datetime.now(timezone.utc),
        summary=summary,
    )
