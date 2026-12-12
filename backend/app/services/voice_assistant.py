"""Gemini Vertex AI Voice-to-Action service for AquaLoop AI.

Processes recorded audio via `google-genai` (`gemini-3.1-flash-lite`) with real AquaLoop
Python tools bound via Gemini Function Calling, and logs structured execution traces
to the dedicated `system_execution` logger (`system_execution.log`) without ever
exposing credentials or API keys.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any, Callable
from uuid import UUID

import anyio
from google import genai
from google.genai import types

from app.agent.boundary import AgentBoundary
from app.auth.dependencies import extract_bearer_token
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings, _is_configured_secret, _is_configured_value
from app.db.boundary import DatabaseBoundary
from app.db.context import TenantContextManager
from app.db.repositories import (
    AgentRepository,
    IncidentRepository,
    RecoveryRunRepository,
    SiteRepository,
    TankRepository,
    TelemetryRepository,
)
from app.errors import ConfigurationError, ServiceUnavailableError
from app.logging_config import (
    get_system_execution_logger,
    redact_sensitive_text,
    sanitize_log_line,
)

VOICE_MODEL_NAME = "gemini-3.1-flash-lite"

# Canonical AquaLoop frontend routes (Desktop + Mobile)
CANONICAL_ROUTES: dict[str, str] = {
    "/": "Overview",
    "/water-network": "Water Network",
    "/supply": "Supply & Tankers",
    "/ai-operations": "AI Operations",
    "/incidents": "Incidents",
    "/circular-recovery": "Circular Recovery",
    "/reports": "Reports",
    "/impact-meter": "Impact Meter",
    "/how-it-works": "How It Works",
    "/settings": "Settings",
    "/home": "Mobile Home",
    "/home/water": "Mobile Water",
    "/home/updates": "Mobile Updates",
    "/home/how-it-works": "How It Works",
    "/home/impact-meter": "Impact Meter",
    "/home/profile": "Mobile Profile",
}

_ROUTE_ALIASES: dict[str, str] = {
    "overview": "/",
    "dashboard": "/",
    "home": "/",
    "main": "/",
    "control": "/",
    "water": "/water-network",
    "water network": "/water-network",
    "water-network": "/water-network",
    "tanks": "/water-network",
    "sensors": "/water-network",
    "supply": "/supply",
    "tankers": "/supply",
    "supply tankers": "/supply",
    "supply-tankers": "/supply",
    "supply & tankers": "/supply",
    "suppliers": "/supply",
    "ai": "/ai-operations",
    "ai operations": "/ai-operations",
    "ai-operations": "/ai-operations",
    "agent": "/ai-operations",
    "adk": "/ai-operations",
    "incidents": "/incidents",
    "alerts": "/incidents",
    "leaks": "/incidents",
    "recovery": "/circular-recovery",
    "circular recovery": "/circular-recovery",
    "circular-recovery": "/circular-recovery",
    "greywater": "/circular-recovery",
    "pumps": "/circular-recovery",
    "reports": "/reports",
    "analytics": "/reports",
    "impact": "/impact-meter",
    "impact meter": "/impact-meter",
    "impact-meter": "/impact-meter",
    "savings": "/impact-meter",
    "eco": "/impact-meter",
    "wasa": "/impact-meter",
    "wasa report": "/impact-meter",
    "civic pledge": "/impact-meter",
    "pledge": "/impact-meter",
    "how it works": "/how-it-works",
    "how-it-works": "/how-it-works",
    "guide": "/how-it-works",
    "architecture": "/how-it-works",
    "settings": "/settings",
    "config": "/settings",
    "configuration": "/settings",
    "mobile home": "/home",
    "mobile water": "/home/water",
    "mobile updates": "/home/updates",
    "mobile profile": "/home/profile",
}

CANONICAL_UI_ACTIONS: dict[str, str | None] = {
    "RUN_AI_CHECK": "/ai-operations",
    "RUN_INTERACTIVE_DEMO": "/how-it-works",
    "RUN_IMPACT_TOUR": "/impact-meter",
    "REFRESH_DATA": None,
    "OPEN_WASA_REPORT": "/impact-meter",
    "OPEN_CIVIC_PLEDGE": "/impact-meter",
}

_UI_ACTION_ALIASES: dict[str, str] = {
    "RUN_AI_CHECK": "RUN_AI_CHECK",
    "AI_CHECK": "RUN_AI_CHECK",
    "TRIGGER_AI_CHECK": "RUN_AI_CHECK",
    "START_AI_CHECK": "RUN_AI_CHECK",
    "RUN_AGENT_CHECK": "RUN_AI_CHECK",
    "RUN_INTERACTIVE_DEMO": "RUN_INTERACTIVE_DEMO",
    "INTERACTIVE_DEMO": "RUN_INTERACTIVE_DEMO",
    "START_INTERACTIVE_DEMO": "RUN_INTERACTIVE_DEMO",
    "RUN_DEMO": "RUN_INTERACTIVE_DEMO",
    "START_DEMO": "RUN_INTERACTIVE_DEMO",
    "RUN_IMPACT_TOUR": "RUN_IMPACT_TOUR",
    "IMPACT_TOUR": "RUN_IMPACT_TOUR",
    "RUN_IMPACT_METER_TOUR": "RUN_IMPACT_TOUR",
    "START_IMPACT_TOUR": "RUN_IMPACT_TOUR",
    "START_IMPACT_METER_TOUR": "RUN_IMPACT_TOUR",
    "IMPACT_METER_TOUR": "RUN_IMPACT_TOUR",
    "REFRESH_DATA": "REFRESH_DATA",
    "REFRESH": "REFRESH_DATA",
    "RELOAD": "REFRESH_DATA",
    "RELOAD_DATA": "REFRESH_DATA",
    "SYNC_DATA": "REFRESH_DATA",
    "OPEN_WASA_REPORT": "OPEN_WASA_REPORT",
    "WASA_REPORT": "OPEN_WASA_REPORT",
    "SHOW_WASA_REPORT": "OPEN_WASA_REPORT",
    "WASA_COMPLIANCE_REPORT": "OPEN_WASA_REPORT",
    "COMPLIANCE_REPORT": "OPEN_WASA_REPORT",
    "WASA_RELIEF": "OPEN_WASA_REPORT",
    "OPEN_CIVIC_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "CIVIC_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "SHOW_CIVIC_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "NGO_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "OPEN_NGO_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "WATER_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "PLEDGE": "OPEN_CIVIC_PLEDGE",
    "ALKHIDMAT_PLEDGE": "OPEN_CIVIC_PLEDGE",
    "PAANI_PLEDGE": "OPEN_CIVIC_PLEDGE",
}

_UI_ACTION_DEFAULT_REPLIES: dict[str, str] = {
    "RUN_AI_CHECK": "Opening AI Operations and running an AI check now.",
    "RUN_INTERACTIVE_DEMO": "Opening How It Works and starting the interactive demo.",
    "RUN_IMPACT_TOUR": "Opening the Impact Meter and starting the guided tour.",
    "REFRESH_DATA": "Refreshing the live data on this screen now.",
    "OPEN_WASA_REPORT": "Opening the Impact Meter and displaying your WASA Water Conservation Compliance Report.",
    "OPEN_CIVIC_PLEDGE": "Opening the Impact Meter and scrolling to the Tanker-Savings Civic Pledge and Pakistani NGO partners.",
}

VOICE_SYSTEM_INSTRUCTION = """You are the AquaLoop AI Voice Assistant for smart circular water management.

