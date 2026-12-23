"""Phase 3 test suite: Whisper transcription, Gemini highlights, FFmpeg rendering, Studio API.

MOCKED UNIT/API TESTS run offline using isolated temporary SQLite DB and storage dirs.
REAL INTEGRATION TESTS (`@pytest.mark.integration`) run real FFmpeg, FFprobe,
faster-whisper, and Google Gemini API calls on an authorized synthesized sample video.
"""

import json
import os
from pathlib import Path
import shutil
import subprocess
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import pytest

from app.config import Settings, get_settings
from app.database import get_db, init_db
from app.main import create_app
from app.services.ffmpeg_service import (
    extract_audio_wav,
    generate_ass_subtitle,
    probe_media,
    render_short_clip,
)
from app.services.gemini_service import (
    GeminiAnalysisError,
    _RawHighlightCandidate,
    analyze_highlights,
    validate_highlights,
)
from app.services.whisper_service import transcribe_audio

SAMPLE_VIDEO_ID = "Phase3Test1"


@pytest.fixture()
def studio_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Isolated SQLite database and working directories for Studio tests."""
    db_file = tmp_path / "studio_test.db"
    media_dir = tmp_path / "media_library"
    media_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        _env_file=None,
        app_env="testing",
        database_path=str(db_file),
        media_library_dir=str(media_dir),
        gemini_api_key="test-fake-gemini-key",
        youtube_api_key="test-fake-yt-key",
    )

    for module_path in (
        "app.config.get_settings",
        "app.database.get_settings",
        "app.routers.health.get_settings",
        "app.routers.dashboard.get_settings",
        "app.routers.videos.get_settings",
        "app.routers.studio.get_settings",
        "app.services.ffmpeg_service.get_settings",
        "app.services.whisper_service.get_settings",
        "app.services.gemini_service.get_settings",
        "app.services.pipeline_service.get_settings",
    ):
        monkeypatch.setattr(module_path, lambda: test_settings)

    init_db()
    with TestClient(create_app()) as client:
        yield client, test_settings


# ---------------------------------------------------------------------------
# 1. Mocked Unit & API Tests
# ---------------------------------------------------------------------------

def test_create_job_requires_authorized_source_media(studio_env):
    client, _settings = studio_env

    # Insert video metadata WITHOUT an authorized local media file
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO source_videos (youtube_video_id, youtube_url, title, match_status)
            VALUES (?, ?, ?, 'source_media_required')
            """,
            (SAMPLE_VIDEO_ID, f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}", "No Media Video"),
        )
        conn.commit()

    resp = client.post(
        "/api/studio/jobs",
        json={
            "youtube_video_id": SAMPLE_VIDEO_ID,
            "num_clips": 2,
            "clip_duration": 15,
            "language": "auto",
        },
    )
    assert resp.status_code == 400
    assert resp.json()["detail"]["message"] == "Original source media required."


def test_create_job_rejects_invalid_controls(studio_env):
    client, _settings = studio_env
    resp = client.post(
        "/api/studio/jobs",
        json={
            "youtube_video_id": SAMPLE_VIDEO_ID,
            "num_clips": 30,  # exceeds max 25
            "clip_duration": 30,
            "language": "auto",
        },
    )
    assert resp.status_code == 422


