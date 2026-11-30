"""Site discovery, settings, and membership management endpoints (API_CONTRACT.md §4.1–§4.2)."""

from __future__ import annotations

from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Request, status

from app.auth.dependencies import get_current_user
from app.db.context import AuthenticatedUser, TenantContextManager
from app.db.models import MembershipRecord, SiteRecord, UserSiteSummaryRecord
from app.db.repositories import SiteRepository
from app.errors import DomainValidationError, NotFoundError
from app.schemas import (
    DeletedResponse,
    MembershipCreateRequest,
    MembershipOut,
    MembershipsListResponse,
    MembershipUpdateRequest,
    SiteSettingsOut,
    SiteSettingsPatchRequest,
    SitesListResponse,
    UserSiteSummaryOut,
)

router = APIRouter(prefix="/sites", tags=["sites"])


def _to_site_summary(rec: UserSiteSummaryRecord) -> UserSiteSummaryOut:
    return UserSiteSummaryOut(
        id=rec.id,
        name=rec.name,
        mode=rec.mode,
        role=rec.role,
        reserve_liters=rec.reserve_liters,
        demo_scale_label=rec.demo_scale_label,
        timezone=rec.timezone,
        created_at=rec.created_at,
    )


def _to_site_settings(rec: SiteRecord) -> SiteSettingsOut:
    return SiteSettingsOut(
        id=rec.id,
        name=rec.name,
        mode=rec.mode,
        reserve_liters=rec.reserve_liters,
        forecast_horizon_hours=rec.forecast_horizon_hours,
        forecast_lookback_hours=rec.forecast_lookback_hours,
        forecast_min_coverage_minutes=rec.forecast_min_coverage_minutes,
        refill_noise_epsilon_liters=rec.refill_noise_epsilon_liters,
        fallback_demand_liters_per_hour=rec.fallback_demand_liters_per_hour,
        stale_threshold_seconds=rec.stale_threshold_seconds,
        nonpotable_reuse_approved=rec.nonpotable_reuse_approved,
        nonpotable_demand_share=rec.nonpotable_demand_share,
        approved_nonpotable_daily_cap_liters=rec.approved_nonpotable_daily_cap_liters,
        demo_scale_label=rec.demo_scale_label,
        timezone=rec.timezone,
        created_at=rec.created_at,
        updated_at=rec.updated_at,
    )


def _to_membership(rec: MembershipRecord) -> MembershipOut:
    return MembershipOut(
        id=rec.id,
        user_id=rec.user_id,
        role=rec.role,
        created_at=rec.created_at,
    )


@router.get("", response_model=SitesListResponse)
async def list_user_sites(
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SitesListResponse:
    """List sites accessible to the authenticated user (membership-first discovery)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[UserSiteSummaryRecord]:
        with db_ctx.user_discovery(user.user_id) as ctx:
            return SiteRepository.list_sites_for_user(ctx)

    records = await anyio.to_thread.run_sync(_run)
    return SitesListResponse(sites=[_to_site_summary(r) for r in records])


@router.get("/{site_id}/settings", response_model=SiteSettingsOut)
async def get_site_settings(
    site_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SiteSettingsOut:
    """Return site configuration for an authorized site member."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> SiteRecord:
        with db_ctx.resident_site_read(user_id=user.user_id, site_id=site_id) as ctx:
            site = SiteRepository.get_site(ctx)
            if site is None:
                raise NotFoundError("Site not found.")
            return site

    record = await anyio.to_thread.run_sync(_run)
    return _to_site_settings(record)


@router.patch("/{site_id}/settings", response_model=SiteSettingsOut)
async def patch_site_settings(
    site_id: UUID,
    body: SiteSettingsPatchRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> SiteSettingsOut:
    """Update mutable site settings (manager-only; rejects immutable `mode` with 422)."""
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        raise DomainValidationError("At least one setting field must be provided.")
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> SiteRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = SiteRepository.update_site_settings(ctx, updates)
            if updated is None:
                raise NotFoundError("Site not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return _to_site_settings(record)


@router.get("/{site_id}/memberships", response_model=MembershipsListResponse)
async def list_memberships(
    site_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> MembershipsListResponse:
    """List site memberships (manager-only; residents receive 403)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> list[MembershipRecord]:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=True) as ctx:
            return SiteRepository.list_memberships(ctx)

    records = await anyio.to_thread.run_sync(_run)
    return MembershipsListResponse(memberships=[_to_membership(r) for r in records])


@router.post(
    "/{site_id}/memberships",
    response_model=MembershipOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_membership(
    site_id: UUID,
    body: MembershipCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> MembershipOut:
    """Add a site membership (manager-only; 409 on duplicate)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> MembershipRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return SiteRepository.create_membership(
                ctx, user_id=body.user_id, role=body.role
            )

    record = await anyio.to_thread.run_sync(_run)
    return _to_membership(record)


@router.patch("/{site_id}/memberships/{membership_id}", response_model=MembershipOut)
async def update_membership(
    site_id: UUID,
    membership_id: UUID,
    body: MembershipUpdateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> MembershipOut:
    """Update a member's role (manager-only; 409 LAST_MANAGER_PROTECTED if demoting final manager)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> MembershipRecord:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            updated = SiteRepository.update_membership_role(
                ctx, membership_id=membership_id, role=body.role
            )
            if updated is None:
                raise NotFoundError("Membership not found.")
            return updated

    record = await anyio.to_thread.run_sync(_run)
    return _to_membership(record)


@router.delete("/{site_id}/memberships/{membership_id}", response_model=DeletedResponse)
async def delete_membership(
    site_id: UUID,
    membership_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> DeletedResponse:
    """Remove a site membership (manager-only; 409 LAST_MANAGER_PROTECTED if final manager)."""
    db_ctx: TenantContextManager = request.app.state.db_context

    def _run() -> bool:
        with db_ctx.manager_site(user_id=user.user_id, site_id=site_id, read_only=False) as ctx:
            return SiteRepository.delete_membership(ctx, membership_id=membership_id)

    deleted = await anyio.to_thread.run_sync(_run)
    if not deleted:
        raise NotFoundError("Membership not found.")
    return DeletedResponse(deleted=True)