Listen to the user's spoken audio request and respond concisely (1-3 clear spoken sentences suitable for text-to-speech).

You have 4 tools:
1. `trigger_ui_action(action, route?)` — ALWAYS use this tool when the user asks to perform an in-page UI action:
   - `"RUN_AI_CHECK"` (default route: `/ai-operations`) — when the user asks to "run AI check", "trigger AI check", "run the agent", or "run water intelligence check".
   - `"RUN_INTERACTIVE_DEMO"` (default route: `/how-it-works`) — when the user asks to "run interactive demo", "start demo", or "play the circular demo".
   - `"RUN_IMPACT_TOUR"` (default route: `/impact-meter`) — when the user asks to "run impact meter tour", "start impact tour", or "play the impact tour".
   - `"OPEN_WASA_REPORT"` (default route: `/impact-meter` or `/home/impact-meter`) — when the user asks to "open WASA report", "show WASA compliance report", "preview compliance summary", or "check WASA aquifer relief".
   - `"OPEN_CIVIC_PLEDGE"` (default route: `/impact-meter` or `/home/impact-meter`) — when the user asks to "open civic pledge", "show NGO pledge", "pledge tanker savings", "donate to Alkhidmat", or "open Paani Project pledge".
   - `"REFRESH_DATA"` (route: null — refreshes the currently active screen) — when the user asks to "refresh", "reload", or "update data".
   IMPORTANT: When the user requests any of these actions, call `trigger_ui_action` directly instead of only reading back status text from `check_aqualoop_status`.
