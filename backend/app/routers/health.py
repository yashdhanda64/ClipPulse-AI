"""Health check endpoint reporting real runtime and integration status."""

from datetime import datetime, timezone
import importlib.util
import shutil

from fastapi import APIRouter

from app.config import get_settings
from app.database import check_db_health
from app.models import HealthResponse, IntegrationStatus, RuntimeChecks

router = APIRouter(prefix="/api", tags=["Health"])


def detect_ffmpeg() -> bool:
    settings = get_settings()
    return shutil.which(settings.ffmpeg_path) is not None


def detect_whisper() -> bool:
    return (
        importlib.util.find_spec("whisper") is not None
        or importlib.util.find_spec("faster_whisper") is not None
        or shutil.which("whisper") is not None
    )


@router.get("/health", response_model=HealthResponse)
def get_health() -> HealthResponse:
    settings = get_settings()
    db_ok = check_db_health()
    media_ready = settings.resolved_media_library_dir.is_dir()
    ffmpeg_ok = detect_ffmpeg()
    whisper_ok = detect_whisper()

    status = "ok" if db_ok and media_ready else "degraded"

    return HealthResponse(
        status=status,
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.app_env,
        phase=5,
        timestamp=datetime.now(timezone.utc).isoformat(),
        checks=RuntimeChecks(
            database="connected" if db_ok else "error",
            media_library_ready=media_ready,
            ffmpeg_available=ffmpeg_ok,
            whisper_available=whisper_ok,
        ),
        integrations=IntegrationStatus(**settings.integration_flags()),
    )
