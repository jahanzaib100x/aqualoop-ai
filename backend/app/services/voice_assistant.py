"""Gemini Voice-to-Action service for AquaLoop AI (Gemini Developer API & Vertex AI).

Processes recorded audio via `google-genai` (`gemini-3.1-flash-lite`, with automatic
Gemini Developer API fallbacks to `gemini-3.1-flash-lite-preview` and `gemini-2.5-flash`)
with real AquaLoop Python tools bound via Gemini Function Calling, and logs structured
execution traces to the dedicated `system_execution` logger (`system_execution.log`)
without ever exposing credentials or API keys.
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
    ProcurementRepository,
    RecoveryRunRepository,
    SiteRepository,
    TankRepository,
    TelemetryRepository,
)
from app.errors import (
    ConfigurationError,
    ConflictError,
    DomainValidationError,
    ForbiddenError,
    NotFoundError,
    ServiceUnavailableError,
)
from app.logging_config import (
    get_system_execution_logger,
    redact_sensitive_text,
    sanitize_log_line,
)

VOICE_MODEL_NAME = "gemini-3.1-flash-lite"
DEVELOPER_API_VOICE_FALLBACK_MODELS: tuple[str, ...] = (
    "gemini-3.1-flash-lite-preview",
    "gemini-2.5-flash",
)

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
    "SET_IMPACT_SCALE": "/impact-meter",
    "FILTER_SUPPLY_STATUS": "/supply",
    "APPROVE_PROCUREMENT_REQUEST": "/supply",
    "SWITCH_SITE_MODE": None,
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
    "VERIFY_SUPPLY": "RUN_AI_CHECK",
    "VERIFY_RECOVERY": "RUN_AI_CHECK",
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
    "SET_IMPACT_SCALE": "SET_IMPACT_SCALE",
    "IMPACT_SCALE": "SET_IMPACT_SCALE",
    "SET_IMPACT_HORIZON": "SET_IMPACT_SCALE",
    "SET_HORIZON": "SET_IMPACT_SCALE",
    "SET_SCALE": "SET_IMPACT_SCALE",
    "IMPACT_HORIZON": "SET_IMPACT_SCALE",
    "FILTER_SUPPLY_STATUS": "FILTER_SUPPLY_STATUS",
    "SUPPLY_FILTER": "FILTER_SUPPLY_STATUS",
    "FILTER_PROCUREMENTS": "FILTER_SUPPLY_STATUS",
    "FILTER_TANKERS": "FILTER_SUPPLY_STATUS",
    "APPROVE_PROCUREMENT_REQUEST": "APPROVE_PROCUREMENT_REQUEST",
    "APPROVE_PROCUREMENT": "APPROVE_PROCUREMENT_REQUEST",
    "APPROVE_TANKER": "APPROVE_PROCUREMENT_REQUEST",
    "APPROVE_TANKER_REQUEST": "APPROVE_PROCUREMENT_REQUEST",
    "APPROVE_REQUEST": "APPROVE_PROCUREMENT_REQUEST",
    "SWITCH_SITE_MODE": "SWITCH_SITE_MODE",
    "SWITCH_SITE": "SWITCH_SITE_MODE",
    "SELECT_SITE": "SWITCH_SITE_MODE",
    "SET_SITE_MODE": "SWITCH_SITE_MODE",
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

CANONICAL_AI_CHECK_TRIGGERS: dict[str, str] = {
    "manual_review": "Manual Review",
    "low_reserve": "Low Water Reserve",
    "supply_delay": "Supply Delay",
    "leak": "Leak Detected",
    "recovery_opportunity": "Recovery Opportunity",
    "verify_recovery": "Verify Water Recovery",
    "scheduled_check": "Scheduled Check",
}

_AI_CHECK_TRIGGER_ALIASES: dict[str, str] = {
    "manual_review": "manual_review",
    "manual": "manual_review",
    "general": "manual_review",
    "default": "manual_review",
    "review": "manual_review",
    "low_reserve": "low_reserve",
    "low_water_reserve": "low_reserve",
    "low_water": "low_reserve",
    "reserve": "low_reserve",
    "shortage": "low_reserve",
    "supply_delay": "supply_delay",
    "verify_supply": "supply_delay",
    "supply_check": "supply_delay",
    "supply": "supply_delay",
    "tanker": "supply_delay",
    "tanker_supply": "supply_delay",
    "delivery_delay": "supply_delay",
    "leak": "leak",
    "leak_detected": "leak",
    "leak_check": "leak",
    "check_leak": "leak",
    "recovery_opportunity": "recovery_opportunity",
    "recovery_check": "recovery_opportunity",
    "greywater_recovery": "recovery_opportunity",
    "greywater": "recovery_opportunity",
    "verify_recovery": "verify_recovery",
    "verify_water_recovery": "verify_recovery",
    "recovery_verification": "verify_recovery",
    "verify": "verify_recovery",
    "scheduled_check": "scheduled_check",
    "scheduled": "scheduled_check",
    "routine": "scheduled_check",
    "routine_check": "scheduled_check",
}

CANONICAL_IMPACT_SCALES: dict[str, str] = {
    "1d": "1 Day",
    "1m": "1 Month",
    "1y": "1 Year",
    "10h_1y": "10 Sites / 1 Year",
}

_IMPACT_SCALE_ALIASES: dict[str, str] = {
    "1d": "1d",
    "1_day": "1d",
    "day": "1d",
    "daily": "1d",
    "24h": "1d",
    "24_hours": "1d",
    "today": "1d",
    "1m": "1m",
    "1_month": "1m",
    "month": "1m",
    "monthly": "1m",
    "30d": "1m",
    "30_days": "1m",
    "1y": "1y",
    "1_year": "1y",
    "year": "1y",
    "yearly": "1y",
    "annual": "1y",
    "365d": "1y",
    "365_days": "1y",
    "10h_1y": "10h_1y",
    "10_sites": "10h_1y",
    "10_sites_1_year": "10h_1y",
    "10_sites_1y": "10h_1y",
    "10_homes": "10h_1y",
    "district": "10h_1y",
    "portfolio": "10h_1y",
    "max": "10h_1y",
    "maximum": "10h_1y",
}

CANONICAL_SUPPLY_STATUSES: dict[str, str] = {
    "all": "All",
    "draft": "Pending Approval",
    "approved": "Approved",
    "rejected": "Rejected",
    "superseded": "Replaced",
}

_SUPPLY_STATUS_ALIASES: dict[str, str] = {
    "all": "all",
    "draft": "draft",
    "pending": "draft",
    "pending_approval": "draft",
    "awaiting_approval": "draft",
    "approved": "approved",
    "rejected": "rejected",
    "superseded": "superseded",
    "replaced": "superseded",
}

CANONICAL_NGO_PARTNERS: dict[str, str] = {
    "alkhidmat": "Alkhidmat Foundation",
    "paani": "Paani Project",
}

_UI_ACTION_DEFAULT_REPLIES: dict[str, str] = {
    "RUN_AI_CHECK": "Opening AI Operations and running an AI check now.",
    "RUN_INTERACTIVE_DEMO": "Opening How It Works and starting the interactive demo.",
    "RUN_IMPACT_TOUR": "Opening the Impact Meter and starting the guided tour.",
    "SET_IMPACT_SCALE": "Opening the Impact Meter and updating the time horizon now.",
    "FILTER_SUPPLY_STATUS": "Opening Supply and Tankers and applying that status filter now.",
    "APPROVE_PROCUREMENT_REQUEST": "Approved the pending tanker procurement request and refreshed Supply and Tankers.",
    "SWITCH_SITE_MODE": "Switching the active site environment now.",
    "REFRESH_DATA": "Refreshing the live data on this screen now.",
    "OPEN_WASA_REPORT": "Opening the Impact Meter and displaying your WASA Water Conservation Compliance Report.",
    "OPEN_CIVIC_PLEDGE": "Opening the Impact Meter and scrolling to the Tanker-Savings Civic Pledge and Pakistani NGO partners.",
}

VOICE_SYSTEM_INSTRUCTION = """You are the AquaLoop AI Voice Assistant for smart circular water management.

