"""Persistent publishing queue, locks, daily limits, timezone helpers & recovery worker."""

from datetime import datetime, timedelta, timezone
import json
import sqlite3
import threading
import time
from typing import Any, Optional
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.config import get_settings
from app.database import get_db
from app.security import resolve_safe_media_path
from app.services.crypto_service import decrypt_secret
from app.services.youtube_oauth_service import (
    fetch_authenticated_channel,
    refresh_access_token,
)
from app.services.youtube_upload_service import (
    YOUTUBE_UPLOAD_SCOPE,
    YouTubeUploadError,
    upload_short_resumable,
    validate_upload_metadata,
)

DEFAULT_TIMEZONE = "Asia/Kolkata"
_WORKER_ID = f"worker-{uuid.uuid4().hex[:8]}"
_scheduler_stop = threading.Event()
_scheduler_thread: Optional[threading.Thread] = None


def get_zone(tz_name: str = DEFAULT_TIMEZONE) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        return ZoneInfo(DEFAULT_TIMEZONE)


def format_utc_to_ist(utc_iso: Optional[str], tz_name: str = DEFAULT_TIMEZONE) -> Optional[str]:
    if not utc_iso:
        return None
    try:
        dt = datetime.fromisoformat(utc_iso.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        local_dt = dt.astimezone(get_zone(tz_name))
        return local_dt.strftime("%d %b %Y, %I:%M %p IST") if tz_name == "Asia/Kolkata" else local_dt.strftime("%d %b %Y, %I:%M %p %Z")
    except ValueError:
        return utc_iso


def parse_local_to_utc_iso(local_str: str, tz_name: str = DEFAULT_TIMEZONE) -> str:
    """Convert a user-supplied local datetime (e.g. '2026-12-22T18:30') in `tz_name` to UTC ISO."""
    cleaned = local_str.strip()
    if cleaned.endswith("Z"):
        dt = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
    else:
        dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=get_zone(tz_name))
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_or_create_settings(user_id: str) -> dict[str, Any]:
    """Return user publishing settings with safe defaults (auto OFF, approval ON, private, max 2/day)."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM publishing_settings WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        if not row:
            conn.execute(
                """
                INSERT INTO publishing_settings (
                    user_id,
                    auto_publish_enabled,
                    manual_approval_required,
                    default_privacy_status,
                    allow_public_publishing,
                    max_uploads_per_day,
                    daily_publish_time,
                    timezone_name,
                    queue_paused,
                    default_category_id,
                    default_made_for_kids
                ) VALUES (?, 0, 1, 'private', 0, 2, '18:00', 'Asia/Kolkata', 0, '22', 0)
                """,
                (user_id,),
            )
            conn.commit()
            row = conn.execute(
                "SELECT * FROM publishing_settings WHERE user_id = ?",
                (user_id,),
            ).fetchone()
    return dict(row)


def count_uploads_used_today(user_id: str, tz_name: str = DEFAULT_TIMEZONE) -> int:
    """Count completed or scheduled-to-YouTube uploads within the user's current local day."""
    tz = get_zone(tz_name)
    now_local = datetime.now(tz)
    start_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    end_local = start_local + timedelta(days=1)
    start_utc = start_local.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    end_utc = end_local.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")

    with get_db() as conn:
        row = conn.execute(
            """
            SELECT COUNT(*) FROM upload_history
            WHERE user_id = ?
              AND status IN ('uploaded', 'scheduled')
              AND created_at >= ?
              AND created_at < ?
            """,
            (user_id, start_utc, end_utc),
        ).fetchone()
    return int(row[0] or 0)


