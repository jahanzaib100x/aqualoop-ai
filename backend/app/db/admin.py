"""Restricted administrative database operations using DATABASE_MIGRATION_URL only.

SECURITY BOUNDARY:
- This module MUST NEVER be imported by runtime FastAPI modules (`app.main`,
  `app.config`, `app.db.boundary`, `app.db.context`, `app.routers.*`,
  `app.agent.*`, or `app.db.repositories.*`).
- Uses `DATABASE_MIGRATION_URL` exclusively (never `DATABASE_URL` / `aqualoop_app`).
- Verifies `current_user != 'aqualoop_app'` before performing any admin operation.
- Never prints or logs DSNs, passwords, or secrets.
"""

from __future__ import annotations

import json
import os
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterator, Mapping
from uuid import UUID

from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.db.context import SiteMode, coerce_uuid
from app.db.models import LITERS_QUANT, ensure_decimal

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ENV_PATH = REPO_ROOT / ".env"

_PLACEHOLDER_MARKERS = (
    "replace-with-",
    "replace-runtime-password",
    "replace-migration-password",
    "your-project-ref",
)

_VALID_SITE_MODES: frozenset[str] = frozenset({"real", "simulation"})


class AdminCliError(RuntimeError):
    """Structured error raised by administrative CLI operations without leaking secrets."""


@dataclass(frozen=True, slots=True)
class BootstrapSiteRequest:
    """Validated parameters for atomic site + initial manager bootstrap."""

    name: str
    mode: SiteMode
    manager_user_id: UUID
    reserve_liters: Decimal = Decimal("0.00")
    demo_scale_label: str = "bench_demo"
    timezone_name: str = "Asia/Karachi"


@dataclass(frozen=True, slots=True)
class BootstrapSiteResult:
    """Result summary of site bootstrap (safe to print as JSON)."""

    site_id: UUID
    site_name: str
    site_mode: SiteMode
    membership_id: UUID
    manager_user_id: UUID
    reserve_liters: Decimal
    demo_scale_label: str
    timezone: str
    created_at: datetime
    committed: bool


@dataclass(frozen=True, slots=True)
class ManagerMembershipResult:
    """Result summary of administrative manager membership creation."""

    membership_id: UUID
    site_id: UUID
    user_id: UUID
    role: str
    created_at: datetime
    committed: bool


@dataclass(frozen=True, slots=True)
class CommissionPumpRequest:
    """Validated parameters for Circular V2 verified pump commissioning."""

    site_id: UUID
    pump_id: UUID
    commissioned_by: UUID
    commissioning_evidence: dict[str, Any]


@dataclass(frozen=True, slots=True)
class CommissionPumpResult:
    """Result summary of Circular V2 pump commissioning."""

    site_id: UUID
    pump_id: UUID
    commissioned_by: UUID
    commissioned_at: datetime
    autonomous_allowed: bool
    safety_sensors_verified: bool
    committed: bool


def validate_bootstrap_request(
    *,
    name: str,
    mode: str,
    manager_user_id: UUID | str,
    reserve_liters: Decimal | int | str = Decimal("0.00"),
    demo_scale_label: str = "bench_demo",
    timezone_name: str = "Asia/Karachi",
) -> BootstrapSiteRequest:
    """Validate site bootstrap inputs before opening any database connection."""
    cleaned_name = name.strip() if isinstance(name, str) else ""
    if not (1 <= len(cleaned_name) <= 120):
        raise AdminCliError("Site name must be between 1 and 120 non-whitespace characters.")

    cleaned_mode = mode.strip().lower() if isinstance(mode, str) else ""
    if cleaned_mode not in _VALID_SITE_MODES:
        raise AdminCliError("Site mode must be 'real' or 'simulation'.")

    try:
        mgr_id = coerce_uuid(manager_user_id, field_name="manager_user_id")
    except Exception as exc:
        raise AdminCliError("manager_user_id must be a valid UUID.") from exc

    try:
        reserve = ensure_decimal(
            reserve_liters,
            field_name="reserve_liters",
            quant=LITERS_QUANT,
            allow_negative=False,
            allow_zero=True,
        )
    except Exception as exc:
        raise AdminCliError(
            "reserve_liters must be a finite non-negative decimal value."
        ) from exc

    cleaned_scale = demo_scale_label.strip() if isinstance(demo_scale_label, str) else ""
    if not (1 <= len(cleaned_scale) <= 64):
        raise AdminCliError("demo_scale_label must be between 1 and 64 characters.")

    cleaned_tz = timezone_name.strip() if isinstance(timezone_name, str) else ""
    if not (1 <= len(cleaned_tz) <= 64):
        raise AdminCliError("timezone must be between 1 and 64 characters.")

    return BootstrapSiteRequest(
        name=cleaned_name,
        mode=cleaned_mode,  # type: ignore[arg-type]
        manager_user_id=mgr_id,
        reserve_liters=reserve,
        demo_scale_label=cleaned_scale,
        timezone_name=cleaned_tz,
    )


