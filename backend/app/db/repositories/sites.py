"""Repositories for sites and memberships."""

from __future__ import annotations

from decimal import Decimal
from typing import Any, Mapping
from uuid import UUID

from psycopg import sql

from app.db.context import (
    AuthorizedSiteContext,
    MemberRole,
    SiteScopedContext,
    UserDiscoveryContext,
    coerce_uuid,
)
from app.db.models import (
    EPSILON_QUANT,
    HOURS_QUANT,
    LITERS_QUANT,
    RATE_QUANT,
    SHARE_QUANT,
    MembershipRecord,
    SiteRecord,
    UserSiteSummaryRecord,
    ensure_decimal,
    ensure_optional_decimal,
)
from app.db.repositories.base import (
    build_allowlisted_set_clause,
    execute_rowcount,
    fetch_all_dicts,
    fetch_one_dict,
)
from app.errors import DomainValidationError

_SITE_COLUMNS = """
    id, name, mode, reserve_liters, forecast_horizon_hours,
    forecast_lookback_hours, forecast_min_coverage_minutes,
    refill_noise_epsilon_liters, fallback_demand_liters_per_hour,
    stale_threshold_seconds, nonpotable_reuse_approved,
    nonpotable_demand_share, approved_nonpotable_daily_cap_liters,
    demo_scale_label, timezone, created_at, updated_at
"""

_SITE_MUTABLE_COLUMNS: frozenset[str] = frozenset(
    {
        "name",
        "reserve_liters",
        "forecast_horizon_hours",
        "forecast_lookback_hours",
        "forecast_min_coverage_minutes",
        "refill_noise_epsilon_liters",
        "fallback_demand_liters_per_hour",
        "stale_threshold_seconds",
        "nonpotable_reuse_approved",
        "nonpotable_demand_share",
        "approved_nonpotable_daily_cap_liters",
        "demo_scale_label",
        "timezone",
    }
)

_SITE_REJECTED_COLUMNS: dict[str, str] = {
    "mode": "Site mode is immutable and cannot be changed.",
    "id": "Site id cannot be modified.",
    "created_at": "created_at cannot be modified.",
    "updated_at": "updated_at is managed automatically.",
}

_VALID_MEMBER_ROLES: frozenset[str] = frozenset({"manager", "resident"})


def _validate_site_settings_updates(updates: Mapping[str, Any]) -> dict[str, Any]:
    validated: dict[str, Any] = {}
    for key, value in updates.items():
        if key in _SITE_REJECTED_COLUMNS or key not in _SITE_MUTABLE_COLUMNS:
            validated[key] = value  # Handled uniformly by build_allowlisted_set_clause
            continue

        if key in ("name", "demo_scale_label", "timezone"):
            if not isinstance(value, str) or not value.strip():
                raise DomainValidationError(f"{key} must be a non-empty string.")
            validated[key] = value.strip()
        elif key == "reserve_liters":
            validated[key] = ensure_decimal(value, field_name=key, quant=LITERS_QUANT)
        elif key in ("forecast_horizon_hours", "forecast_lookback_hours"):
            dec = ensure_decimal(value, field_name=key, quant=HOURS_QUANT, allow_zero=False)
            if dec > Decimal("168.00"):
                raise DomainValidationError(f"{key} must not exceed 168 hours.")
            validated[key] = dec
        elif key == "forecast_min_coverage_minutes":
            if isinstance(value, bool) or not isinstance(value, int) or not (5 <= value <= 1440):
                raise DomainValidationError(
                    "forecast_min_coverage_minutes must be an integer between 5 and 1440."
                )
            validated[key] = value
        elif key == "refill_noise_epsilon_liters":
            validated[key] = ensure_decimal(value, field_name=key, quant=EPSILON_QUANT)
        elif key == "fallback_demand_liters_per_hour":
            validated[key] = ensure_optional_decimal(
                value, field_name=key, quant=RATE_QUANT, allow_zero=False
            )
        elif key == "stale_threshold_seconds":
            if isinstance(value, bool) or not isinstance(value, int) or not (10 <= value <= 86400):
                raise DomainValidationError(
                    "stale_threshold_seconds must be an integer between 10 and 86400."
                )
            validated[key] = value
        elif key == "nonpotable_reuse_approved":
            if not isinstance(value, bool):
                raise DomainValidationError("nonpotable_reuse_approved must be a boolean.")
            validated[key] = value
        elif key == "nonpotable_demand_share":
            dec = ensure_decimal(value, field_name=key, quant=SHARE_QUANT)
            if dec > Decimal("1.000"):
                raise DomainValidationError("nonpotable_demand_share must be between 0 and 1.")
            validated[key] = dec
        elif key == "approved_nonpotable_daily_cap_liters":
            validated[key] = ensure_decimal(value, field_name=key, quant=LITERS_QUANT)
    return validated


