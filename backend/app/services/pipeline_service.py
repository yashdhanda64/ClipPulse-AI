"""Background AI Shorts generation pipeline orchestrator.

Persists real stage transitions in SQLite (`clip_jobs`) and preserves uploaded
source media files even when any processing stage fails.
"""

import json
from pathlib import Path
import threading
from typing import Optional
import uuid

from app.config import get_settings
from app.database import get_db
from app.security import resolve_safe_media_path
from app.services.ffmpeg_service import (
    extract_audio_wav,
    generate_ass_subtitle,
    probe_media,
    render_short_clip,
)
from app.services.gemini_service import analyze_highlights
from app.services.whisper_service import transcribe_audio


def _update_job(
    job_id: int,
    status: str,
    progress_percent: int,
    stage_message: str,
    error_message: Optional[str] = None,
    transcript_id: Optional[int] = None,
    completed: bool = False,
) -> None:
    with get_db() as conn:
        if completed:
            conn.execute(
                """
                UPDATE clip_jobs
                SET status = ?,
                    progress_percent = ?,
                    stage_message = ?,
                    error_message = ?,
                    transcript_id = COALESCE(?, transcript_id),
                    updated_at = datetime('now'),
                    completed_at = datetime('now')
                WHERE id = ?
                """,
                (status, progress_percent, stage_message, error_message, transcript_id, job_id),
            )
        else:
            conn.execute(
                """
                UPDATE clip_jobs
                SET status = ?,
                    progress_percent = ?,
                    stage_message = ?,
                    error_message = ?,
                    transcript_id = COALESCE(?, transcript_id),
                    updated_at = datetime('now')
                WHERE id = ?
                """,
                (status, progress_percent, stage_message, error_message, transcript_id, job_id),
            )
        conn.commit()


def _pick_background_music(music_dir: Path) -> Optional[Path]:
    if not music_dir.is_dir():
        return None
    for candidate in sorted(music_dir.iterdir()):
        if candidate.is_file() and candidate.suffix.lower() in {".mp3", ".wav", ".m4a", ".aac", ".ogg"}:
            return candidate
    return None


def _redact_all_secrets(message: str) -> str:
    settings = get_settings()
    for secret in (settings.gemini_api_key, settings.youtube_api_key, settings.google_client_secret):
        cleaned = secret.strip()
        if cleaned and cleaned in message:
            message = message.replace(cleaned, "[REDACTED]")
    return message


