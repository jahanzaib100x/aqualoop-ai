"""Typed transaction-local tenant contexts and centralized RBAC authorization.

Implements the strict membership-first security sequence from
docs/ARCHITECTURE.md §2 and docs/DATABASE_SCHEMA.md §1.3:

1. UserDiscoveryContext (`user_discovery`):
   Sets ONLY transaction-local `app.current_user_id` (read-only). Never sets
   `app.current_site_id`.
2. AuthorizedSiteContext (`user_site`):
   Sets ONLY `app.current_user_id`, verifies `memberships(site_id, user_id)` and
   required role (`manager` vs `resident`, enforcing residents are read-only),
   and ONLY THEN sets transaction-local `app.current_site_id` from the verified
   database row.
3. DeviceLookupContext (`device_lookup`):
   Sets ONLY transaction-local `app.current_device_id` (read-only) for single-row
   pre-authentication lookup prior to constant-time HMAC-SHA256 verification.
4. DeviceSiteContext (`device_site`):
   Sets ONLY `app.current_device_id`, verifies device exists, is `active`, and
   belongs to the expected `site_id`, and ONLY THEN sets transaction-local
   `app.current_site_id` from the verified database row.

Security invariants:
- No global tenant context or persistent session-level SET commands.
- Uses DatabaseBoundary (runtime `aqualoop_app` role) exclusively.
- Application-level RBAC is always enforced in Python in addition to FORCE RLS.
"""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator, Literal
from uuid import UUID

import psycopg

from app.db.boundary import DatabaseBoundary
from app.errors import (
    AppError,
    DomainValidationError,
    ForbiddenError,
    NotFoundError,
    UnauthenticatedError,
)

MemberRole = Literal["manager", "resident"]
SiteMode = Literal["real", "simulation"]
DeviceKind = Literal["esp32", "virtual"]

_VALID_ROLES: frozenset[str] = frozenset({"manager", "resident"})
_VALID_SITE_MODES: frozenset[str] = frozenset({"real", "simulation"})
_VALID_DEVICE_KINDS: frozenset[str] = frozenset({"esp32", "virtual"})


def coerce_uuid(
    value: UUID | str | None,
    *,
    field_name: str,
    error_cls: type[AppError] = DomainValidationError,
) -> UUID:
    """Validate and normalize a UUID identifier; fail closed on missing/invalid values."""
    if isinstance(value, UUID):
        return value
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned:
            try:
                return UUID(cleaned)
            except ValueError:
                pass
    raise error_cls(f"Missing or invalid {field_name}.")


def authorize_member_role(
    *,
    actual_role: str | None,
    required_role: MemberRole,
    write_operation: bool = False,
) -> MemberRole:
    """Centralized, reusable RBAC check for manager and resident boundaries.

    Rules from docs/API_CONTRACT.md §2:
    - Residents are strictly read-only and denied (403) on all write operations
      and all manager-only read endpoints.
    - Managers satisfy both `resident` (read) and `manager` requirements.
    - Unknown or missing roles fail closed with 403 FORBIDDEN.
    """
    if required_role not in _VALID_ROLES:
        raise ForbiddenError("Invalid required role policy.")
    if actual_role not in _VALID_ROLES:
        raise ForbiddenError("Invalid site membership role.")
    if write_operation and actual_role != "manager":
        raise ForbiddenError("Manager role is required for write operations.")
    if required_role == "manager" and actual_role != "manager":
        raise ForbiddenError("Manager role is required for this operation.")
    return actual_role  # type: ignore[return-value]


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    """Verified user identity extracted from a validated Supabase JWT."""

    user_id: UUID


@dataclass(frozen=True, slots=True)
class AuthenticatedDevice:
    """Verified device identity produced after constant-time HMAC-SHA256 verification."""

    device_id: UUID
    site_id: UUID
    device_kind: DeviceKind


@dataclass(frozen=True, slots=True)
class UserDiscoveryContext:
    """Transaction-local read-only context scoped exclusively to `app.current_user_id`."""

    conn: psycopg.Connection[Any]
    user_id: UUID


@dataclass(frozen=True, slots=True)
class AuthorizedSiteContext:
    """Transaction-local context verified for both site membership and role (or authenticated scheduler)."""

    conn: psycopg.Connection[Any]
    user_id: UUID | None
    site_id: UUID
    role: MemberRole
    site_mode: SiteMode
    read_only: bool
    principal_kind: Literal["user", "scheduler"] = "user"

    @property
    def is_manager(self) -> bool:
        return self.role == "manager"

    @property
    def is_scheduler(self) -> bool:
        return self.principal_kind == "scheduler"

    def require_manager(self) -> None:
        """Enforce manager role for manager-only reads and mutations."""
        authorize_member_role(
            actual_role=self.role,
            required_role="manager",
            write_operation=not self.read_only,
        )

    def require_writable_manager(self) -> None:
        """Enforce both manager role and a read-write transaction."""
        self.require_manager()
        if self.read_only:
            raise ForbiddenError("Write operation is not permitted in a read-only transaction.")

    def require_simulation_mode(self) -> None:
        """Enforce simulation-only endpoint isolation (403 on real sites)."""
        if self.site_mode != "simulation":
            raise ForbiddenError(
                "Simulation endpoints are forbidden on real sites.",
                code="SIMULATION_ONLY_ENDPOINT",
            )


