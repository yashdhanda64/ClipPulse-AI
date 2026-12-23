"""Phase 5 test suite: YouTube Shorts upload, AI metadata, scheduling, locks & recovery.

MOCKED UNIT/API TESTS run offline with an isolated SQLite DB and mocked Google upload APIs.
REAL VERIFICATION (`@pytest.mark.integration`) verifies the live connected YouTube channel
(`channels.list(mine=true)`), token refresh, and `youtube.upload` scope WITHOUT uploading
a test video to the creator's real channel.
"""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import pytest

from app.config import Settings, get_settings
from app.database import get_db, init_db
from app.main import create_app
from app.services.crypto_service import decrypt_secret, encrypt_secret
from app.services.gemini_service import GeneratedShortMetadata
from app.services.publishing_service import (
    execute_upload_job,
    format_utc_to_ist,
    parse_local_to_utc_iso,
    recover_interrupted_jobs,
)
from app.services.youtube_oauth_service import (
    AuthenticatedChannelProfile,
    TokenExchangeResult,
    fetch_authenticated_channel,
    refresh_access_token,
)
from app.services.youtube_upload_service import (
    YOUTUBE_UPLOAD_SCOPE,
    YouTubeUploadError,
    YouTubeUploadResult,
    validate_upload_metadata,
)

TEST_FERNET_KEY = Fernet.generate_key().decode()
USER_ID = "local_workspace_owner"


