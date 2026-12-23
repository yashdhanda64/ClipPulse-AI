"""Phase 5 endpoints: YouTube Shorts upload, AI metadata, scheduling & history."""

import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, status

from app.config import get_settings
from app.database import get_db
from app.models import (
    ClipMetadataUpdateRequest,
    ClipScheduleRequest,
    ClipUploadRequest,
    ConnectedYouTubeChannelDetail,
    GeneratedMetadataResponse,
    PublishableClipItem,
    PublishingOverviewResponse,
    PublishingSettingsPayload,
    PublishingSettingsResponse,
    UploadHistoryItem,
    UploadHistoryResponse,
    UploadJobResponse,
)
from app.security import resolve_safe_media_path
from app.services.gemini_service import GeminiAnalysisError, generate_short_metadata
from app.services.publishing_service import (
    count_uploads_used_today,
    format_utc_to_ist,
    get_or_create_settings,
    get_verified_oauth_session,
    launch_upload_thread,
    parse_local_to_utc_iso,
)
from app.services.session_service import SessionInfo, require_session
from app.services.youtube_upload_service import (
    YOUTUBE_UPLOAD_SCOPE,
    YouTubeUploadError,
    validate_upload_metadata,
    verify_video_on_youtube,
)

router = APIRouter(prefix="/api/publishing", tags=["Publishing & Scheduling"])


def _safe_json_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x) for x in parsed if str(x).strip()]
    except json.JSONDecodeError:
        pass
    return []


def _load_channel_info(user_id: str) -> tuple[ConnectedYouTubeChannelDetail, bool]:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT youtube_channel_id, channel_name, channel_thumbnail_url,
                   subscriber_count, video_count, oauth_scopes, connected_at, updated_at
            FROM connected_youtube_channels
            WHERE user_id = ? AND is_active = 1
            """,
            (user_id,),
        ).fetchone()
    if not row:
        return ConnectedYouTubeChannelDetail(connected=False), False
    scopes = [s for s in str(row["oauth_scopes"] or "").split() if s]
    return (
        ConnectedYouTubeChannelDetail(
            connected=True,
            youtube_channel_id=row["youtube_channel_id"],
            channel_name=row["channel_name"],
            channel_thumbnail_url=row["channel_thumbnail_url"],
            subscriber_count=row["subscriber_count"],
            video_count=row["video_count"],
            oauth_scopes=scopes,
            connected_at=row["connected_at"],
            updated_at=row["updated_at"],
        ),
        YOUTUBE_UPLOAD_SCOPE in scopes,
    )


def _settings_response(user_id: str) -> PublishingSettingsResponse:
    raw = get_or_create_settings(user_id)
    tz_name = raw["timezone_name"]
    used = count_uploads_used_today(user_id, tz_name)
    return PublishingSettingsResponse(
        user_id=user_id,
        auto_publish_enabled=bool(raw["auto_publish_enabled"]),
        manual_approval_required=bool(raw["manual_approval_required"]),
        default_privacy_status=raw["default_privacy_status"],
        allow_public_publishing=bool(raw["allow_public_publishing"]),
        max_uploads_per_day=int(raw["max_uploads_per_day"]),
        daily_publish_time=raw["daily_publish_time"],
        timezone_name=tz_name,
        queue_paused=bool(raw["queue_paused"]),
        default_category_id=raw["default_category_id"],
        default_made_for_kids=bool(raw["default_made_for_kids"]),
        uploads_used_today=used,
        updated_at=raw["updated_at"],
    )


def _get_clip_or_404(clip_id: int) -> sqlite3.Row:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT c.*,
                   s.youtube_video_id,
                   s.title AS source_title,
                   s.thumbnail_url,
                   m.tags_json,
                   m.hashtags_json,
                   m.thumbnail_text,
                   m.category_id,
                   m.privacy_status,
                   m.made_for_kids,
                   m.approved,
                   m.approved_at
            FROM generated_clips c
            JOIN source_videos s ON s.id = c.source_video_id
            LEFT JOIN clip_metadata m ON m.clip_id = c.id
            WHERE c.id = ?
            """,
            (clip_id,),
        ).fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "clip_not_found", "message": "Generated clip not found."},
        )
    return row


