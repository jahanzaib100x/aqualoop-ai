"""FastAPI application entry point for AquaLoop AI backend."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from app import __version__
from app.agent.boundary import AgentBoundary
from app.agent.orchestrator import AquaLoopAgentOrchestrator
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings, load_settings
from app.db.boundary import DatabaseBoundary
from app.db.context import TenantContextManager
from app.errors import NO_STORE_HEADERS, NotFoundError, register_exception_handlers
from app.logging_config import configure_logging
from app.routers import assets, auth, devices, health, operations, simulation, sites, state, supply, voice

logger = logging.getLogger(__name__)

_SECURITY_HEADERS: dict[str, str] = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
}

_NO_CACHE_FRONTEND_FILES: frozenset[str] = frozenset(
    {
        "index.html",
        "sw.js",
        "sw-guard.js",
        "registerSW.js",
        "manifest.webmanifest",
    }
)

_STATIC_ASSET_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".js",
        ".mjs",
        ".css",
        ".map",
        ".json",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".svg",
        ".ico",
        ".woff",
        ".woff2",
        ".ttf",
        ".webmanifest",
        ".txt",
        ".xml",
    }
)


def _is_unsafe_path_request(raw_path: str) -> bool:
    if "\x00" in raw_path or "\\" in raw_path:
        return True
    parts = [part for part in raw_path.split("/") if part]
    for part in parts:
        if part in (".", "..") or part.startswith("."):
            return True
    return False


def _mount_frontend_spa(application: FastAPI, dist_dir: Path) -> bool:
    """Serve compiled React SPA from `dist_dir` when present without interfering with `/api/*`."""
    resolved_root = dist_dir.resolve()
    index_file = (resolved_root / "index.html").resolve()
    if not resolved_root.is_dir() or not index_file.is_file():
        logger.info("Frontend static bundle not found at %s; running in API-only mode.", resolved_root)
        return False

    def _index_response() -> FileResponse:
        return FileResponse(
            index_file,
            media_type="text/html; charset=utf-8",
            headers={
                "Cache-Control": "no-cache",
                **_SECURITY_HEADERS,
            },
        )

    @application.get("/", include_in_schema=False)
    async def serve_spa_root() -> FileResponse:
        return _index_response()

    @application.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa_path(full_path: str) -> FileResponse:
        normalized = full_path.lstrip("/")
        if normalized == "api" or normalized.startswith("api/"):
            raise NotFoundError("API endpoint not found.")
        if _is_unsafe_path_request(normalized):
            raise NotFoundError("Resource not found.")

        candidate = (resolved_root / normalized).resolve()
        try:
            rel_path = candidate.relative_to(resolved_root)
        except ValueError as exc:
            raise NotFoundError("Resource not found.") from exc

        if candidate.is_file():
            headers = dict(_SECURITY_HEADERS)
            if candidate.name in _NO_CACHE_FRONTEND_FILES:
                headers["Cache-Control"] = "no-cache"
            elif rel_path.parts and rel_path.parts[0] == "assets":
                headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return FileResponse(candidate, headers=headers)

        # Do not return index.html for missing static asset files (e.g. /assets/missing.js).
        if candidate.suffix.lower() in _STATIC_ASSET_EXTENSIONS:
            raise NotFoundError("Static asset not found.")

        return _index_response()

    logger.info("Mounted single-origin React SPA bundle from %s.", resolved_root)
    return True


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the AquaLoop FastAPI application."""
    runtime_settings = settings if settings is not None else load_settings()
    configure_logging(runtime_settings.log_level, runtime_settings.secret_values())

    db_boundary = DatabaseBoundary(runtime_settings)
    db_context = TenantContextManager(db_boundary)
    jwt_verifier = SupabaseJWTVerifier(runtime_settings)
    agent_boundary = AgentBoundary(runtime_settings)
    agent_orchestrator = AquaLoopAgentOrchestrator(
        settings=runtime_settings,
        agent_boundary=agent_boundary,
        db_context=db_context,
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        logger.info("AquaLoop API starting: %s", runtime_settings.safe_summary())
        application.state.db.open()
        try:
            yield
        finally:
            application.state.db.close()
            logger.info("AquaLoop API stopped cleanly.")

    application = FastAPI(
        title="AquaLoop AI API",
        version=__version__,
        lifespan=lifespan,
    )

    application.state.settings = runtime_settings
    application.state.db = db_boundary
    application.state.db_context = db_context
    application.state.jwt_verifier = jwt_verifier
    application.state.agent = agent_boundary
    application.state.agent_orchestrator = agent_orchestrator

    @application.middleware("http")
    async def apply_security_and_cache_headers(request: Request, call_next) -> Response:
        response: Response = await call_next(request)
        for header_name, header_value in _SECURITY_HEADERS.items():
            response.headers.setdefault(header_name, header_value)
        if request.url.path == "/api" or request.url.path.startswith("/api/"):
            for header_name, header_value in NO_STORE_HEADERS.items():
                response.headers[header_name] = header_value
        return response

    application.add_middleware(
        CORSMiddleware,
        allow_origins=runtime_settings.cors_allowed_origins_list,
        allow_origin_regex=r"^https://([a-zA-Z0-9-]+\.)?(ai\.studio|aistudio\.google\.com|run\.app|usercontent\.goog)$",
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Device-Secret",
            "X-Scheduler-Secret",
        ],
    )

    register_exception_handlers(application)
    application.include_router(health.router, prefix="/api/v1")
    application.include_router(auth.router, prefix="/api/v1")
    application.include_router(sites.router, prefix="/api/v1")
    application.include_router(assets.router, prefix="/api/v1")
    application.include_router(state.router, prefix="/api/v1")
    application.include_router(supply.router, prefix="/api/v1")
    application.include_router(operations.router, prefix="/api/v1")
    application.include_router(devices.router, prefix="/api/v1")
    application.include_router(simulation.router, prefix="/api/v1")
    application.include_router(voice.router)

    application.state.frontend_spa_mounted = _mount_frontend_spa(
        application, runtime_settings.resolved_frontend_dist_dir
    )

    return application


app = create_app()
