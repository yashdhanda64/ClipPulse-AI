"""Phase 2 endpoints: YouTube URL lookup and Authorized Media Library management."""

from pathlib import Path
import sqlite3
import uuid

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status

from app.config import get_settings
from app.database import get_db
from app.models import (
    CreateRemixActivityRequest,
    MediaImportResponse,
    MediaLibraryListResponse,
    MediaLibraryRecord,
    RemixActivityItem,
    RemixActivityListResponse,
    UrlHistoryItem,
    UrlHistoryListResponse,
    YouTubeLookupRequest,
    YouTubeLookupResponse,
)
from app.security import (
    extract_youtube_video_id,
    resolve_safe_media_path,
    validate_media_extension_and_mime,
    validate_media_header_bytes,
    validate_youtube_video_id,
)
from app.services.youtube_service import (
    YouTubeAPIError,
    fetch_video_metadata,
    format_duration,
)

YOUTUBE_REMIX_HELP_URL = "https://support.google.com/youtube/answer/10059070"


def _build_embed_url(video_id: str) -> str:
    return f"https://www.youtube-nocookie.com/embed/{video_id}?rel=0"


def _build_remix_url(video_id: str) -> str:
    return f"https://www.youtube.com/watch?v={video_id}"

router = APIRouter(prefix="/api/videos", tags=["Videos & Media Library"])

CHUNK_SIZE = 1024 * 1024  # 1 MiB streaming chunks


def _media_file_exists(local_media_path: str | None) -> bool:
    if not local_media_path:
        return False
    settings = get_settings()
    try:
        resolved = resolve_safe_media_path(settings.resolved_media_library_dir, local_media_path)
    except ValueError:
        return False
    return resolved.is_file()


