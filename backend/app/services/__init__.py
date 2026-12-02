"""Repository-backed deterministic application services for AquaLoop AI."""

from app.services.intelligence import (
    ProcurementDraftResult,
    SiteSupplierComparisonResult,
    compare_site_suppliers,
    compute_site_consumption,
    compute_site_forecast,
    compute_site_water_plan,
    create_procurement_draft,
)

__all__ = [
    "ProcurementDraftResult",
    "SiteSupplierComparisonResult",
    "compare_site_suppliers",
    "compute_site_consumption",
    "compute_site_forecast",
    "compute_site_water_plan",
    "create_procurement_draft",
]