def get_verified_oauth_session(user_id: str) -> tuple[str, str, list[str], str]:
    """Decrypt refresh token, refresh access token, verify youtube.upload scope & live channel.

    Returns (access_token, channel_id, scopes, channel_name).
    """
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT youtube_channel_id, channel_name, encrypted_refresh_token, oauth_scopes
            FROM connected_youtube_channels
            WHERE user_id = ? AND is_active = 1
            """,
            (user_id,),
        ).fetchone()

    if not row:
        raise YouTubeUploadError(
            "not_connected",
            "No YouTube channel is connected. Connect your channel in YouTube Channel first.",
        )

    scopes = [s for s in str(row["oauth_scopes"] or "").split() if s]
    if YOUTUBE_UPLOAD_SCOPE not in scopes:
        raise YouTubeUploadError(
            "missing_upload_scope",
            "Connected YouTube authorization is missing the youtube.upload scope. Please reconnect your channel.",
        )

    plain_refresh = decrypt_secret(row["encrypted_refresh_token"])
    tokens = refresh_access_token(plain_refresh)
    profile = fetch_authenticated_channel(tokens.access_token)
    return tokens.access_token, profile.channel_id, scopes, profile.channel_name


def _acquire_job_lock(job_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            """
            UPDATE upload_jobs
            SET locked_by = ?,
                locked_at = datetime('now'),
                status = 'uploading',
                error_message = NULL,
                updated_at = datetime('now')
            WHERE id = ?
              AND locked_by IS NULL
              AND youtube_video_id IS NULL
              AND status IN ('queued', 'scheduled', 'approved', 'failed')
            """,
            (_WORKER_ID, job_id),
        )
        conn.commit()
        return cur.rowcount == 1


def _release_lock_and_update(
    job_id: int,
    status: str,
    progress: int = 0,
    error_message: Optional[str] = None,
    youtube_video_id: Optional[str] = None,
    youtube_video_url: Optional[str] = None,
    retry_count: Optional[int] = None,
    next_retry_at: Optional[str] = None,
    completed: bool = False,
) -> None:
    with get_db() as conn:
        conn.execute(
            """
            UPDATE upload_jobs
            SET status = ?,
                upload_progress = ?,
                error_message = ?,
                youtube_video_id = COALESCE(?, youtube_video_id),
                youtube_short_id = COALESCE(?, youtube_short_id),
                youtube_video_url = COALESCE(?, youtube_video_url),
                retry_count = COALESCE(?, retry_count),
                next_retry_at = ?,
                locked_by = NULL,
                locked_at = NULL,
                completed_at = CASE WHEN ? THEN datetime('now') ELSE completed_at END,
                updated_at = datetime('now')
            WHERE id = ?
            """,
            (
                status,
                progress,
                error_message,
                youtube_video_id,
                youtube_video_id,
                youtube_video_url,
                retry_count,
                next_retry_at,
                1 if completed else 0,
                job_id,
            ),
        )
        conn.commit()


def _record_history(
    job_row: sqlite3.Row,
    status: str,
    youtube_video_id: Optional[str] = None,
    youtube_video_url: Optional[str] = None,
    error_details: Optional[str] = None,
    retry_count: int = 0,
    thumbnail_url: Optional[str] = None,
) -> None:
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO upload_history (
                job_id, user_id, clip_id, youtube_channel_id, title, thumbnail_url,
                youtube_video_id, youtube_video_url, privacy_status, status,
                scheduled_for_utc, error_details, retry_count, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            """,
            (
                job_row["id"],
                job_row["user_id"],
                job_row["clip_id"],
                job_row["youtube_channel_id"],
                job_row["title"] or f"Short #{job_row['clip_id']}",
                thumbnail_url,
                youtube_video_id,
                youtube_video_url,
                job_row["privacy_status"],
                status,
                job_row["scheduled_for_utc"],
                error_details,
                retry_count,
            ),
        )
        conn.commit()