@pytest.fixture()
def pub_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "phase5.db"
    media_dir = tmp_path / "media_library"
    media_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        _env_file=None,
        app_env="testing",
        database_path=str(db_file),
        media_library_dir=str(media_dir),
        google_client_id="test-client-id",
        google_client_secret="test-client-secret",
        token_encryption_key=TEST_FERNET_KEY,
        gemini_api_key="test-gemini-key",
    )

    for path in (
        "app.config.get_settings",
        "app.database.get_settings",
        "app.routers.health.get_settings",
        "app.routers.dashboard.get_settings",
        "app.routers.auth_youtube.get_settings",
        "app.routers.publishing.get_settings",
        "app.services.crypto_service.get_settings",
        "app.services.session_service.get_settings",
        "app.services.youtube_oauth_service.get_settings",
        "app.services.youtube_upload_service.get_settings",
        "app.services.publishing_service.get_settings",
        "app.services.gemini_service.get_settings",
    ):
        monkeypatch.setattr(path, lambda: test_settings)

    # Prevent background daemon thread from racing deterministic unit tests
    monkeypatch.setattr("app.main.start_publishing_scheduler", lambda: None)
    monkeypatch.setattr("app.main.stop_publishing_scheduler", lambda: None)

    init_db()

    # Seed one real-like connected channel (encrypted refresh token) + one generated MP4 clip
    clip_file = test_settings.clips_dir / "sample_short.mp4"
    clip_file.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 128)

    encrypted_rt = encrypt_secret("1//mock-refresh-token")
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO connected_youtube_channels (
                user_id, youtube_channel_id, channel_name, encrypted_refresh_token, oauth_scopes, is_active
            ) VALUES (?, 'UC_mock_channel', 'Mock Creator', ?, ?, 1)
            """,
            (USER_ID, encrypted_rt, f"https://www.googleapis.com/auth/youtube.readonly {YOUTUBE_UPLOAD_SCOPE}"),
        )
        sv = conn.execute(
            """
            INSERT INTO source_videos (youtube_video_id, youtube_url, title, thumbnail_url, match_status)
            VALUES ('SrcVid12345', 'https://www.youtube.com/watch?v=SrcVid12345', 'Source Video', 'https://i.ytimg.com/vi/SrcVid12345/hqdefault.jpg', 'ready_to_process')
            """
        )
        sv_id = int(sv.lastrowid)
        t_cur = conn.execute(
            """
            INSERT INTO transcripts (source_video_id, requested_language, detected_language, model_name, full_text, segments_json)
            VALUES (?, 'en', 'en', 'base', 'Amazing gaming clutch moment.', ?)
            """,
            (sv_id, json.dumps([{"id": 0, "start": 0.0, "end": 12.0, "text": "Amazing gaming clutch moment."}])),
        )
        t_id = int(t_cur.lastrowid)
        c_cur = conn.execute(
            """
            INSERT INTO generated_clips (
                source_video_id, transcript_id, title, description, hashtags,
                start_seconds, end_seconds, duration_seconds, output_path, clip_filename, resolution, status
            ) VALUES (?, ?, 'Clutch Play', 'Sick gaming moment', '#Shorts', 0.0, 12.0, 12.0, ?, ?, '1080x1920', 'completed')
            """,
            (sv_id, t_id, clip_file.name, clip_file.name),
        )
        clip_id = int(c_cur.lastrowid)
        conn.commit()

    with TestClient(create_app()) as client:
        yield client, clip_id, test_settings


# ---------------------------------------------------------------------------
# 1. Mocked Unit & Security Tests
# ---------------------------------------------------------------------------

def test_publishing_endpoints_require_session(pub_env):
    client, clip_id, _ = pub_env
    assert client.get("/api/publishing/overview").status_code == 401
    assert client.get("/api/publishing/settings").status_code == 401
    assert client.get("/api/publishing/history").status_code == 401
    assert client.post(f"/api/publishing/clips/{clip_id}/approve").status_code == 401
    assert client.post(f"/api/publishing/clips/{clip_id}/upload", json={}).status_code == 401


def test_default_publishing_settings_are_safe(pub_env):
    client, _clip_id, _ = pub_env
    client.get("/api/auth/session")
    res = client.get("/api/publishing/settings")
    assert res.status_code == 200
    s = res.json()
    assert s["auto_publish_enabled"] is False
    assert s["manual_approval_required"] is True
    assert s["default_privacy_status"] == "private"
    assert s["allow_public_publishing"] is False
    assert s["max_uploads_per_day"] == 2
    assert s["timezone_name"] == "Asia/Kolkata"
    assert s["queue_paused"] is False


def test_timezone_ist_to_utc_and_back():
    utc_iso = parse_local_to_utc_iso("2027-01-15T18:30", "Asia/Kolkata")
    assert utc_iso == "2027-01-15T13:00:00Z"
    ist_display = format_utc_to_ist(utc_iso, "Asia/Kolkata")
    assert "06:30 PM IST" in ist_display


def test_metadata_validation_rules():
    # Valid private
    m = validate_upload_metadata(
        title="Epic Clutch",
        description="Watch this!",
        hashtags=["Shorts", "#Gaming"],
        tags=["#gaming", "clutch"],
        category_id="20",
        privacy_status="private",
        made_for_kids=False,
    )
    assert "#Shorts" in m.description
    assert m.tags == ["gaming", "clutch"]
    assert m.privacy_status == "private"

    # Public blocked by default
    with pytest.raises(YouTubeUploadError) as exc:
        validate_upload_metadata("Title", "Desc", [], [], "22", "public", False, allow_public_publishing=False)
    assert exc.value.code == "public_publishing_disabled"

    # Title > 100 chars rejected
    with pytest.raises(YouTubeUploadError):
        validate_upload_metadata("A" * 101, "Desc", [], [], "22", "private", False)

    # Scheduling forces private & requires future UTC
    future_utc = (datetime.now(timezone.utc) + timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%SZ")
    sched = validate_upload_metadata(
        "Scheduled Short", "Desc", [], [], "22", "public", False, publish_at_utc=future_utc, allow_public_publishing=True
    )
    assert sched.privacy_status == "private"
    assert sched.publish_at_utc == future_utc

    past_utc = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    with pytest.raises(YouTubeUploadError) as exc2:
        validate_upload_metadata("Old", "Desc", [], [], "22", "private", False, publish_at_utc=past_utc)
    assert exc2.value.code == "invalid_schedule"


def test_approval_gate_upload_duplicate_prevention_and_history_mocked(pub_env):
    client, clip_id, _ = pub_env
    client.get("/api/auth/session")

    # Blocked before manual approval
    blocked = client.post(f"/api/publishing/clips/{clip_id}/upload", json={})
    assert blocked.status_code == 400
    assert blocked.json()["detail"]["code"] == "approval_required"

    # Approve clip
    assert client.post(f"/api/publishing/clips/{clip_id}/approve").status_code == 200

    # Mock upload execution cleanly (don't run real HTTP thread inside assertion)
    def fake_launch(job_id: int):
        with patch("app.services.publishing_service.refresh_access_token") as mr, \
             patch("app.services.publishing_service.fetch_authenticated_channel") as mc, \
             patch("app.services.publishing_service.upload_short_resumable") as mu:
            mr.return_value = TokenExchangeResult("ya29.fake", None, YOUTUBE_UPLOAD_SCOPE, 3600)
            mc.return_value = AuthenticatedChannelProfile("UC_mock_channel", "Mock Creator", None, 10, 5)
            mu.return_value = YouTubeUploadResult("ytVid999", "https://www.youtube.com/shorts/ytVid999", "private", None)
            execute_upload_job(job_id)

    with patch("app.routers.publishing.launch_upload_thread", side_effect=fake_launch):
        up = client.post(
            f"/api/publishing/clips/{clip_id}/upload",
            json={"title": "Final Edited Title", "privacy_status": "private"},
        )
    assert up.status_code == 202
    job_id = up.json()["id"]

    # Duplicate upload MUST be blocked with 409
    dup = client.post(f"/api/publishing/clips/{clip_id}/upload", json={})
    assert dup.status_code == 409
    assert dup.json()["detail"]["code"] == "duplicate_upload"

    # Retry on completed upload MUST be blocked with 409
    ret = client.post(f"/api/publishing/jobs/{job_id}/retry")
    assert ret.status_code == 409

    # History contains uploaded video ID & URL
    hist = client.get("/api/publishing/history")
    assert hist.status_code == 200
    assert hist.json()["total"] == 1
    item = hist.json()["items"][0]
    assert item["youtube_video_id"] == "ytVid999"
    assert item["status"] == "uploaded"
    assert item["privacy_status"] == "private"
    assert "mock-refresh-token" not in hist.text


def test_scheduled_upload_and_restart_recovery_mocked(pub_env):
    client, clip_id, _ = pub_env
    client.get("/api/auth/session")
    client.post(f"/api/publishing/clips/{clip_id}/approve")

    future_local = (datetime.now(timezone.utc) + timedelta(days=2)).strftime("%Y-%m-%dT18:00")

    def fake_launch(job_id: int):
        with patch("app.services.publishing_service.refresh_access_token") as mr, \
             patch("app.services.publishing_service.fetch_authenticated_channel") as mc, \
             patch("app.services.publishing_service.upload_short_resumable") as mu:
            mr.return_value = TokenExchangeResult("ya29.fake", None, YOUTUBE_UPLOAD_SCOPE, 3600)
            mc.return_value = AuthenticatedChannelProfile("UC_mock_channel", "Mock Creator", None, 10, 5)
            pub_utc = parse_local_to_utc_iso(future_local, "Asia/Kolkata")
            mu.return_value = YouTubeUploadResult("schedVid1", "https://www.youtube.com/shorts/schedVid1", "private", pub_utc)
            execute_upload_job(job_id)

    with patch("app.routers.publishing.launch_upload_thread", side_effect=fake_launch):
        res = client.post(
            f"/api/publishing/clips/{clip_id}/schedule",
            json={"publish_at_local": future_local, "timezone_name": "Asia/Kolkata", "privacy_status": "public"},
        )
    assert res.status_code == 202
    assert res.json()["privacy_status"] == "private"  # Forced private for publishAt!

    with get_db() as conn:
        su = conn.execute("SELECT * FROM scheduled_uploads").fetchone()
    assert su is not None
    assert su["youtube_video_id"] == "schedVid1"
    assert su["status"] == "scheduled_on_youtube"

    # Simulate crashed uploading job without video ID -> recovers to queued
    with get_db() as conn:
        conn.execute(
            "INSERT INTO upload_jobs (clip_id, user_id, status, locked_by) VALUES (?, ?, 'uploading', 'dead-worker')",
            (clip_id, USER_ID),
        )
        conn.commit()
    assert recover_interrupted_jobs() == 1
    with get_db() as conn:
        rec = conn.execute("SELECT status, locked_by FROM upload_jobs WHERE youtube_video_id IS NULL ORDER BY id DESC LIMIT 1").fetchone()
    assert rec["status"] == "queued"
    assert rec["locked_by"] is None


def test_pause_resume_and_ai_metadata_mocked(pub_env):
    client, clip_id, _ = pub_env
    client.get("/api/auth/session")

    assert client.post("/api/publishing/settings/pause").json()["queue_paused"] is True
    assert client.post("/api/publishing/settings/resume").json()["queue_paused"] is False

    fake_meta = GeneratedShortMetadata(
        title="Insane Clutch Moment",
        description="Accurate breakdown of the clutch play.",
        hashtags=["#Shorts", "#Gaming"],
        tags=["gaming", "clutch"],
        thumbnail_text="CLUTCH WIN",
    )
    with patch("app.routers.publishing.generate_short_metadata", return_value=fake_meta):
        gen = client.post(f"/api/publishing/clips/{clip_id}/generate-metadata")
    assert gen.status_code == 200
    assert gen.json()["title"] == "Insane Clutch Moment"
    assert gen.json()["thumbnail_text"] == "CLUTCH WIN"


# ---------------------------------------------------------------------------
# 2. Real Connected YouTube Channel Verification (No test video uploaded)
# ---------------------------------------------------------------------------

@pytest.mark.integration
def test_real_youtube_channel_and_upload_scope():
    """Verifies real token refresh, channels.list(mine=true), and youtube.upload scope."""
    get_settings.cache_clear()
    s = get_settings()
    with get_db() as conn:
        row = conn.execute(
            "SELECT encrypted_refresh_token, oauth_scopes FROM connected_youtube_channels WHERE is_active = 1 LIMIT 1"
        ).fetchone()
    if not row:
        pytest.skip("No live YouTube channel connected.")

    scopes = [x for x in str(row["oauth_scopes"] or "").split() if x]
    assert YOUTUBE_UPLOAD_SCOPE in scopes
    plain = decrypt_secret(row["encrypted_refresh_token"])
    tok = refresh_access_token(plain)
    profile = fetch_authenticated_channel(tok.access_token)
    assert profile.channel_id
    assert profile.channel_name
    assert s.google_redirect_uri == "http://127.0.0.1:8000/api/auth/youtube/callback"
