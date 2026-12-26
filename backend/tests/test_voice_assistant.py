"""Unit tests for Gemini Vertex AI Voice-to-Action & `system_execution.log` pipeline."""

from __future__ import annotations

import logging
import re
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import REPO_ROOT, Settings
from app.logging_config import (
    SYSTEM_EXECUTION_LOG_PATH,
    SYSTEM_EXECUTION_LOGGER_NAME,
    configure_system_execution_logger,
)
from app.main import create_app
from app.services import voice_assistant as voice_svc

MILLISECOND_LOG_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \[(INFO|WARNING|ERROR)\] ")


def _minimal_settings(**overrides: object) -> Settings:
    """Create isolated Settings with no .env file and no external credentials."""
    return Settings(_env_file=None, **overrides)


@pytest.fixture()
def isolated_exec_log(tmp_path: Path) -> Path:
    """Point the `system_execution` file logger at an isolated temp log file during tests."""
    log_file = tmp_path / "system_execution.log"
    yield log_file

    # Close any open FileHandlers so Windows temp cleanup succeeds cleanly.
    sys_logger = logging.getLogger(SYSTEM_EXECUTION_LOGGER_NAME)
    for handler in list(sys_logger.handlers):
        sys_logger.removeHandler(handler)
        handler.close()


def test_default_system_execution_log_path_is_repo_root() -> None:
    assert SYSTEM_EXECUTION_LOG_PATH == REPO_ROOT / "system_execution.log"


def test_voice_assistant_empty_audio_returns_400_and_logs_warning(
    isolated_exec_log: Path,
) -> None:
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key="AQ.FakeVertexKey0123456789abcdef",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("empty.webm", b"", "audio/webm")},
        )

    assert resp.status_code == 400
    assert resp.headers.get("cache-control") == "no-store, max-age=0"
    body = resp.json()
    assert body["error"]["code"] == "BAD_REQUEST"
    assert "Empty audio payload" in body["error"]["message"]

    log_lines = isolated_exec_log.read_text(encoding="utf-8").splitlines()
    warning_lines = [line for line in log_lines if "[BACKEND] [WARNING]" in line]
    assert len(warning_lines) >= 1
    assert MILLISECOND_LOG_RE.match(warning_lines[-1]) is not None
    assert "Empty audio payload" in warning_lines[-1]


def test_voice_assistant_valid_audio_executes_vertex_tools_and_redacts_secrets(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fake_vertex_key = "AQ.FakeVertexKeyForVoiceTest987654321"
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key=fake_vertex_key,
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    captured_client_kwargs: dict[str, Any] = {}
    captured_generate_kwargs: dict[str, Any] = {}
    attempted_models: list[str] = []

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            attempted_models.append(kwargs["model"])
            captured_generate_kwargs.update(kwargs)
            config = kwargs["config"]
            # Simulate Gemini Automatic Function Calling invoking the bound Python tools.
            tools_by_name = {fn.__name__: fn for fn in config.tools}
            status_res = tools_by_name["check_aqualoop_status"](focus="recovery")
            nav_res = tools_by_name["trigger_ui_navigation"](route="impact meter")
            assert status_res["focus"] == "recovery"
            assert nav_res == {"ui_action": "NAVIGATE", "route": "/impact-meter"}
            return SimpleNamespace(
                text="System check complete. Opening the Impact Meter now.",
                function_calls=[],
            )

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            captured_client_kwargs.update(kwargs)
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    sample_audio = b"\x1a\x45\xdf\xa3mock-webm-audio-payload"
    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", sample_audio, "audio/webm;codecs=opus")},
            data={"current_route": "/", "language": "en"},
        )

    assert resp.status_code == 200
    assert resp.headers.get("cache-control") == "no-store, max-age=0"
    payload = resp.json()
    assert payload["reply"] == "System check complete. Opening the Impact Meter now."
    assert payload["ui_action"] == "NAVIGATE"
    assert payload["route"] == "/impact-meter"
    assert isinstance(payload["latency_ms"], int)
    assert payload["latency_ms"] >= 0
    assert [tc["name"] for tc in payload["tool_calls"]] == [
        "check_aqualoop_status",
        "trigger_ui_navigation",
    ]

    # Verify Vertex AI client reused GOOGLE_API_KEY + GOOGLE_GENAI_USE_VERTEXAI=TRUE
    assert captured_client_kwargs == {
        "vertexai": True,
        "api_key": fake_vertex_key,
    }
    assert attempted_models == ["gemini-3.1-flash-lite"]
    assert captured_generate_kwargs["model"] == "gemini-3.1-flash-lite"
    audio_part = captured_generate_kwargs["contents"][0]
    assert audio_part.inline_data.data == sample_audio
    assert audio_part.inline_data.mime_type == "audio/webm"

    # Verify structured logs with millisecond timestamps, tool calls, latency, and zero secrets
    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert fake_vertex_key not in log_text
    assert "[BACKEND] [TOOL] check_aqualoop_status(focus=recovery)" in log_text
    assert "[BACKEND] [TOOL] trigger_ui_navigation(route=impact meter) -> /impact-meter" in log_text
    assert "latency_ms=" in log_text
    for line in log_text.splitlines():
        assert MILLISECOND_LOG_RE.match(line) is not None