def _row_to_upload_job(row: sqlite3.Row, tz_name: str = "Asia/Kolkata") -> UploadJobResponse:
    sched_utc = row["scheduled_for_utc"]
    return UploadJobResponse(
        id=row["id"],
        clip_id=row["clip_id"],
        youtube_channel_id=row["youtube_channel_id"],
        status=row["status"],
        title=row["title"],
        privacy_status=row["privacy_status"] or "private",
        made_for_kids=bool(row["made_for_kids"]),
        upload_progress=int(row["upload_progress"] or 0),
        youtube_video_id=row["youtube_video_id"] or row["youtube_short_id"],
        youtube_video_url=row["youtube_video_url"],
        scheduled_for_utc=sched_utc,
        scheduled_for_ist=format_utc_to_ist(sched_utc, tz_name),
        retry_count=int(row["retry_count"] or 0),
        error_message=row["error_message"],
        completed_at=row["completed_at"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@router.get("/overview", response_model=PublishingOverviewResponse)
def get_publishing_overview(
    session: SessionInfo = Depends(require_session),
) -> PublishingOverviewResponse:
    channel, has_upload_scope = _load_channel_info(session.user_id)
    pub_settings = _settings_response(session.user_id)
    tz_name = pub_settings.timezone_name

    with get_db() as conn:
        clip_rows = conn.execute(
            """
            SELECT c.*,
                   s.youtube_video_id,
                   s.title AS source_title,
                   s.thumbnail_url,
                   m.tags_json,
                   m.hashtags_json,
                   m.thumbnail_text,
                   m.category_id,
                   m.privacy_status,
                   m.made_for_kids,
                   m.approved,
                   m.approved_at
            FROM generated_clips c
            JOIN source_videos s ON s.id = c.source_video_id
            LEFT JOIN clip_metadata m ON m.clip_id = c.id
            ORDER BY c.id DESC
            """
        ).fetchall()

        job_rows = conn.execute(
            """
            SELECT * FROM upload_jobs
            WHERE user_id = ?
            ORDER BY id DESC
            """,
            (session.user_id,),
        ).fetchall()

    latest_job_by_clip: dict[int, sqlite3.Row] = {}
    for jr in job_rows:
        cid = int(jr["clip_id"])
        if cid not in latest_job_by_clip:
            latest_job_by_clip[cid] = jr

    counts = {
        "awaiting_upload": 0,
        "approved": 0,
        "uploading": 0,
        "scheduled": 0,
        "uploaded": 0,
        "failed": 0,
    }
    items: list[PublishableClipItem] = []

    for row in clip_rows:
        filename = row["clip_filename"] or row["output_path"]
        if not filename:
            continue
        try:
            if not resolve_safe_media_path(get_settings().clips_dir, filename).is_file():
                continue
        except ValueError:
            continue

        cid = int(row["id"])
        approved = bool(row["approved"])
        latest = latest_job_by_clip.get(cid)

        hashtags = _safe_json_list(row["hashtags_json"])
        if not hashtags and row["hashtags"]:
            hashtags = [t for t in str(row["hashtags"]).split() if t]
        tags = _safe_json_list(row["tags_json"])

        if latest:
            st = latest["status"]
            if st == "uploaded":
                upload_state = "uploaded"
            elif st == "scheduled":
                upload_state = "scheduled"
            elif st == "uploading":
                upload_state = "uploading"
            elif st == "queued":
                upload_state = "queued"
            elif st == "failed":
                upload_state = "failed"
            else:
                upload_state = "approved" if approved else "awaiting_upload"
        else:
            upload_state = "approved" if approved else "awaiting_upload"

        if upload_state in counts:
            counts[upload_state] += 1
        elif upload_state == "queued":
            counts["uploading"] += 1

        sched_utc = latest["scheduled_for_utc"] if latest else None
        items.append(
            PublishableClipItem(
                id=cid,
                youtube_video_id=row["youtube_video_id"],
                source_title=row["source_title"],
                thumbnail_url=row["thumbnail_url"],
                preview_url=f"/api/studio/clips/{cid}/stream",
                download_url=f"/api/studio/clips/{cid}/download",
                duration_seconds=float(row["duration_seconds"] or 0.0),
                resolution=row["resolution"] or "1080x1920",
                title=row["title"],
                description=row["description"] or "",
                hashtags=hashtags,
                tags=tags,
                thumbnail_text=row["thumbnail_text"],
                category_id=row["category_id"] or pub_settings.default_category_id,
                privacy_status=row["privacy_status"] or pub_settings.default_privacy_status,
                made_for_kids=bool(row["made_for_kids"]),
                approved=approved,
                approved_at=row["approved_at"],
                upload_state=upload_state,
                latest_job_id=latest["id"] if latest else None,
                upload_progress=int(latest["upload_progress"] or 0) if latest else 0,
                uploaded_video_id=(latest["youtube_video_id"] or latest["youtube_short_id"]) if latest else None,
                uploaded_video_url=latest["youtube_video_url"] if latest else None,
                scheduled_for_utc=sched_utc,
                scheduled_for_ist=format_utc_to_ist(sched_utc, tz_name),
                error_message=latest["error_message"] if latest else None,
                retry_count=int(latest["retry_count"] or 0) if latest else 0,
                created_at=row["created_at"],
            )
        )

    return PublishingOverviewResponse(
        channel=channel,
        has_upload_scope=has_upload_scope,
        settings=pub_settings,
        counts=counts,
        clips=items,
    )


@router.get("/settings", response_model=PublishingSettingsResponse)
def get_publishing_settings(
    session: SessionInfo = Depends(require_session),
) -> PublishingSettingsResponse:
    return _settings_response(session.user_id)


@router.put("/settings", response_model=PublishingSettingsResponse)
def update_publishing_settings(
    payload: PublishingSettingsPayload,
    session: SessionInfo = Depends(require_session),
) -> PublishingSettingsResponse:
    if payload.default_privacy_status == "public" and not payload.allow_public_publishing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "public_opt_in_required",
                "message": "Enable 'Allow public publishing' before setting default privacy to public.",
            },
        )

    get_or_create_settings(session.user_id)
    with get_db() as conn:
        conn.execute(
            """
            UPDATE publishing_settings
            SET auto_publish_enabled = ?,
                manual_approval_required = ?,
                default_privacy_status = ?,
                allow_public_publishing = ?,
                max_uploads_per_day = ?,
                daily_publish_time = ?,
                timezone_name = ?,
                queue_paused = ?,
                default_category_id = ?,
                default_made_for_kids = ?,
                updated_at = datetime('now')
            WHERE user_id = ?
            """,
            (
                int(payload.auto_publish_enabled),
                int(payload.manual_approval_required),
                payload.default_privacy_status,
                int(payload.allow_public_publishing),
                payload.max_uploads_per_day,
                payload.daily_publish_time,
                payload.timezone_name,
                int(payload.queue_paused),
                payload.default_category_id,
                int(payload.default_made_for_kids),
                session.user_id,
            ),
        )
        conn.commit()
    return _settings_response(session.user_id)