Listen carefully to the user's spoken audio request and respond naturally and articulately for text-to-speech:
- For quick UI actions or screen navigation: 1–2 clear spoken sentences.
- For informational questions about AquaLoop, water impact, or its Google Cloud and Gemini architecture: give a helpful, warm, articulate 2–4 sentence spoken answer directly (do not force an unwanted screen navigation unless the user asks to open a page).

You have 5 tools:
1. `approve_procurement_request(note?, request_id?)` — ALWAYS use this tool when the user asks to **approve** a pending/draft tanker or procurement request (for example: "Approve the pending tanker request with note ASAP", "Approve the procurement request and add note urgent delivery").
   - Pass the user's requested manager decision note in `note` (e.g. `"ASAP"`) and optional `request_id` if specified; if no `request_id` is given, it automatically approves the active pending (`draft`) request for the signed-in site.
   - This tool performs the real manager-authorized backend approval in PostgreSQL (recording manager approval intent with the note) and refreshes Supply & Tankers.
   - NEVER use `FILTER_SUPPLY_STATUS` as a substitute for approving a request! If `approve_procurement_request` returns `approved: false` (e.g., no pending request, unauthenticated, or Household User read-only RBAC), report the exact reason honestly to the user.
2. `trigger_ui_action(action, route?, mode?, option?, horizon?)` — ALWAYS use this tool when the user asks to perform an in-page UI action or change a dropdown/selector:
   - `"RUN_AI_CHECK"` (default route: `/ai-operations`) — when the user asks to run an AI check, verify supply, check leaks, verify recovery, or check low reserves.
     ALWAYS pass the matching `mode` / `option` from the AI Operations dropdown instead of defaulting blindly to `manual_review`:
       * `"manual_review"` — Manual Review (general check)
       * `"low_reserve"` — Low Water Reserve check / water shortage check
       * `"supply_delay"` — Supply Delay / Verify Supply / tanker supply check
       * `"leak"` — Leak Detected / leak check
       * `"recovery_opportunity"` — Recovery Opportunity / greywater recovery check
       * `"verify_recovery"` — Verify Water Recovery check
       * `"scheduled_check"` — Scheduled Check / routine check
   - `"SET_IMPACT_SCALE"` (default route: `/impact-meter` or `/home/impact-meter`) — when the user asks to set the Impact Meter time horizon or scale selector.
     Pass `horizon` / `option` as one of:
       * `"1d"` — 1 Day (24 hours / daily)
       * `"1m"` — 1 Month (30 days / monthly)
       * `"1y"` — 1 Year (365 days / annual)
       * `"10h_1y"` — 10 Sites / 1 Year (district / portfolio scale)
   - `"FILTER_SUPPLY_STATUS"` (default route: `/supply`) — strictly for **viewing / filtering** Supply & Tankers status tabs (NOT for approving requests).
     Pass `option` as one of: `"all"`, `"draft"` (Pending Approval), `"approved"`, `"rejected"`, or `"superseded"` (Replaced).
   - `"SWITCH_SITE_MODE"` (route: null — stays on current screen) — when the user asks to switch the global site dropdown between `"real"` (Live Physical Prototype / hardware) and `"simulation"` (Lab-Tested Simulation / Digital Twin). Pass `mode` as `"real"` or `"simulation"`.
   - `"RUN_INTERACTIVE_DEMO"` (default route: `/how-it-works`) — when the user asks to "run interactive demo", "start demo", or "play the circular demo".
   - `"RUN_IMPACT_TOUR"` (default route: `/impact-meter`) — when the user asks to "run impact meter tour", "start impact tour", or "play the impact tour".
   - `"OPEN_WASA_REPORT"` (default route: `/impact-meter` or `/home/impact-meter`) — when the user asks to "open WASA report", "show WASA compliance report", "preview compliance summary", or "check WASA aquifer relief".
   - `"OPEN_CIVIC_PLEDGE"` (default route: `/impact-meter` or `/home/impact-meter`) — when the user asks to "open civic pledge", "show NGO pledge", "pledge tanker savings", "donate to Alkhidmat", or "open Paani Project pledge". If they name a partner, pass `option="alkhidmat"` or `option="paani"` so the NGO partner dropdown updates automatically.
   - `"REFRESH_DATA"` (route: null — refreshes the currently active screen) — when the user asks to "refresh", "reload", or "update data".
   IMPORTANT: When the user requests any of these actions or dropdown selections, call `trigger_ui_action` directly with the exact matching `mode`/`option`/`horizon`.
