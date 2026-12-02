"""Pure deterministic procurement draft validation, fingerprinting, and supersession rules (Phase 6).

Implements AGENT_POLICY.md §1.4 server-side procurement enforcement:
- Rejects unknown/faulty planning states, zero/non-positive shortfall, inactive/invalid suppliers,
  insufficient supplier capacity, or out-of-range requested quantities.
- Recomputes `order_liters`, `estimated_cost_pkr`, `arrival_feasibility`, and `shortage_fingerprint`
  strictly server-side using exact `Decimal`.
- Evaluates supersession materiality (`>= 5%` shortfall change, supplier change, or arrival
  feasibility change) to protect single-active-draft consistency.
- Drafts ALWAYS require explicit human manager approval; never places external orders or payments.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID

from app.db.models import (
    ArrivalFeasibility,
    ProcurementRecord,
    SupplierRecord,
    ensure_decimal,
    ensure_utc,
)
from app.domain.common import (
    ZERO,
    quantize_hours,
    quantize_liters,
    quantize_pkr,
)
from app.domain.planning import WaterPlanResult
from app.domain.suppliers import SupplierComparisonInput, compare_suppliers
from app.errors import DomainValidationError

SUPERSESSION_MATERIALITY_RATIO = Decimal("0.05")
DEFAULT_MAX_PLAN_AGE_SECONDS = 300


@dataclass(frozen=True, slots=True)
class ValidatedProcurementPlan:
    """Server-recalculated, policy-validated parameters for persisting a procurement draft."""

    site_id: UUID
    supplier_id: UUID
    supplier_name: str
    supplier_is_fictional: bool
    order_liters: Decimal
    estimated_cost_pkr: Decimal
    shortfall_snapshot_liters: Decimal
    shortage_fingerprint: str
    arrival_feasibility: ArrivalFeasibility
    min_allowed_liters: Decimal
    max_allowed_liters: Decimal
    rationale: str


def compute_shortage_fingerprint(
    *,
    supplier_id: UUID,
    shortfall_liters: Decimal,
    horizon_hours: Decimal,
    arrival_feasibility: ArrivalFeasibility | None = None,
) -> str:
    """Compute canonical 64-char SHA-256 shortage fingerprint (`AGENT_POLICY.md` §1.4)."""
    rounded_shortfall = quantize_liters(shortfall_liters)
    horizon_bucket = quantize_hours(horizon_hours)
    payload: dict[str, str] = {
        "supplier_id": str(supplier_id),
        "rounded_shortfall": format(rounded_shortfall, "f"),
        "horizon_bucket": format(horizon_bucket, "f"),
    }
    if arrival_feasibility is not None:
        payload["arrival_feasibility"] = arrival_feasibility
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def should_supersede_active_draft(
    active_draft: ProcurementRecord,
    *,
    new_supplier_id: UUID,
    new_shortfall_liters: Decimal,
    new_arrival_feasibility: ArrivalFeasibility,
    materiality_ratio: Decimal = SUPERSESSION_MATERIALITY_RATIO,
) -> bool:
    """Return True if an active draft must be superseded per AGENT_POLICY.md §1.4.

    Supersedes when:
    - Supplier changed, OR
    - Arrival feasibility changed (e.g., supply delay or verified recovery), OR
    - Shortfall changed materially (`|new - old| / old >= 5%`).
    """
    if active_draft.supplier_id != new_supplier_id:
        return True
    if active_draft.arrival_feasibility != new_arrival_feasibility:
        return True
    old_shortfall = active_draft.shortfall_snapshot_liters
    if old_shortfall <= ZERO:
        return True
    relative_change = abs(new_shortfall_liters - old_shortfall) / old_shortfall
    return relative_change >= materiality_ratio


def validate_procurement_decision(
    *,
    plan: WaterPlanResult,
    supplier: SupplierRecord | None,
    requested_liters: Decimal,
    rationale: str,
    now_utc: datetime | None = None,
    max_plan_age_seconds: int = DEFAULT_MAX_PLAN_AGE_SECONDS,
) -> ValidatedProcurementPlan:
    """Validate a procurement draft request against server-computed plan & supplier eligibility."""
    cleaned_rationale = rationale.strip() if isinstance(rationale, str) else ""
    if not (1 <= len(cleaned_rationale) <= 1000):
        raise DomainValidationError(
            "Procurement rationale must be a non-empty string up to 1000 characters.",
            code="VALIDATION_ERROR",
        )

    if now_utc is not None:
        ref_utc = ensure_utc(now_utc, field_name="now_utc")
        plan_calc = ensure_utc(plan.calculated_at, field_name="plan.calculated_at")
        if ref_utc - plan_calc > timedelta(seconds=max_plan_age_seconds):
            raise DomainValidationError(
                "Water plan calculation is stale; recalculate before creating a procurement draft.",
                code="STALE_PLAN_INPUT",
            )

    if plan.plan_status in (
        "degraded_sensor_fault",
        "unknown_missing_fresh_reading",
        "unknown_missing_demand",
    ):
        raise DomainValidationError(
            f"Cannot create procurement draft when plan_status is '{plan.plan_status}'.",
            code="UNKNOWN_PLAN_STATE",
            details={"plan_status": plan.plan_status},
        )

    if plan.shortfall_liters is None or plan.shortfall_liters <= ZERO:
        raise DomainValidationError(
            "Procurement draft rejected: recalculated water shortfall is zero (unjustified).",
            code="UNJUSTIFIED_PROCUREMENT",
            details={"shortfall_liters": float(plan.shortfall_liters or ZERO)},
        )

    if supplier is None or supplier.site_id != plan.site_id:
        raise DomainValidationError(
            "Selected supplier does not exist in this site.",
            code="SUPPLIER_UNAVAILABLE",
        )
    if not supplier.is_active:
        raise DomainValidationError(
            "Selected supplier is inactive/unavailable.",
            code="SUPPLIER_UNAVAILABLE",
            details={"supplier_id": str(supplier.id)},
        )

    ranked = compare_suppliers(
        SupplierComparisonInput(
            site_id=plan.site_id,
            required_liters=plan.shortfall_liters,
            suppliers=[supplier],
            hours_to_reserve=plan.hours_to_reserve,
        )
    )
    if not ranked:
        raise DomainValidationError(
            "Selected supplier has invalid pricing or capacity configuration.",
            code="SUPPLIER_INVALID",
            details={"supplier_id": str(supplier.id)},
        )
    option = ranked[0]
    if not option.capacity_feasible:
        raise DomainValidationError(
            f"Supplier '{supplier.name}' maximum capacity ({option.max_liters} L) is insufficient for shortfall ({plan.shortfall_liters} L).",
            code="SUPPLIER_CAPACITY_INSUFFICIENT",
            details={
                "supplier_id": str(supplier.id),
                "shortfall_liters": float(plan.shortfall_liters),
                "max_liters": float(option.max_liters),
            },
        )

    req_liters = ensure_decimal(
        requested_liters,
        field_name="liters",
        quant=Decimal("0.01"),
        allow_zero=False,
    )
    fresh_headroom = plan.fresh_headroom_liters if plan.fresh_headroom_liters is not None else ZERO
    min_allowed = quantize_liters(max(plan.shortfall_liters, option.min_liters))
    max_allowed = quantize_liters(
        min(
            option.max_liters,
            max(option.min_liters, plan.shortfall_liters + fresh_headroom),
        )
    )

    if req_liters < min_allowed or req_liters > max_allowed:
        raise DomainValidationError(
            f"Requested quantity ({req_liters} L) is outside policy bounds [{min_allowed} L, {max_allowed} L].",
            code="QUANTITY_OUT_OF_RANGE",
            details={
                "requested_liters": float(req_liters),
                "min_allowed_liters": float(min_allowed),
                "max_allowed_liters": float(max_allowed),
            },
        )

    estimated_cost = quantize_pkr(
        req_liters * supplier.price_pkr_per_liter + supplier.delivery_fee_pkr
    )
    fingerprint = compute_shortage_fingerprint(
        supplier_id=supplier.id,
        shortfall_liters=plan.shortfall_liters,
        horizon_hours=plan.horizon_hours,
        arrival_feasibility=option.arrival_feasibility,
    )

    return ValidatedProcurementPlan(
        site_id=plan.site_id,
        supplier_id=supplier.id,
        supplier_name=supplier.name,
        supplier_is_fictional=supplier.is_fictional,
        order_liters=req_liters,
        estimated_cost_pkr=estimated_cost,
        shortfall_snapshot_liters=plan.shortfall_liters,
        shortage_fingerprint=fingerprint,
        arrival_feasibility=option.arrival_feasibility,
        min_allowed_liters=min_allowed,
        max_allowed_liters=max_allowed,
        rationale=cleaned_rationale,
    )