@router.post("/settings/pause", response_model=PublishingSettingsResponse)
def pause_publishing_queue(
    session: SessionInfo = Depends(require_session),
) -> PublishingSettingsResponse:
    get_or_create_settings(session.user_id)
    with get_db() as conn:
        conn.execute(
            "UPDATE publishing_settings SET queue_paused = 1, updated_at = datetime('now') WHERE user_id = ?",
            (session.user_id,),
        )
        conn.commit()
    return _settings_response(session.user_id)


@router.post("/settings/resume", response_model=PublishingSettingsResponse)
def resume_publishing_queue(
    session: SessionInfo = Depends(require_session),
) -> PublishingSettingsResponse:
    get_or_create_settings(session.user_id)
    with get_db() as conn:
        conn.execute(
            "UPDATE publishing_settings SET queue_paused = 0, updated_at = datetime('now') WHERE user_id = ?",
            (session.user_id,),
        )
        conn.commit()
    return _settings_response(session.user_id)


@router.post("/clips/{clip_id}/generate-metadata", response_model=GeneratedMetadataResponse)
def generate_ai_metadata_for_clip(
    clip_id: int,
    session: SessionInfo = Depends(require_session),
) -> GeneratedMetadataResponse:
    _ = session
    clip = _get_clip_or_404(clip_id)

    excerpt = ""
    language = "auto"
    if clip["transcript_id"]:
        with get_db() as conn:
            t_row = conn.execute(
                "SELECT segments_json, detected_language FROM transcripts WHERE id = ?",
                (clip["transcript_id"],),
            ).fetchone()
        if t_row:
            language = t_row["detected_language"] or "auto"
            start_s = float(clip["start_seconds"] or 0.0)
            end_s = float(clip["end_seconds"] or 0.0)
            segments = json.loads(t_row["segments_json"] or "[]")
            lines = [
                str(seg.get("text", "")).strip()
                for seg in segments
                if float(seg.get("end", 0)) >= start_s and float(seg.get("start", 0)) <= end_s
            ]
            excerpt = " ".join(lines).strip()

    if not excerpt:
        excerpt = f"{clip['title']}. {clip['description'] or ''}".strip()

    try:
        meta = generate_short_metadata(
            transcript_excerpt=excerpt,
            source_title=clip["source_title"],
            current_title=clip["title"],
            language=language,
        )
    except GeminiAnalysisError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    with get_db() as conn:
        conn.execute(
            "UPDATE generated_clips SET title = ?, description = ?, hashtags = ?, updated_at = datetime('now') WHERE id = ?",
            (meta.title, meta.description, " ".join(meta.hashtags), clip_id),
        )
        conn.execute(
            """
            INSERT INTO clip_metadata (clip_id, title, description, hashtags_json, tags_json, thumbnail_text)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(clip_id) DO UPDATE SET
                title = excluded.title,
                description = excluded.description,
                hashtags_json = excluded.hashtags_json,
                tags_json = excluded.tags_json,
                thumbnail_text = excluded.thumbnail_text
            """,
            (
                clip_id,
                meta.title,
                meta.description,
                json.dumps(meta.hashtags, ensure_ascii=False),
                json.dumps(meta.tags, ensure_ascii=False),
                meta.thumbnail_text,
            ),
        )
        conn.commit()

    return GeneratedMetadataResponse(
        clip_id=clip_id,
        title=meta.title,
        description=meta.description,
        hashtags=meta.hashtags,
        tags=meta.tags,
        thumbnail_text=meta.thumbnail_text,
    )


