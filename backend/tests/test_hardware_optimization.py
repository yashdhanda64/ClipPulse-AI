"""Unit tests for Core i5 / 8 GB RAM optimizations (hardware profile, caching, checkpoints, fallback)."""

import json
from pathlib import Path
from unittest.mock import patch

import pytest

from app.config import Settings
from app.database import get_db, init_db
from app.services.ffmpeg_service import FFmpegError, render_short_clip_with_encoder
from app.services.gemini_service import ValidatedHighlight, _build_cache_key, _load_cached_highlights, _store_cached_highlights
from app.services.hardware_service import (
    HardwareProfile,
    VerifiedEncoder,
    get_memory_snapshot,
    get_mode_execution_config,
)
from app.services.pipeline_service import _load_existing_transcript, _parse_checkpoint, _save_checkpoint


def test_memory_snapshot_returns_valid_numbers():
    snap = get_memory_snapshot()
    assert snap.total_ram_gb >= 0
    assert snap.available_ram_gb >= 0
    assert snap.process_peak_rss_mb >= 0
    # On Windows we expect real nonzero values
    assert snap.total_ram_gb > 0
    assert snap.process_peak_rss_mb > 0


def test_mode_execution_configs_respect_hardware_profile():
    i5_profile = HardwareProfile(
        cpu_model="Intel(R) Core(TM) i5-6300U CPU @ 2.40GHz",
        physical_cores=2,
        logical_processors=4,
        total_ram_gb=7.88,
        available_ram_gb=1.8,
        gpus=["Intel(R) HD Graphics 520"],
        cuda_available=False,
        cuda_device_count=0,
        verified_encoders=[
            VerifiedEncoder("h264_qsv", True, 1.5),
            VerifiedEncoder("libx264", False, 1.8),
        ],
        recommended_encoder="h264_qsv",
        recommended_mode="fast",
        recommended_cpu_threads=4,
        max_concurrent_jobs=1,
        ffmpeg_available=True,
    )

    fast = get_mode_execution_config("fast", i5_profile)
    bal = get_mode_execution_config("balanced", i5_profile)
    hq = get_mode_execution_config("high_quality", i5_profile)

    assert fast.beam_size == 1
    assert fast.cpu_threads == 4
    assert fast.vad_filter is True
    assert fast.encoder_name == "h264_qsv"
    assert "libx264" in fast.cpu_fallback_args
    assert "veryfast" in fast.cpu_fallback_args

    assert bal.beam_size == 3
    assert hq.beam_size == 5
    assert hq.condition_on_previous_text is True


def test_highlight_cache_and_checkpoint_roundtrip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "opt.db"
    test_s = Settings(_env_file=None, database_path=str(db_file), media_library_dir=str(tmp_path / "media"))
    monkeypatch.setattr("app.database.get_settings", lambda: test_s)
    init_db()

    with get_db() as conn:
        sv = conn.execute(
            "INSERT INTO source_videos (youtube_video_id, youtube_url, title, match_status) VALUES ('OptVid12345', 'https://youtu.be/OptVid12345', 'Opt Video', 'ready_to_process')"
        )
        sv_id = int(sv.lastrowid)
        tc = conn.execute(
            "INSERT INTO transcripts (source_video_id, requested_language, detected_language, model_name, full_text, segments_json) VALUES (?, 'hi', 'hi', 'base', 'Hello', ?)",
            (sv_id, json.dumps([{"id": 0, "start": 0.0, "end": 10.0, "text": "Hello"}])),
        )
        tid = int(tc.lastrowid)
        jc = conn.execute(
            "INSERT INTO clip_jobs (source_video_id, youtube_video_id, status, processing_mode) VALUES (?, 'OptVid12345', 'waiting', 'fast')",
            (sv_id,),
        )
        jid = int(jc.lastrowid)
        conn.commit()

    # Transcript reuse works
    reused = _load_existing_transcript(sv_id, "hi", "base")
    assert reused is not None
    assert reused["id"] == tid

    # Highlight cache roundtrip works
    hl = ValidatedHighlight(0.0, 10.0, "Hook", "Desc", ["#Shorts"], "Fun", 88.0, 10)
    ck = _build_cache_key(tid, 1, 2, 30, "hi", "gemini-test")
    _store_cached_highlights(ck, tid, 2, 30, "hi", "gemini-test", [hl])
    loaded = _load_cached_highlights(ck)
    assert loaded is not None and len(loaded) == 1 and loaded[0].title == "Hook"

    # Checkpoint roundtrip works
    _save_checkpoint(jid, tid, [hl], [0])
    with get_db() as conn:
        raw_cp = conn.execute("SELECT checkpoint_json FROM clip_jobs WHERE id = ?", (jid,)).fetchone()[0]
    cp_tid, cp_hls, cp_done = _parse_checkpoint(raw_cp)
    assert cp_tid == tid
    assert len(cp_hls) == 1
    assert cp_done == {0}


def test_ffmpeg_falls_back_to_libx264_if_hw_fails(tmp_path: Path):
    src = tmp_path / "src.mp4"
    src.write_bytes(b"fake")
    out = tmp_path / "out.mp4"
    calls = []

    def fake_run(cmd, prefix):
        calls.append(cmd)
        if "h264_qsv" in cmd:
            raise FFmpegError("simulated qsv failure")
        out.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64)
        return None

    with patch("app.services.ffmpeg_service._run_command", side_effect=fake_run):
        res_path, enc_used = render_short_clip_with_encoder(
            source_path=src,
            output_mp4=out,
            start_seconds=0.0,
            end_seconds=5.0,
            encoder_name="h264_qsv",
            encoder_args=["-c:v", "h264_qsv"],
            cpu_fallback_args=["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"],
            has_source_audio=False,
        )
    assert res_path == out
    assert enc_used == "libx264"
    assert len(calls) == 2