def run_clip_generation_job(job_id: int) -> None:
    """Execute the full Phase 3 pipeline synchronously for a given job_id."""
    settings = get_settings()
    audio_path: Optional[Path] = None

    try:
        with get_db() as conn:
            job = conn.execute("SELECT * FROM clip_jobs WHERE id = ?", (job_id,)).fetchone()
            if not job:
                return
            source = conn.execute(
                "SELECT * FROM source_videos WHERE id = ?",
                (job["source_video_id"],),
            ).fetchone()

        if not source or not source["local_media_path"]:
            raise RuntimeError("Original source media required.")

        source_path = resolve_safe_media_path(
            settings.resolved_media_library_dir, source["local_media_path"]
        )
        if not source_path.is_file():
            raise RuntimeError("Original source media required.")

        # --- Stage 1: Extracting audio ---
        _update_job(job_id, "extracting_audio", 10, "Inspecting media and extracting audio with FFmpeg…")
        probe = probe_media(source_path)
        if not probe.has_audio:
            raise RuntimeError("Source video has no audio track to transcribe with Whisper.")

        audio_path = settings.audio_cache_dir / f"job_{job_id}_{uuid.uuid4().hex[:6]}.wav"
        extract_audio_wav(source_path, audio_path)

        # --- Stage 2: Transcribing with Whisper ---
        _update_job(job_id, "transcribing", 25, "Transcribing speech with Whisper…")

        def on_transcribe_progress(frac: float, msg: str) -> None:
            pct = 25 + int(frac * 25)  # 25% -> 50%
            _update_job(job_id, "transcribing", min(50, pct), msg)

        transcript = transcribe_audio(
            audio_path,
            language=job["language"],
            on_progress=on_transcribe_progress,
        )

        with get_db() as conn:
            cursor = conn.execute(
                """
                INSERT INTO transcripts (
                    source_video_id,
                    requested_language,
                    detected_language,
                    language_probability,
                    model_name,
                    full_text,
                    segments_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    source["id"],
                    job["language"],
                    transcript.detected_language,
                    transcript.language_probability,
                    transcript.model_name,
                    transcript.full_text,
                    json.dumps(transcript.segments, ensure_ascii=False),
                ),
            )
            transcript_id = int(cursor.lastrowid)
            conn.commit()

        # --- Stage 3: Analyzing highlights with Gemini ---
        _update_job(
            job_id,
            "analyzing_highlights",
            55,
            "Analyzing transcript for Shorts highlights with Gemini AI…",
            transcript_id=transcript_id,
        )

        highlights = analyze_highlights(
            segments=transcript.segments,
            source_duration=probe.duration_seconds,
            num_clips=int(job["num_clips"]),
            target_duration=int(job["clip_duration"]),
            language=job["language"],
            video_title=source["title"],
        )

        # --- Stage 4: Rendering vertical 1080x1920 clips with FFmpeg ---
        total_clips = len(highlights)
        bgm_path = _pick_background_music(settings.music_dir) if job["enable_background_music"] else None

        for idx, hl in enumerate(highlights):
            pct = 65 + int((idx / max(1, total_clips)) * 30)
            _update_job(
                job_id,
                "rendering_clips",
                min(95, pct),
                f"Rendering Short {idx + 1} of {total_clips}: {hl.title}",
                transcript_id=transcript_id,
            )

            file_stem = f"{source['youtube_video_id']}_j{job_id}_c{idx + 1}_{uuid.uuid4().hex[:6]}"
            subtitle_file: Optional[Path] = None
            subtitle_name: Optional[str] = None
            if job["enable_subtitles"]:
                subtitle_name = f"{file_stem}.ass"
                subtitle_file = settings.subtitles_dir / subtitle_name
                generate_ass_subtitle(
                    segments=transcript.segments,
                    clip_start=hl.start_seconds,
                    clip_end=hl.end_seconds,
                    output_ass=subtitle_file,
                )

            clip_filename = f"{file_stem}.mp4"
            clip_path = settings.clips_dir / clip_filename
            render_short_clip(
                source_path=source_path,
                output_mp4=clip_path,
                start_seconds=hl.start_seconds,
                end_seconds=hl.end_seconds,
                subtitle_ass=subtitle_file,
                enable_progress_bar=bool(job["enable_progress_bar"]),
                composition_mode=job["composition_mode"],
                background_music_path=bgm_path,
                has_source_audio=probe.has_audio,
            )

            clip_duration = round(hl.end_seconds - hl.start_seconds, 2)
            hashtags_text = " ".join(hl.hashtags)

            with get_db() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO generated_clips (
                        source_video_id,
                        job_id,
                        transcript_id,
                        title,
                        description,
                        hashtags,
                        start_seconds,
                        end_seconds,
                        duration_seconds,
                        output_path,
                        clip_filename,
                        subtitle_path,
                        explanation,
                        engagement_score,
                        recommended_duration,
                        resolution,
                        status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        source["id"],
                        job_id,
                        transcript_id,
                        hl.title,
                        hl.description,
                        hashtags_text,
                        hl.start_seconds,
                        hl.end_seconds,
                        clip_duration,
                        clip_filename,
                        clip_filename,
                        subtitle_name,
                        hl.explanation,
                        hl.engagement_score,
                        hl.recommended_duration,
                        "1080x1920",
                        "completed",
                    ),
                )
                clip_id = int(cur.lastrowid)

                conn.execute(
                    """
                    INSERT INTO clip_metadata (
                        clip_id,
                        title,
                        description,
                        hashtags_json,
                        explanation,
                        engagement_score,
                        language
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        clip_id,
                        hl.title,
                        hl.description,
                        json.dumps(hl.hashtags, ensure_ascii=False),
                        hl.explanation,
                        hl.engagement_score,
                        transcript.detected_language or job["language"],
                    ),
                )
                conn.commit()

        _update_job(
            job_id,
            "completed",
            100,
            f"Completed! Generated {total_clips} vertical Short(s).",
            transcript_id=transcript_id,
            completed=True,
        )
    except Exception as exc:
        safe_error = _redact_all_secrets(str(exc))
        _update_job(
            job_id,
            "failed",
            0,
            "Processing failed. Original source video was preserved.",
            error_message=safe_error,
            completed=True,
        )
    finally:
        # Clean up temporary extracted audio cache; never touch uploaded source media.
        if audio_path and audio_path.exists():
            try:
                audio_path.unlink(missing_ok=True)
            except OSError:
                pass


def launch_clip_job_thread(job_id: int) -> threading.Thread:
    thread = threading.Thread(
        target=run_clip_generation_job,
        args=(job_id,),
        name=f"clippulse-job-{job_id}",
        daemon=True,
    )
    thread.start()
    return thread