3. `trigger_ui_navigation(route)` — Use ONLY for pure screen navigation when no in-page action is requested.
   Valid desktop routes: `/`, `/water-network`, `/supply`, `/ai-operations`, `/incidents`, `/circular-recovery`, `/reports`, `/impact-meter`, `/how-it-works`, `/settings`.
   Valid mobile routes (when the user is on `/home`): `/home`, `/home/water`, `/home/updates`, `/home/impact-meter`, `/home/how-it-works`, `/home/profile`.
4. `check_aqualoop_status(focus)` — Use when the user specifically asks a question about live tank levels, water status, recovery status, open incidents, or overall system health. `focus` can be `"overview"`, `"tanks"`, `"recovery"`, `"incidents"`, or `"system"`.
5. `run_aqualoop_task(task, note)` — Use for secondary backend audit logging (`"recovery_check"`, `"tank_audit"`, `"incident_review"`) when no direct UI button action applies.

AquaLoop Knowledge Base (use for warm, informative 2–4 sentence spoken answers when asked):
- **How AquaLoop Works & Why Impact Matters**: AquaLoop AI is a smart circular water management platform that closes the loop on building water usage through decentralized greywater recovery—capturing, filtering, and reusing non-potable water for flushing, cooling, and landscaping while keeping drinking water strictly isolated. Live ultrasonic tank and leak telemetry streams from ESP32 controllers with independent local hardware safety interlocks that guarantee instant fail-safe shutoff. An autonomous Google ADK AI agent powered by Gemini 3.1 Flash-Lite and Vertex AI runs demand forecasting, anomaly and leak triage, supply delay monitoring, and manager-approved tanker contingency planning. Every recovered liter relieves urban aquifers and overloaded WASA sewerage lines one-to-one in water-stressed Pakistani cities like Islamabad, Rawalpindi, Lahore, and Karachi, while the Tanker-Savings Civic Pledge lets facilities redirect a share of avoided private diesel tanker costs to clean-water NGOs like Alkhidmat Foundation and the Paani Project.
- **Cloud & AI Architecture**: AquaLoop AI runs on **Google Cloud Run** (FastAPI backend API) and **Google AI Studio** (web operations console), orchestrating its autonomous **Google ADK** agent with **Gemini 3.1 Flash-Lite**, **Vertex AI**, and **Supabase PostgreSQL** backed by strict row-level security and deterministic water-planning guardrails.

