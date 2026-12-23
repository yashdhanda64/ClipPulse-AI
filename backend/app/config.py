"""Application configuration loaded from environment variables / backend/.env."""

from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Typed backend configuration. Secrets stay strictly server-side."""

    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_ROOT / ".env"), str(BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "ClipPulse AI"
    app_version: str = "0.1.0"
    app_env: str = "development"
    app_secret_key: str = ""

    backend_host: str = "127.0.0.1"
    backend_port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    database_path: str = "./data/clippulse.db"
    media_library_dir: str = "./data/media_library"

    # Future integrations (never exposed raw to the frontend)
    gemini_api_key: str = ""
    youtube_api_key: str = ""
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://127.0.0.1:8000/api/auth/youtube/callback"
    frontend_url: str = "http://127.0.0.1:5173"
    token_encryption_key: str = ""
    session_cookie_name: str = "clippulse_session"
    session_ttl_seconds: int = 7 * 24 * 3600
    oauth_state_ttl_seconds: int = 600

    ffmpeg_path: str = "ffmpeg"
    ffprobe_path: str = "ffprobe"
    whisper_model: str = "base"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    gemini_model: str = "gemini-3.5-flash-lite"

    # Authorized media library upload guard (default 2 GB)
    max_upload_bytes: int = 2 * 1024 * 1024 * 1024
    youtube_api_timeout_seconds: float = 15.0

    @property
    def data_dir(self) -> Path:
        return self.resolved_database_path.parent

    @property
    def audio_cache_dir(self) -> Path:
        return self.data_dir / "audio_cache"

    @property
    def subtitles_dir(self) -> Path:
        return self.data_dir / "subtitles"

    @property
    def clips_dir(self) -> Path:
        return self.data_dir / "clips"

    @property
    def music_dir(self) -> Path:
        return self.data_dir / "music"

    @property
    def cors_origin_list(self) -> List[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def resolved_database_path(self) -> Path:
        path = Path(self.database_path)
        return path if path.is_absolute() else (BACKEND_DIR / path).resolve()

    @property
    def resolved_media_library_dir(self) -> Path:
        path = Path(self.media_library_dir)
        return path if path.is_absolute() else (BACKEND_DIR / path).resolve()

    def integration_flags(self) -> dict[str, bool]:
        """Return safe boolean flags only — never leak secret values."""
        return {
            "gemini_configured": bool(self.gemini_api_key.strip()),
            "youtube_api_configured": bool(self.youtube_api_key.strip()),
            "google_oauth_configured": bool(
                self.google_client_id.strip() and self.google_client_secret.strip()
            ),
            "token_encryption_configured": bool(self.token_encryption_key.strip()),
            "secret_key_configured": bool(
                self.app_secret_key.strip()
                and self.app_secret_key.strip() != "replace-with-a-long-random-secret-key"
            ),
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
