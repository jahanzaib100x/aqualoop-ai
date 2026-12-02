"""Fail-closed Google ADK integration boundary for AquaLoop AI.

Preserves docs/AGENT_POLICY.md execution bounds and supports Gemini Developer API
initially (GOOGLE_GENAI_USE_VERTEXAI=false) with later Vertex AI cutover via env vars.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.config import AgentRuntimeConfig, Settings


@dataclass(frozen=True)
class AgentPolicyLimits:
    """Contract-defined execution guardrails from docs/AGENT_POLICY.md §2.2."""

    max_attempted_tool_calls: int = 8
    max_llm_calls: int = 10
    run_timeout_seconds: float = 60.0


class AgentBoundary:
    """Minimal, fail-closed Google ADK integration boundary for Gate 2 agent wiring."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._limits = AgentPolicyLimits()

    @property
    def limits(self) -> AgentPolicyLimits:
        return self._limits

    @property
    def is_configured(self) -> bool:
        return self._settings.is_agent_configured()

    def require_runtime_config(self) -> AgentRuntimeConfig:
        """Validate required Gemini / Vertex AI settings or fail closed (503)."""
        return self._settings.require_agent_config()