def test_voice_assistant_supports_vertex_api_key_fallback_and_unexecuted_function_calls(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fallback_key = "AQ.FallbackVertexApiKey1234567890"
    settings = _minimal_settings(
        google_genai_use_vertexai=False,
        google_api_key=None,
        vertex_api_key=fallback_key,
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    captured_client_kwargs: dict[str, Any] = {}

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            return SimpleNamespace(
                text="",
                function_calls=[
                    SimpleNamespace(name="run_aqualoop_task", args={"task": "ai_check"}),
                    SimpleNamespace(name="trigger_ui_navigation", args={"route": "/ai-operations"}),
                ],
            )

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            captured_client_kwargs.update(kwargs)
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("cmd.webm", b"non-empty-audio", "audio/webm")},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert captured_client_kwargs == {"vertexai": True, "api_key": fallback_key}
    assert body["ui_action"] == "NAVIGATE"
    assert body["route"] == "/ai-operations"
    assert body["reply"] == "Opening AI Operations."
    assert [tc["name"] for tc in body["tool_calls"]] == [
        "run_aqualoop_task",
        "trigger_ui_navigation",
    ]
    assert fallback_key not in isolated_exec_log.read_text(encoding="utf-8")


def test_voice_assistant_fails_closed_503_when_no_api_key_configured(
    isolated_exec_log: Path,
) -> None:
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key=None,
        vertex_api_key=None,
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("cmd.webm", b"non-empty-audio", "audio/webm")},
        )

    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "SERVICE_UNAVAILABLE"