@dataclass(frozen=True, slots=True)
class DeviceLookupContext:
    """Transaction-local read-only context scoped exclusively to `app.current_device_id`."""

    conn: psycopg.Connection[Any]
    device_id: UUID


@dataclass(frozen=True, slots=True)
class DeviceSiteContext:
    """Transaction-local context verified for an active device and its bound site."""

    conn: psycopg.Connection[Any]
    device_id: UUID
    site_id: UUID
    device_kind: DeviceKind
    site_mode: SiteMode
    read_only: bool

    def require_writable(self) -> None:
        if self.read_only:
            raise ForbiddenError("Write operation is not permitted in a read-only transaction.")


SiteScopedContext = AuthorizedSiteContext | DeviceSiteContext


def _set_local_guc(conn: psycopg.Connection[Any], setting_name: str, value: str) -> None:
    """Set a PostgreSQL transaction-local GUC using parameterized `set_config(..., true)`."""
    with conn.cursor() as cur:
        cur.execute("SELECT set_config(%s, %s, true)", (setting_name, value))


class TenantContextManager:
    """Factory for short-lived, transaction-local, tenant-scoped database contexts."""

    def __init__(self, db: DatabaseBoundary) -> None:
        self._db = db

    @contextmanager
    def user_discovery(
        self,
        user_id: UUID | str | None,
    ) -> Iterator[UserDiscoveryContext]:
        """1. Authenticated user membership discovery (read-only, `app.current_user_id` only)."""
        verified_user_id = coerce_uuid(
            user_id,
            field_name="user_id",
            error_cls=UnauthenticatedError,
        )
        with self._db.transaction(read_only=True) as conn:
            _set_local_guc(conn, "app.current_user_id", str(verified_user_id))
            yield UserDiscoveryContext(conn=conn, user_id=verified_user_id)

    @contextmanager
    def user_site(
        self,
        *,
        user_id: UUID | str | None,
        site_id: UUID | str | None,
        required_role: MemberRole = "resident",
        read_only: bool = True,
    ) -> Iterator[AuthorizedSiteContext]:
        """2. Authorized site-scoped user operations (strict two-step membership-first flow)."""
        verified_user_id = coerce_uuid(
            user_id,
            field_name="user_id",
            error_cls=UnauthenticatedError,
        )
        requested_site_id = coerce_uuid(
            site_id,
            field_name="site_id",
            error_cls=DomainValidationError,
        )
        if required_role not in _VALID_ROLES:
            raise ForbiddenError("Invalid required role policy.")
        if not read_only and required_role != "manager":
            raise ForbiddenError("Manager role is required for write operations.")

        with self._db.transaction(read_only=read_only) as conn:
            # Step 1: Set ONLY app.current_user_id and verify membership + role.
            _set_local_guc(conn, "app.current_user_id", str(verified_user_id))
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT m.site_id, m.role, s.mode
                    FROM public.memberships AS m
                    JOIN public.sites AS s ON s.id = m.site_id
                    WHERE m.site_id = %s
                      AND m.user_id = %s
                    """,
                    (requested_site_id, verified_user_id),
                )
                row = cur.fetchone()

            if row is None:
                raise ForbiddenError("You do not have access to this site.")

            db_site_id, db_role, db_mode = row
            verified_site_id = coerce_uuid(
                db_site_id,
                field_name="site_id",
                error_cls=ForbiddenError,
            )
            if verified_site_id != requested_site_id:
                raise ForbiddenError("Site authorization mismatch.")

            verified_role = authorize_member_role(
                actual_role=db_role,
                required_role=required_role,
                write_operation=not read_only,
            )
            if db_mode not in _VALID_SITE_MODES:
                raise ForbiddenError("Site environment mode is invalid.")

            # Step 2: ONLY after verified membership & role, bind app.current_site_id.
            _set_local_guc(conn, "app.current_site_id", str(verified_site_id))

            yield AuthorizedSiteContext(
                conn=conn,
                user_id=verified_user_id,
                site_id=verified_site_id,
                role=verified_role,
                site_mode=db_mode,
                read_only=read_only,
            )

    @contextmanager
    def manager_site(
        self,
        *,
        user_id: UUID | str | None,
        site_id: UUID | str | None,
        read_only: bool = False,
    ) -> Iterator[AuthorizedSiteContext]:
        """Convenience helper enforcing manager authorization for a site transaction."""
        with self.user_site(
            user_id=user_id,
            site_id=site_id,
            required_role="manager",
            read_only=read_only,
        ) as ctx:
            yield ctx

    @contextmanager
    def resident_site_read(
        self,
        *,
        user_id: UUID | str | None,
        site_id: UUID | str | None,
    ) -> Iterator[AuthorizedSiteContext]:
        """Convenience helper for read-only site operations accessible to residents and managers."""
        with self.user_site(
            user_id=user_id,
            site_id=site_id,
            required_role="resident",
            read_only=True,
        ) as ctx:
            yield ctx

    @contextmanager
    def scheduler_site(
        self,
        *,
        site_id: UUID | str | None,
        read_only: bool = False,
    ) -> Iterator[AuthorizedSiteContext]:
        """Authenticated scheduler site context (strictly for verified X-Scheduler-Secret runs).

        Binds transaction-local `app.current_site_id` only after verifying the site exists
        and resolving its immutable `mode` from `public.sites`. `user_id` is `None` so
        created runs/commands never impersonate a human user.
        """
        requested_site_id = coerce_uuid(
            site_id,
            field_name="site_id",
            error_cls=DomainValidationError,
        )
        with self._db.transaction(read_only=read_only) as conn:
            _set_local_guc(conn, "app.current_site_id", str(requested_site_id))
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT s.id, s.mode FROM public.sites AS s WHERE s.id = %s",
                    (requested_site_id,),
                )
                row = cur.fetchone()
            if row is None:
                raise NotFoundError("Site not found.")
            db_site_id, db_mode = row
            verified_site_id = coerce_uuid(
                db_site_id,
                field_name="site_id",
                error_cls=ForbiddenError,
            )
            if verified_site_id != requested_site_id or db_mode not in _VALID_SITE_MODES:
                raise ForbiddenError("Site authorization mismatch.")
            yield AuthorizedSiteContext(
                conn=conn,
                user_id=None,
                site_id=verified_site_id,
                role="manager",
                site_mode=db_mode,
                read_only=read_only,
                principal_kind="scheduler",
            )

    @contextmanager
    def device_lookup(
        self,
        device_id: UUID | str | None,
    ) -> Iterator[DeviceLookupContext]:
        """3. Device identity lookup (read-only, `app.current_device_id` only)."""
        verified_device_id = coerce_uuid(
            device_id,
            field_name="device_id",
            error_cls=UnauthenticatedError,
        )
        with self._db.transaction(read_only=True) as conn:
            _set_local_guc(conn, "app.current_device_id", str(verified_device_id))
            yield DeviceLookupContext(conn=conn, device_id=verified_device_id)

    @contextmanager
    def device_site(
        self,
        *,
        device_id: UUID | str | None,
        expected_site_id: UUID | str | None = None,
        read_only: bool = False,
    ) -> Iterator[DeviceSiteContext]:
        """4. Authenticated device site-scoped operations.

        Re-verifies inside the transaction that the device exists, is `active`,
        and matches `expected_site_id` (when provided) before setting
        `app.current_site_id` strictly from the verified `devices.site_id` column.
        """
        verified_device_id = coerce_uuid(
            device_id,
            field_name="device_id",
            error_cls=UnauthenticatedError,
        )
        checked_expected_site: UUID | None = None
        if expected_site_id is not None:
            checked_expected_site = coerce_uuid(
                expected_site_id,
                field_name="site_id",
                error_cls=UnauthenticatedError,
            )

        with self._db.transaction(read_only=read_only) as conn:
            # Step 1: Set ONLY app.current_device_id and verify device status & site binding.
            _set_local_guc(conn, "app.current_device_id", str(verified_device_id))
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT d.id, d.site_id, d.device_kind, d.status
                    FROM public.devices AS d
                    WHERE d.id = %s
                    """,
                    (verified_device_id,),
                )
                device_row = cur.fetchone()

            if device_row is None:
                raise UnauthenticatedError("Device credentials are invalid or revoked.")

            db_device_id, db_site_id, db_device_kind, db_status = device_row
            if db_status != "active":
                raise UnauthenticatedError("Device credentials are invalid or revoked.")
            if db_device_kind not in _VALID_DEVICE_KINDS:
                raise UnauthenticatedError("Device configuration is invalid.")

            verified_site_id = coerce_uuid(
                db_site_id,
                field_name="site_id",
                error_cls=UnauthenticatedError,
            )
            if checked_expected_site is not None and verified_site_id != checked_expected_site:
                raise UnauthenticatedError("Device site binding mismatch.")

            # Step 2: ONLY after verifying active device, bind app.current_site_id from DB row.
            _set_local_guc(conn, "app.current_site_id", str(verified_site_id))

            with conn.cursor() as cur:
                cur.execute(
                    "SELECT s.mode FROM public.sites AS s WHERE s.id = %s",
                    (verified_site_id,),
                )
                site_row = cur.fetchone()

            if site_row is None or site_row[0] not in _VALID_SITE_MODES:
                raise UnauthenticatedError("Authorized device site could not be resolved.")

            db_site_mode = site_row[0]
            if (db_site_mode == "real" and db_device_kind != "esp32") or (
                db_site_mode == "simulation" and db_device_kind != "virtual"
            ):
                raise ForbiddenError(
                    "Device kind is incompatible with the site environment mode."
                )

            yield DeviceSiteContext(
                conn=conn,
                device_id=coerce_uuid(db_device_id, field_name="device_id", error_cls=UnauthenticatedError),
                site_id=verified_site_id,
                device_kind=db_device_kind,
                site_mode=db_site_mode,
                read_only=read_only,
            )
