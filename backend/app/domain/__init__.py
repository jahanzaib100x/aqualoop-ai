"""Pure, side-effect-free Decimal domain intelligence modules for AquaLoop AI."""

from app.domain.common import (
    TimeExclusionWindow,
    build_exclusion_windows,
    is_reading_source_compatible,
    is_tank_reading_stale,
    sensor_fault_supersedes,
    site_calendar_day_utc_bounds,
)
from app.domain.consumption import (
    ConsumptionExclusionStats,
    ConsumptionInput,
    ConsumptionResult,
    TankConsumptionBreakdown,
    calculate_consumption,
)
from app.domain.forecasting import (
    ForecastConfidence,
    ForecastInput,
    ForecastMethod,
    ForecastResult,
    forecast_demand,
)
from app.domain.planning import (
    PlanStatus,
    WaterBalanceCheckpoint,
    WaterPlanInput,
    WaterPlanResult,
    calculate_water_plan,
)
from app.domain.procurement import (
    ValidatedProcurementPlan,
    compute_shortage_fingerprint,
    should_supersede_active_draft,
    validate_procurement_decision,
)
from app.domain.suppliers import (
    RankedSupplierOption,
    SupplierComparisonInput,
    compare_suppliers,
)

__all__ = [
    "ConsumptionExclusionStats",
    "ConsumptionInput",
    "ConsumptionResult",
    "ForecastConfidence",
    "ForecastInput",
    "ForecastMethod",
    "ForecastResult",
    "PlanStatus",
    "RankedSupplierOption",
    "SupplierComparisonInput",
    "TankConsumptionBreakdown",
    "TimeExclusionWindow",
    "ValidatedProcurementPlan",
    "WaterBalanceCheckpoint",
    "WaterPlanInput",
    "WaterPlanResult",
    "build_exclusion_windows",
    "calculate_consumption",
    "calculate_water_plan",
    "compare_suppliers",
    "compute_shortage_fingerprint",
    "forecast_demand",
    "is_reading_source_compatible",
    "is_tank_reading_stale",
    "sensor_fault_supersedes",
    "should_supersede_active_draft",
    "site_calendar_day_utc_bounds",
    "validate_procurement_decision",
]