@router.put("/clips/{clip_id}/metadata")
def update_clip_metadata(
    clip_id: int,
    payload: ClipMetadataUpdateRequest,
    session: SessionInfo = Depends(require_session),
) -> dict[str, str]:
    _get_clip_or_404(clip_id)
    pub_settings = get_or_create_settings(session.user_id)

    try:
        validated = validate_upload_metadata(
            title=payload.title,
            description=payload.description,
            hashtags=payload.hashtags,
            tags=payload.tags,
            category_id=payload.category_id,
            privacy_status=payload.privacy_status,
            made_for_kids=payload.made_for_kids,
            allow_public_publishing=bool(pub_settings["allow_public_publishing"]),
        )
    except YouTubeUploadError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    with get_db() as conn:
        conn.execute(
            """
            UPDATE generated_clips
            SET title = ?, description = ?, hashtags = ?, updated_at = datetime('now')
            WHERE id = ?
            """,
            (validated.title, payload.description.strip(), " ".join(validated.hashtags), clip_id),
        )
        conn.execute(
            """
            INSERT INTO clip_metadata (
                clip_id, title, description, hashtags_json, tags_json,
                thumbnail_text, category_id, privacy_status, made_for_kids
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(clip_id) DO UPDATE SET
                title = excluded.title,
                description = excluded.description,
                hashtags_json = excluded.hashtags_json,
                tags_json = excluded.tags_json,
                thumbnail_text = excluded.thumbnail_text,
                category_id = excluded.category_id,
                privacy_status = excluded.privacy_status,
                made_for_kids = excluded.made_for_kids
            """,
            (
                clip_id,
                validated.title,
                payload.description.strip(),
                json.dumps(validated.hashtags, ensure_ascii=False),
                json.dumps(validated.tags, ensure_ascii=False),
                (payload.thumbnail_text or "").strip() or None,
                validated.category_id,
                validated.privacy_status,
                int(validated.made_for_kids),
            ),
        )
        conn.commit()

    return {"status": "saved"}