def validate_commission_request(
    *,
    site_id: UUID | str,
    pump_id: UUID | str,
    commissioned_by: UUID | str,
    evidence_json: str | Mapping[str, Any],
) -> CommissionPumpRequest:
    """Validate Circular V2 pump commissioning inputs before opening any database connection."""
    try:
        parsed_site = coerce_uuid(site_id, field_name="site_id")
        parsed_pump = coerce_uuid(pump_id, field_name="pump_id")
        parsed_actor = coerce_uuid(commissioned_by, field_name="commissioned_by")
    except Exception as exc:
        raise AdminCliError("site_id, pump_id, and commissioned_by must be valid UUIDs.") from exc

    if isinstance(evidence_json, str):
        try:
            evidence_obj = json.loads(evidence_json)
        except json.JSONDecodeError as exc:
            raise AdminCliError("evidence_json must be valid JSON.") from exc
    elif isinstance(evidence_json, Mapping):
        evidence_obj = dict(evidence_json)
    else:
        raise AdminCliError("evidence_json must be a non-empty JSON object.")

    if not isinstance(evidence_obj, dict) or not evidence_obj:
        raise AdminCliError("commissioning_evidence must be a non-empty JSON object.")

    return CommissionPumpRequest(
        site_id=parsed_site,
        pump_id=parsed_pump,
        commissioned_by=parsed_actor,
        commissioning_evidence=evidence_obj,
    )


def load_migration_dsn(*, env_path: Path | None = DEFAULT_ENV_PATH) -> str:
    """Load DATABASE_MIGRATION_URL exclusively; never falls back to DATABASE_URL."""
    if env_path is not None and env_path.is_file():
        load_dotenv(dotenv_path=env_path, override=False)
    dsn = os.getenv("DATABASE_MIGRATION_URL", "").strip()
    lowered = dsn.lower()
    if (
        not dsn
        or not lowered.startswith(("postgresql://", "postgres://"))
        or any(marker in lowered for marker in _PLACEHOLDER_MARKERS)
    ):
        raise AdminCliError(
            "DATABASE_MIGRATION_URL is missing, invalid, or contains template placeholders."
        )
    return dsn


@contextmanager
def admin_connection(
    *,
    dsn: str | None = None,
    connect_timeout: int = 15,
    statement_timeout_ms: int = 15000,
    lock_timeout_ms: int = 8000,
) -> Iterator[psycopg.Connection[Any]]:
    """Open a short-lived administrative connection with guaranteed rollback on error."""
    resolved_dsn = dsn if dsn is not None else load_migration_dsn()
    conn = psycopg.connect(
        resolved_dsn,
        autocommit=False,
        prepare_threshold=None,
        connect_timeout=connect_timeout,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT set_config('statement_timeout', %s, true), "
                "set_config('lock_timeout', %s, true)",
                (f"{statement_timeout_ms}ms", f"{lock_timeout_ms}ms"),
            )
            cur.execute("SELECT current_user")
            role_row = cur.fetchone()
            current_role = str(role_row[0]) if role_row else ""
            if current_role == "aqualoop_app":
                raise AdminCliError(
                    "Refusing to run administrative CLI under restricted runtime role aqualoop_app."
                )
        yield conn
    except BaseException:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        try:
            conn.rollback()
        except Exception:
            pass
        conn.close()


def _assert_auth_user_exists(conn: psycopg.Connection[Any], user_id: UUID) -> None:
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM auth.users WHERE id = %s", (user_id,))
        if cur.fetchone() is None:
            raise AdminCliError(
                f"Target user {user_id} does not exist in auth.users."
            )


