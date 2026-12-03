"""FastAPI application factory.

Run with: uvicorn app.main:create_app --factory
"""

import logging
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import sessionmaker

from app import __version__
from app.answer import build_orchestrator
from app.api.routes import chat, circuits, favicon, feedback, health, quota, season
from app.circuits.layouts import load_layouts
from app.circuits.service import CircuitService
from app.core.config import Settings, get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging
from app.core.rate_limit import RateLimiter, parse_limits
from app.db.session import create_db_engine
from app.quota import AnswerQuota, PostgresQuotaStore
from app.season.service import SeasonService

logger = logging.getLogger(__name__)


def build_answer_quota(
    settings: Settings, session_factory: sessionmaker
) -> AnswerQuota:
    if settings.answer_limit_secret is not None:
        secret = settings.answer_limit_secret.get_secret_value().encode()
    else:
        # Production refuses to start without one (Settings); elsewhere the
        # counts simply don't survive a restart.
        secret = secrets.token_bytes(32)
        if settings.answer_limit_per_day:
            logger.warning(
                "ANSWER_LIMIT_SECRET is not set: using a random key, so answer "
                "counts reset when the backend restarts"
            )
    bypass = settings.answer_limit_bypass_token
    return AnswerQuota(
        PostgresQuotaStore(session_factory),
        settings.answer_limit_per_day,
        secret,
        bypass.get_secret_value() if bypass is not None else None,
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(
        settings.log_level,
        log_file=settings.log_file,
        max_bytes=settings.log_file_max_mb * 1024 * 1024,
        backups=settings.log_file_backups,
    )

    engine = create_db_engine(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        yield
        app.state.orchestrator.close()
        engine.dispose()

    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        lifespan=lifespan,
        # Interactive API docs only outside production.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    app.state.engine = engine
    app.state.session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    # Built once and shared: models, connections and the entity index load on
    # first use, so startup stays fast and works without the database.
    app.state.orchestrator = build_orchestrator(settings, app.state.session_factory)
    app.state.rate_limiter = RateLimiter(
        {
            "chat": parse_limits(settings.rate_limit_chat),
            "feedback": parse_limits(settings.rate_limit_feedback),
            "season": parse_limits(settings.rate_limit_season),
            "circuits": parse_limits(settings.rate_limit_circuits),
            "quota": parse_limits(settings.rate_limit_quota),
        }
    )
    app.state.answer_quota = build_answer_quota(settings, app.state.session_factory)
    app.state.season_service = SeasonService(
        settings.jolpica_base_url, settings.season_cache_ttl_seconds
    )
    # The layout files are validated here, so a bad one stops startup (F9.2).
    app.state.circuit_service = CircuitService(
        load_layouts(), app.state.season_service, app.state.session_factory
    )
    app.dependency_overrides[get_settings] = lambda: settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        # So the browser can read when to retry after a 429.
        expose_headers=["Retry-After"],
    )
    register_exception_handlers(app)
    app.include_router(health.router)
    app.include_router(chat.router)
    app.include_router(quota.router)
    app.include_router(feedback.router)
    app.include_router(season.router)
    app.include_router(circuits.router)
    app.include_router(favicon.router)
    return app
