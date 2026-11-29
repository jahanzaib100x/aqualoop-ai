"""Public health check router conforming to docs/API_CONTRACT.md §4.1."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

import anyio
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from app.db.boundary import DatabaseBoundary
from app.errors import NO_STORE_HEADERS

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    """Contract response payload for GET /api/v1/health."""

    status: Literal["ok"]
    service: Literal["aqualoop-api"]
    utc_now: str
    db_reachable: bool


@router.get("/health", response_model=HealthResponse)
async def get_health(request: Request, response: Response) -> HealthResponse:
    """Return service liveness and honest database reachability without leaking secrets."""
    for header_name, header_value in NO_STORE_HEADERS.items():
        response.headers[header_name] = header_value

    db_boundary: DatabaseBoundary = request.app.state.db
    db_reachable = await anyio.to_thread.run_sync(db_boundary.check_reachability)

    return HealthResponse(
        status="ok",
        service="aqualoop-api",
        utc_now=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        db_reachable=db_reachable,
    )
