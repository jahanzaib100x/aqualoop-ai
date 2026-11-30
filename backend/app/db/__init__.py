"""Runtime database integration package (strictly excludes administrative DB access)."""

from app.db.boundary import DatabaseBoundary
from app.db.context import (
    AuthenticatedDevice,
    AuthenticatedUser,
    AuthorizedSiteContext,
    DeviceLookupContext,
    DeviceSiteContext,
    SiteScopedContext,
    TenantContextManager,
    UserDiscoveryContext,
    authorize_member_role,
)
from app.db.errors import translate_db_error

__all__ = [
    "AuthenticatedDevice",
    "AuthenticatedUser",
    "AuthorizedSiteContext",
    "DatabaseBoundary",
    "DeviceLookupContext",
    "DeviceSiteContext",
    "SiteScopedContext",
    "TenantContextManager",
    "UserDiscoveryContext",
    "authorize_member_role",
    "translate_db_error",
]
