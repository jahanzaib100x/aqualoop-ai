"""Supply schedule and synthetic supplier management endpoints (API_CONTRACT.md §4.4)."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Query, Request, status

from app.auth.dependencies import get_current_user
from app.db.context import AuthenticatedUser, TenantContextManager
from app.db.models import SupplierRecord, SupplyEventRecord, SupplyStatus
from app.db.repositories import SupplyRepository
from app.domain.suppliers import RankedSupplierOption
from app.errors import DomainValidationError, NotFoundError
from app.schemas import (
    SupplierComparisonOut,
    SupplierCreateRequest,
    SupplierOut,
    SuppliersListResponse,
    SupplyEventCreateRequest,
    SupplyEventOut,
    SupplyEventPatchRequest,
    SupplyEventsListResponse,
)
from app.services.intelligence import compare_site_suppliers

router = APIRouter(prefix="/sites/{site_id}", tags=["supply"])


def _to_supply_event(rec: SupplyEventRecord) -> SupplyEventOut:
    return SupplyEventOut(
        id=rec.id,
        site_id=rec.site_id,
        expected_at=rec.expected_at,
        expected_liters=rec.expected_liters,
        status=rec.status,
        note=rec.note,
        created_at=rec.created_at,
        updated_at=rec.updated_at,
    )


def _to_supplier(rec: SupplierRecord) -> SupplierOut:
    return SupplierOut(
        id=rec.id,
        site_id=rec.site_id,
        name=rec.name,
        price_pkr_per_liter=rec.price_pkr_per_liter,
        min_liters=rec.min_liters,
        max_liters=rec.max_liters,
        lead_hours=rec.lead_hours,
        delivery_fee_pkr=rec.delivery_fee_pkr,
        is_fictional=rec.is_fictional,
        is_active=rec.is_active,
        created_at=rec.created_at,
    )


@router.get("/supply-events", response_model=SupplyEventsListResponse)
async def list_supply_events(
    site_id: UUID,
    request: Request,
    status_filter: SupplyStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(get_current_user),
) -> SupplyEventsListResponse:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[SupplyEventRecord]:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            return SupplyRepository.list_supply_events(
                ctx, status=status_filter, limit=limit, offset=offset
            )

    records = await anyio.to_thread.run_sync(_run)
    return SupplyEventsListResponse(supply_events=[_to_supply_event(r) for r in records])


@router.post(
    "/supply-events",
    response_model=SupplyEventOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_supply_event(
    site_id: UUID,
    body: SupplyEventCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SupplyEventOut:
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> SupplyEventRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return SupplyRepository.create_supply_event(
                ctx,
                expected_at=body.expected_at,
                expected_liters=body.expected_liters,
                status=body.status,
                note=body.note,
            )

    record = await anyio.to_thread.run_sync(_run)
    return _to_supply_event(record)


@router.patch("/supply-events/{event_id}", response_model=SupplyEventOut)
async def patch_supply_event(
    site_id: UUID,
    event_id: UUID,
    body: SupplyEventPatchRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SupplyEventOut:
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        raise DomainValidationError("At least one supply event field must be provided.")
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> SupplyEventRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = SupplyRepository.update_supply_event(
                ctx, event_id=event_id, updates=updates
            )
            if updated is None:
                raise NotFoundError("Supply event not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return _to_supply_event(record)


def _to_supplier_comparison(opt: RankedSupplierOption) -> SupplierComparisonOut:
    return SupplierComparisonOut(
        supplier_id=opt.supplier_id,
        name=opt.name,
        is_fictional=opt.is_fictional,
        order_liters=opt.order_liters,
        estimated_cost_pkr=opt.estimated_cost_pkr,
        lead_hours=opt.lead_hours,
        capacity_feasible=opt.capacity_feasible,
        arrival_feasibility=opt.arrival_feasibility,
        ranking_reason=opt.ranking_reason,
    )


@router.get("/suppliers", response_model=SuppliersListResponse)
async def list_suppliers(
    site_id: UUID,
    request: Request,
    required_liters: Decimal | None = Query(default=None, gt=Decimal("0")),
    user: AuthenticatedUser = Depends(get_current_user),
) -> SuppliersListResponse:
    """List site tanker suppliers and optionally return deterministic ranked comparison (manager-only)."""
    db_ctx: TenantContextManager = request.app.state.db_context
    now_utc = datetime.now(timezone.utc)

    def _run() -> tuple[list[SupplierRecord], list[RankedSupplierOption] | None]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            if required_liters is None:
                return SupplyRepository.list_suppliers(ctx, active_only=False), None
            result = compare_site_suppliers(
                ctx,
                required_liters=required_liters,
                now_utc=now_utc,
            )
            return result.suppliers, result.comparison

    records, comparison = await anyio.to_thread.run_sync(_run)
    return SuppliersListResponse(
        suppliers=[_to_supplier(r) for r in records],
        comparison=(
            [_to_supplier_comparison(opt) for opt in comparison]
            if comparison is not None
            else None
        ),
    )


@router.post(
    "/suppliers",
    response_model=SupplierOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_supplier(
    site_id: UUID,
    body: SupplierCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SupplierOut:
    """Register a clearly labeled fictional demonstration supplier (manager-only)."""
    if body.max_liters < body.min_liters:
        raise DomainValidationError("max_liters must be greater than or equal to min_liters.")
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> SupplierRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return SupplyRepository.create_supplier(
                ctx,
                name=body.name,
                price_pkr_per_liter=body.price_pkr_per_liter,
                min_liters=body.min_liters,
                max_liters=body.max_liters,
                lead_hours=body.lead_hours,
                delivery_fee_pkr=body.delivery_fee_pkr,
                is_fictional=True,
                is_active=True,
            )

    record = await anyio.to_thread.run_sync(_run)
    return _to_supplier(record)