def test_create_job_allows_5_10_15_20_clips(studio_env):
    client, settings = studio_env
    sample_file = settings.resolved_media_library_dir / "authorized_batch.mp4"
    sample_file.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64)

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO source_videos (youtube_video_id, youtube_url, title, local_media_path, match_status)
            VALUES (?, ?, 'Batch Test', ?, 'ready_to_process')
            """,
            (SAMPLE_VIDEO_ID, f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}", sample_file.name),
        )
        conn.commit()

    with patch("app.routers.studio.launch_clip_job_thread"):
        for count in (5, 10, 15, 20):
            resp = client.post(
                "/api/studio/jobs",
                json={
                    "youtube_video_id": SAMPLE_VIDEO_ID,
                    "num_clips": count,
                    "clip_duration": 30,
                    "language": "auto",
                },
            )
            assert resp.status_code == 202
            assert resp.json()["num_clips"] == count


def test_validate_highlights_bounds_and_overlap_dedup():
    segments = [
        {"id": 0, "start": 0.0, "end": 10.0, "text": "Opening hook here."},
        {"id": 1, "start": 10.0, "end": 22.0, "text": "Great moment explained clearly."},
        {"id": 2, "start": 22.0, "end": 40.0, "text": "Final surprising twist and takeaway."},
    ]
    candidates = [
        _RawHighlightCandidate(
            start_seconds=-2.0,
            end_seconds=16.0,
            title="Hook Clip",
            description="Strong opening",
            hashtags=["viral", "#Shorts"],
            explanation="Grabs attention fast",
            engagement_score=92,
            recommended_duration=15,
        ),
        _RawHighlightCandidate(
            start_seconds=5.0,  # overlaps first clip!
            end_seconds=20.0,
            title="Overlapping Clip",
            description="Should be dropped",
            hashtags=["dup"],
            explanation="Overlaps higher scored clip",
            engagement_score=70,
            recommended_duration=15,
        ),
        _RawHighlightCandidate(
            start_seconds=22.0,
            end_seconds=99.0,  # exceeds source duration!
            title="Twist Clip",
            description="Big ending",
            hashtags=["twist"],
            explanation="Surprising finish",
            engagement_score=88,
            recommended_duration=15,
        ),
    ]

    result = validate_highlights(
        candidates=candidates,
        source_duration=40.0,
        target_duration=15,
        max_clips=3,
        segments=segments,
    )
    assert len(result) == 2
    assert result[0].title == "Hook Clip"
    assert 0.0 <= result[0].start_seconds < result[0].end_seconds <= 40.0
    assert "#Shorts" in result[0].hashtags
    assert "#viral" in result[0].hashtags
    assert result[1].title == "Twist Clip"
    assert result[1].end_seconds <= 40.0


def test_analyze_highlights_missing_key(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    empty_settings = Settings(
        _env_file=None,
        database_path=str(tmp_path / "nokey.db"),
        gemini_api_key="",
    )
    monkeypatch.setattr("app.services.gemini_service.get_settings", lambda: empty_settings)

    with pytest.raises(GeminiAnalysisError) as exc_info:
        analyze_highlights(
            segments=[{"id": 0, "start": 0.0, "end": 5.0, "text": "Hello world"}],
            source_duration=10.0,
            num_clips=1,
            target_duration=15,
        )
    assert exc_info.value.code == "missing_api_key"


def test_analyze_highlights_mocked_gemini_and_key_redaction(studio_env):
    _client, _settings = studio_env
    fake_json = json.dumps(
        {
            "highlights": [
                {
                    "start_seconds": 0.0,
                    "end_seconds": 12.0,
                    "title": "Big Reveal",
                    "description": "Awesome reveal moment",
                    "hashtags": ["#Shorts", "#Tech"],
                    "explanation": "Strong curiosity hook",
                    "engagement_score": 90,
                    "recommended_duration": 12,
                }
            ]
        }
    )

    mock_response = MagicMock()
    mock_response.text = fake_json
    mock_genai = MagicMock()
    mock_genai.Client.return_value.models.generate_content.return_value = mock_response

    with patch.dict("sys.modules", {"google.genai": mock_genai, "google": MagicMock(genai=mock_genai)}):
        with patch("app.services.gemini_service.get_settings", return_value=_settings):
            res = analyze_highlights(
                segments=[{"id": 0, "start": 0.0, "end": 12.0, "text": "Here is the big reveal today."}],
                source_duration=15.0,
                num_clips=1,
                target_duration=15,
                language="en",
            )
    assert len(res) == 1
    assert res[0].title == "Big Reveal"

    # Quota failure must redact secret key
    mock_genai.Client.return_value.models.generate_content.side_effect = RuntimeError(
        "429 quota exceeded for test-fake-gemini-key"
    )
    with patch.dict("sys.modules", {"google.genai": mock_genai, "google": MagicMock(genai=mock_genai)}):
        with patch("app.services.gemini_service.get_settings", return_value=_settings):
            with pytest.raises(GeminiAnalysisError) as exc_info:
                analyze_highlights(
                    segments=[{"id": 0, "start": 0.0, "end": 5.0, "text": "Test"}],
                    source_duration=10.0,
                    num_clips=1,
                    target_duration=15,
                )
    assert exc_info.value.code == "quota_exceeded"
    assert "test-fake-gemini-key" not in exc_info.value.message


def test_ass_subtitle_generation_highlights_active_word(tmp_path: Path):
    segments = [
        {
            "id": 0,
            "start": 5.0,
            "end": 8.0,
            "text": "Watch this crazy play",
            "words": [
                {"word": "Watch", "start": 5.0, "end": 5.6},
                {"word": "this", "start": 5.6, "end": 6.1},
                {"word": "crazy", "start": 6.1, "end": 6.8},
                {"word": "play", "start": 6.8, "end": 7.5},
            ],
        }
    ]
    ass_path = tmp_path / "sample.ass"
    generate_ass_subtitle(segments, clip_start=5.0, clip_end=9.0, output_ass=ass_path)
    content = ass_path.read_text(encoding="utf-8")
    assert "PlayResX: 1080" in content
    assert "PlayResY: 1920" in content
    assert r"\c&H0038E8FF&" in content
    assert "crazy" in content
    assert "Dialogue: 0,0:00:00.00," in content


# ---------------------------------------------------------------------------
# 2. Real End-to-End Integration Test (FFmpeg + Whisper + Gemini + SQLite + Stream)
# ---------------------------------------------------------------------------

def _create_authorized_sample_video(out_mp4: Path, work_dir: Path) -> Path:
    """Synthesize a real 1280x720 authorized sample MP4 with spoken English audio."""
    wav_path = work_dir / "speech.wav"
    spoken_text = (
        "Welcome to ClipPulse AI! Today I want to share the single biggest secret "
        "to creating viral YouTube Shorts. First, hook your viewers in the opening "
        "two seconds with a bold surprise. Next, keep your pacing tight and highlight "
        "every key word on screen. Finally, finish with a memorable punchline that makes "
        "everyone replay the video right away. Thanks for watching!"
    )

    ps_script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.Rate = 0; "
        f"$s.SetOutputToWaveFile('{wav_path.as_posix()}'); "
        f"$s.Speak('{spoken_text}'); "
        "$s.Dispose()"
    )
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-Command", ps_script],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0 or not wav_path.is_file():
        pytest.skip(f"Could not synthesize sample speech audio on this host: {proc.stderr}")

    probe = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(wav_path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    dur = float(probe.stdout.strip())

    # Combine animated test video (1280x720 landscape) with real speech WAV -> MP4
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size=1280x720:rate=30:duration={dur:.2f}",
            "-i",
            str(wav_path),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-shortest",
            str(out_mp4),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return out_mp4


@pytest.mark.integration
def test_real_phase3_end_to_end_pipeline(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Real end-to-end test: FFmpeg audio -> Whisper -> Gemini -> 1080x1920 MP4 -> SQLite -> stream."""
    get_settings.cache_clear()
    real_settings = get_settings()
    if not real_settings.gemini_api_key.strip():
        pytest.skip("Real Phase 3 integration test skipped: GEMINI_API_KEY is not configured.")
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("Real Phase 3 integration test skipped: FFmpeg/FFprobe not found.")

    db_file = tmp_path / "real_p3.db"
    media_dir = tmp_path / "media_library"
    media_dir.mkdir(parents=True, exist_ok=True)
    sample_mp4 = media_dir / "authorized_sample.mp4"
    _create_authorized_sample_video(sample_mp4, tmp_path)

    test_settings = Settings(
        _env_file=None,
        app_env="testing",
        database_path=str(db_file),
        media_library_dir=str(media_dir),
        gemini_api_key=real_settings.gemini_api_key,
        gemini_model=real_settings.gemini_model,
        whisper_model=real_settings.whisper_model,
        whisper_device="cpu",
        whisper_compute_type="int8",
    )

    for module_path in (
        "app.config.get_settings",
        "app.database.get_settings",
        "app.routers.studio.get_settings",
        "app.services.ffmpeg_service.get_settings",
        "app.services.whisper_service.get_settings",
        "app.services.gemini_service.get_settings",
        "app.services.pipeline_service.get_settings",
    ):
        monkeypatch.setattr(module_path, lambda: test_settings)

    init_db()

    # 1. Real FFprobe
    src_probe = probe_media(sample_mp4)
    assert src_probe.duration_seconds > 10.0
    assert src_probe.has_audio is True

    # 2. Real FFmpeg audio extraction
    wav_out = test_settings.audio_cache_dir / "sample_16k.wav"
    extract_audio_wav(sample_mp4, wav_out)
    assert wav_out.is_file() and wav_out.stat().st_size > 1000

    # 3. Real Whisper transcription (auto-detect language, word timestamps)
    transcript = transcribe_audio(wav_out, language="auto")
    assert len(transcript.full_text) > 20
    assert len(transcript.segments) >= 1
    assert transcript.detected_language == "en"

    # 4. Real Gemini AI highlight detection
    highlights = analyze_highlights(
        segments=transcript.segments,
        source_duration=src_probe.duration_seconds,
        num_clips=1,
        target_duration=15,
        language="en",
        video_title="ClipPulse AI Authorized Sample",
    )
    assert len(highlights) >= 1
    hl = highlights[0]
    assert 0.0 <= hl.start_seconds < hl.end_seconds <= src_probe.duration_seconds
    assert hl.title
    assert hl.engagement_score >= 0

    # 5. Real ASS subtitle generation
    ass_path = test_settings.subtitles_dir / "real_short.ass"
    generate_ass_subtitle(transcript.segments, hl.start_seconds, hl.end_seconds, ass_path)
    assert ass_path.is_file() and "Dialogue:" in ass_path.read_text(encoding="utf-8")

    # 6. Real FFmpeg vertical 1080x1920 H.264/AAC Shorts rendering
    out_short = test_settings.clips_dir / "real_short.mp4"
    render_short_clip(
        source_path=sample_mp4,
        output_mp4=out_short,
        start_seconds=hl.start_seconds,
        end_seconds=hl.end_seconds,
        subtitle_ass=ass_path,
        enable_progress_bar=True,
        composition_mode="center_crop",
        has_source_audio=True,
    )
    short_probe = probe_media(out_short)
    assert short_probe.width == 1080
    assert short_probe.height == 1920
    assert short_probe.video_codec == "h264"
    assert short_probe.audio_codec == "aac"
    assert short_probe.has_audio is True

    # 7. Real SQLite persistence + HTTP streaming (Range 206) + download
    with get_db() as conn:
        sv_cur = conn.execute(
            """
            INSERT INTO source_videos (youtube_video_id, youtube_url, title, local_media_path, match_status)
            VALUES (?, ?, ?, ?, 'ready_to_process')
            """,
            (SAMPLE_VIDEO_ID, f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}", "Sample", sample_mp4.name),
        )
        sv_id = int(sv_cur.lastrowid)
        t_cur = conn.execute(
            """
            INSERT INTO transcripts (source_video_id, requested_language, detected_language, model_name, full_text, segments_json)
            VALUES (?, 'auto', ?, ?, ?, ?)
            """,
            (sv_id, transcript.detected_language, transcript.model_name, transcript.full_text, json.dumps(transcript.segments)),
        )
        t_id = int(t_cur.lastrowid)
        c_cur = conn.execute(
            """
            INSERT INTO generated_clips (
                source_video_id, transcript_id, title, description, hashtags,
                start_seconds, end_seconds, duration_seconds, output_path, clip_filename, subtitle_path, resolution, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '1080x1920', 'completed')
            """,
            (
                sv_id,
                t_id,
                hl.title,
                hl.description,
                " ".join(hl.hashtags),
                hl.start_seconds,
                hl.end_seconds,
                round(hl.end_seconds - hl.start_seconds, 2),
                out_short.name,
                out_short.name,
                ass_path.name,
            ),
        )
        clip_id = int(c_cur.lastrowid)
        conn.execute(
            """
            INSERT INTO clip_metadata (clip_id, title, description, hashtags_json, explanation, engagement_score, language)
            VALUES (?, ?, ?, ?, ?, ?, 'en')
            """,
            (clip_id, hl.title, hl.description, json.dumps(hl.hashtags), hl.explanation, hl.engagement_score),
        )
        conn.commit()

    with TestClient(create_app()) as client:
        clips_res = client.get("/api/studio/clips")
        assert clips_res.status_code == 200
        assert clips_res.json()["total"] == 1

        # Verify byte-range streaming for HTML5 video play/pause/seek
        stream_res = client.get(
            f"/api/studio/clips/{clip_id}/stream",
            headers={"Range": "bytes=0-1023"},
        )
        assert stream_res.status_code == 206
        assert stream_res.headers["content-type"].startswith("video/mp4")
        assert len(stream_res.content) == 1024

        dl_res = client.get(f"/api/studio/clips/{clip_id}/download")
        assert dl_res.status_code == 200
        assert "attachment" in dl_res.headers.get("content-disposition", "").lower()

        del_res = client.delete(f"/api/studio/clips/{clip_id}")
        assert del_res.status_code == 204
        assert not out_short.exists()
        assert not ass_path.exists()
