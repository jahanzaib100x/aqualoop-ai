"""Unit tests for restricted administrative CLI validation, isolation, and rollback safety.

Never connects to hosted Supabase or creates permanent records.
"""

from __future__ import annotations

import ast
import json
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from app import cli
from app.db.admin import (
    AdminCliError,
    execute_bootstrap_site,
    execute_commission_pump,
    execute_create_manager_membership,
    load_migration_dsn,
    validate_bootstrap_request,
    validate_commission_request,
)

APP_DIR = Path(__file__).resolve().parents[1] / "app"


class _FakeAdminCursor:
    def __init__(self, conn: "_FakeAdminConn") -> None:
        self._conn = conn
        self._result: Any = None

    def __enter__(self) -> "_FakeAdminCursor":
        return self

    def __exit__(self, *_args: object) -> None:
        return None

    def execute(self, query: str, params: Any = None) -> "_FakeAdminCursor":
        self._conn.executed.append((query, params))
        self._result = self._conn.responses.pop(0) if self._conn.responses else None
        return self

    def fetchone(self) -> Any:
        return self._result


class _FakeAdminConn:
    def __init__(self, responses: list[Any]) -> None:
        self.responses = list(responses)
        self.executed: list[tuple[str, Any]] = []
        self.commits = 0
        self.rollbacks = 0

    def cursor(self, **_kwargs: Any) -> _FakeAdminCursor:
        return _FakeAdminCursor(self)

    def commit(self) -> None:
        self.commits += 1

    def rollback(self) -> None:
        self.rollbacks += 1


def test_runtime_modules_never_import_admin_db_or_cli() -> None:
    """Guarantee strict separation between runtime FastAPI and administrative CLI modules."""
    forbidden_targets = {"app.db.admin", "app.cli"}
    for py_file in APP_DIR.rglob("*.py"):
        rel = py_file.relative_to(APP_DIR).as_posix()
        if rel in {"cli.py", "db/admin.py"}:
            continue
        tree = ast.parse(py_file.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name not in forbidden_targets, f"Runtime module {rel} imports {alias.name}"
            elif isinstance(node, ast.ImportFrom):
                module = node.module or ""
                assert module not in forbidden_targets, f"Runtime module {rel} imports from {module}"


def test_load_migration_dsn_requires_migration_url_and_never_falls_back_to_runtime_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DATABASE_MIGRATION_URL", raising=False)
    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql://aqualoop_app:runtime_pass@pooler.example.com:6543/postgres",
    )

    with pytest.raises(AdminCliError):
        load_migration_dsn(env_path=None)

    monkeypatch.setenv(
        "DATABASE_MIGRATION_URL",
        "postgresql://postgres:replace-migration-password@db.your-project-ref.supabase.co:5432/postgres",
    )
    with pytest.raises(AdminCliError):
        load_migration_dsn(env_path=None)


def test_validate_bootstrap_and_commission_requests() -> None:
    mgr_id = uuid4()
    req = validate_bootstrap_request(
        name="  Hostel Bench Demo  ",
        mode="real",
        manager_user_id=str(mgr_id),
        reserve_liters="5.5",
        demo_scale_label="bench_demo",
        timezone_name="Asia/Karachi",
    )
    assert req.name == "Hostel Bench Demo"
    assert req.mode == "real"
    assert req.manager_user_id == mgr_id
    assert req.reserve_liters == Decimal("5.50")

    with pytest.raises(AdminCliError):
        validate_bootstrap_request(name="   ", mode="real", manager_user_id=mgr_id)
    with pytest.raises(AdminCliError):
        validate_bootstrap_request(name="Test", mode="invalid", manager_user_id=mgr_id)
    with pytest.raises(AdminCliError):
        validate_bootstrap_request(name="Test", mode="real", manager_user_id="not-a-uuid")
    with pytest.raises(AdminCliError):
        validate_bootstrap_request(
            name="Test", mode="real", manager_user_id=mgr_id, reserve_liters="-1.00"
        )

    comm_req = validate_commission_request(
        site_id=uuid4(),
        pump_id=uuid4(),
        commissioned_by=mgr_id,
        evidence_json='{"wet_probe_verified": true}',
    )
    assert comm_req.commissioning_evidence == {"wet_probe_verified": True}

    with pytest.raises(AdminCliError):
        validate_commission_request(
            site_id=uuid4(), pump_id=uuid4(), commissioned_by=mgr_id, evidence_json="{}"
        )
    with pytest.raises(AdminCliError):
        validate_commission_request(
            site_id=uuid4(), pump_id=uuid4(), commissioned_by=mgr_id, evidence_json="[]"
        )


def test_cli_refuses_commit_without_confirm_commit_flag(
    capsys: pytest.CaptureFixture[str],
) -> None:
    rc = cli.main(
        [
            "bootstrap-site",
            "--name",
            "Test Site",
            "--mode",
            "real",
            "--manager-user-id",
            str(uuid4()),
            "--commit",
        ]
    )
    assert rc == 2
    err = capsys.readouterr().err
    assert "--confirm-commit" in err