def _row_to_record(row: sqlite3.Row) -> MediaLibraryRecord:
    has_media = _media_file_exists(row["local_media_path"])
    match_status = "ready_to_process" if has_media else "source_media_required"
    duration_seconds = row["duration_seconds"]
    vid = row["youtube_video_id"]
    return MediaLibraryRecord(
        id=row["id"],
        youtube_video_id=vid,
        youtube_url=row["youtube_url"],
        embed_url=_build_embed_url(vid),
        remix_url=_build_remix_url(vid),
        remix_help_url=YOUTUBE_REMIX_HELP_URL,
        title=row["title"],
        description=row["description"],
        thumbnail_url=row["thumbnail_url"],
        channel_name=row["channel_name"],
        channel_id=row["channel_id"],
        published_at=row["published_at"],
        duration_iso=row["duration_iso"],
        duration_seconds=duration_seconds,
        duration_formatted=format_duration(duration_seconds),
        privacy_status=row["privacy_status"],
        has_authorized_media=has_media,
        original_filename=row["original_filename"] if has_media else None,
        file_format=row["file_format"] if has_media else None,
        file_size_bytes=row["file_size_bytes"] if has_media else None,
        match_status=match_status,
        processing_status=match_status,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@router.post("/lookup", response_model=YouTubeLookupResponse)
def lookup_youtube_video(payload: YouTubeLookupRequest) -> YouTubeLookupResponse:
    """Validate YouTube URL, fetch official metadata, and match against the media library."""
    try:
        video_id = extract_youtube_video_id(payload.url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_url", "message": str(exc)},
        ) from exc

    try:
        metadata = fetch_video_metadata(video_id)
    except YouTubeAPIError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM source_videos WHERE youtube_video_id = ?",
            (metadata.video_id,),
        ).fetchone()
        already_in_library = existing is not None

        has_existing_media = bool(existing and _media_file_exists(existing["local_media_path"]))
        next_status = "ready_to_process" if has_existing_media else "source_media_required"

        if already_in_library:
            conn.execute(
                """
                UPDATE source_videos
                SET youtube_url = ?,
                    title = ?,
                    description = ?,
                    thumbnail_url = ?,
                    channel_name = ?,
                    channel_id = ?,
                    published_at = ?,
                    duration_iso = ?,
                    duration_seconds = ?,
                    privacy_status = ?,
                    match_status = ?,
                    processing_status = ?,
                    updated_at = datetime('now')
                WHERE youtube_video_id = ?
                """,
                (
                    metadata.canonical_url,
                    metadata.title,
                    metadata.description,
                    metadata.thumbnail_url,
                    metadata.channel_name,
                    metadata.channel_id,
                    metadata.published_at,
                    metadata.duration_iso,
                    metadata.duration_seconds,
                    metadata.privacy_status,
                    next_status,
                    next_status,
                    metadata.video_id,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO source_videos (
                    youtube_video_id,
                    youtube_url,
                    title,
                    description,
                    thumbnail_url,
                    channel_name,
                    channel_id,
                    published_at,
                    duration_iso,
                    duration_seconds,
                    privacy_status,
                    match_status,
                    processing_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    metadata.video_id,
                    metadata.canonical_url,
                    metadata.title,
                    metadata.description,
                    metadata.thumbnail_url,
                    metadata.channel_name,
                    metadata.channel_id,
                    metadata.published_at,
                    metadata.duration_iso,
                    metadata.duration_seconds,
                    metadata.privacy_status,
                    next_status,
                    next_status,
                ),
            )
        # Persist lightweight URL history entry for instant 1-click reload
        conn.execute(
            """
            INSERT INTO url_history (
                youtube_video_id, youtube_url, title, thumbnail_url,
                channel_name, duration_seconds, lookup_count, last_looked_up_at
            ) VALUES (?, ?, ?, ?, ?, ?, 1, datetime('now'))
            ON CONFLICT(youtube_video_id) DO UPDATE SET
                youtube_url = excluded.youtube_url,
                title = excluded.title,
                thumbnail_url = excluded.thumbnail_url,
                channel_name = excluded.channel_name,
                duration_seconds = excluded.duration_seconds,
                lookup_count = lookup_count + 1,
                last_looked_up_at = datetime('now')
            """,
            (
                metadata.video_id,
                metadata.canonical_url,
                metadata.title,
                metadata.thumbnail_url,
                metadata.channel_name,
                metadata.duration_seconds,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM source_videos WHERE youtube_video_id = ?",
            (metadata.video_id,),
        ).fetchone()

    record = _row_to_record(row)
    if record.has_authorized_media:
        status_label = "Ready to Process"
        message = (
            "Matching authorized original media found in the library. "
            "This video is Ready to Process."
        )
    else:
        status_label = "Source Media Required"
        message = (
            "Metadata retrieved via YouTube Data API v3. Because the API provides metadata only "
            "(not downloadable video files), import your authorized original source video below."
        )

    return YouTubeLookupResponse(
        video=record,
        already_in_library=already_in_library,
        status_label=status_label,
        message=message,
    )


@router.get("/history", response_model=UrlHistoryListResponse)
def list_url_history() -> UrlHistoryListResponse:
    """List recently looked-up YouTube URLs matched with current authorized media status."""
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT h.*, s.local_media_path
            FROM url_history h
            LEFT JOIN source_videos s ON s.youtube_video_id = h.youtube_video_id
            ORDER BY h.last_looked_up_at DESC, h.id DESC
            LIMIT 25
            """
        ).fetchall()

    items = [
        UrlHistoryItem(
            id=r["id"],
            youtube_video_id=r["youtube_video_id"],
            youtube_url=r["youtube_url"],
            embed_url=_build_embed_url(r["youtube_video_id"]),
            title=r["title"],
            thumbnail_url=r["thumbnail_url"],
            channel_name=r["channel_name"],
            duration_seconds=r["duration_seconds"],
            duration_formatted=format_duration(r["duration_seconds"]),
            has_authorized_media=_media_file_exists(r["local_media_path"]),
            lookup_count=int(r["lookup_count"] or 1),
            last_looked_up_at=r["last_looked_up_at"],
        )
        for r in rows
    ]
    return UrlHistoryListResponse(items=items, total=len(items))


@router.delete("/history/{video_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_url_history_item(video_id: str) -> None:
    """Remove an entry from URL history without deleting media library records."""
    try:
        clean_id = validate_youtube_video_id(video_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_video_id", "message": str(exc)},
        ) from exc

    with get_db() as conn:
        conn.execute("DELETE FROM url_history WHERE youtube_video_id = ?", (clean_id,))
        conn.commit()


@router.get("/remix-activity", response_model=RemixActivityListResponse)
def list_remix_activity() -> RemixActivityListResponse:
    """List manually recorded official YouTube Remix URLs in ClipPulse activity history."""
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT * FROM remix_activity
            ORDER BY id DESC
            LIMIT 50
            """
        ).fetchall()

    items: list[RemixActivityItem] = []
    for r in rows:
        try:
            remix_vid = extract_youtube_video_id(r["remix_short_url"])
        except ValueError:
            remix_vid = r["source_youtube_video_id"]
        src_vid = r["source_youtube_video_id"]
        items.append(
            RemixActivityItem(
                id=r["id"],
                source_youtube_video_id=src_vid,
                source_title=r["source_title"],
                source_thumbnail_url=r["source_thumbnail_url"],
                source_youtube_url=r["source_youtube_url"] or _build_remix_url(src_vid),
                remix_short_url=r["remix_short_url"],
                remix_youtube_video_id=remix_vid,
                remix_type=r["remix_type"],
                notes=r["notes"],
                remix_eligibility_verified=False,
                created_at=r["created_at"],
            )
        )
    return RemixActivityListResponse(items=items, total=len(items))


@router.post(
    "/remix-activity",
    response_model=RemixActivityItem,
    status_code=status.HTTP_201_CREATED,
)
def record_remix_activity(payload: CreateRemixActivityRequest) -> RemixActivityItem:
    """Record a manually completed official YouTube Remix URL in activity history."""
    try:
        source_id = validate_youtube_video_id(payload.source_youtube_video_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_source_video_id", "message": str(exc)},
        ) from exc

    try:
        remix_vid = extract_youtube_video_id(payload.remix_short_url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "invalid_remix_url",
                "message": "Enter a valid YouTube Shorts or video URL for your completed Remix.",
            },
        ) from exc

    clean_remix_url = payload.remix_short_url.strip()
    clean_notes = payload.notes.strip() if payload.notes and payload.notes.strip() else None

    with get_db() as conn:
        src = conn.execute(
            "SELECT title, thumbnail_url, youtube_url FROM source_videos WHERE youtube_video_id = ?",
            (source_id,),
        ).fetchone()
        if not src:
            src = conn.execute(
                "SELECT title, thumbnail_url, youtube_url FROM url_history WHERE youtube_video_id = ?",
                (source_id,),
            ).fetchone()

        src_title = src["title"] if src else None
        src_thumb = src["thumbnail_url"] if src else None
        src_url = src["youtube_url"] if src else _build_remix_url(source_id)

        cur = conn.execute(
            """
            INSERT INTO remix_activity (
                source_youtube_video_id, source_title, source_thumbnail_url,
                source_youtube_url, remix_short_url, remix_type, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                source_id,
                src_title,
                src_thumb,
                src_url,
                clean_remix_url,
                payload.remix_type,
                clean_notes,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM remix_activity WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()

    return RemixActivityItem(
        id=row["id"],
        source_youtube_video_id=row["source_youtube_video_id"],
        source_title=row["source_title"],
        source_thumbnail_url=row["source_thumbnail_url"],
        source_youtube_url=row["source_youtube_url"] or _build_remix_url(source_id),
        remix_short_url=row["remix_short_url"],
        remix_youtube_video_id=remix_vid,
        remix_type=row["remix_type"],
        notes=row["notes"],
        remix_eligibility_verified=False,
        created_at=row["created_at"],
    )


@router.delete("/remix-activity/{activity_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_remix_activity(activity_id: int) -> None:
    """Delete a manually recorded Remix URL from activity history."""
    with get_db() as conn:
        cur = conn.execute("DELETE FROM remix_activity WHERE id = ?", (activity_id,))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Remix activity record not found."},
        )


@router.get("", response_model=MediaLibraryListResponse)
def list_media_library() -> MediaLibraryListResponse:
    """List all videos tracked in the authorized media library."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM source_videos ORDER BY updated_at DESC, id DESC"
        ).fetchall()

    items = [_row_to_record(row) for row in rows]
    return MediaLibraryListResponse(items=items, total=len(items))