def test_frontend_log_endpoints_write_sanitized_redacted_entries(
    isolated_exec_log: Path,
) -> None:
    settings = _minimal_settings(
        google_api_key="AQ.SecretShouldNeverLeak987654321",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    with TestClient(app) as client:
        r1 = client.post(
            "/api/v1/logs/frontend",
            json={
                "event": "voice_capture_started",
                "route": "/impact-meter",
                "details": "mime=audio/webm\nforged_line AQ.SecretShouldNeverLeak987654321",
                "level": "INFO",
            },
        )
        r2 = client.post(
            "/api/logs/frontend",
            json={
                "event": "voice_ui_navigate",
                "route": "/reports",
                "details": "navigated from voice command",
                "level": "INFO",
            },
        )

    assert r1.status_code == 200
    assert r1.json() == {"status": "logged"}
    assert r2.status_code == 200
    assert r2.json() == {"status": "logged"}

    lines = isolated_exec_log.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 2
    assert "[FRONTEND] event=voice_capture_started route=/impact-meter" in lines[0]
    assert "AQ.SecretShouldNeverLeak987654321" not in lines[0]
    assert "[REDACTED]" in lines[0]
    assert "[FRONTEND] event=voice_ui_navigate route=/reports" in lines[1]


def test_resolve_frontend_route_maps_desktop_and_mobile_routes() -> None:
    assert voice_svc.resolve_frontend_route("overview") == "/"
    assert voice_svc.resolve_frontend_route("AI operations") == "/ai-operations"
    assert voice_svc.resolve_frontend_route("/reports") == "/reports"
    assert voice_svc.resolve_frontend_route("how it works") == "/how-it-works"
    assert voice_svc.resolve_frontend_route("impact meter", current_route="/home") == "/home/impact-meter"
    assert voice_svc.resolve_frontend_route("water network", current_route="/home") == "/home/water"


def test_voice_assistant_falls_back_to_settings_gemini_model_on_404_or_400(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fake_vertex_key = "AQ.VertexFallbackModelTestKey987654321"
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key=fake_vertex_key,
        gemini_model="gemini-2.5-flash",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    attempted_models: list[str] = []

    class _VertexNotFoundError(RuntimeError):
        code = 404

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            model = kwargs["model"]
            attempted_models.append(model)
            if model == "gemini-3.1-flash-lite":
                raise _VertexNotFoundError(
                    f"404 NOT_FOUND: Publisher Model gemini-3.1-flash-lite unavailable with key {fake_vertex_key}"
                )
            return SimpleNamespace(
                text="Fallback model succeeded.",
                function_calls=[],
            )

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", b"webm-audio-data", "audio/webm; codecs=opus")},
        )

    assert resp.status_code == 200
    assert resp.json()["reply"] == "Fallback model succeeded."
    assert attempted_models == ["gemini-3.1-flash-lite", "gemini-2.5-flash"]

    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert fake_vertex_key not in log_text
    assert "_VertexNotFoundError" in log_text
    assert "falling back to gemini-2.5-flash" in log_text
    assert "model=gemini-2.5-flash" in log_text


def test_voice_assistant_uses_primary_model_without_unconfigured_fallback(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fake_vertex_key = "AQ.VertexNoFallbackTestKey987654321"
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key=fake_vertex_key,
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    attempted_models: list[str] = []

    class _VertexNotFoundError(RuntimeError):
        code = 404

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            attempted_models.append(kwargs["model"])
            raise _VertexNotFoundError("404 NOT_FOUND: model temporarily unavailable")

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", b"webm-audio-data", "audio/webm;codecs=opus")},
        )

    assert resp.status_code == 503
    assert attempted_models == ["gemini-3.1-flash-lite"]
    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert "model=gemini-3.1-flash-lite" in log_text
    assert "gemini-2.5-flash" not in log_text


def test_voice_assistant_logs_redacted_exception_type_and_message_on_failure(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fake_vertex_key = "AQ.VertexFailureTestKey0123456789"
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key=fake_vertex_key,
        gemini_model="gemini-3.1-flash-lite",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    class _FakeUpstreamError(RuntimeError):
        code = 503

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            raise _FakeUpstreamError(
                f"503 UNAVAILABLE: upstream vertex timeout for api_key={fake_vertex_key}"
            )

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", b"webm-audio-data", "audio/webm;codecs=opus")},
        )

    assert resp.status_code == 503
    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert fake_vertex_key not in log_text
    assert "[BACKEND] [ERROR]" in log_text
    assert "error_type=_FakeUpstreamError" in log_text
    assert "503 UNAVAILABLE: upstream vertex timeout" in log_text
    assert "[REDACTED]" in log_text


@pytest.mark.parametrize(
    ("requested_action", "current_route", "expected_action", "expected_route"),
    [
        ("RUN_AI_CHECK", "/", "RUN_AI_CHECK", "/ai-operations"),
        ("RUN_INTERACTIVE_DEMO", "/", "RUN_INTERACTIVE_DEMO", "/how-it-works"),
        ("RUN_INTERACTIVE_DEMO", "/home", "RUN_INTERACTIVE_DEMO", "/home/how-it-works"),
        ("RUN_IMPACT_TOUR", "/", "RUN_IMPACT_TOUR", "/impact-meter"),
        ("RUN_IMPACT_TOUR", "/home", "RUN_IMPACT_TOUR", "/home/impact-meter"),
        ("OPEN_WASA_REPORT", "/", "OPEN_WASA_REPORT", "/impact-meter"),
        ("OPEN_WASA_REPORT", "/home", "OPEN_WASA_REPORT", "/home/impact-meter"),
        ("OPEN_CIVIC_PLEDGE", "/", "OPEN_CIVIC_PLEDGE", "/impact-meter"),
        ("OPEN_CIVIC_PLEDGE", "/home", "OPEN_CIVIC_PLEDGE", "/home/impact-meter"),
        ("REFRESH_DATA", "/reports", "REFRESH_DATA", None),
    ],
)
def test_voice_assistant_trigger_ui_action_canonical_actions_and_logging(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
    requested_action: str,
    current_route: str,
    expected_action: str,
    expected_route: str | None,
) -> None:
    fake_vertex_key = "AQ.VertexActionBridgeTestKey012345"
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key=fake_vertex_key,
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            tools_by_name = {fn.__name__: fn for fn in kwargs["config"].tools}
            assert "trigger_ui_action" in tools_by_name
            action_res = tools_by_name["trigger_ui_action"](action=requested_action)
            assert action_res["ui_action"] == expected_action
            assert action_res["route"] == expected_route
            # Ensure a subsequent navigation call does not downgrade a specific UI action.
            if expected_route is not None:
                tools_by_name["trigger_ui_navigation"](route=expected_route)
            return SimpleNamespace(text="", function_calls=[])

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("action.webm", b"webm-audio-bytes", "audio/webm;codecs=opus")},
            data={"current_route": current_route, "language": "en"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["ui_action"] == expected_action
    assert body["route"] == expected_route
    assert body["reply"]
    assert any(tc["name"] == "trigger_ui_action" for tc in body["tool_calls"])

    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert fake_vertex_key not in log_text
    assert f"[BACKEND] [TOOL] trigger_ui_action(action={requested_action}" in log_text
    assert f"ui_action={expected_action}" in log_text


@pytest.mark.parametrize(
    ("raw_action", "expected"),
    [
        ("OPEN_WASA_REPORT", "OPEN_WASA_REPORT"),
        ("wasa report", "OPEN_WASA_REPORT"),
        ("compliance_report", "OPEN_WASA_REPORT"),
        ("OPEN_CIVIC_PLEDGE", "OPEN_CIVIC_PLEDGE"),
        ("civic pledge", "OPEN_CIVIC_PLEDGE"),
        ("ngo_pledge", "OPEN_CIVIC_PLEDGE"),
        ("alkhidmat pledge", "OPEN_CIVIC_PLEDGE"),
        ("paani pledge", "OPEN_CIVIC_PLEDGE"),
    ],
)
def test_resolve_ui_action_normalizes_civic_actions(raw_action: str, expected: str) -> None:
    assert voice_svc.resolve_ui_action(raw_action) == expected


@pytest.mark.parametrize(
    ("content_type", "filename", "expected_mime"),
    [
        ("audio/mp4", "command.mp4", "audio/mp4"),
        ("audio/mp4;codecs=mp4a.40.2", "command.mp4", "audio/mp4"),
        ("audio/x-m4a", "command.m4a", "audio/mp4"),
        ("video/mp4", "command.mp4", "audio/mp4"),
        ("audio/aac", "command.aac", "audio/aac"),
        ("audio/ogg;codecs=opus", "command.ogg", "audio/ogg"),
        ("audio/wav", "command.wav", "audio/wav"),
        ("audio/x-wav", "command.wav", "audio/wav"),
        ("audio/webm;codecs=opus", "command.webm", "audio/webm"),
        ("application/octet-stream", "command.mp4", "audio/mp4"),
        (None, "command.ogg", "audio/ogg"),
        (None, None, "audio/webm"),
    ],
)
def test_normalize_audio_mime_type_supports_mobile_formats(
    content_type: str | None,
    filename: str | None,
    expected_mime: str,
) -> None:
    assert voice_svc.normalize_audio_mime_type(content_type, filename=filename) == expected_mime


@pytest.mark.parametrize(
    ("filename", "content_type", "expected_mime"),
    [
        ("command.mp4", "audio/mp4", "audio/mp4"),
        ("command.aac", "audio/aac", "audio/aac"),
        ("command.ogg", "audio/ogg;codecs=opus", "audio/ogg"),
        ("command.wav", "audio/wav", "audio/wav"),
        ("command.webm", "audio/webm;codecs=opus", "audio/webm"),
    ],
)
def test_voice_assistant_accepts_all_mobile_audio_mime_types(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
    filename: str,
    content_type: str,
    expected_mime: str,
) -> None:
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key="AQ.MobileMimeTestKey0123456789",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    captured_mime: list[str] = []

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            audio_part = kwargs["contents"][0]
            captured_mime.append(audio_part.inline_data.mime_type)
            return SimpleNamespace(text="Audio processed.", function_calls=[])

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": (filename, b"sample-mobile-audio-bytes", content_type)},
            data={"current_route": "/home/impact-meter", "language": "en"},
        )

    assert resp.status_code == 200
    assert captured_mime == [expected_mime]
    assert resp.json()["reply"] == "Audio processed."


