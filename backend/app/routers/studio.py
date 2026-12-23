"""Phase 3 endpoints: AI Shorts generation jobs, transcripts, and Shorts Studio."""

import json
import sqlite3

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse

from app.config import get_settings
from app.database import get_db
from app.models import (
    ClipJobListResponse,
    ClipJobResponse,
    CreateClipJobRequest,
    GeneratedClipListResponse,
    GeneratedClipResponse,
    MusicTrackInfo,
    TranscriptResponse,
    TranscriptSegment,
)
from app.security import resolve_safe_media_path, validate_youtube_video_id
from app.services.pipeline_service import launch_clip_job_thread

router = APIRouter(prefix="/api/studio", tags=["Shorts Studio"])


def _row_to_job(row: sqlite3.Row) -> ClipJobResponse:
    return ClipJobResponse(
        id=row["id"],
        source_video_id=row["source_video_id"],
        youtube_video_id=row["youtube_video_id"],
        source_title=row["source_title"] if "source_title" in row.keys() else None,
        status=row["status"],
        progress_percent=row["progress_percent"],
        stage_message=row["stage_message"],
        error_message=row["error_message"],
        num_clips=row["num_clips"],
        clip_duration=row["clip_duration"],
        language=row["language"],
        enable_subtitles=bool(row["enable_subtitles"]),
        enable_progress_bar=bool(row["enable_progress_bar"]),
        enable_background_music=bool(row["enable_background_music"]),
        composition_mode=row["composition_mode"],
        transcript_id=row["transcript_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        completed_at=row["completed_at"],
    )


def _row_to_clip(row: sqlite3.Row) -> GeneratedClipResponse | None:
    settings = get_settings()
    filename = row["clip_filename"] or row["output_path"]
    if not filename:
        return None
    try:
        clip_path = resolve_safe_media_path(settings.clips_dir, filename)
    except ValueError:
        return None
    if not clip_path.is_file():
        return None

    hashtags_list: list[str] = []
    if "hashtags_json" in row.keys() and row["hashtags_json"]:
        try:
            parsed = json.loads(row["hashtags_json"])
            if isinstance(parsed, list):
                hashtags_list = [str(t) for t in parsed]
        except json.JSONDecodeError:
            hashtags_list = []
    elif row["hashtags"]:
        hashtags_list = [t for t in str(row["hashtags"]).split() if t]

    duration = float(row["duration_seconds"] or 0.0)
    if duration <= 0:
        duration = round(max(0.0, float(row["end_seconds"]) - float(row["start_seconds"])), 2)

    clip_id = int(row["id"])
    return GeneratedClipResponse(
        id=clip_id,
        source_video_id=row["source_video_id"],
        youtube_video_id=row["youtube_video_id"],
        source_title=row["source_title"],
        job_id=row["job_id"],
        transcript_id=row["transcript_id"],
        title=row["title"],
        description=row["description"] or "",
        hashtags=hashtags_list,
        explanation=row["explanation"],
        engagement_score=row["engagement_score"],
        recommended_duration=row["recommended_duration"],
        start_seconds=float(row["start_seconds"]),
        end_seconds=float(row["end_seconds"]),
        duration_seconds=duration,
        clip_filename=filename,
        has_subtitles=bool(row["subtitle_path"]),
        resolution=row["resolution"] or "1080x1920",
        file_size_bytes=clip_path.stat().st_size,
        status=row["status"],
        preview_url=f"/api/studio/clips/{clip_id}/stream",
        download_url=f"/api/studio/clips/{clip_id}/download",
        created_at=row["created_at"],
    )


@router.post("/jobs", response_model=ClipJobResponse, status_code=status.HTTP_202_ACCEPTED)
def create_generation_job(payload: CreateClipJobRequest) -> ClipJobResponse:
    """Start a real Whisper + Gemini + FFmpeg Shorts generation job."""
    try:
        clean_id = validate_youtube_video_id(payload.youtube_video_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_video_id", "message": str(exc)},
        ) from exc

    settings = get_settings()
    with get_db() as conn:
        source = conn.execute(
            "SELECT * FROM source_videos WHERE youtube_video_id = ?",
            (clean_id,),
        ).fetchone()

    if not source:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "source_not_found",
                "message": "Original source media required.",
            },
        )

    has_media = False
    if source["local_media_path"]:
        try:
            resolved = resolve_safe_media_path(
                settings.resolved_media_library_dir, source["local_media_path"]
            )
            has_media = resolved.is_file()
        except ValueError:
            has_media = False

    if not has_media:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "source_media_required",
                "message": "Original source media required.",
            },
        )

    with get_db() as conn:
        cursor = conn.execute(
            """
            INSERT INTO clip_jobs (
                source_video_id,
                youtube_video_id,
                status,
                progress_percent,
                stage_message,
                num_clips,
                clip_duration,
                language,
                enable_subtitles,
                enable_progress_bar,
                enable_background_music,
                composition_mode
            ) VALUES (?, ?, 'waiting', 0, 'Waiting to start', ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                source["id"],
                clean_id,
                payload.num_clips,
                payload.clip_duration,
                payload.language,
                int(payload.enable_subtitles),
                int(payload.enable_progress_bar),
                int(payload.enable_background_music),
                payload.composition_mode,
            ),
        )
        job_id = int(cursor.lastrowid)
        conn.commit()
        row = conn.execute(
            """
            SELECT j.*, s.title AS source_title
            FROM clip_jobs j
            JOIN source_videos s ON s.id = j.source_video_id
            WHERE j.id = ?
            """,
            (job_id,),
        ).fetchone()

    launch_clip_job_thread(job_id)
    return _row_to_job(row)


@router.get("/jobs", response_model=ClipJobListResponse)
def list_generation_jobs() -> ClipJobListResponse:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT j.*, s.title AS source_title
            FROM clip_jobs j
            JOIN source_videos s ON s.id = j.source_video_id
            ORDER BY j.id DESC
            LIMIT 50
            """
        ).fetchall()
    items = [_row_to_job(r) for r in rows]
    return ClipJobListResponse(items=items, total=len(items))