2. `trigger_ui_navigation(route)` — Use ONLY for pure screen navigation when no in-page action is requested.
   Valid desktop routes: `/`, `/water-network`, `/supply`, `/ai-operations`, `/incidents`, `/circular-recovery`, `/reports`, `/impact-meter`, `/how-it-works`, `/settings`.
   Valid mobile routes (when the user is on `/home`): `/home`, `/home/water`, `/home/updates`, `/home/impact-meter`, `/home/how-it-works`, `/home/profile`.
3. `check_aqualoop_status(focus)` — Use when the user specifically asks a question about tank levels, water status, recovery status, open incidents, or overall system health. `focus` can be `"overview"`, `"tanks"`, `"recovery"`, `"incidents"`, or `"system"`.
4. `run_aqualoop_task(task, note)` — Use for secondary backend audit logging (`"recovery_check"`, `"tank_audit"`, `"incident_review"`) when no direct UI button action applies.

Rules:
- Never fabricate sensor liters, telemetry readings, or claim a physical pump was started autonomously.
- For "Run AI Check", "Run Interactive Demo", "Run Impact Meter Tour", "Open WASA Report", "Open Civic Pledge", or "Refresh", ALWAYS invoke `trigger_ui_action` so the frontend UI executes the real button handler.
- Keep your final spoken reply concise, natural, and accurate based strictly on tool results.
"""


SUPPORTED_AUDIO_MIME_TYPES: frozenset[str] = frozenset(
    {
        "audio/mp4",
        "audio/aac",
        "audio/ogg",
        "audio/wav",
        "audio/webm",
    }
)

_AUDIO_MIME_ALIASES: dict[str, str] = {
    "audio/mp4": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
    "audio/m4a": "audio/mp4",
    "video/mp4": "audio/mp4",
    "audio/aac": "audio/aac",
    "audio/x-aac": "audio/aac",
    "audio/ogg": "audio/ogg",
    "audio/opus": "audio/ogg",
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/webm": "audio/webm",
    "video/webm": "audio/webm",
}

_AUDIO_EXT_TO_MIME: dict[str, str] = {
    ".mp4": "audio/mp4",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
}


def normalize_audio_mime_type(
    content_type: str | None,
    filename: str | None = None,
) -> str:
    """Normalize uploaded browser audio Content-Type for desktop & mobile browsers.

    Cleanly accepts and canonicalizes `audio/mp4`, `audio/aac`, `audio/ogg`, `audio/wav`,
    and `audio/webm` (including Safari/iOS `audio/mp4;codecs=mp4a.40.2`, `audio/x-m4a`,
    `video/mp4`, or filename-inferred fallbacks when `Content-Type` is omitted).
    """
    if content_type:
        base = content_type.split(";")[0].strip().lower()
        if base in _AUDIO_MIME_ALIASES:
            return _AUDIO_MIME_ALIASES[base]
        if base and base != "application/octet-stream" and base.startswith("audio/"):
            return base

    if filename:
        lower_name = filename.strip().lower()
        for ext, mapped_mime in _AUDIO_EXT_TO_MIME.items():
            if lower_name.endswith(ext):
                return mapped_mime

    return "audio/webm"


def _resolve_voice_model_candidates(settings: Settings) -> list[str]:
    """Return ordered voice models with `VOICE_MODEL_NAME` as primary default.

    Only appends `settings.gemini_model` as a fallback when explicitly configured
    to a distinct non-placeholder model name.
    """
    candidates: list[str] = [VOICE_MODEL_NAME]
    configured_fallback = (settings.gemini_model or "").strip()
    if (
        _is_configured_value(configured_fallback)
        and configured_fallback not in candidates
    ):
        candidates.append(configured_fallback)
    return candidates


def _should_fallback_voice_model(exc: Exception) -> bool:
    """Return True if an upstream Vertex AI error is a 400/404 model/request mismatch."""
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code in (400, 404):
        return True
    msg_upper = str(exc).upper()
    return any(
        token in msg_upper
        for token in (
            "404",
            "400",
            "NOT_FOUND",
            "NOT FOUND",
            "INVALID_ARGUMENT",
            "UNSUPPORTED",
        )
    )


def resolve_ui_action(raw_action: str) -> str:
    """Normalize a spoken or model-supplied UI action name to a canonical AquaLoop UI action."""
    normalized = raw_action.strip().upper().replace("-", "_").replace(" ", "_")
    while "__" in normalized:
        normalized = normalized.replace("__", "_")
    if normalized in _UI_ACTION_ALIASES:
        return _UI_ACTION_ALIASES[normalized]
    if "WASA" in normalized or "COMPLIANCE" in normalized:
        return "OPEN_WASA_REPORT"
    if any(token in normalized for token in ("PLEDGE", "CIVIC", "NGO", "ALKHIDMAT", "PAANI")):
        return "OPEN_CIVIC_PLEDGE"
    if "DEMO" in normalized:
        return "RUN_INTERACTIVE_DEMO"
    if "TOUR" in normalized or "IMPACT" in normalized:
        return "RUN_IMPACT_TOUR"
    if "AI" in normalized or "AGENT" in normalized:
        return "RUN_AI_CHECK"
    if "REFRESH" in normalized or "RELOAD" in normalized or "SYNC" in normalized:
        return "REFRESH_DATA"
    return normalized or "REFRESH_DATA"


def resolve_frontend_route(raw_route: str, *, current_route: str | None = None) -> str:
    """Map spoken screen names or paths to a valid canonical AquaLoop frontend route."""
    cleaned = raw_route.strip().lower()
    if cleaned in CANONICAL_ROUTES:
        resolved = cleaned
    else:
        normalized_key = cleaned.lstrip("/").replace("_", " ").strip()
        if f"/{normalized_key}" in CANONICAL_ROUTES:
            resolved = f"/{normalized_key}"
        elif normalized_key in _ROUTE_ALIASES:
            resolved = _ROUTE_ALIASES[normalized_key]
        else:
            resolved = "/"
            for alias, target in _ROUTE_ALIASES.items():
                if alias in normalized_key:
                    resolved = target
                    break

    # Preserve mobile layout context for routes that exist under /home
    if current_route and current_route.startswith("/home") and not resolved.startswith("/home"):
        mobile_map = {
            "/": "/home",
            "/water-network": "/home/water",
            "/incidents": "/home/updates",
            "/how-it-works": "/home/how-it-works",
            "/impact-meter": "/home/impact-meter",
            "/settings": "/home/profile",
        }
        return mobile_map.get(resolved, resolved)

    return resolved


@dataclass
class VoiceToolCallRecord:
    """Structured audit record of a Python tool executed during a voice request."""

    name: str
    args: dict[str, Any]
    result: dict[str, Any]


@dataclass
class VoiceAssistantResult:
    """Structured response payload for POST /api/voice-assistant."""

    reply: str
    ui_action: str | None = None
    route: str | None = None
    tool_calls: list[VoiceToolCallRecord] = field(default_factory=list)
    latency_ms: int = 0


def build_voice_genai_client(settings: Settings) -> genai.Client:
    """Construct a `google-genai` client reusing GOOGLE_API_KEY + GOOGLE_GENAI_USE_VERTEXAI.

    Falls back to optional VERTEX_API_KEY if GOOGLE_API_KEY is not configured, or GCP ADC
    when GOOGLE_GENAI_USE_VERTEXAI=TRUE with GOOGLE_CLOUD_PROJECT + GOOGLE_CLOUD_LOCATION.
    """
    if _is_configured_secret(settings.google_api_key):
        assert settings.google_api_key is not None
        api_key = settings.google_api_key.get_secret_value().strip()
        return genai.Client(
            vertexai=settings.google_genai_use_vertexai,
            api_key=api_key,
        )

    if _is_configured_secret(settings.vertex_api_key):
        assert settings.vertex_api_key is not None
        vertex_key = settings.vertex_api_key.get_secret_value().strip()
        return genai.Client(
            vertexai=True,
            api_key=vertex_key,
        )

    if (
        settings.google_genai_use_vertexai
        and _is_configured_value(settings.google_cloud_project)
        and _is_configured_value(settings.google_cloud_location)
    ):
        return genai.Client(
            vertexai=True,
            project=settings.google_cloud_project,
            location=settings.google_cloud_location,
        )

    raise ConfigurationError(
        "Voice assistant requires GOOGLE_API_KEY (or VERTEX_API_KEY) to be configured.",
        service="voice_assistant",
        missing=["GOOGLE_API_KEY"],
    )


def _try_resolve_live_site_context(
    *,
    authorization: str | None,
    site_id_raw: str | None,
    jwt_verifier: SupabaseJWTVerifier,
    db_boundary: DatabaseBoundary,
    db_context: TenantContextManager,
) -> tuple[UUID | None, UUID | None]:
    """Best-effort verification of optional Bearer JWT + site_id for live read-only status."""
    if not authorization or not site_id_raw or not db_boundary.is_configured:
        return None, None
    try:
        site_uuid = UUID(site_id_raw.strip())
    except ValueError:
        return None, None
    try:
        token = extract_bearer_token(authorization)
        user = jwt_verifier.verify_access_token(token)
    except Exception:
        return None, None
    return user.user_id, site_uuid


def _read_live_site_snapshot(
    *,
    db_context: TenantContextManager,
    user_id: UUID,
    site_id: UUID,
    focus: str,
) -> dict[str, Any]:
    """Read honest, tenant-scoped site telemetry/recovery/incident summary from PostgreSQL."""
    with db_context.resident_site_read(user_id=user_id, site_id=site_id) as ctx:
        site = SiteRepository.get_site(ctx)
        if site is None:
            return {"live_site_context": False, "reason": "site_not_found"}

        tanks = TankRepository.list_tanks(ctx)
        latest_readings = TelemetryRepository.get_latest_readings_by_tank(ctx)
        incidents = IncidentRepository.list_incidents(ctx, status="open", limit=10, offset=0)
        recovery_runs = RecoveryRunRepository.list_recovery_runs(ctx, limit=5, offset=0)

        tank_summaries: list[dict[str, Any]] = []
        for tank in tanks:
            latest = latest_readings.get(tank.id)
            reading_liters = (
                float(latest.liters)
                if (latest is not None and tank.sensor_health not in ("invalid", "disconnected"))
                else None
            )
            tank_summaries.append(
                {
                    "name": tank.name,
                    "kind": tank.kind,
                    "capacity_liters": float(tank.capacity_liters),
                    "current_liters": reading_liters,
                    "sensor_health": tank.sensor_health,
                }
            )

        snapshot: dict[str, Any] = {
            "live_site_context": True,
            "focus": focus,
            "site_name": site.name,
            "site_mode": site.mode,
            "tanks_count": len(tank_summaries),
            "tanks": tank_summaries,
            "open_incidents_count": len(incidents),
            "open_incident_types": [inc.type for inc in incidents[:5]],
            "recent_recovery_runs_count": len(recovery_runs),
            "latest_recovery_status": recovery_runs[0].status if recovery_runs else None,
        }

        if ctx.is_manager:
            recent_runs = AgentRepository.list_runs(ctx, limit=3, offset=0)
            snapshot["latest_agent_run_status"] = recent_runs[0].status if recent_runs else None
            snapshot["latest_agent_run_summary"] = recent_runs[0].summary if recent_runs else None

        return snapshot


async def process_voice_command(
    *,
    audio_bytes: bytes,
    content_type: str | None,
    settings: Settings,
    db_boundary: DatabaseBoundary,
    db_context: TenantContextManager,
    agent_boundary: AgentBoundary,
    jwt_verifier: SupabaseJWTVerifier,
    authorization: str | None = None,
    site_id: str | None = None,
    current_route: str | None = None,
    language: str | None = None,
    filename: str | None = None,
    client_factory: Callable[[Settings], Any] | None = None,
) -> VoiceAssistantResult:
    """Process an uploaded audio clip through Gemini 3.1 Flash-Lite with AquaLoop function calling."""
    sys_logger = get_system_execution_logger()
    started = time.perf_counter()
    mime_type = normalize_audio_mime_type(content_type, filename=filename)

    sys_logger.info(
        "[BACKEND] [INFO] Voice request received (bytes=%d, mime_type=%s, current_route=%s)",
        len(audio_bytes),
        sanitize_log_line(mime_type, max_length=60),
        sanitize_log_line(current_route or "unknown", max_length=80),
    )

    # Resolve optional live auth context without ever failing closed for demo/offline callers.
    verified_user_id, verified_site_id = await anyio.to_thread.run_sync(
        lambda: _try_resolve_live_site_context(
            authorization=authorization,
            site_id_raw=site_id,
            jwt_verifier=jwt_verifier,
            db_boundary=db_boundary,
            db_context=db_context,
        )
    )

    ui_action: str | None = None
    nav_route: str | None = None
    tool_calls: list[VoiceToolCallRecord] = []

    def trigger_ui_action(action: str, route: str | None = None) -> dict[str, Any]:
        """Trigger an in-page AquaLoop frontend action (RUN_AI_CHECK, RUN_INTERACTIVE_DEMO, RUN_IMPACT_TOUR, OPEN_WASA_REPORT, OPEN_CIVIC_PLEDGE, or REFRESH_DATA)."""
        nonlocal ui_action, nav_route
        canonical_action = resolve_ui_action(action)
        if canonical_action not in CANONICAL_UI_ACTIONS:
            canonical_action = "REFRESH_DATA"

        default_route = CANONICAL_UI_ACTIONS[canonical_action]
        explicit_route = route.strip() if isinstance(route, str) and route.strip() else None
        target_route = explicit_route if explicit_route is not None else default_route
        resolved_route = (
            resolve_frontend_route(target_route, current_route=current_route)
            if target_route is not None
            else None
        )

        ui_action = canonical_action
        nav_route = resolved_route
        result = {"ui_action": canonical_action, "route": resolved_route}
        sys_logger.info(
            "[BACKEND] [TOOL] trigger_ui_action(action=%s, route=%s) -> action=%s route=%s",
            sanitize_log_line(str(action), max_length=80),
            sanitize_log_line(str(route or "default"), max_length=80),
            canonical_action,
            resolved_route or "CURRENT",
        )
        tool_calls.append(
            VoiceToolCallRecord(
                name="trigger_ui_action",
                args={"action": canonical_action, "route": resolved_route},
                result=result,
            )
        )
        return result

    def trigger_ui_navigation(route: str) -> dict[str, Any]:
        """Navigate the AquaLoop frontend UI to a requested dashboard or screen route."""
        nonlocal ui_action, nav_route
        resolved = resolve_frontend_route(route, current_route=current_route)
        result = {"ui_action": "NAVIGATE", "route": resolved}
        # Do not downgrade a specific in-page UI action (e.g. RUN_AI_CHECK) to generic NAVIGATE.
        if ui_action is None:
            ui_action = "NAVIGATE"
            nav_route = resolved
        elif nav_route is None and ui_action != "REFRESH_DATA":
            nav_route = resolved
        sys_logger.info(
            "[BACKEND] [TOOL] trigger_ui_navigation(route=%s) -> %s",
            sanitize_log_line(str(route), max_length=80),
            resolved,
        )
        tool_calls.append(
            VoiceToolCallRecord(
                name="trigger_ui_navigation",
                args={"route": route},
                result=result,
            )
        )
        return result

    def check_aqualoop_status(focus: str = "overview") -> dict[str, Any]:
        """Check AquaLoop tank levels, open incidents, recovery status, or backend system health."""
        cleaned_focus = sanitize_log_line(str(focus or "overview").lower(), max_length=40)
        sys_logger.info(
            "[BACKEND] [TOOL] check_aqualoop_status(focus=%s)",
            cleaned_focus,
        )
        result: dict[str, Any]
        if verified_user_id is not None and verified_site_id is not None:
            try:
                result = _read_live_site_snapshot(
                    db_context=db_context,
                    user_id=verified_user_id,
                    site_id=verified_site_id,
                    focus=cleaned_focus,
                )
            except Exception as exc:
                result = {
                    "live_site_context": False,
                    "focus": cleaned_focus,
                    "status": "degraded",
                    "note": f"Could not read live site telemetry ({type(exc).__name__}).",
                }
        else:
            db_reachable = db_boundary.check_reachability()
            result = {
                "live_site_context": False,
                "focus": cleaned_focus,
                "service": "aqualoop-api",
                "db_reachable": db_reachable,
                "agent_configured": agent_boundary.is_configured,
                "autonomous_pump_start_enabled": False,
                "note": (
                    "Backend is healthy. Sign in and select a live site to query real-time "
                    "database tank levels and recovery records."
                ),
            }

        tool_calls.append(
            VoiceToolCallRecord(
                name="check_aqualoop_status",
                args={"focus": cleaned_focus},
                result=result,
            )
        )
        return result

    def run_aqualoop_task(task: str, note: str = "voice_request") -> dict[str, Any]:
        """Run or stage an AquaLoop operational check such as ai_check, recovery_check, tank_audit, or incident_review."""
        cleaned_task = sanitize_log_line(str(task or "ai_check").lower(), max_length=60)
        cleaned_note = sanitize_log_line(str(note or "voice_request"), max_length=160)
        sys_logger.info(
            "[BACKEND] [TOOL] run_aqualoop_task(task=%s, note=%s)",
            cleaned_task,
            cleaned_note,
        )
        recommended_routes = {
            "ai_check": "/ai-operations",
            "recovery_check": "/circular-recovery",
            "tank_audit": "/water-network",
            "incident_review": "/incidents",
        }
        result: dict[str, Any] = {
            "task": cleaned_task,
            "note": cleaned_note,
            "status": "checked",
            "agent_configured": agent_boundary.is_configured,
            "safety_interlocks_active": True,
            "recommended_route": recommended_routes.get(cleaned_task, "/ai-operations"),
        }
        if verified_user_id is not None and verified_site_id is not None:
            try:
                snapshot = _read_live_site_snapshot(
                    db_context=db_context,
                    user_id=verified_user_id,
                    site_id=verified_site_id,
                    focus=cleaned_task,
                )
                result["site_name"] = snapshot.get("site_name")
                result["site_mode"] = snapshot.get("site_mode")
                result["open_incidents_count"] = snapshot.get("open_incidents_count")
                result["latest_recovery_status"] = snapshot.get("latest_recovery_status")
                if "latest_agent_run_status" in snapshot:
                    result["latest_agent_run_status"] = snapshot["latest_agent_run_status"]
            except Exception as exc:
                result["live_lookup_note"] = f"Skipped live site lookup ({type(exc).__name__})."

        tool_calls.append(
            VoiceToolCallRecord(
                name="run_aqualoop_task",
                args={"task": cleaned_task, "note": cleaned_note},
                result=result,
            )
        )
        return result

    tool_registry: dict[str, Callable[..., dict[str, Any]]] = {
        "trigger_ui_action": trigger_ui_action,
        "trigger_ui_navigation": trigger_ui_navigation,
        "check_aqualoop_status": check_aqualoop_status,
        "run_aqualoop_task": run_aqualoop_task,
    }

    prompt_context = (
        f"Current frontend route: {current_route or '/'}. "
        f"Preferred language: {language or 'en'}. "
        "Listen to the attached user audio and call the appropriate AquaLoop tool(s) if requested, "
        "then reply concisely for voice playback."
    )

    model_candidates = _resolve_voice_model_candidates(settings)
    used_model = model_candidates[0]
    secret_values = settings.secret_values()

    def _safe_exc_message(exc: Exception) -> str:
        return sanitize_log_line(
            redact_sensitive_text(str(exc), secret_values),
            max_length=600,
        )

    def _invoke_gemini() -> Any:
        nonlocal used_model, ui_action, nav_route
        factory = client_factory or build_voice_genai_client
        client = factory(settings)
        clean_mime_type = mime_type.split(";")[0].strip() or "audio/webm"
        audio_part = types.Part.from_bytes(data=audio_bytes, mime_type=clean_mime_type)
        config = types.GenerateContentConfig(
            system_instruction=VOICE_SYSTEM_INSTRUCTION,
            tools=[
                trigger_ui_action,
                trigger_ui_navigation,
                check_aqualoop_status,
                run_aqualoop_task,
            ],
            temperature=0.2,
        )
        for idx, candidate_model in enumerate(model_candidates):
            used_model = candidate_model
            try:
                return client.models.generate_content(
                    model=candidate_model,
                    contents=[audio_part, prompt_context],
                    config=config,
                )
            except Exception as exc:
                has_next = idx + 1 < len(model_candidates)
                if has_next and _should_fallback_voice_model(exc):
                    next_model = model_candidates[idx + 1]
                    sys_logger.warning(
                        "[BACKEND] [WARNING] Voice model %s failed (%s: %s); falling back to %s",
                        candidate_model,
                        type(exc).__name__,
                        _safe_exc_message(exc),
                        next_model,
                    )
                    tool_calls.clear()
                    ui_action = None
                    nav_route = None
                    continue
                raise

    try:
        response = await anyio.to_thread.run_sync(_invoke_gemini)
    except ConfigurationError:
        latency_ms = int(round((time.perf_counter() - started) * 1000))
        sys_logger.error(
            "[BACKEND] [ERROR] Voice assistant not configured (latency_ms=%d)",
            latency_ms,
        )
        raise
    except Exception as exc:
        latency_ms = int(round((time.perf_counter() - started) * 1000))
        sys_logger.error(
            "[BACKEND] [ERROR] Voice assistant Vertex AI call failed (model=%s, error_type=%s, message=%s, latency_ms=%d)",
            used_model,
            type(exc).__name__,
            _safe_exc_message(exc),
            latency_ms,
        )
        raise ServiceUnavailableError(
            "Voice assistant could not reach Gemini Vertex AI. Please try again shortly.",
            service="voice_assistant",
            extra_details={"error_type": type(exc).__name__},
        ) from exc

    # Fallback execution when a response contains unexecuted function_calls (e.g. AFC disabled or mocks).
    raw_function_calls = getattr(response, "function_calls", None) or []
    if not tool_calls and raw_function_calls:
        for fc in raw_function_calls:
            fc_name = getattr(fc, "name", None)
            fc_args = dict(getattr(fc, "args", None) or {})
            handler = tool_registry.get(str(fc_name))
            if handler is not None:
                try:
                    handler(**fc_args)
                except TypeError:
                    sys_logger.warning(
                        "[BACKEND] [WARNING] Ignored malformed function call args for %s",
                        sanitize_log_line(str(fc_name), max_length=60),
                    )

    reply_text = (getattr(response, "text", None) or "").strip()
    if not reply_text:
        if ui_action in _UI_ACTION_DEFAULT_REPLIES:
            reply_text = _UI_ACTION_DEFAULT_REPLIES[ui_action]
        elif ui_action == "NAVIGATE" and nav_route:
            label = CANONICAL_ROUTES.get(nav_route, nav_route)
            reply_text = f"Opening {label}."
        elif tool_calls:
            last = tool_calls[-1]
            reply_text = (
                f"Completed {last.name.replace('_', ' ')}: "
                f"{json.dumps(last.result, ensure_ascii=False)[:180]}"
            )
        else:
            reply_text = "I heard your voice message, but no specific AquaLoop action was matched."

    latency_ms = int(round((time.perf_counter() - started) * 1000))
    sys_logger.info(
        "[BACKEND] [INFO] Voice assistant completed (model=%s, tool_calls=%d, ui_action=%s, route=%s, latency_ms=%d)",
        used_model,
        len(tool_calls),
        ui_action or "NONE",
        nav_route or "NONE",
        latency_ms,
    )

    return VoiceAssistantResult(
        reply=reply_text,
        ui_action=ui_action,
        route=nav_route,
        tool_calls=tool_calls,
        latency_ms=latency_ms,
    )