@router.post("/clips/{clip_id}/approve")
def approve_clip(
    clip_id: int,
    session: SessionInfo = Depends(require_session),
) -> dict[str, object]:
    _ = session
    _get_clip_or_404(clip_id)
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO clip_metadata (clip_id, title, description, hashtags_json, approved, approved_at)
            SELECT id, title, COALESCE(description, ''), '[]', 1, datetime('now')
            FROM generated_clips WHERE id = ?
            ON CONFLICT(clip_id) DO UPDATE SET
                approved = 1,
                approved_at = datetime('now')
            """,
            (clip_id,),
        )
        conn.commit()
    return {"clip_id": clip_id, "approved": True}


def _create_upload_job_common(
    clip_id: int,
    session: SessionInfo,
    req: ClipUploadRequest,
    publish_at_utc: str | None = None,
) -> UploadJobResponse:
    clip = _get_clip_or_404(clip_id)
    pub_settings = get_or_create_settings(session.user_id)

    # Enforce approval gate before upload/schedule
    if pub_settings["manual_approval_required"] and not bool(clip["approved"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "approval_required",
                "message": "Manual approval is enabled. Approve this clip before uploading or scheduling.",
            },
        )

    # Check duplicate completed/scheduled upload
    with get_db() as conn:
        existing_done = conn.execute(
            """
            SELECT id, youtube_video_id, status FROM upload_jobs
            WHERE clip_id = ? AND user_id = ?
              AND (youtube_video_id IS NOT NULL OR status = 'uploading')
            LIMIT 1
            """,
            (clip_id, session.user_id),
        ).fetchone()
    if existing_done:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "duplicate_upload",
                "message": f"Clip already has an active or completed upload job (#{existing_done['id']}).",
            },
        )

    # Enforce daily upload limit
    used = count_uploads_used_today(session.user_id, pub_settings["timezone_name"])
    if used >= int(pub_settings["max_uploads_per_day"]):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "code": "daily_limit_reached",
                "message": f"Daily upload limit ({pub_settings['max_uploads_per_day']}/day) reached.",
            },
        )

    # Verify real connected channel + youtube.upload scope
    channel, has_upload_scope = _load_channel_info(session.user_id)
    if not channel.connected or not has_upload_scope:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "channel_not_ready",
                "message": "YouTube channel must be connected with the youtube.upload scope before uploading.",
            },
        )

    raw_hashtags = req.hashtags if req.hashtags is not None else _safe_json_list(clip["hashtags_json"])
    if not raw_hashtags and clip["hashtags"]:
        raw_hashtags = [t for t in str(clip["hashtags"]).split() if t]
    raw_tags = req.tags if req.tags is not None else _safe_json_list(clip["tags_json"])

    chosen_privacy = req.privacy_status or clip["privacy_status"] or pub_settings["default_privacy_status"]
    allow_public = bool(pub_settings["allow_public_publishing"]) or bool(req.confirm_public)

    try:
        validated = validate_upload_metadata(
            title=req.title or clip["title"],
            description=req.description if req.description is not None else (clip["description"] or ""),
            hashtags=raw_hashtags,
            tags=raw_tags,
            category_id=req.category_id or clip["category_id"] or pub_settings["default_category_id"],
            privacy_status=chosen_privacy,
            made_for_kids=req.made_for_kids if req.made_for_kids is not None else bool(clip["made_for_kids"]),
            publish_at_utc=publish_at_utc,
            allow_public_publishing=allow_public,
        )
    except YouTubeUploadError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO upload_jobs (
                clip_id, user_id, youtube_channel_id, status, scheduled_for, scheduled_for_utc,
                title, description, hashtags_json, tags_json, category_id,
                privacy_status, made_for_kids, upload_progress
            ) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            (
                clip_id,
                session.user_id,
                channel.youtube_channel_id,
                validated.publish_at_utc,
                validated.publish_at_utc,
                validated.title,
                validated.description,
                json.dumps(validated.hashtags, ensure_ascii=False),
                json.dumps(validated.tags, ensure_ascii=False),
                validated.category_id,
                validated.privacy_status,
                int(validated.made_for_kids),
            ),
        )
        job_id = int(cur.lastrowid)
        conn.commit()
        row = conn.execute("SELECT * FROM upload_jobs WHERE id = ?", (job_id,)).fetchone()

    launch_upload_thread(job_id)
    return _row_to_upload_job(row, pub_settings["timezone_name"])


@router.post("/clips/{clip_id}/upload", response_model=UploadJobResponse, status_code=status.HTTP_202_ACCEPTED)
def upload_clip_now(
    clip_id: int,
    payload: ClipUploadRequest,
    session: SessionInfo = Depends(require_session),
) -> UploadJobResponse:
    return _create_upload_job_common(clip_id, session, payload, publish_at_utc=None)


@router.post("/clips/{clip_id}/schedule", response_model=UploadJobResponse, status_code=status.HTTP_202_ACCEPTED)
def schedule_clip_upload(
    clip_id: int,
    payload: ClipScheduleRequest,
    session: SessionInfo = Depends(require_session),
) -> UploadJobResponse:
    try:
        publish_at_utc = parse_local_to_utc_iso(payload.publish_at_local, payload.timezone_name)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_schedule", "message": "Invalid schedule date/time format."},
        ) from exc

    return _create_upload_job_common(clip_id, session, payload, publish_at_utc=publish_at_utc)


@router.post("/jobs/{job_id}/retry", response_model=UploadJobResponse, status_code=status.HTTP_202_ACCEPTED)
def retry_failed_upload_job(
    job_id: int,
    session: SessionInfo = Depends(require_session),
) -> UploadJobResponse:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM upload_jobs WHERE id = ? AND user_id = ?",
            (job_id, session.user_id),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail={"code": "job_not_found", "message": "Upload job not found."})
    if row["youtube_video_id"]:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "already_uploaded",
                "message": "This job already has a YouTube video ID and will not be re-uploaded.",
            },
        )
    if row["status"] != "failed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_state", "message": "Only failed jobs can be retried."},
        )

    with get_db() as conn:
        conn.execute(
            "UPDATE upload_jobs SET status = 'queued', error_message = NULL, next_retry_at = NULL, updated_at = datetime('now') WHERE id = ?",
            (job_id,),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM upload_jobs WHERE id = ?", (job_id,)).fetchone()

    launch_upload_thread(job_id)
    tz = get_or_create_settings(session.user_id)["timezone_name"]
    return _row_to_upload_job(updated, tz)


@router.post("/jobs/{job_id}/verify")
def verify_upload_job_on_youtube(
    job_id: int,
    session: SessionInfo = Depends(require_session),
) -> dict:
    with get_db() as conn:
        row = conn.execute(
            "SELECT youtube_video_id, youtube_short_id FROM upload_jobs WHERE id = ? AND user_id = ?",
            (job_id, session.user_id),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail={"code": "job_not_found", "message": "Upload job not found."})
    vid = row["youtube_video_id"] or row["youtube_short_id"]
    if not vid:
        raise HTTPException(status_code=400, detail={"code": "no_video_id", "message": "Job has no uploaded YouTube video ID yet."})

    try:
        access_token, _ch_id, _scopes, _ch_name = get_verified_oauth_session(session.user_id)
        verified = verify_video_on_youtube(access_token, vid)
    except YouTubeUploadError as exc:
        raise HTTPException(status_code=502, detail={"code": exc.code, "message": exc.message}) from exc

    with get_db() as conn:
        conn.execute(
            """
            UPDATE scheduled_uploads
            SET last_verified_at = datetime('now'),
                updated_at = datetime('now')
            WHERE job_id = ?
            """,
            (job_id,),
        )
        conn.commit()
    return verified


@router.delete("/jobs/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
def cancel_upload_job(
    job_id: int,
    session: SessionInfo = Depends(require_session),
) -> None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT status, youtube_video_id FROM upload_jobs WHERE id = ? AND user_id = ?",
            (job_id, session.user_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail={"code": "job_not_found", "message": "Upload job not found."})
        if row["status"] == "uploading":
            raise HTTPException(status_code=409, detail={"code": "job_active", "message": "Cannot cancel a job currently uploading."})
        conn.execute("UPDATE upload_jobs SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?", (job_id,))
        conn.commit()


@router.get("/history", response_model=UploadHistoryResponse)
def get_upload_history(
    session: SessionInfo = Depends(require_session),
) -> UploadHistoryResponse:
    tz_name = get_or_create_settings(session.user_id)["timezone_name"]
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT * FROM upload_history
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT 100
            """,
            (session.user_id,),
        ).fetchall()

    items = [
        UploadHistoryItem(
            id=r["id"],
            job_id=r["job_id"],
            clip_id=r["clip_id"],
            title=r["title"],
            thumbnail_url=r["thumbnail_url"],
            youtube_channel_id=r["youtube_channel_id"],
            youtube_video_id=r["youtube_video_id"],
            youtube_video_url=r["youtube_video_url"],
            privacy_status=r["privacy_status"],
            status=r["status"],
            scheduled_for_utc=r["scheduled_for_utc"],
            scheduled_for_ist=format_utc_to_ist(r["scheduled_for_utc"], tz_name),
            error_details=r["error_details"],
            retry_count=int(r["retry_count"] or 0),
            completed_at=r["completed_at"],
            completed_at_ist=format_utc_to_ist(r["completed_at"], tz_name),
            created_at=r["created_at"],
        )
        for r in rows
    ]
    return UploadHistoryResponse(items=items, total=len(items))