@pytest.mark.parametrize(
    ("tool_kwargs", "current_route", "expected_action", "expected_route", "expected_params"),
    [
        (
            {"action": "RUN_AI_CHECK", "mode": "verify supply"},
            "/",
            "RUN_AI_CHECK",
            "/ai-operations",
            {"trigger": "supply_delay", "option": "supply_delay"},
        ),
        (
            {"action": "RUN_AI_CHECK", "option": "verify recovery"},
            "/",
            "RUN_AI_CHECK",
            "/ai-operations",
            {"trigger": "verify_recovery", "option": "verify_recovery"},
        ),
        (
            {"action": "RUN_AI_CHECK", "mode": "low water reserve"},
            "/",
            "RUN_AI_CHECK",
            "/ai-operations",
            {"trigger": "low_reserve", "option": "low_reserve"},
        ),
        (
            {"action": "RUN_AI_CHECK", "option": "leak check"},
            "/",
            "RUN_AI_CHECK",
            "/ai-operations",
            {"trigger": "leak", "option": "leak"},
        ),
        (
            {"action": "SET_IMPACT_SCALE", "horizon": "1 year"},
            "/",
            "SET_IMPACT_SCALE",
            "/impact-meter",
            {"scale": "1y", "horizon": "1y", "option": "1y"},
        ),
        (
            {"action": "SET_IMPACT_SCALE", "horizon": "10 sites"},
            "/home",
            "SET_IMPACT_SCALE",
            "/home/impact-meter",
            {"scale": "10h_1y", "horizon": "10h_1y", "option": "10h_1y"},
        ),
        (
            {"action": "FILTER_SUPPLY_STATUS", "option": "pending approval"},
            "/",
            "FILTER_SUPPLY_STATUS",
            "/supply",
            {"status": "draft", "option": "draft"},
        ),
        (
            {"action": "OPEN_CIVIC_PLEDGE", "option": "paani"},
            "/",
            "OPEN_CIVIC_PLEDGE",
            "/impact-meter",
            {"partner": "paani", "option": "paani"},
        ),
        (
            {"action": "SWITCH_SITE_MODE", "mode": "digital twin"},
            "/reports",
            "SWITCH_SITE_MODE",
            None,
            {"mode": "simulation", "option": "simulation"},
        ),
    ],
)
def test_voice_assistant_trigger_ui_action_dropdown_options(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
    tool_kwargs: dict[str, str],
    current_route: str,
    expected_action: str,
    expected_route: str | None,
    expected_params: dict[str, str],
) -> None:
    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key="AQ.DropdownOptionTestKey0123456789",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            tools_by_name = {fn.__name__: fn for fn in kwargs["config"].tools}
            res = tools_by_name["trigger_ui_action"](**tool_kwargs)
            assert res["ui_action"] == expected_action
            assert res["route"] == expected_route
            assert res["params"] == expected_params
            return SimpleNamespace(text="", function_calls=[])

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("dropdown.webm", b"webm-dropdown-audio", "audio/webm")},
            data={"current_route": current_route, "language": "en"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["ui_action"] == expected_action
    assert body["route"] == expected_route
    assert body["ui_action_params"] == expected_params
    assert body["reply"]


def test_voice_system_instruction_includes_aqualoop_cloud_architecture_knowledge() -> None:
    prompt = voice_svc.VOICE_SYSTEM_INSTRUCTION
    for expected_phrase in (
        "greywater recovery",
        "WASA",
        "Alkhidmat Foundation",
        "Paani Project",
        "Google Cloud Run",
        "Google AI Studio",
        "Google ADK",
        "Gemini 3.1 Flash-Lite",
        "Supabase PostgreSQL",
    ):
        assert expected_phrase in prompt
    for removed_phrase in (
        "DevFest Islamabad",
        "GDG Islamabad",
        "Nishat Hotel",
        "GDGoC IST",
        "GeoGemma",
        "Switzerland",
    ):
        assert removed_phrase not in prompt


def test_voice_assistant_approve_procurement_request_executes_backend_approval_with_note(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    from contextlib import contextmanager
    from decimal import Decimal
    from uuid import uuid4

    user_id = uuid4()
    site_id = uuid4()
    procurement_id = uuid4()

    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key="AQ.ProcurementApproveVoiceTestKey123",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    monkeypatch.setattr(
        voice_svc,
        "_try_resolve_live_site_context",
        lambda **kwargs: (user_id, site_id),
    )

    @contextmanager
    def _fake_manager_site(*, user_id: Any, site_id: Any, read_only: bool = False):
        assert read_only is False
        yield SimpleNamespace(user_id=user_id, site_id=site_id, is_manager=True)

    monkeypatch.setattr(app.state.db_context, "manager_site", _fake_manager_site)

    draft_record = SimpleNamespace(
        id=procurement_id,
        supplier_name="Rawal Tanker Co",
        liters=Decimal("10000"),
        estimated_cost_pkr=Decimal("25000"),
        status="draft",
        decision_note=None,
    )
    decided_calls: list[dict[str, Any]] = []

    def _fake_get_active_draft(ctx: Any, *, for_update: bool = False) -> Any:
        assert for_update is True
        return draft_record

    def _fake_decide_procurement(
        ctx: Any,
        *,
        procurement_id: Any,
        decision: str,
        decision_note: str | None = None,
    ) -> Any:
        decided_calls.append(
            {
                "procurement_id": procurement_id,
                "decision": decision,
                "decision_note": decision_note,
            }
        )
        return SimpleNamespace(
            id=procurement_id,
            supplier_name="Rawal Tanker Co",
            liters=Decimal("10000"),
            estimated_cost_pkr=Decimal("25000"),
            status="approved",
            decision_note=decision_note,
        )

    monkeypatch.setattr(
        voice_svc.ProcurementRepository, "get_active_draft", staticmethod(_fake_get_active_draft)
    )
    monkeypatch.setattr(
        voice_svc.ProcurementRepository,
        "decide_procurement",
        staticmethod(_fake_decide_procurement),
    )

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            tools_by_name = {fn.__name__: fn for fn in kwargs["config"].tools}
            assert "approve_procurement_request" in tools_by_name
            res = tools_by_name["approve_procurement_request"](note="ASAP")
            assert res["approved"] is True
            assert res["procurement_id"] == str(procurement_id)
            assert res["status"] == "approved"
            assert res["decision_note"] == "ASAP"
            return SimpleNamespace(text="", function_calls=[])

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("approve.webm", b"approve-asap-audio", "audio/webm")},
            data={"site_id": str(site_id), "current_route": "/supply", "language": "en"},
            headers={"Authorization": "Bearer fake-jwt-token"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert decided_calls == [
        {
            "procurement_id": procurement_id,
            "decision": "approve",
            "decision_note": "ASAP",
        }
    ]
    assert body["ui_action"] == "APPROVE_PROCUREMENT_REQUEST"
    assert body["route"] == "/supply"
    assert body["ui_action_params"] == {
        "procurement_id": str(procurement_id),
        "status": "approved",
        "option": "approved",
        "note": "ASAP",
    }
    assert "ASAP" in body["reply"]
    assert "Rawal Tanker Co" in body["reply"]


def test_voice_assistant_approve_procurement_request_handles_no_draft_and_resident_rbac(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    from contextlib import contextmanager
    from uuid import uuid4

    from app.errors import ForbiddenError

    user_id = uuid4()
    site_id = uuid4()

    settings = _minimal_settings(
        google_genai_use_vertexai=True,
        google_api_key="AQ.ProcurementGuardVoiceTestKey456",
    )
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    monkeypatch.setattr(
        voice_svc,
        "_try_resolve_live_site_context",
        lambda **kwargs: (user_id, site_id),
    )

    # Case 1: Manager but no pending draft exists
    @contextmanager
    def _fake_manager_site(*, user_id: Any, site_id: Any, read_only: bool = False):
        yield SimpleNamespace(user_id=user_id, site_id=site_id, is_manager=True)

    monkeypatch.setattr(app.state.db_context, "manager_site", _fake_manager_site)
    monkeypatch.setattr(
        voice_svc.ProcurementRepository,
        "get_active_draft",
        staticmethod(lambda ctx, for_update=False: None),
    )
    monkeypatch.setattr(
        voice_svc.ProcurementRepository,
        "list_procurements",
        staticmethod(lambda ctx, status=None, limit=1, offset=0: []),
    )

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            tools_by_name = {fn.__name__: fn for fn in kwargs["config"].tools}
            res = tools_by_name["approve_procurement_request"](note="ASAP")
            assert res["approved"] is False
            return SimpleNamespace(text="", function_calls=[])

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp_empty = client.post(
            "/api/voice-assistant",
            files={"audio": ("approve.webm", b"approve-asap-audio", "audio/webm")},
            data={"site_id": str(site_id), "current_route": "/supply"},
            headers={"Authorization": "Bearer fake-jwt-token"},
        )

    assert resp_empty.status_code == 200
    body_empty = resp_empty.json()
    assert body_empty["ui_action"] is None
    assert "no pending tanker procurement requests" in body_empty["reply"].lower()

    # Case 2: Resident RBAC denied (403 ForbiddenError)
    @contextmanager
    def _forbidden_manager_site(*, user_id: Any, site_id: Any, read_only: bool = False):
        raise ForbiddenError("Manager role is required for write operations.")
        yield  # pragma: no cover

    monkeypatch.setattr(app.state.db_context, "manager_site", _forbidden_manager_site)

    with TestClient(app) as client:
        resp_forbidden = client.post(
            "/api/voice-assistant",
            files={"audio": ("approve.webm", b"approve-asap-audio", "audio/webm")},
            data={"site_id": str(site_id), "current_route": "/supply"},
            headers={"Authorization": "Bearer fake-jwt-token"},
        )

    assert resp_forbidden.status_code == 200
    body_forbidden = resp_forbidden.json()
    assert body_forbidden["ui_action"] is None
    assert "operations manager" in body_forbidden["reply"].lower()


def test_voice_assistant_developer_api_initializes_with_api_key_without_project_or_location(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fake_dev_key = "AIzaSyFakeDevApiVoiceKey0123456789abcdef"
    monkeypatch.delenv("GOOGLE_GENAI_USE_VERTEXAI", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_USE_VERTEXAI", "false")
    monkeypatch.setenv("GEMINI_API_KEY", fake_dev_key)
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "")
    monkeypatch.delenv("GOOGLE_CLOUD_LOCATION", raising=False)

    settings = Settings(_env_file=None)
    assert settings.google_genai_use_vertexai is False
    assert settings.google_cloud_project is None
    assert settings.google_cloud_location is None
    assert settings.is_agent_configured() is True

    # Verify the real google.genai.Client initializes cleanly on the Developer API without project/location
    # (both when GOOGLE_CLOUD_PROJECT is empty "" and when it is completely unset).
    real_client = voice_svc.build_voice_genai_client(settings)
    api_client = real_client._api_client
    assert api_client.vertexai is False
    assert api_client.api_key == fake_dev_key
    assert not api_client.project
    assert not api_client.location
    assert api_client._http_options.base_url == "https://generativelanguage.googleapis.com/"

    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    real_client_unset = voice_svc.build_voice_genai_client(settings)
    assert real_client_unset._api_client.vertexai is False
    assert real_client_unset._api_client.api_key == fake_dev_key
    assert real_client_unset._api_client.project is None
    assert real_client_unset._api_client.location is None
    assert (
        real_client_unset._api_client._http_options.base_url
        == "https://generativelanguage.googleapis.com/"
    )

    # Verify the HTTP voice endpoint passes only vertexai=False + api_key (no project/location) and succeeds.
    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    captured_client_kwargs: dict[str, Any] = {}
    attempted_models: list[str] = []

    class _FakeModels:
        def generate_content(self, **kwargs: Any) -> Any:
            attempted_models.append(kwargs["model"])
            return SimpleNamespace(
                text="Gemini Developer API voice check succeeded.",
                function_calls=[],
            )

    class _FakeGenAIClient:
        def __init__(self, **kwargs: Any) -> None:
            captured_client_kwargs.update(kwargs)
            self.models = _FakeModels()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeGenAIClient)

    with TestClient(app) as client:
        resp = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", b"dev-api-audio-payload", "audio/webm;codecs=opus")},
            data={"current_route": "/", "language": "en"},
        )

    assert resp.status_code == 200
    assert resp.json()["reply"] == "Gemini Developer API voice check succeeded."
    assert captured_client_kwargs == {
        "vertexai": False,
        "api_key": fake_dev_key,
    }
    assert "project" not in captured_client_kwargs
    assert "location" not in captured_client_kwargs
    assert attempted_models == ["gemini-3.1-flash-lite"]

    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert fake_dev_key not in log_text


def test_voice_assistant_developer_api_falls_back_on_404_to_preview_and_2_5_flash(
    monkeypatch: pytest.MonkeyPatch,
    isolated_exec_log: Path,
) -> None:
    fake_dev_key = "AIzaSyFakeDevFallbackKey9876543210abcdef"
    monkeypatch.delenv("GOOGLE_GENAI_USE_VERTEXAI", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_USE_VERTEXAI", "false")
    monkeypatch.setenv("GEMINI_API_KEY", fake_dev_key)
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.delenv("GOOGLE_CLOUD_LOCATION", raising=False)

    settings = Settings(_env_file=None)
    assert settings.google_genai_use_vertexai is False
    assert voice_svc._resolve_voice_model_candidates(settings) == [
        "gemini-3.1-flash-lite",
        "gemini-3.1-flash-lite-preview",
        "gemini-2.5-flash",
    ]

    distinct_settings = Settings(_env_file=None, gemini_model="gemini-2.5-flash-lite")
    assert voice_svc._resolve_voice_model_candidates(distinct_settings) == [
        "gemini-3.1-flash-lite",
        "gemini-3.1-flash-lite-preview",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
    ]

    app = create_app(settings)
    configure_system_execution_logger(
        log_path=isolated_exec_log,
        secrets=settings.secret_values(),
    )

    class _DevApiNotFoundError(RuntimeError):
        code = 404

    # Case 1: 404 on gemini-3.1-flash-lite -> falls back to gemini-3.1-flash-lite-preview
    attempted_case_1: list[str] = []

    class _FakeModelsPreviewFallback:
        def generate_content(self, **kwargs: Any) -> Any:
            model = kwargs["model"]
            attempted_case_1.append(model)
            if model == "gemini-3.1-flash-lite":
                raise _DevApiNotFoundError(
                    f"404 NOT_FOUND: models/gemini-3.1-flash-lite not found for key={fake_dev_key}"
                )
            return SimpleNamespace(
                text="Preview fallback model succeeded.",
                function_calls=[],
            )

    class _FakeClientPreviewFallback:
        def __init__(self, **kwargs: Any) -> None:
            assert kwargs == {"vertexai": False, "api_key": fake_dev_key}
            self.models = _FakeModelsPreviewFallback()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeClientPreviewFallback)

    with TestClient(app) as client:
        resp_1 = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", b"webm-audio-data", "audio/webm")},
        )

    assert resp_1.status_code == 200
    assert resp_1.json()["reply"] == "Preview fallback model succeeded."
    assert attempted_case_1 == [
        "gemini-3.1-flash-lite",
        "gemini-3.1-flash-lite-preview",
    ]

    # Case 2: 404 on both gemini-3.1-flash-lite and gemini-3.1-flash-lite-preview -> falls back to gemini-2.5-flash
    attempted_case_2: list[str] = []

    class _FakeModels25FlashFallback:
        def generate_content(self, **kwargs: Any) -> Any:
            model = kwargs["model"]
            attempted_case_2.append(model)
            if model in ("gemini-3.1-flash-lite", "gemini-3.1-flash-lite-preview"):
                raise _DevApiNotFoundError(f"404 NOT_FOUND: models/{model} unavailable")
            return SimpleNamespace(
                text="Gemini 2.5 Flash fallback succeeded.",
                function_calls=[],
            )

    class _FakeClient25FlashFallback:
        def __init__(self, **kwargs: Any) -> None:
            assert kwargs == {"vertexai": False, "api_key": fake_dev_key}
            self.models = _FakeModels25FlashFallback()

    monkeypatch.setattr(voice_svc.genai, "Client", _FakeClient25FlashFallback)

    with TestClient(app) as client:
        resp_2 = client.post(
            "/api/voice-assistant",
            files={"audio": ("voice.webm", b"webm-audio-data", "audio/webm")},
        )

    assert resp_2.status_code == 200
    assert resp_2.json()["reply"] == "Gemini 2.5 Flash fallback succeeded."
    assert attempted_case_2 == [
        "gemini-3.1-flash-lite",
        "gemini-3.1-flash-lite-preview",
        "gemini-2.5-flash",
    ]

    log_text = isolated_exec_log.read_text(encoding="utf-8")
    assert fake_dev_key not in log_text
    assert "falling back to gemini-3.1-flash-lite-preview" in log_text
    assert "falling back to gemini-2.5-flash" in log_text
    assert "model=gemini-2.5-flash" in log_text






