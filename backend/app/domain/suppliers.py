"""Deterministic tanker supplier comparison & ranking engine (Phase 5 / AGENT_POLICY.md §1.4).

Rules:
- Evaluates only active, tenant-scoped suppliers (`supplier.site_id == site_id` and `is_active == True`)
  with valid finite positive pricing and capacity bounds.
- Never recommends unavailable (`is_active == False`) or invalid suppliers.
- Preserves explicit `is_fictional` demonstration labels and currency `PKR`.
- Uses exact `decimal.Decimal` (`ROUND_HALF_UP`) for all financial calculations:
  `order_liters = max(required_liters, min_liters)`
  `estimated_cost_pkr = order_liters * price_pkr_per_liter + delivery_fee_pkr`
- Exact tier ordering:
  0: capacity_feasible & arrival_feasibility == "feasible"
  1: capacity_feasible & arrival_feasibility == "unknown"
  2: capacity_feasible & arrival_feasibility == "too_late"
  3: not capacity_feasible
  Within each tier: ascending `estimated_cost_pkr`, ascending `lead_hours`, ascending `str(supplier_id)`.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Literal, Sequence
from uuid import UUID

from app.db.models import (
    ArrivalFeasibility,
    SupplierRecord,
    ensure_decimal,
    ensure_optional_decimal,
)
from app.domain.common import (
    ZERO,
    quantize_hours,
    quantize_liters,
    quantize_pkr,
    quantize_rate,
)


@dataclass(frozen=True, slots=True)
class SupplierComparisonInput:
    """Inputs for deterministic supplier ranking."""

    site_id: UUID
    required_liters: Decimal
    suppliers: Sequence[SupplierRecord]
    hours_to_reserve: Decimal | None = None


@dataclass(frozen=True, slots=True)
class RankedSupplierOption:
    """Deterministic, explainable ranked supplier option (currency: PKR)."""

    supplier_id: UUID
    name: str
    is_fictional: bool
    order_liters: Decimal
    estimated_cost_pkr: Decimal
    price_pkr_per_liter: Decimal
    delivery_fee_pkr: Decimal
    lead_hours: Decimal
    min_liters: Decimal
    max_liters: Decimal
    capacity_feasible: bool
    arrival_feasibility: ArrivalFeasibility
    eligible_for_procurement: bool
    ranking_tier: int
    ranking_reason: str
    currency: Literal["PKR"] = "PKR"


def _is_supplier_record_valid(supplier: SupplierRecord, *, site_id: UUID) -> bool:
    """Verify tenant ownership, active status, and finite valid numeric fields."""
    if supplier.site_id != site_id:
        return False
    if not supplier.is_active:
        return False
    if not supplier.name or not supplier.name.strip():
        return False

    numeric_fields = (
        supplier.price_pkr_per_liter,
        supplier.min_liters,
        supplier.max_liters,
        supplier.lead_hours,
        supplier.delivery_fee_pkr,
    )
    for val in numeric_fields:
        if not isinstance(val, Decimal) or not val.is_finite():
            return False

    if supplier.price_pkr_per_liter <= ZERO:
        return False
    if supplier.min_liters <= ZERO:
        return False
    if supplier.max_liters < supplier.min_liters:
        return False
    if supplier.lead_hours < ZERO:
        return False
    if supplier.delivery_fee_pkr < ZERO:
        return False
    return True


def _build_ranking_reason(
    *,
    capacity_feasible: bool,
    arrival_feasibility: ArrivalFeasibility,
    required_liters: Decimal,
    order_liters: Decimal,
    min_liters: Decimal,
    max_liters: Decimal,
    lead_hours: Decimal,
    hours_to_reserve: Decimal | None,
    estimated_cost_pkr: Decimal,
    is_fictional: bool,
) -> str:
    parts: list[str] = []
    if not capacity_feasible:
        parts.append(
            f"Capacity infeasible (required {required_liters} L exceeds max {max_liters} L)"
        )
    elif arrival_feasibility == "feasible":
        parts.append(
            f"Capacity feasible and arrives before reserve breach ({lead_hours}h <= {hours_to_reserve}h)"
        )
    elif arrival_feasibility == "unknown":
        parts.append(
            "Capacity feasible; arrival deadline feasibility unknown (hours_to_reserve unavailable)"
        )
    else:
        parts.append(
            f"Capacity feasible but arrives after reserve breach ({lead_hours}h > {hours_to_reserve}h)"
        )

    if order_liters > required_liters:
        parts.append(f"minimum order applied ({min_liters} L)")

    parts.append(f"estimated cost PKR {estimated_cost_pkr}")
    if is_fictional:
        parts.append("fictional demonstration supplier")
    return "; ".join(parts) + "."


def compare_suppliers(inp: SupplierComparisonInput) -> list[RankedSupplierOption]:
    """Evaluate and deterministically rank active, valid site suppliers."""
    required = ensure_decimal(
        inp.required_liters,
        field_name="required_liters",
        allow_zero=False,
    )
    hours_to_reserve = ensure_optional_decimal(
        inp.hours_to_reserve,
        field_name="hours_to_reserve",
        allow_zero=True,
    )

    options: list[RankedSupplierOption] = []
    for sup in inp.suppliers:
        if not _is_supplier_record_valid(sup, site_id=inp.site_id):
            continue

        order_liters_raw = max(required, sup.min_liters)
        order_liters = quantize_liters(order_liters_raw)
        capacity_feasible = required <= sup.max_liters

        if hours_to_reserve is None:
            arrival_feasibility: ArrivalFeasibility = "unknown"
        elif sup.lead_hours <= hours_to_reserve:
            arrival_feasibility = "feasible"
        else:
            arrival_feasibility = "too_late"

        estimated_cost_pkr = quantize_pkr(
            order_liters * sup.price_pkr_per_liter + sup.delivery_fee_pkr
        )

        if capacity_feasible and arrival_feasibility == "feasible":
            tier = 0
        elif capacity_feasible and arrival_feasibility == "unknown":
            tier = 1
        elif capacity_feasible and arrival_feasibility == "too_late":
            tier = 2
        else:
            tier = 3

        reason = _build_ranking_reason(
            capacity_feasible=capacity_feasible,
            arrival_feasibility=arrival_feasibility,
            required_liters=quantize_liters(required),
            order_liters=order_liters,
            min_liters=quantize_liters(sup.min_liters),
            max_liters=quantize_liters(sup.max_liters),
            lead_hours=quantize_hours(sup.lead_hours),
            hours_to_reserve=(
                quantize_hours(hours_to_reserve) if hours_to_reserve is not None else None
            ),
            estimated_cost_pkr=estimated_cost_pkr,
            is_fictional=sup.is_fictional,
        )

        options.append(
            RankedSupplierOption(
                supplier_id=sup.id,
                name=sup.name,
                is_fictional=sup.is_fictional,
                order_liters=order_liters,
                estimated_cost_pkr=estimated_cost_pkr,
                price_pkr_per_liter=quantize_rate(sup.price_pkr_per_liter),
                delivery_fee_pkr=quantize_pkr(sup.delivery_fee_pkr),
                lead_hours=quantize_hours(sup.lead_hours),
                min_liters=quantize_liters(sup.min_liters),
                max_liters=quantize_liters(sup.max_liters),
                capacity_feasible=capacity_feasible,
                arrival_feasibility=arrival_feasibility,
                eligible_for_procurement=capacity_feasible,
                ranking_tier=tier,
                ranking_reason=reason,
            )
        )

    options.sort(
        key=lambda o: (
            o.ranking_tier,
            o.estimated_cost_pkr,
            o.lead_hours,
            str(o.supplier_id),
        )
    )
    return options
