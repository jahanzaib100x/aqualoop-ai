"""FastAPI application entry point for AquaLoop AI backend."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.agent.boundary import AgentBoundary
from app.agent.orchestrator import AquaLoopAgentOrchestrator
from app.auth.jwt import SupabaseJWTVerifier
from app.config import Settings, load_settings
from app.db.boundary import DatabaseBoundary
from app.db.context import TenantContextManager
from app.errors import register_exception_handlers
from app.logging_config import configure_logging
from app.routers import assets, devices, health, operations, simulation, sites, state, supply

logger = logging.getLogger(__name__)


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

    application.add_middleware(
        CORSMiddleware,
        allow_origins=runtime_settings.cors_allowed_origins_list,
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
    application.include_router(sites.router, prefix="/api/v1")
    application.include_router(assets.router, prefix="/api/v1")
    application.include_router(state.router, prefix="/api/v1")
    application.include_router(supply.router, prefix="/api/v1")
    application.include_router(operations.router, prefix="/api/v1")
    application.include_router(devices.router, prefix="/api/v1")
    application.include_router(simulation.router, prefix="/api/v1")

    return application


app = create_app()