def execute_bootstrap_site(
    conn: psycopg.Connection[Any],
    request: BootstrapSiteRequest,
    *,
    commit: bool = False,
) -> BootstrapSiteResult:
    """Atomically create a site and its initial manager membership on an admin connection."""
    _assert_auth_user_exists(conn, request.manager_user_id)

    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            INSERT INTO public.sites (
                name, mode, reserve_liters, demo_scale_label, timezone
            )
            VALUES (%s, %s, %s, %s, %s)
            RETURNING id, name, mode, reserve_liters, demo_scale_label, timezone, created_at
            """,
            (
                request.name,
                request.mode,
                request.reserve_liters,
                request.demo_scale_label,
                request.timezone_name,
            ),
        )
        site_row = cur.fetchone()
        if site_row is None:
            raise AdminCliError("Failed to create site record.")

        cur.execute(
            """
            INSERT INTO public.memberships (site_id, user_id, role)
            VALUES (%s, %s, 'manager')
            RETURNING id, site_id, user_id, role, created_at
            """,
            (site_row["id"], request.manager_user_id),
        )
        mem_row = cur.fetchone()
        if mem_row is None:
            raise AdminCliError("Failed to create initial manager membership.")

    if commit:
        conn.commit()
    else:
        conn.rollback()

    return BootstrapSiteResult(
        site_id=site_row["id"] if isinstance(site_row["id"], UUID) else UUID(str(site_row["id"])),
        site_name=str(site_row["name"]),
        site_mode=site_row["mode"],
        membership_id=(
            mem_row["id"] if isinstance(mem_row["id"], UUID) else UUID(str(mem_row["id"]))
        ),
        manager_user_id=request.manager_user_id,
        reserve_liters=Decimal(str(site_row["reserve_liters"])),
        demo_scale_label=str(site_row["demo_scale_label"]),
        timezone=str(site_row["timezone"]),
        created_at=site_row["created_at"],
        committed=commit,
    )


def execute_create_manager_membership(
    conn: psycopg.Connection[Any],
    *,
    site_id: UUID | str,
    user_id: UUID | str,
    commit: bool = False,
) -> ManagerMembershipResult:
    """Create an initial or additional manager membership for an existing site."""
    try:
        parsed_site = coerce_uuid(site_id, field_name="site_id")
        parsed_user = coerce_uuid(user_id, field_name="user_id")
    except Exception as exc:
        raise AdminCliError("site_id and user_id must be valid UUIDs.") from exc

    _assert_auth_user_exists(conn, parsed_user)

    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT id FROM public.sites WHERE id = %s FOR UPDATE", (parsed_site,))
        if cur.fetchone() is None:
            raise AdminCliError(f"Target site {parsed_site} does not exist.")

        cur.execute(
            """
            INSERT INTO public.memberships (site_id, user_id, role)
            VALUES (%s, %s, 'manager')
            RETURNING id, site_id, user_id, role, created_at
            """,
            (parsed_site, parsed_user),
        )
        mem_row = cur.fetchone()
        if mem_row is None:
            raise AdminCliError("Failed to create manager membership.")

    if commit:
        conn.commit()
    else:
        conn.rollback()

    return ManagerMembershipResult(
        membership_id=(
            mem_row["id"] if isinstance(mem_row["id"], UUID) else UUID(str(mem_row["id"]))
        ),
        site_id=parsed_site,
        user_id=parsed_user,
        role=str(mem_row["role"]),
        created_at=mem_row["created_at"],
        committed=commit,
    )


def execute_commission_pump(
    conn: psycopg.Connection[Any],
    request: CommissionPumpRequest,
    *,
    commit: bool = False,
) -> CommissionPumpResult:
    """Commission a verified Circular V2 recovery pump after checking hardware preconditions."""
    _assert_auth_user_exists(conn, request.commissioned_by)

    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT p.id, p.site_id, p.pump_role, p.device_id,
                   d.status AS device_status,
                   src.kind AS source_kind, src.is_calibrated AS source_calibrated,
                   dst.kind AS dest_kind, dst.is_calibrated AS dest_calibrated
            FROM public.pumps AS p
            JOIN public.devices AS d
              ON d.site_id = p.site_id AND d.id = p.device_id
            LEFT JOIN public.tanks AS src
              ON src.site_id = p.site_id AND src.id = p.source_tank_id
            LEFT JOIN public.tanks AS dst
              ON dst.site_id = p.site_id AND dst.id = p.destination_tank_id
            WHERE p.site_id = %s
              AND p.id = %s
            FOR UPDATE OF p
            """,
            (request.site_id, request.pump_id),
        )
        pump = cur.fetchone()
        if pump is None:
            raise AdminCliError("Target pump does not exist in the specified site.")
        if pump["pump_role"] != "recovery":
            raise AdminCliError("Only pumps with pump_role='recovery' can be commissioned.")
        if pump["device_status"] != "active":
            raise AdminCliError("Pump device must have status='active' to be commissioned.")
        if pump["source_kind"] != "grey" or pump["dest_kind"] != "recovered":
            raise AdminCliError(
                "Commissioned recovery pump must connect a grey source tank to a recovered destination tank."
            )
        if not pump["source_calibrated"] or not pump["dest_calibrated"]:
            raise AdminCliError(
                "Both source and destination tanks must be calibrated prior to commissioning."
            )

        cur.execute(
            """
            UPDATE public.pumps
            SET safety_sensors_verified = true,
                autonomous_allowed = true,
                commissioned_at = now(),
                commissioned_by = %s,
                commissioning_evidence = %s
            WHERE site_id = %s
              AND id = %s
            RETURNING site_id, id, commissioned_by, commissioned_at,
                      autonomous_allowed, safety_sensors_verified
            """,
            (
                request.commissioned_by,
                Jsonb(request.commissioning_evidence),
                request.site_id,
                request.pump_id,
            ),
        )
        updated = cur.fetchone()
        if updated is None:
            raise AdminCliError("Failed to update pump commissioning state.")

    if commit:
        conn.commit()
    else:
        conn.rollback()

    return CommissionPumpResult(
        site_id=request.site_id,
        pump_id=request.pump_id,
        commissioned_by=request.commissioned_by,
        commissioned_at=updated["commissioned_at"],
        autonomous_allowed=bool(updated["autonomous_allowed"]),
        safety_sensors_verified=bool(updated["safety_sensors_verified"]),
        committed=commit,
    )
