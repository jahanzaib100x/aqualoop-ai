"""Voice-to-Action (Gemini Vertex AI) and frontend execution logging routers."""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, File, Form, Header, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field

from app.errors import NO_STORE_HEADERS
from app.logging_config import get_system_execution_logger, sanitize_log_line
from app.services.voice_assistant import process_voice_command

router = APIRouter(tags=["voice"], include_in_schema=False)

MAX_VOICE_AUDIO_BYTES = 10 * 1024 * 1024  # 10 MB


class VoiceToolCallOut(BaseModel):
    name: str
    args: dict[str, Any]
    result: dict[str, Any]


class VoiceAssistantResponse(BaseModel):
    reply: str
    ui_action: str | None = None
    ui_action_params: dict[str, Any] = Field(default_factory=dict)
    route: str | None = None
    tool_calls: list[VoiceToolCallOut] = Field(default_factory=list)
    latency_ms: int


class FrontendLogRequest(BaseModel):
    event: str = Field(..., min_length=1, max_length=120)
    route: str | None = Field(default=None, max_length=160)
    details: str | None = Field(default=None, max_length=400)
    level: Literal["INFO", "WARNING", "ERROR"] = "INFO"


class FrontendLogResponse(BaseModel):
    status: Literal["logged"] = "logged"


async def _handle_voice_assistant(
    request: Request,
    response: Response,
    audio: UploadFile = File(...),
    site_id: str | None = Form(default=None),
    current_route: str | None = Form(default=None),
    language: str | None = Form(default=None),
    authorization: str | None = Header(default=None),
) -> VoiceAssistantResponse:
    for header_name, header_value in NO_STORE_HEADERS.items():
        response.headers[header_name] = header_value

    sys_logger = get_system_execution_logger()
    audio_bytes = await audio.read()
    filename_safe = sanitize_log_line(audio.filename or "audio.webm", max_length=80)
    ctype_safe = sanitize_log_line(audio.content_type or "audio/webm", max_length=80)

    if not audio_bytes:
        sys_logger.warning(
            "[BACKEND] [WARNING] Empty audio payload rejected at /api/voice-assistant (filename=%s, content_type=%s)",
            filename_safe,
            ctype_safe,
        )
        raise HTTPException(
            status_code=400,
            detail="Empty audio payload. Please record a short voice command and try again.",
        )

    if len(audio_bytes) > MAX_VOICE_AUDIO_BYTES:
        sys_logger.warning(
            "[BACKEND] [WARNING] Oversized audio payload rejected at /api/voice-assistant (bytes=%d)",
            len(audio_bytes),
        )
        raise HTTPException(
            status_code=400,
            detail="Audio recording exceeds the 10 MB size limit.",
        )

    outcome = await process_voice_command(
        audio_bytes=audio_bytes,
        content_type=audio.content_type,
        filename=audio.filename,
        settings=request.app.state.settings,
        db_boundary=request.app.state.db,
        db_context=request.app.state.db_context,
        agent_boundary=request.app.state.agent,
        jwt_verifier=request.app.state.jwt_verifier,
        authorization=authorization,
        site_id=site_id,
        current_route=current_route,
        language=language,
    )

    return VoiceAssistantResponse(
        reply=outcome.reply,
        ui_action=outcome.ui_action,
        ui_action_params=outcome.ui_action_params,
        route=outcome.route,
        tool_calls=[
            VoiceToolCallOut(name=tc.name, args=tc.args, result=tc.result)
            for tc in outcome.tool_calls
        ],
        latency_ms=outcome.latency_ms,
    )


@router.post("/api/voice-assistant", response_model=VoiceAssistantResponse)
async def voice_assistant(
    request: Request,
    response: Response,
    audio: UploadFile = File(...),
    site_id: str | None = Form(default=None),
    current_route: str | None = Form(default=None),
    language: str | None = Form(default=None),
    authorization: str | None = Header(default=None),
) -> VoiceAssistantResponse:
    """Process recorded audio via Gemini 3.1 Flash-Lite on Vertex AI with AquaLoop function calling."""
    return await _handle_voice_assistant(
        request=request,
        response=response,
        audio=audio,
        site_id=site_id,
        current_route=current_route,
        language=language,
        authorization=authorization,
    )


@router.post(
    "/api/v1/voice-assistant",
    response_model=VoiceAssistantResponse,
    include_in_schema=False,
)
async def voice_assistant_v1_alias(
    request: Request,
    response: Response,
    audio: UploadFile = File(...),
    site_id: str | None = Form(default=None),
    current_route: str | None = Form(default=None),
    language: str | None = Form(default=None),
    authorization: str | None = Header(default=None),
) -> VoiceAssistantResponse:
    """Alias for `/api/voice-assistant` under `/api/v1`."""
    return await _handle_voice_assistant(
        request=request,
        response=response,
        audio=audio,
        site_id=site_id,
        current_route=current_route,
        language=language,
        authorization=authorization,
    )


def _record_frontend_log(body: FrontendLogRequest, response: Response) -> FrontendLogResponse:
    for header_name, header_value in NO_STORE_HEADERS.items():
        response.headers[header_name] = header_value

    sys_logger = get_system_execution_logger()
    level_num = getattr(logging, body.level, logging.INFO)
    event_safe = sanitize_log_line(body.event, max_length=120)
    route_safe = sanitize_log_line(body.route or "-", max_length=160)
    details_safe = sanitize_log_line(body.details or "-", max_length=400)

    sys_logger.log(
        level_num,
        "[FRONTEND] event=%s route=%s details=%s",
        event_safe,
        route_safe,
        details_safe,
    )
    return FrontendLogResponse(status="logged")


@router.post("/api/v1/logs/frontend", response_model=FrontendLogResponse)
async def log_frontend_event_v1(
    body: FrontendLogRequest,
    response: Response,
) -> FrontendLogResponse:
    """Record sanitized `[FRONTEND]` voice capture/navigation events into `system_execution.log`."""
    return _record_frontend_log(body, response)


@router.post("/api/logs/frontend", response_model=FrontendLogResponse, include_in_schema=False)
async def log_frontend_event_alias(
    body: FrontendLogRequest,
    response: Response,
) -> FrontendLogResponse:
    """Alias for `POST /api/v1/logs/frontend`."""
    return _record_frontend_log(body, response)
