"""Dashboard summary and safe settings status endpoints backed by SQLite."""

from fastapi import APIRouter

from app.config import get_settings
from app.database import get_db
from app.models import (
    ConnectedChannel,
    DashboardSummaryResponse,
    IntegrationStatus,
    ProcessingQueueItem,
    SettingsStatusResponse,
)
from app.routers.health import detect_ffmpeg, detect_whisper

router = APIRouter(prefix="/api", tags=["Dashboard"])

SOURCE_POLICY_NOTE = (
    "YouTube Data API v3 provides metadata only, not downloadable video files. "
    "Import authorized original media into the local media library before clipping."
)


@router.get("/dashboard/summary", response_model=DashboardSummaryResponse)
def get_dashboard_summary() -> DashboardSummaryResponse:
    settings = get_settings()

    with get_db() as conn:
        total_videos = conn.execute("SELECT COUNT(*) FROM source_videos").fetchone()[0]
        generated_clips = conn.execute("SELECT COUNT(*) FROM generated_clips").fetchone()[0]
        successful_uploads = conn.execute(
            "SELECT COUNT(*) FROM upload_jobs WHERE status IN ('uploaded', 'scheduled')"
        ).fetchone()[0]
        failed_uploads = conn.execute(
            "SELECT COUNT(*) FROM upload_jobs WHERE status = 'failed'"
        ).fetchone()[0]
        queued_jobs = conn.execute(
            "SELECT COUNT(*) FROM upload_jobs WHERE status IN ('queued', 'uploading', 'processing', 'scheduled')"
        ).fetchone()[0]

        channel_row = conn.execute(
            """
            SELECT youtube_channel_id AS channel_id,
                   channel_name AS channel_title,
                   channel_thumbnail_url AS thumbnail_url,
                   subscriber_count,
                   connected_at
            FROM connected_youtube_channels
            WHERE is_active = 1
            ORDER BY connected_at DESC
            LIMIT 1
            """
        ).fetchone()

        clip_queue_rows = conn.execute(
            """
            SELECT j.id, s.title, j.status AS stage, j.status, NULL AS scheduled_for, j.created_at
            FROM clip_jobs j
            JOIN source_videos s ON s.id = j.source_video_id
            WHERE j.status IN ('waiting', 'extracting_audio', 'transcribing', 'analyzing_highlights', 'rendering_clips')
            ORDER BY j.created_at DESC
            LIMIT 10
            """
        ).fetchall()

        queued_clip_jobs = conn.execute(
            """
            SELECT COUNT(*) FROM clip_jobs
            WHERE status IN ('waiting', 'extracting_audio', 'transcribing', 'analyzing_highlights', 'rendering_clips')
            """
        ).fetchone()[0]
        queued_jobs += queued_clip_jobs

        queue_rows = conn.execute(
            """
            SELECT j.id, c.title, 'upload' AS stage, j.status, j.scheduled_for, j.created_at
            FROM upload_jobs j
            JOIN generated_clips c ON c.id = j.clip_id
            WHERE j.status IN ('queued', 'processing', 'scheduled')
            ORDER BY j.created_at DESC
            LIMIT 10
            """
        ).fetchall()
        queue_rows = list(clip_queue_rows) + list(queue_rows)

    if channel_row:
        raw_thumb = channel_row["thumbnail_url"]
        safe_thumb = raw_thumb if isinstance(raw_thumb, str) and raw_thumb.startswith("https://") else None
        connected_channel = ConnectedChannel(
            connected=True,
            channel_id=channel_row["channel_id"],
            channel_title=channel_row["channel_title"],
            thumbnail_url=safe_thumb,
            channel_thumbnail_url=safe_thumb,
            avatar_url=safe_thumb,
            subscriber_count=channel_row["subscriber_count"],
            connected_at=channel_row["connected_at"],
        )
    else:
        connected_channel = ConnectedChannel(connected=False)

    processing_queue = [
        ProcessingQueueItem(
            id=row["id"],
            title=row["title"],
            stage=row["stage"],
            status=row["status"],
            scheduled_for=row["scheduled_for"],
            created_at=row["created_at"],
        )
        for row in queue_rows
    ]

    return DashboardSummaryResponse(
        total_videos=total_videos,
        generated_clips=generated_clips,
        successful_uploads=successful_uploads,
        failed_uploads=failed_uploads,
        queued_jobs=queued_jobs,
        connected_channel=connected_channel,
        processing_queue=processing_queue,
        media_library_ready=settings.resolved_media_library_dir.is_dir(),
        source_policy_note=SOURCE_POLICY_NOTE,
    )


@router.get("/settings/status", response_model=SettingsStatusResponse)
def get_settings_status() -> SettingsStatusResponse:
    settings = get_settings()
    return SettingsStatusResponse(
        environment=settings.app_env,
        database_engine="SQLite",
        media_library_dir_name=settings.resolved_media_library_dir.name,
        ffmpeg_available=detect_ffmpeg(),
        whisper_available=detect_whisper(),
        integrations=IntegrationStatus(**settings.integration_flags()),
        pending_phases=[
            "YouTube URL metadata lookup (YouTube Data API v3)",
            "Authorized media library import & video ID matching",
            "Speech transcription with Whisper",
            "AI highlight & metadata generation with Google Gemini API",
            "Vertical 9:16 Short rendering with FFmpeg",
            "Google OAuth 2.0 channel connection & secure authentication",
            "Automated & scheduled YouTube Shorts publishing",
        ],
    )