@router.get("/{video_id}", response_model=MediaLibraryRecord)
def get_media_library_item(video_id: str) -> MediaLibraryRecord:
    """Retrieve a single video record by its 11-character YouTube video ID."""
    try:
        clean_id = validate_youtube_video_id(video_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_video_id", "message": str(exc)},
        ) from exc

    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM source_videos WHERE youtube_video_id = ?",
            (clean_id,),
        ).fetchone()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_in_library", "message": "Video ID not found in media library."},
        )

    return _row_to_record(row)


@router.post("/{video_id}/import-media", response_model=MediaImportResponse)
async def import_authorized_media(
    video_id: str,
    file: UploadFile = File(...),
    authorization_confirmed: bool = Form(False),
    replace: bool = Form(False),
) -> MediaImportResponse:
    """Import an authorized original video file and associate it with a YouTube video ID."""
    try:
        clean_id = validate_youtube_video_id(video_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_video_id", "message": str(exc)},
        ) from exc

    if not authorization_confirmed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "authorization_required",
                "message": "Please confirm you own or are authorized to use this original video file.",
            },
        )

    try:
        ext = validate_media_extension_and_mime(file.filename or "", file.content_type)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_file", "message": str(exc)},
        ) from exc

    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM source_videos WHERE youtube_video_id = ?",
            (clean_id,),
        ).fetchone()

    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "not_in_library",
                "message": "Fetch the YouTube video metadata first before importing source media.",
            },
        )

    old_filename = existing["local_media_path"]
    if old_filename and _media_file_exists(old_filename) and not replace:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "duplicate_media",
                "message": (
                    "An authorized original video is already linked to this YouTube video ID. "
                    "Enable replace to overwrite it."
                ),
            },
        )

    settings = get_settings()
    media_dir = settings.resolved_media_library_dir
    media_dir.mkdir(parents=True, exist_ok=True)
    stored_filename = f"{clean_id}_{uuid.uuid4().hex[:8]}{ext}"
    dest_path = resolve_safe_media_path(media_dir, stored_filename)
    max_bytes = settings.max_upload_bytes
    total_bytes = 0
    header_checked = False

    try:
        with dest_path.open("wb") as out_file:
            while True:
                chunk = await file.read(CHUNK_SIZE)
                if not chunk:
                    break
                if not header_checked:
                    validate_media_header_bytes(chunk[:64], ext)
                    header_checked = True
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise ValueError(
                        f"File exceeds the maximum allowed size of {max_bytes // (1024 * 1024)} MB."
                    )
                out_file.write(chunk)
        if total_bytes == 0:
            raise ValueError("Uploaded video file is empty.")
    except ValueError as exc:
        if dest_path.exists():
            dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_file", "message": str(exc)},
        ) from exc
    except OSError as exc:
        if dest_path.exists():
            dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"code": "storage_error", "message": "Failed to store uploaded video file."},
        ) from exc
    finally:
        await file.close()

    safe_original_name = Path(file.filename or stored_filename).name
    file_format = ext.lstrip(".").lower()

    with get_db() as conn:
        conn.execute(
            """
            UPDATE source_videos
            SET local_media_path = ?,
                original_filename = ?,
                file_format = ?,
                file_size_bytes = ?,
                match_status = 'ready_to_process',
                processing_status = 'ready_to_process',
                updated_at = datetime('now')
            WHERE youtube_video_id = ?
            """,
            (stored_filename, safe_original_name, file_format, total_bytes, clean_id),
        )
        conn.commit()
        updated = conn.execute(
            "SELECT * FROM source_videos WHERE youtube_video_id = ?",
            (clean_id,),
        ).fetchone()

    if old_filename and old_filename != stored_filename:
        try:
            old_path = resolve_safe_media_path(media_dir, old_filename)
            old_path.unlink(missing_ok=True)
        except (ValueError, OSError):
            pass

    record = _row_to_record(updated)
    return MediaImportResponse(
        video=record,
        status_label="Ready to Process",
        message="Authorized original video imported and matched. Ready to Process.",
    )


@router.delete("/{video_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_media_library_item(video_id: str) -> None:
    """Remove a video record and its associated local source file from the media library."""
    try:
        clean_id = validate_youtube_video_id(video_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_video_id", "message": str(exc)},
        ) from exc

    with get_db() as conn:
        row = conn.execute(
            "SELECT local_media_path FROM source_videos WHERE youtube_video_id = ?",
            (clean_id,),
        ).fetchone()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "not_in_library", "message": "Video ID not found in media library."},
            )
        conn.execute("DELETE FROM source_videos WHERE youtube_video_id = ?", (clean_id,))
        conn.commit()

    stored = row["local_media_path"]
    if stored:
        try:
            path = resolve_safe_media_path(get_settings().resolved_media_library_dir, stored)
            path.unlink(missing_ok=True)
        except (ValueError, OSError):
            pass