@router.get("/jobs/{job_id}", response_model=ClipJobResponse)
def get_generation_job(job_id: int) -> ClipJobResponse:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT j.*, s.title AS source_title
            FROM clip_jobs j
            JOIN source_videos s ON s.id = j.source_video_id
            WHERE j.id = ?
            """,
            (job_id,),
        ).fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "job_not_found", "message": "Generation job not found."},
        )
    return _row_to_job(row)


@router.get("/clips", response_model=GeneratedClipListResponse)
def list_generated_clips() -> GeneratedClipListResponse:
    """List only real generated clips whose MP4 files exist on disk."""
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT c.*,
                   s.youtube_video_id,
                   s.title AS source_title,
                   m.hashtags_json
            FROM generated_clips c
            JOIN source_videos s ON s.id = c.source_video_id
            LEFT JOIN clip_metadata m ON m.clip_id = c.id
            ORDER BY c.id DESC
            """
        ).fetchall()

    items: list[GeneratedClipResponse] = []
    for row in rows:
        record = _row_to_clip(row)
        if record is not None:
            items.append(record)
    return GeneratedClipListResponse(items=items, total=len(items))


@router.get("/clips/{clip_id}/stream")
def stream_generated_clip(clip_id: int) -> FileResponse:
    """Stream real generated MP4 file for HTML5 video preview (supports Range seeking)."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT clip_filename, output_path FROM generated_clips WHERE id = ?",
            (clip_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail={"code": "clip_not_found", "message": "Clip not found."})

    filename = row["clip_filename"] or row["output_path"]
    if not filename:
        raise HTTPException(status_code=404, detail={"code": "file_missing", "message": "Clip file missing."})

    clip_path = resolve_safe_media_path(get_settings().clips_dir, filename)
    if not clip_path.is_file():
        raise HTTPException(status_code=404, detail={"code": "file_missing", "message": "Clip file missing on disk."})

    return FileResponse(path=str(clip_path), media_type="video/mp4")


@router.get("/clips/{clip_id}/download")
def download_generated_clip(clip_id: int) -> FileResponse:
    """Download real generated MP4 file."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT title, clip_filename, output_path FROM generated_clips WHERE id = ?",
            (clip_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail={"code": "clip_not_found", "message": "Clip not found."})

    filename = row["clip_filename"] or row["output_path"]
    if not filename:
        raise HTTPException(status_code=404, detail={"code": "file_missing", "message": "Clip file missing."})

    clip_path = resolve_safe_media_path(get_settings().clips_dir, filename)
    if not clip_path.is_file():
        raise HTTPException(status_code=404, detail={"code": "file_missing", "message": "Clip file missing on disk."})

    safe_dl_name = f"clippulse_short_{clip_id}.mp4"
    return FileResponse(
        path=str(clip_path),
        media_type="video/mp4",
        filename=safe_dl_name,
    )


@router.delete("/clips/{clip_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_generated_clip(clip_id: int) -> None:
    """Delete a generated clip record, metadata, MP4 file, and ASS subtitle file."""
    settings = get_settings()
    with get_db() as conn:
        row = conn.execute(
            "SELECT clip_filename, output_path, subtitle_path FROM generated_clips WHERE id = ?",
            (clip_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail={"code": "clip_not_found", "message": "Clip not found."})
        conn.execute("DELETE FROM generated_clips WHERE id = ?", (clip_id,))
        conn.commit()

    for directory, fname in (
        (settings.clips_dir, row["clip_filename"] or row["output_path"]),
        (settings.subtitles_dir, row["subtitle_path"]),
    ):
        if fname:
            try:
                resolve_safe_media_path(directory, fname).unlink(missing_ok=True)
            except (ValueError, OSError):
                pass


@router.get("/transcripts/{source_video_id}", response_model=TranscriptResponse)
def get_latest_transcript(source_video_id: int) -> TranscriptResponse:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT * FROM transcripts
            WHERE source_video_id = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (source_video_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail={"code": "transcript_not_found", "message": "No transcript found."})

    raw_segments = json.loads(row["segments_json"])
    segments = [TranscriptSegment.model_validate(seg) for seg in raw_segments]
    return TranscriptResponse(
        id=row["id"],
        source_video_id=row["source_video_id"],
        requested_language=row["requested_language"],
        detected_language=row["detected_language"],
        language_probability=row["language_probability"],
        model_name=row["model_name"],
        full_text=row["full_text"],
        segments=segments,
        created_at=row["created_at"],
    )


@router.get("/music", response_model=list[MusicTrackInfo])
def list_background_music() -> list[MusicTrackInfo]:
    music_dir = get_settings().music_dir
    if not music_dir.is_dir():
        return []
    tracks: list[MusicTrackInfo] = []
    for f in sorted(music_dir.iterdir()):
        if f.is_file() and f.suffix.lower() in {".mp3", ".wav", ".m4a", ".aac", ".ogg"}:
            tracks.append(MusicTrackInfo(filename=f.name, size_bytes=f.stat().st_size))
    return tracks