Rules:
- Never fabricate sensor liters, telemetry readings, or claim a physical pump was started autonomously.
- For UI actions and dropdown selections ("Run verify supply check", "Set impact meter to 1 year", "Filter approved tankers", "Open WASA Report", "Open Civic Pledge", "Refresh"), ALWAYS invoke `trigger_ui_action` with the exact option so the UI updates its selector state first and executes the real handler.
- Keep spoken replies clear, natural, and strictly grounded in tool results and the knowledge above.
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

    On the Gemini Developer API (`GOOGLE_GENAI_USE_VERTEXAI=false`), automatically
    includes `gemini-3.1-flash-lite-preview` and `gemini-2.5-flash` fallbacks so
    404/400 model alias mismatches recover seamlessly, followed by any distinct
    non-placeholder `settings.gemini_model`.

    On Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI=true`), appends `settings.gemini_model`
    only when explicitly configured to a distinct non-placeholder model name.
    """
    candidates: list[str] = [VOICE_MODEL_NAME]
    if not settings.google_genai_use_vertexai:
        for fallback_model in DEVELOPER_API_VOICE_FALLBACK_MODELS:
            if fallback_model not in candidates:
                candidates.append(fallback_model)
    configured_fallback = (settings.gemini_model or "").strip()
    if (
        _is_configured_value(configured_fallback)
        and configured_fallback not in candidates
    ):
        candidates.append(configured_fallback)
    return candidates


def _should_fallback_voice_model(exc: Exception) -> bool:
    """Return True if an upstream Gemini/Vertex AI error is a 400/404 model/request mismatch."""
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


def _normalize_option_token(raw_value: str | None) -> str:
    if not raw_value:
        return ""
    cleaned = raw_value.strip().lower().replace("/", "_").replace("-", "_").replace(" ", "_")
    while "__" in cleaned:
        cleaned = cleaned.replace("__", "_")
    return cleaned.strip("_")


def resolve_ai_check_trigger(raw_trigger: str | None) -> str:
    """Normalize a spoken/model check mode to one of the 7 canonical AI Operations triggers."""
    token = _normalize_option_token(raw_trigger)
    if not token:
        return "manual_review"
    if token in _AI_CHECK_TRIGGER_ALIASES:
        return _AI_CHECK_TRIGGER_ALIASES[token]
    if "verify" in token and "recovery" in token:
        return "verify_recovery"
    if "supply" in token or "tanker" in token or "delay" in token:
        return "supply_delay"
    if "low" in token or "reserve" in token or "shortage" in token:
        return "low_reserve"
    if "leak" in token:
        return "leak"
    if "recovery" in token or "grey" in token:
        return "recovery_opportunity"
    if "schedule" in token or "routine" in token:
        return "scheduled_check"
    return "manual_review"


def resolve_impact_scale(raw_scale: str | None) -> str | None:
    """Normalize a spoken/model horizon to one of the 4 Impact Meter scale presets."""
    token = _normalize_option_token(raw_scale)
    if not token:
        return None
    if token in _IMPACT_SCALE_ALIASES:
        return _IMPACT_SCALE_ALIASES[token]
    if "10" in token or "district" in token or "portfolio" in token or "sites" in token:
        return "10h_1y"
    if "year" in token or "annual" in token or "365" in token or token == "1y":
        return "1y"
    if "month" in token or "30" in token or token == "1m":
        return "1m"
    if "day" in token or "24" in token or "today" in token or token == "1d":
        return "1d"
    return None


def resolve_supply_status_filter(raw_status: str | None) -> str | None:
    """Normalize a spoken/model Supply & Tankers filter tab key."""
    token = _normalize_option_token(raw_status)
    if not token:
        return None
    if token in _SUPPLY_STATUS_ALIASES:
        return _SUPPLY_STATUS_ALIASES[token]
    if "pending" in token or "draft" in token:
        return "draft"
    if "approv" in token:
        return "approved"
    if "reject" in token:
        return "rejected"
    if "replac" in token or "supersed" in token:
        return "superseded"
    if "all" in token:
        return "all"
    return None


def resolve_ngo_partner(raw_partner: str | None) -> str | None:
    """Normalize a spoken/model NGO partner selection for the Civic Pledge dropdown."""
    token = _normalize_option_token(raw_partner)
    if not token:
        return None
    if "paani" in token or "thar" in token or "rural" in token:
        return "paani"
    if "alkhidmat" in token or "khidmat" in token:
        return "alkhidmat"
    return None


def resolve_site_mode_option(raw_mode: str | None) -> str | None:
    """Normalize a spoken/model global site switcher choice (`real` vs `simulation`)."""
    token = _normalize_option_token(raw_mode)
    if not token:
        return None
    if any(k in token for k in ("real", "physical", "hardware", "esp32", "prototype", "bench")):
        return "real"
    if any(k in token for k in ("sim", "twin", "virtual", "lab")):
        return "simulation"
    return None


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
    if "TOUR" in normalized:
        return "RUN_IMPACT_TOUR"
    if "SCALE" in normalized or "HORIZON" in normalized or "IMPACT" in normalized:
        return "SET_IMPACT_SCALE"
    if "APPROVE" in normalized and ("PROCUREMENT" in normalized or "TANKER" in normalized or "REQUEST" in normalized):
        return "APPROVE_PROCUREMENT_REQUEST"
    if "SUPPLY" in normalized and ("FILTER" in normalized or "STATUS" in normalized or "TANKER" in normalized):
        return "FILTER_SUPPLY_STATUS"
    if "SITE" in normalized and ("SWITCH" in normalized or "MODE" in normalized or "SELECT" in normalized):
        return "SWITCH_SITE_MODE"
    if "AI" in normalized or "AGENT" in normalized or "CHECK" in normalized:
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
    ui_action_params: dict[str, Any] = field(default_factory=dict)
    route: str | None = None
    tool_calls: list[VoiceToolCallRecord] = field(default_factory=list)
    latency_ms: int = 0


def build_voice_genai_client(settings: Settings) -> genai.Client:
    """Construct a `google-genai` client using configured API key and provider mode.

    - When `GOOGLE_GENAI_USE_VERTEXAI=false` (default, or `GEMINI_USE_VERTEXAI=false`)
      and `GOOGLE_API_KEY` / `GEMINI_API_KEY` is configured: constructs a Gemini
      Developer API client (`vertexai=False, api_key=...`) without requiring GCP
      `project` or `location`.
    - When `GOOGLE_GENAI_USE_VERTEXAI=true` and `GOOGLE_API_KEY` is configured:
      constructs a Vertex AI Express client (`vertexai=True, api_key=...`).
    - Falls back to optional `VERTEX_API_KEY` if `GOOGLE_API_KEY` is unset, or GCP ADC
      when `GOOGLE_GENAI_USE_VERTEXAI=true` with `GOOGLE_CLOUD_PROJECT` +
      `GOOGLE_CLOUD_LOCATION`.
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
    ui_action_params: dict[str, Any] = {}
    nav_route: str | None = None
    tool_calls: list[VoiceToolCallRecord] = []

    def approve_procurement_request(
        note: str | None = None,
        request_id: str | None = None,
    ) -> dict[str, Any]:
        """Approve a pending (`draft`) tanker procurement request in PostgreSQL with an optional manager note (e.g. 'ASAP').

        Enforces Operations Manager RBAC and site-scoped FORCE RLS. Never places an external order or payment.
        """
        nonlocal ui_action, ui_action_params, nav_route
        cleaned_note = (
            sanitize_log_line(note.strip(), max_length=500)
            if isinstance(note, str) and note.strip()
            else None
        )
        cleaned_request_id = (
            request_id.strip()
            if isinstance(request_id, str) and request_id.strip()
            else None
        )
        sys_logger.info(
            "[BACKEND] [TOOL] approve_procurement_request(request_id=%s, has_note=%s)",
            sanitize_log_line(cleaned_request_id or "active_draft", max_length=60),
            bool(cleaned_note),
        )

        result: dict[str, Any]
        if verified_user_id is None or verified_site_id is None:
            result = {
                "approved": False,
                "error": "authentication_required",
                "message": (
                    "Please sign in as an Operations Manager and select a live site "
                    "before approving a tanker procurement request."
                ),
            }
        else:
            try:
                with db_context.manager_site(
                    user_id=verified_user_id,
                    site_id=verified_site_id,
                    read_only=False,
                ) as ctx:
                    target_id: UUID | None = None
                    if cleaned_request_id:
                        try:
                            target_id = UUID(cleaned_request_id)
                        except ValueError:
                            drafts = ProcurementRepository.list_procurements(
                                ctx, status="draft", limit=10, offset=0
                            )
                            matched = next(
                                (
                                    d
                                    for d in drafts
                                    if str(d.id).lower().startswith(cleaned_request_id.lower())
                                    or (
                                        d.supplier_name
                                        and cleaned_request_id.lower() in d.supplier_name.lower()
                                    )
                                ),
                                None,
                            )
                            if matched is not None:
                                target_id = matched.id
                            else:
                                raise NotFoundError(
                                    "No pending tanker procurement request matched that identifier."
                                )
                    else:
                        active_draft = ProcurementRepository.get_active_draft(
                            ctx, for_update=True
                        )
                        if active_draft is None:
                            drafts = ProcurementRepository.list_procurements(
                                ctx, status="draft", limit=1, offset=0
                            )
                            active_draft = drafts[0] if drafts else None
                        if active_draft is None:
                            result = {
                                "approved": False,
                                "error": "no_pending_request",
                                "message": (
                                    "There are currently no pending tanker procurement requests "
                                    "awaiting approval for this site."
                                ),
                            }
                            tool_calls.append(
                                VoiceToolCallRecord(
                                    name="approve_procurement_request",
                                    args={
                                        "request_id": cleaned_request_id,
                                        "note": cleaned_note,
                                    },
                                    result=result,
                                )
                            )
                            return result
                        target_id = active_draft.id

                    updated = ProcurementRepository.decide_procurement(
                        ctx,
                        procurement_id=target_id,
                        decision="approve",
                        decision_note=cleaned_note,
                    )

                resolved_supply_route = resolve_frontend_route(
                    "/supply", current_route=current_route
                )
                ui_action = "APPROVE_PROCUREMENT_REQUEST"
                nav_route = resolved_supply_route
                ui_action_params = {
                    "procurement_id": str(updated.id),
                    "status": "approved",
                    "option": "approved",
                    **({"note": updated.decision_note} if updated.decision_note else {}),
                }
                result = {
                    "approved": True,
                    "procurement_id": str(updated.id),
                    "supplier_name": updated.supplier_name,
                    "liters": float(updated.liters),
                    "estimated_cost_pkr": float(updated.estimated_cost_pkr),
                    "status": updated.status,
                    "decision_note": updated.decision_note,
                    "ui_action": "APPROVE_PROCUREMENT_REQUEST",
                    "route": resolved_supply_route,
                    "message": (
                        f"Approved the pending {updated.supplier_name or 'tanker'} request "
                        f"for {int(round(float(updated.liters))):,} liters"
                        + (
                            f" with note '{updated.decision_note}'."
                            if updated.decision_note
                            else "."
                        )
                    ),
                }
                sys_logger.info(
                    "[BACKEND] [TOOL] approve_procurement_request succeeded (procurement_id=%s, status=%s)",
                    str(updated.id),
                    updated.status,
                )
            except ForbiddenError:
                result = {
                    "approved": False,
                    "error": "forbidden",
                    "message": (
                        "Only an Operations Manager can approve tanker procurement requests. "
                        "Household User accounts are read-only."
                    ),
                }
            except NotFoundError as exc:
                result = {
                    "approved": False,
                    "error": "not_found",
                    "message": str(exc) or "That pending tanker procurement request was not found.",
                }
            except ConflictError as exc:
                result = {
                    "approved": False,
                    "error": "already_decided",
                    "message": str(exc)
                    or "That tanker procurement request has already been decided or replaced.",
                }
            except DomainValidationError as exc:
                result = {
                    "approved": False,
                    "error": "validation_error",
                    "message": str(exc),
                }
            except Exception as exc:
                result = {
                    "approved": False,
                    "error": "backend_error",
                    "message": f"Could not approve the procurement request ({type(exc).__name__}).",
                }

        tool_calls.append(
            VoiceToolCallRecord(
                name="approve_procurement_request",
                args={"request_id": cleaned_request_id, "note": cleaned_note},
                result=result,
            )
        )
        return result

    def trigger_ui_action(
        action: str,
        route: str | None = None,
        mode: str | None = None,
        option: str | None = None,
        horizon: str | None = None,
    ) -> dict[str, Any]:
        """Trigger an in-page AquaLoop frontend action and optionally select a dropdown/selector option.

        Supported actions:
        - RUN_AI_CHECK (mode/option: manual_review, low_reserve, supply_delay, leak, recovery_opportunity, verify_recovery, scheduled_check)
        - SET_IMPACT_SCALE (horizon/option: 1d, 1m, 1y, 10h_1y)
        - FILTER_SUPPLY_STATUS (option: all, draft, approved, rejected, superseded)
        - SWITCH_SITE_MODE (mode/option: real, simulation)
        - OPEN_CIVIC_PLEDGE (option: alkhidmat, paani)
        - OPEN_WASA_REPORT, RUN_INTERACTIVE_DEMO, RUN_IMPACT_TOUR, REFRESH_DATA
        """
        nonlocal ui_action, ui_action_params, nav_route
        canonical_action = resolve_ui_action(action)
        if canonical_action == "APPROVE_PROCUREMENT_REQUEST":
            return approve_procurement_request(note=option or mode or horizon)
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

        raw_selector = option or mode or horizon
        resolved_params: dict[str, Any] = {}
        if canonical_action == "RUN_AI_CHECK":
            trigger_val = resolve_ai_check_trigger(raw_selector or action)
            resolved_params = {"trigger": trigger_val, "option": trigger_val}
        elif canonical_action == "SET_IMPACT_SCALE":
            scale_val = resolve_impact_scale(raw_selector) or "1m"
            resolved_params = {"scale": scale_val, "horizon": scale_val, "option": scale_val}
        elif canonical_action == "FILTER_SUPPLY_STATUS":
            status_val = resolve_supply_status_filter(raw_selector) or "all"
            resolved_params = {"status": status_val, "option": status_val}
        elif canonical_action == "OPEN_CIVIC_PLEDGE":
            partner_val = resolve_ngo_partner(raw_selector or action)
            if partner_val:
                resolved_params = {"partner": partner_val, "option": partner_val}
        elif canonical_action == "SWITCH_SITE_MODE":
            site_mode_val = resolve_site_mode_option(raw_selector)
            if site_mode_val:
                resolved_params = {"mode": site_mode_val, "option": site_mode_val}

        ui_action = canonical_action
        ui_action_params = resolved_params
        nav_route = resolved_route
        result: dict[str, Any] = {
            "ui_action": canonical_action,
            "route": resolved_route,
        }
        if resolved_params:
            result["params"] = resolved_params
        sys_logger.info(
            "[BACKEND] [TOOL] trigger_ui_action(action=%s, route=%s, option=%s) -> action=%s route=%s params=%s",
            sanitize_log_line(str(action), max_length=80),
            sanitize_log_line(str(route or "default"), max_length=80),
            sanitize_log_line(str(raw_selector or "default"), max_length=60),
            canonical_action,
            resolved_route or "CURRENT",
            sanitize_log_line(json.dumps(resolved_params, ensure_ascii=False), max_length=120),
        )
        tool_args: dict[str, Any] = {"action": canonical_action, "route": resolved_route}
        if resolved_params:
            tool_args.update(resolved_params)
        tool_calls.append(
            VoiceToolCallRecord(
                name="trigger_ui_action",
                args=tool_args,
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
        "approve_procurement_request": approve_procurement_request,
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
        nonlocal used_model, ui_action, ui_action_params, nav_route
        factory = client_factory or build_voice_genai_client
        client = factory(settings)
        clean_mime_type = mime_type.split(";")[0].strip() or "audio/webm"
        audio_part = types.Part.from_bytes(data=audio_bytes, mime_type=clean_mime_type)
        config = types.GenerateContentConfig(
            system_instruction=VOICE_SYSTEM_INSTRUCTION,
            tools=[
                approve_procurement_request,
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
                    ui_action_params = {}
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
        provider_label = (
            "Vertex AI" if settings.google_genai_use_vertexai else "Gemini Developer API"
        )
        sys_logger.error(
            "[BACKEND] [ERROR] Voice assistant %s call failed (model=%s, error_type=%s, message=%s, latency_ms=%d)",
            provider_label,
            used_model,
            type(exc).__name__,
            _safe_exc_message(exc),
            latency_ms,
        )
        raise ServiceUnavailableError(
            f"Voice assistant could not reach {provider_label}. Please try again shortly.",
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
        if ui_action == "RUN_AI_CHECK" and ui_action_params.get("trigger"):
            trigger_label = CANONICAL_AI_CHECK_TRIGGERS.get(
                str(ui_action_params["trigger"]), "AI"
            )
            reply_text = f"Opening AI Operations and running a {trigger_label} check now."
        elif ui_action == "SET_IMPACT_SCALE" and ui_action_params.get("scale"):
            scale_label = CANONICAL_IMPACT_SCALES.get(
                str(ui_action_params["scale"]), str(ui_action_params["scale"])
            )
            reply_text = f"Opening the Impact Meter and setting the horizon to {scale_label}."
        elif ui_action == "FILTER_SUPPLY_STATUS" and ui_action_params.get("status"):
            status_label = CANONICAL_SUPPLY_STATUSES.get(
                str(ui_action_params["status"]), str(ui_action_params["status"])
            )
            reply_text = f"Opening Supply and Tankers and showing {status_label} requests."
        elif ui_action == "APPROVE_PROCUREMENT_REQUEST":
            approval_record = next(
                (tc for tc in reversed(tool_calls) if tc.name == "approve_procurement_request"),
                None,
            )
            if approval_record and isinstance(approval_record.result.get("message"), str):
                reply_text = str(approval_record.result["message"])
            else:
                note_suffix = (
                    f" with note '{ui_action_params['note']}'"
                    if ui_action_params.get("note")
                    else ""
                )
                reply_text = (
                    f"Approved the pending tanker procurement request{note_suffix} "
                    "and refreshed Supply and Tankers."
                )
        elif ui_action == "OPEN_CIVIC_PLEDGE" and ui_action_params.get("partner"):
            partner_label = CANONICAL_NGO_PARTNERS.get(
                str(ui_action_params["partner"]), str(ui_action_params["partner"])
            )
            reply_text = f"Opening the Civic Pledge and selecting {partner_label}."
        elif ui_action in _UI_ACTION_DEFAULT_REPLIES:
            reply_text = _UI_ACTION_DEFAULT_REPLIES[ui_action]
        elif ui_action == "NAVIGATE" and nav_route:
            label = CANONICAL_ROUTES.get(nav_route, nav_route)
            reply_text = f"Opening {label}."
        elif tool_calls:
            last = tool_calls[-1]
            if isinstance(last.result.get("message"), str) and last.result["message"].strip():
                reply_text = str(last.result["message"]).strip()
            else:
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
        ui_action_params=ui_action_params,
        route=nav_route,
        tool_calls=tool_calls,
        latency_ms=latency_ms,
    )