def execute_upload_job(job_id: int) -> None:
    """Acquire atomic lock and execute a single resumable YouTube Shorts upload job."""
    if not _acquire_job_lock(job_id):
        return

    settings = get_settings()
    with get_db() as conn:
        job = conn.execute("SELECT * FROM upload_jobs WHERE id = ?", (job_id,)).fetchone()
        if not job:
            return
        clip = conn.execute(
            """
            SELECT c.*, s.thumbnail_url
            FROM generated_clips c
            JOIN source_videos s ON s.id = c.source_video_id
            WHERE c.id = ?
            """,
            (job["clip_id"],),
        ).fetchone()

    if not clip:
        _release_lock_and_update(job_id, "failed", error_message="Generated clip record no longer exists.")
        return

    if job["youtube_video_id"]:
        # Duplicate protection — never re-upload an already uploaded video
        _release_lock_and_update(job_id, "uploaded", progress=100, completed=True)
        return

    filename = clip["clip_filename"] or clip["output_path"]
    if not filename:
        _release_lock_and_update(job_id, "failed", error_message="Clip MP4 filename is missing.")
        return

    mp4_path = resolve_safe_media_path(settings.clips_dir, filename)
    if not mp4_path.is_file():
        _release_lock_and_update(job_id, "failed", error_message="Clip MP4 file is missing on disk.")
        return

    pub_settings = get_or_create_settings(job["user_id"])
    retry_count = int(job["retry_count"] or 0)
    max_retries = int(job["max_retries"] or 3)

    try:
        access_token, channel_id, _scopes, _ch_name = get_verified_oauth_session(job["user_id"])

        hashtags = json.loads(job["hashtags_json"] or "[]")
        tags = json.loads(job["tags_json"] or "[]")

        validated = validate_upload_metadata(
            title=job["title"] or clip["title"],
            description=job["description"] or clip["description"] or "",
            hashtags=hashtags,
            tags=tags,
            category_id=job["category_id"] or "22",
            privacy_status=job["privacy_status"] or "private",
            made_for_kids=bool(job["made_for_kids"]),
            publish_at_utc=job["scheduled_for_utc"],
            allow_public_publishing=bool(pub_settings["allow_public_publishing"]),
        )

        # Store verified channel ID
        with get_db() as conn:
            conn.execute(
                "UPDATE upload_jobs SET youtube_channel_id = ?, privacy_status = ? WHERE id = ?",
                (channel_id, validated.privacy_status, job_id),
            )
            conn.commit()

        def on_progress(pct: int) -> None:
            with get_db() as conn:
                conn.execute(
                    "UPDATE upload_jobs SET upload_progress = ?, updated_at = datetime('now') WHERE id = ?",
                    (pct, job_id),
                )
                conn.commit()

        result = upload_short_resumable(
            access_token=access_token,
            mp4_path=mp4_path,
            metadata=validated,
            on_progress=on_progress,
        )

        final_status = "scheduled" if result.publish_at_utc else "uploaded"
        _release_lock_and_update(
            job_id,
            status=final_status,
            progress=100,
            youtube_video_id=result.video_id,
            youtube_video_url=result.video_url,
            completed=True,
        )

        if result.publish_at_utc:
            with get_db() as conn:
                conn.execute(
                    """
                    INSERT INTO scheduled_uploads (
                        job_id, user_id, clip_id, youtube_channel_id, youtube_video_id,
                        publish_at_utc, display_timezone, status, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled_on_youtube', datetime('now'))
                    ON CONFLICT(job_id) DO UPDATE SET
                        youtube_channel_id = excluded.youtube_channel_id,
                        youtube_video_id = excluded.youtube_video_id,
                        status = 'scheduled_on_youtube',
                        error_message = NULL,
                        updated_at = datetime('now')
                    """,
                    (
                        job_id,
                        job["user_id"],
                        job["clip_id"],
                        channel_id,
                        result.video_id,
                        result.publish_at_utc,
                        pub_settings["timezone_name"],
                    ),
                )
                conn.commit()

        with get_db() as conn:
            fresh_job = conn.execute("SELECT * FROM upload_jobs WHERE id = ?", (job_id,)).fetchone()
        _record_history(
            fresh_job,
            status=final_status,
            youtube_video_id=result.video_id,
            youtube_video_url=result.video_url,
            retry_count=retry_count,
            thumbnail_url=clip["thumbnail_url"],
        )

    except YouTubeUploadError as exc:
        if exc.retryable and retry_count < max_retries:
            new_retry = retry_count + 1
            delay_secs = min(900, 60 * (2 ** (new_retry - 1)))
            next_retry = (datetime.now(timezone.utc) + timedelta(seconds=delay_secs)).isoformat()
            _release_lock_and_update(
                job_id,
                status="queued",
                progress=0,
                error_message=f"Temporary error (retry {new_retry}/{max_retries}): {exc.message}",
                retry_count=new_retry,
                next_retry_at=next_retry,
            )
        else:
            _release_lock_and_update(
                job_id,
                status="failed",
                progress=0,
                error_message=exc.message,
                retry_count=retry_count,
                completed=True,
            )
            with get_db() as conn:
                fresh_job = conn.execute("SELECT * FROM upload_jobs WHERE id = ?", (job_id,)).fetchone()
            _record_history(
                fresh_job,
                status="failed",
                error_details=exc.message,
                retry_count=retry_count,
                thumbnail_url=clip["thumbnail_url"],
            )
    except Exception as exc:
        msg = f"Unexpected upload error: {exc}"
        _release_lock_and_update(
            job_id,
            status="failed",
            progress=0,
            error_message=msg,
            retry_count=retry_count,
            completed=True,
        )
        with get_db() as conn:
            fresh_job = conn.execute("SELECT * FROM upload_jobs WHERE id = ?", (job_id,)).fetchone()
        _record_history(
            fresh_job,
            status="failed",
            error_details=msg,
            retry_count=retry_count,
            thumbnail_url=clip["thumbnail_url"],
        )


