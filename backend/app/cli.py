"""Restricted server-side administrative CLI for AquaLoop AI.

Usage (executed exclusively by authorized operators with DATABASE_MIGRATION_URL):
  python -m app.cli bootstrap-site --name "Hostel Bench" --mode real \
      --manager-user-id <uuid> [--reserve-liters 5.00] [--dry-run | --commit --confirm-commit]

  python -m app.cli create-manager-membership --site-id <uuid> --user-id <uuid> \
      [--dry-run | --commit --confirm-commit]

  python -m app.cli commission-pump --site-id <uuid> --pump-id <uuid> \
      --commissioned-by <uuid> --evidence-json '{"wet_probe_verified": true}' \
      [--dry-run | --commit --confirm-commit]

Security invariants:
- Strictly separate from runtime FastAPI application modules.
- Uses DATABASE_MIGRATION_URL only via app.db.admin.
- Requires explicit --dry-run OR (--commit --confirm-commit) on every mutating command.
- Never prints credentials, DSNs, or passwords.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Sequence
from uuid import UUID

from app.db.admin import (
    AdminCliError,
    admin_connection,
    execute_bootstrap_site,
    execute_commission_pump,
    execute_create_manager_membership,
    validate_bootstrap_request,
    validate_commission_request,
)


def _json_default(obj: Any) -> Any:
    if isinstance(obj, UUID):
        return str(obj)
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, datetime):
        return obj.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def _add_execution_mode_args(subparser: argparse.ArgumentParser) -> None:
    mode_group = subparser.add_mutually_exclusive_group(required=True)
    mode_group.add_argument(
        "--dry-run",
        action="store_true",
        help="Execute inside a transaction, validate all DB invariants, and ROLLBACK.",
    )
    mode_group.add_argument(
        "--commit",
        action="store_true",
        help="Commit changes permanently (requires --confirm-commit).",
    )
    subparser.add_argument(
        "--confirm-commit",
        action="store_true",
        help="Explicit safety acknowledgement required alongside --commit.",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli",
        description="AquaLoop AI restricted administrative CLI (DATABASE_MIGRATION_URL only).",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # 1. bootstrap-site
    p_boot = subparsers.add_parser(
        "bootstrap-site",
        help="Atomically create an approved site and its initial manager membership.",
    )
    p_boot.add_argument("--name", required=True, help="Site display name (1..120 chars).")
    p_boot.add_argument(
        "--mode",
        required=True,
        choices=("real", "simulation"),
        help="Immutable site environment mode.",
    )
    p_boot.add_argument(
        "--manager-user-id",
        required=True,
        help="UUID of an existing auth.users account to assign as initial manager.",
    )
    p_boot.add_argument(
        "--reserve-liters",
        default="0.00",
        help="Initial reserve volume threshold in liters (Decimal >= 0).",
    )
    p_boot.add_argument(
        "--demo-scale-label",
        default="bench_demo",
        help="Explicit scale label (e.g. bench_demo, hostel_scale).",
    )
    p_boot.add_argument(
        "--timezone",
        default="Asia/Karachi",
        help="IANA timezone name for UI reporting.",
    )
    _add_execution_mode_args(p_boot)

    # 2. create-manager-membership
    p_mgr = subparsers.add_parser(
        "create-manager-membership",
        help="Add an approved manager membership to an existing site.",
    )
    p_mgr.add_argument("--site-id", required=True, help="Existing site UUID.")
    p_mgr.add_argument("--user-id", required=True, help="Existing auth.users UUID.")
    _add_execution_mode_args(p_mgr)

    # 3. commission-pump (Circular V2 gated workflow)
    p_comm = subparsers.add_parser(
        "commission-pump",
        help="Commission a verified Circular V2 recovery pump for autonomous operation.",
    )
    p_comm.add_argument("--site-id", required=True, help="Site UUID.")
    p_comm.add_argument("--pump-id", required=True, help="Recovery pump UUID.")
    p_comm.add_argument(
        "--commissioned-by",
        required=True,
        help="UUID of the operator/manager in auth.users verifying physical safety.",
    )
    p_comm.add_argument(
        "--evidence-json",
        required=True,
        help="Non-empty JSON object recording physical safety verification evidence.",
    )
    _add_execution_mode_args(p_comm)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    if args.commit and not args.confirm_commit:
        print(
            "REFUSED: --commit requires explicit --confirm-commit safety flag.",
            file=sys.stderr,
        )
        return 2

    should_commit = bool(args.commit and args.confirm_commit)

    try:
        if args.command == "bootstrap-site":
            req = validate_bootstrap_request(
                name=args.name,
                mode=args.mode,
                manager_user_id=args.manager_user_id,
                reserve_liters=args.reserve_liters,
                demo_scale_label=args.demo_scale_label,
                timezone_name=args.timezone,
            )
            with admin_connection() as conn:
                result = execute_bootstrap_site(conn, req, commit=should_commit)
            output = {
                "command": "bootstrap-site",
                "committed": result.committed,
                "site_id": result.site_id,
                "site_name": result.site_name,
                "site_mode": result.site_mode,
                "membership_id": result.membership_id,
                "manager_user_id": result.manager_user_id,
                "reserve_liters": result.reserve_liters,
                "demo_scale_label": result.demo_scale_label,
                "timezone": result.timezone,
                "created_at": result.created_at,
            }
        elif args.command == "create-manager-membership":
            with admin_connection() as conn:
                result = execute_create_manager_membership(
                    conn,
                    site_id=args.site_id,
                    user_id=args.user_id,
                    commit=should_commit,
                )
            output = {
                "command": "create-manager-membership",
                "committed": result.committed,
                "membership_id": result.membership_id,
                "site_id": result.site_id,
                "user_id": result.user_id,
                "role": result.role,
                "created_at": result.created_at,
            }
        elif args.command == "commission-pump":
            req = validate_commission_request(
                site_id=args.site_id,
                pump_id=args.pump_id,
                commissioned_by=args.commissioned_by,
                evidence_json=args.evidence_json,
            )
            with admin_connection() as conn:
                result = execute_commission_pump(conn, req, commit=should_commit)
            output = {
                "command": "commission-pump",
                "committed": result.committed,
                "site_id": result.site_id,
                "pump_id": result.pump_id,
                "commissioned_by": result.commissioned_by,
                "commissioned_at": result.commissioned_at,
                "autonomous_allowed": result.autonomous_allowed,
                "safety_sensors_verified": result.safety_sensors_verified,
            }
        else:
            print(f"Unsupported command: {args.command}", file=sys.stderr)
            return 2

        print(json.dumps(output, default=_json_default, indent=2))
        return 0
    except AdminCliError as exc:
        print(f"ADMIN_CLI_ERROR: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"ADMIN_CLI_FAILED ({type(exc).__name__})", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
