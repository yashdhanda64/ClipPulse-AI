"""FastAPI application entrypoint for ClipPulse AI."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.database import ensure_storage_dirs, init_db
from app.routers import auth_youtube, dashboard, health, publishing, studio, videos
from app.services.publishing_service import start_publishing_scheduler, stop_publishing_scheduler


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_storage_dirs()
    init_db()
    start_publishing_scheduler()
    try:
        yield
    finally:
        stop_publishing_scheduler()


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "Phase 1 backend skeleton for ClipPulse AI. Uses authorized local media sources "
            "and keeps all API keys and OAuth credentials strictly server-side."
        ),
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    app.include_router(health.router)
    app.include_router(dashboard.router)
    app.include_router(videos.router)
    app.include_router(studio.router)
    app.include_router(auth_youtube.router)
    app.include_router(publishing.router)

    @app.get("/", tags=["Root"])
    def root() -> dict[str, str]:
        return {
            "service": settings.app_name,
            "version": settings.app_version,
            "docs": "/docs",
            "health": "/api/health",
        }

    return app


app = create_app()