def recover_interrupted_jobs() -> int:
    """Safely release stale locks after restart without re-uploading completed jobs."""
    with get_db() as conn:
        # Any job that already has a youtube_video_id is finalized cleanly
        conn.execute(
            """
            UPDATE upload_jobs
            SET status = CASE WHEN scheduled_for_utc IS NOT NULL THEN 'scheduled' ELSE 'uploaded' END,
                locked_by = NULL,
                locked_at = NULL,
                updated_at = datetime('now')
            WHERE status = 'uploading' AND youtube_video_id IS NOT NULL
            """
        )
        # Jobs interrupted before completion go back to queued for safe recovery
        cur = conn.execute(
            """
            UPDATE upload_jobs
            SET status = 'queued',
                locked_by = NULL,
                locked_at = NULL,
                error_message = 'Recovered after backend restart; queued safely.',
                updated_at = datetime('now')
            WHERE status = 'uploading' AND youtube_video_id IS NULL
            """
        )
        conn.commit()
        return int(cur.rowcount or 0)


def _scheduler_loop() -> None:
    while not _scheduler_stop.is_set():
        try:
            now_iso = datetime.now(timezone.utc).isoformat()
            with get_db() as conn:
                due_rows = conn.execute(
                    """
                    SELECT id, user_id, scheduled_for_utc
                    FROM upload_jobs
                    WHERE status = 'queued'
                      AND locked_by IS NULL
                      AND youtube_video_id IS NULL
                      AND (next_retry_at IS NULL OR next_retry_at <= ?)
                    ORDER BY created_at ASC
                    LIMIT 3
                    """,
                    (now_iso,),
                ).fetchall()

            for row in due_rows:
                cfg = get_or_create_settings(row["user_id"])
                if cfg["queue_paused"]:
                    continue
                if not cfg["auto_publish_enabled"] and not row["scheduled_for_utc"]:
                    continue
                used = count_uploads_used_today(row["user_id"], cfg["timezone_name"])
                if used >= int(cfg["max_uploads_per_day"]):
                    continue
                execute_upload_job(int(row["id"]))
        except Exception:
            pass

        _scheduler_stop.wait(timeout=30.0)


def start_publishing_scheduler() -> None:
    global _scheduler_thread
    if _scheduler_thread and _scheduler_thread.is_alive():
        return
    _scheduler_stop.clear()
    recover_interrupted_jobs()
    _scheduler_thread = threading.Thread(
        target=_scheduler_loop,
        name="clippulse-publisher",
        daemon=True,
    )
    _scheduler_thread.start()


def stop_publishing_scheduler() -> None:
    _scheduler_stop.set()


def launch_upload_thread(job_id: int) -> threading.Thread:
    thread = threading.Thread(
        target=execute_upload_job,
        args=(job_id,),
        name=f"clippulse-upload-{job_id}",
        daemon=True,
    )
    thread.start()
    return thread