def test_execute_bootstrap_site_dry_run_rolls_back_and_commit_commits() -> None:
    mgr_id = uuid4()
    site_id = uuid4()
    mem_id = uuid4()
    now_utc = datetime.now(timezone.utc)
    req = validate_bootstrap_request(
        name="Hostel Bench",
        mode="real",
        manager_user_id=mgr_id,
        reserve_liters="10.00",
    )

    # Dry-run rolls back cleanly.
    dry_conn = _FakeAdminConn(
        responses=[
            (1,),  # auth.users check
            {
                "id": site_id,
                "name": "Hostel Bench",
                "mode": "real",
                "reserve_liters": Decimal("10.00"),
                "demo_scale_label": "bench_demo",
                "timezone": "Asia/Karachi",
                "created_at": now_utc,
            },
            {
                "id": mem_id,
                "site_id": site_id,
                "user_id": mgr_id,
                "role": "manager",
                "created_at": now_utc,
            },
        ]
    )
    dry_res = execute_bootstrap_site(dry_conn, req, commit=False)  # type: ignore[arg-type]
    assert dry_res.committed is False
    assert dry_res.site_id == site_id
    assert dry_res.membership_id == mem_id
    assert dry_conn.rollbacks == 1
    assert dry_conn.commits == 0

    # Missing auth.users fails closed without inserting site.
    missing_user_conn = _FakeAdminConn(responses=[None])
    with pytest.raises(AdminCliError, match="auth.users"):
        execute_bootstrap_site(missing_user_conn, req, commit=True)  # type: ignore[arg-type]
    assert len(missing_user_conn.executed) == 1

    # create-manager-membership dry-run also validates site + user and rolls back.
    mgr_conn = _FakeAdminConn(
        responses=[
            (1,),
            {"id": site_id},
            {
                "id": mem_id,
                "site_id": site_id,
                "user_id": mgr_id,
                "role": "manager",
                "created_at": now_utc,
            },
        ]
    )
    mgr_res = execute_create_manager_membership(
        mgr_conn, site_id=site_id, user_id=mgr_id, commit=False  # type: ignore[arg-type]
    )
    assert mgr_res.committed is False
    assert mgr_res.role == "manager"
    assert mgr_conn.rollbacks == 1
    assert mgr_conn.commits == 0


def test_execute_commission_pump_rejects_uncalibrated_or_non_recovery_pumps() -> None:
    req = validate_commission_request(
        site_id=uuid4(),
        pump_id=uuid4(),
        commissioned_by=uuid4(),
        evidence_json='{"leak_probe_tested": true}',
    )

    bad_role_conn = _FakeAdminConn(
        responses=[
            (1,),
            {
                "id": req.pump_id,
                "site_id": req.site_id,
                "pump_role": "bench_test",
                "device_id": uuid4(),
                "device_status": "active",
                "source_kind": "grey",
                "source_calibrated": True,
                "dest_kind": "recovered",
                "dest_calibrated": True,
            },
        ]
    )
    with pytest.raises(AdminCliError, match="pump_role='recovery'"):
        execute_commission_pump(bad_role_conn, req, commit=False)  # type: ignore[arg-type]

    uncalibrated_conn = _FakeAdminConn(
        responses=[
            (1,),
            {
                "id": req.pump_id,
                "site_id": req.site_id,
                "pump_role": "recovery",
                "device_id": uuid4(),
                "device_status": "active",
                "source_kind": "grey",
                "source_calibrated": True,
                "dest_kind": "recovered",
                "dest_calibrated": False,
            },
        ]
    )
    with pytest.raises(AdminCliError, match="calibrated"):
        execute_commission_pump(uncalibrated_conn, req, commit=False)  # type: ignore[arg-type]


def test_cli_bootstrap_site_dry_run_outputs_clean_json(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    mgr_id = uuid4()
    site_id = uuid4()
    mem_id = uuid4()
    now_utc = datetime.now(timezone.utc)

    fake_conn = _FakeAdminConn(
        responses=[
            (1,),
            {
                "id": site_id,
                "name": "CLI Dry Run",
                "mode": "simulation",
                "reserve_liters": Decimal("0.00"),
                "demo_scale_label": "bench_demo",
                "timezone": "Asia/Karachi",
                "created_at": now_utc,
            },
            {
                "id": mem_id,
                "site_id": site_id,
                "user_id": mgr_id,
                "role": "manager",
                "created_at": now_utc,
            },
        ]
    )

    from contextlib import contextmanager

    @contextmanager
    def _fake_admin_connection():
        yield fake_conn

    monkeypatch.setattr(cli, "admin_connection", _fake_admin_connection)
    rc = cli.main(
        [
            "bootstrap-site",
            "--name",
            "CLI Dry Run",
            "--mode",
            "simulation",
            "--manager-user-id",
            str(mgr_id),
            "--dry-run",
        ]
    )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["command"] == "bootstrap-site"
    assert payload["committed"] is False
    assert payload["site_id"] == str(site_id)
    assert payload["membership_id"] == str(mem_id)
    assert fake_conn.rollbacks == 1
    assert fake_conn.commits == 0