class SiteRepository:
    """Typed repository for `sites` and `memberships`."""

    @staticmethod
    def list_sites_for_user(ctx: UserDiscoveryContext) -> list[UserSiteSummaryRecord]:
        """List sites the authenticated user belongs to (membership-first discovery)."""
        rows = fetch_all_dicts(
            ctx.conn,
            """
            SELECT s.id, s.name, s.mode, m.role, s.reserve_liters,
                   s.demo_scale_label, s.timezone, s.created_at
            FROM public.sites AS s
            JOIN public.memberships AS m ON m.site_id = s.id
            WHERE m.user_id = %s
            ORDER BY s.created_at ASC, s.id ASC
            """,
            (ctx.user_id,),
        )
        return [UserSiteSummaryRecord.from_row(row) for row in rows]

    @staticmethod
    def get_site(
        ctx: SiteScopedContext,
        *,
        for_update: bool = False,
    ) -> SiteRecord | None:
        """Fetch the authorized site row, optionally locking it `FOR UPDATE`."""
        lock_clause = " FOR UPDATE" if for_update else ""
        row = fetch_one_dict(
            ctx.conn,
            f"SELECT {_SITE_COLUMNS} FROM public.sites WHERE id = %s{lock_clause}",
            (ctx.site_id,),
        )
        return SiteRecord.from_row(row) if row is not None else None

    @staticmethod
    def update_site_settings(
        ctx: AuthorizedSiteContext,
        updates: Mapping[str, Any],
    ) -> SiteRecord | None:
        """Update allowlisted mutable settings on the authorized site (manager-only)."""
        ctx.require_writable_manager()
        validated = _validate_site_settings_updates(updates)
        set_clause, values = build_allowlisted_set_clause(
            validated,
            allowed_columns=_SITE_MUTABLE_COLUMNS,
            rejected_columns=_SITE_REJECTED_COLUMNS,
        )
        query = sql.SQL(
            f"UPDATE public.sites SET {{set_clause}} WHERE id = %s RETURNING {_SITE_COLUMNS}"
        ).format(set_clause=set_clause)
        row = fetch_one_dict(ctx.conn, query, [*values, ctx.site_id])
        return SiteRecord.from_row(row) if row is not None else None

    @staticmethod
    def list_memberships(ctx: AuthorizedSiteContext) -> list[MembershipRecord]:
        """List site memberships deterministically (manager-only per API_CONTRACT.md §2)."""
        ctx.require_manager()
        rows = fetch_all_dicts(
            ctx.conn,
            """
            SELECT id, site_id, user_id, role, created_at
            FROM public.memberships
            WHERE site_id = %s
            ORDER BY created_at ASC, id ASC
            """,
            (ctx.site_id,),
        )
        return [MembershipRecord.from_row(row) for row in rows]

    @staticmethod
    def create_membership(
        ctx: AuthorizedSiteContext,
        *,
        user_id: UUID | str,
        role: MemberRole,
    ) -> MembershipRecord:
        """Add a user membership to the authorized site (manager-only)."""
        ctx.require_writable_manager()
        target_user_id = coerce_uuid(user_id, field_name="user_id")
        if role not in _VALID_MEMBER_ROLES:
            raise DomainValidationError("role must be 'manager' or 'resident'.")
        row = fetch_one_dict(
            ctx.conn,
            """
            INSERT INTO public.memberships (site_id, user_id, role)
            VALUES (%s, %s, %s)
            RETURNING id, site_id, user_id, role, created_at
            """,
            (ctx.site_id, target_user_id, role),
        )
        assert row is not None
        return MembershipRecord.from_row(row)

    @staticmethod
    def update_membership_role(
        ctx: AuthorizedSiteContext,
        *,
        membership_id: UUID | str,
        role: MemberRole,
    ) -> MembershipRecord | None:
        """Update a site membership role (manager-only; trigger guards last manager)."""
        ctx.require_writable_manager()
        target_membership_id = coerce_uuid(membership_id, field_name="membership_id")
        if role not in _VALID_MEMBER_ROLES:
            raise DomainValidationError("role must be 'manager' or 'resident'.")
        row = fetch_one_dict(
            ctx.conn,
            """
            UPDATE public.memberships
            SET role = %s
            WHERE site_id = %s
              AND id = %s
            RETURNING id, site_id, user_id, role, created_at
            """,
            (role, ctx.site_id, target_membership_id),
        )
        return MembershipRecord.from_row(row) if row is not None else None

    @staticmethod
    def delete_membership(
        ctx: AuthorizedSiteContext,
        *,
        membership_id: UUID | str,
    ) -> bool:
        """Delete a site membership (manager-only; trigger guards last manager)."""
        ctx.require_writable_manager()
        target_membership_id = coerce_uuid(membership_id, field_name="membership_id")
        deleted = execute_rowcount(
            ctx.conn,
            """
            DELETE FROM public.memberships
            WHERE site_id = %s
              AND id = %s
            """,
            (ctx.site_id, target_membership_id),
        )
        return deleted > 0
