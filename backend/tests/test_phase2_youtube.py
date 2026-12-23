"""Phase 2 test suite: YouTube URL parsing, Data API v3 service, and Media Library.

MOCKED UNIT/API TESTS run offline with an isolated temporary SQLite database and
temporary media_library directory. REAL GOOGLE API INTEGRATION TESTS are marked
with `@pytest.mark.integration` and skipped unless YOUTUBE_API_KEY is configured.
"""

import io
import os
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import httpx
import pytest

from app.config import Settings, get_settings
from app.database import init_db
from app.main import create_app
from app.security import assert_safe_external_url, extract_youtube_video_id
from app.services.youtube_service import (
    YouTubeAPIError,
    fetch_video_metadata,
    format_duration,
    parse_iso8601_duration,
)

# Minimal valid MP4 header containing 'ftyp' box signature
FAKE_MP4_BYTES = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + b"\x00" * 64
FAKE_ALT_MP4_BYTES = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + b"\x00" * 64
SAMPLE_VIDEO_ID = "dQw4w9WgXcQ"


def _make_public_api_payload(video_id: str = SAMPLE_VIDEO_ID, privacy: str = "public") -> dict:
    return {
        "kind": "youtube#videoListResponse",
        "items": [
            {
                "id": video_id,
                "snippet": {
                    "title": "Sample Authorized Creator Video",
                    "description": "Original creator upload description.",
                    "channelId": "UC_test_channel_123",
                    "channelTitle": "ClipPulse Test Channel",
                    "publishedAt": "2026-01-15T12:00:00Z",
                    "thumbnails": {
                        "high": {"url": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"},
                        "maxres": {"url": f"https://i.ytimg.com/vi/{video_id}/maxresdefault.jpg"},
                    },
                },
                "contentDetails": {
                    "duration": "PT2M15S",
                },
                "status": {
                    "privacyStatus": privacy,
                },
            }
        ],
    }


def _mock_httpx_response(status_code: int, json_body: dict) -> MagicMock:
    resp = MagicMock(spec=httpx.Response)
    resp.status_code = status_code
    resp.json.return_value = json_body
    return resp


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Provide an isolated SQLite DB, media library dir, and test YOUTUBE_API_KEY."""
    db_file = tmp_path / "test_clippulse.db"
    media_dir = tmp_path / "media_library"
    media_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        _env_file=None,
        app_env="testing",
        database_path=str(db_file),
        media_library_dir=str(media_dir),
        youtube_api_key="test-fake-key-do-not-use",
    )

    monkeypatch.setattr("app.config.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.database.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.routers.videos.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.routers.health.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.routers.dashboard.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.services.youtube_service.get_settings", lambda: test_settings)

    init_db()
    app = create_app()
    with TestClient(app) as client:
        yield client, media_dir, test_settings


# ---------------------------------------------------------------------------
# 1. Mocked Unit Tests: URL validation, SSRF guard & duration helpers
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "url,expected",
    [
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"),
        ("http://youtube.com/watch?v=AbCdEfGhIjK&t=42s", "AbCdEfGhIjK"),
        ("https://m.youtube.com/watch?v=12345678901&feature=share", "12345678901"),
        ("https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
        ("https://youtu.be/dQw4w9WgXcQ?si=abc123", "dQw4w9WgXcQ"),
        ("https://www.youtube.com/shorts/abcDEF_-123", "abcDEF_-123"),
        ("https://youtube.com/embed/dQw4w9WgXcQ?autoplay=1", "dQw4w9WgXcQ"),
        ("https://www.youtube.com/live/LiveVid_001?feature=share", "LiveVid_001"),
    ],
)
def test_supported_youtube_url_formats(url: str, expected: str):
    assert extract_youtube_video_id(url) == expected


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "   ",
        "not-a-url",
        "ftp://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "javascript:alert(1)",
        "https://evil.example.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
        "https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=short",
        "https://www.youtube.com/watch?v=toolongvideoid123",
        "https://www.youtube.com/watch?v=bad$char!12",
        "https://www.youtube.com/watch",
        "https://youtu.be/",
        "https://www.youtube.com/shorts/",
        "https://www.youtube.com/live/",
    ],
)
def test_invalid_youtube_urls_rejected(bad_url: str):
    with pytest.raises(ValueError):
        extract_youtube_video_id(bad_url)


@pytest.mark.parametrize(
    "ssrf_url",
    [
        "http://127.0.0.1:8000/api/health",
        "http://localhost/admin",
        "http://169.254.169.254/latest/meta-data/",
        "file:///etc/passwd",
        "https://user:secret@example.com/video.mp4",
    ],
)
def test_ssrf_guard_blocks_internal_and_unsafe_urls(ssrf_url: str):
    with pytest.raises(ValueError):
        assert_safe_external_url(ssrf_url)


def test_iso_duration_parsing_and_formatting():
    assert parse_iso8601_duration("PT45S") == 45
    assert parse_iso8601_duration("PT2M15S") == 135
    assert parse_iso8601_duration("PT1H2M3S") == 3723
    assert parse_iso8601_duration("P1DT1H") == 90000
    assert parse_iso8601_duration("INVALID") is None
    assert format_duration(45) == "0:45"
    assert format_duration(135) == "2:15"
    assert format_duration(3723) == "1:02:03"
    assert format_duration(None) == "0:00"


# ---------------------------------------------------------------------------
# 2. Mocked YouTube Data API v3 Service & Endpoint Tests
# ---------------------------------------------------------------------------

def test_public_video_metadata_lookup_mocked(isolated_env):
    client, _media_dir, _settings = isolated_env
    mock_resp = _mock_httpx_response(200, _make_public_api_payload())

    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client = mock_client_cls.return_value.__enter__.return_value
        mock_client.get.return_value = mock_resp

        resp = client.post(
            "/api/videos/lookup",
            json={"url": f"https://www.youtube.com/live/{SAMPLE_VIDEO_ID}"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["already_in_library"] is False
    assert body["status_label"] == "Source Media Required"
    assert body["video"]["youtube_video_id"] == SAMPLE_VIDEO_ID
    assert body["video"]["title"] == "Sample Authorized Creator Video"
    assert body["video"]["channel_id"] == "UC_test_channel_123"
    assert body["video"]["duration_seconds"] == 135
    assert body["video"]["duration_formatted"] == "2:15"
    assert body["video"]["privacy_status"] == "public"
    assert body["video"]["has_authorized_media"] is False
    assert "maxresdefault.jpg" in body["video"]["thumbnail_url"]
    assert body["video"]["embed_url"] == f"https://www.youtube-nocookie.com/embed/{SAMPLE_VIDEO_ID}?rel=0"
    assert body["video"]["remix_url"] == f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}"
    assert body["video"]["remix_help_url"].startswith("https://support.google.com/youtube/")

    # URL history persisted & retrievable
    hist = client.get("/api/videos/history")
    assert hist.status_code == 200
    assert hist.json()["total"] == 1
    assert hist.json()["items"][0]["youtube_video_id"] == SAMPLE_VIDEO_ID
    assert hist.json()["items"][0]["lookup_count"] == 1

    # Deleting from URL history removes only history entry, keeping media library intact
    del_h = client.delete(f"/api/videos/history/{SAMPLE_VIDEO_ID}")
    assert del_h.status_code == 204
    assert client.get("/api/videos/history").json()["total"] == 0
    assert client.get("/api/videos").json()["total"] == 1

    # Ensure API called official endpoint with required parts
    called_url, called_kwargs = mock_client.get.call_args[0][0], mock_client.get.call_args[1]
    assert called_url == "https://www.googleapis.com/youtube/v3/videos"
    assert called_kwargs["params"]["part"] == "snippet,contentDetails,status"
    assert called_kwargs["params"]["id"] == SAMPLE_VIDEO_ID
    assert "test-fake-key-do-not-use" not in resp.text


def test_private_video_rejected_mocked(isolated_env):
    client, _media_dir, _settings = isolated_env
    mock_resp = _mock_httpx_response(200, _make_public_api_payload(privacy="private"))

    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client_cls.return_value.__enter__.return_value.get.return_value = mock_resp
        resp = client.post(
            "/api/videos/lookup",
            json={"url": f"https://youtu.be/{SAMPLE_VIDEO_ID}"},
        )

    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "private_video"


def test_unavailable_video_not_found_mocked(isolated_env):
    client, _media_dir, _settings = isolated_env
    mock_resp = _mock_httpx_response(200, {"kind": "youtube#videoListResponse", "items": []})

    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client_cls.return_value.__enter__.return_value.get.return_value = mock_resp
        resp = client.post(
            "/api/videos/lookup",
            json={"url": f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}"},
        )

    assert resp.status_code == 404
    assert resp.json()["detail"]["code"] == "video_not_found"


def test_missing_api_key_returns_503(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    empty_key_settings = Settings(
        _env_file=None,
        database_path=str(tmp_path / "nokey.db"),
        media_library_dir=str(tmp_path / "media"),
        youtube_api_key="",
    )
    monkeypatch.setattr("app.config.get_settings", lambda: empty_key_settings)
    monkeypatch.setattr("app.database.get_settings", lambda: empty_key_settings)
    monkeypatch.setattr("app.routers.videos.get_settings", lambda: empty_key_settings)
    monkeypatch.setattr("app.services.youtube_service.get_settings", lambda: empty_key_settings)
    init_db()

    with TestClient(create_app()) as client:
        resp = client.post(
            "/api/videos/lookup",
            json={"url": f"https://youtu.be/{SAMPLE_VIDEO_ID}"},
        )

    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "missing_api_key"


def test_quota_exceeded_handled_and_key_redacted(isolated_env):
    client, _media_dir, _settings = isolated_env
    quota_payload = {
        "error": {
            "code": 403,
            "message": "Quota exceeded for key test-fake-key-do-not-use",
            "errors": [{"reason": "quotaExceeded"}],
        }
    }
    mock_resp = _mock_httpx_response(403, quota_payload)

    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client_cls.return_value.__enter__.return_value.get.return_value = mock_resp
        resp = client.post(
            "/api/videos/lookup",
            json={"url": f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}"},
        )

    assert resp.status_code == 429
    assert resp.json()["detail"]["code"] == "quota_exceeded"
    assert "test-fake-key-do-not-use" not in resp.text


def test_network_error_handled(isolated_env):
    client, _media_dir, _settings = isolated_env

    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client_cls.return_value.__enter__.return_value.get.side_effect = (
            httpx.ConnectError("connection reset")
        )
        resp = client.post(
            "/api/videos/lookup",
            json={"url": f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}"},
        )

    assert resp.status_code == 502
    assert resp.json()["detail"]["code"] == "network_error"


# ---------------------------------------------------------------------------
# 3. Authorized Media Library Matching, Upload Validation & Duplicate Checks
# ---------------------------------------------------------------------------

def test_media_library_match_import_and_duplicate_prevention(isolated_env):
    client, media_dir, _settings = isolated_env
    mock_resp = _mock_httpx_response(200, _make_public_api_payload())

    # Step 1: Lookup creates record as Source Media Required
    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client_cls.return_value.__enter__.return_value.get.return_value = mock_resp
        lookup1 = client.post(
            "/api/videos/lookup",
            json={"url": f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}"},
        )
    assert lookup1.status_code == 200
    assert lookup1.json()["status_label"] == "Source Media Required"

    # Step 2: Import rejected without authorization confirmation
    no_auth = client.post(
        f"/api/videos/{SAMPLE_VIDEO_ID}/import-media",
        files={"file": ("source.mp4", io.BytesIO(FAKE_MP4_BYTES), "video/mp4")},
        data={"authorization_confirmed": "false"},
    )
    assert no_auth.status_code == 400
    assert no_auth.json()["detail"]["code"] == "authorization_required"

    # Step 3: Import rejected for invalid extension or disguised HTML payload
    bad_ext = client.post(
        f"/api/videos/{SAMPLE_VIDEO_ID}/import-media",
        files={"file": ("malware.exe", io.BytesIO(b"MZ123456"), "application/octet-stream")},
        data={"authorization_confirmed": "true"},
    )
    assert bad_ext.status_code == 400

    fake_mp4 = client.post(
        f"/api/videos/{SAMPLE_VIDEO_ID}/import-media",
        files={"file": ("fake.mp4", io.BytesIO(b"<html>not a video</html>"), "video/mp4")},
        data={"authorization_confirmed": "true"},
    )
    assert fake_mp4.status_code == 400

    # Step 4: Valid original MP4 import marks video Ready to Process
    imported = client.post(
        f"/api/videos/{SAMPLE_VIDEO_ID}/import-media",
        files={"file": ("../../original.mp4", io.BytesIO(FAKE_MP4_BYTES), "video/mp4")},
        data={"authorization_confirmed": "true"},
    )
    assert imported.status_code == 200
    imp_body = imported.json()
    assert imp_body["status_label"] == "Ready to Process"
    assert imp_body["video"]["has_authorized_media"] is True
    assert imp_body["video"]["original_filename"] == "original.mp4"
    assert imp_body["video"]["file_format"] == "mp4"
    assert len(list(media_dir.iterdir())) == 1

    # Step 5: Duplicate media import rejected with 409 unless replace=true
    dup_import = client.post(
        f"/api/videos/{SAMPLE_VIDEO_ID}/import-media",
        files={"file": ("second.mp4", io.BytesIO(FAKE_ALT_MP4_BYTES), "video/mp4")},
        data={"authorization_confirmed": "true", "replace": "false"},
    )
    assert dup_import.status_code == 409
    assert dup_import.json()["detail"]["code"] == "duplicate_media"

    # Step 6: Repeat URL lookup matches existing library entry, preserves media, NO duplicate rows
    with patch("app.services.youtube_service.httpx.Client") as mock_client_cls:
        mock_client_cls.return_value.__enter__.return_value.get.return_value = mock_resp
        lookup2 = client.post(
            "/api/videos/lookup",
            json={"url": f"https://youtube.com/shorts/{SAMPLE_VIDEO_ID}"},
        )
    assert lookup2.status_code == 200
    l2_body = lookup2.json()
    assert l2_body["already_in_library"] is True
    assert l2_body["status_label"] == "Ready to Process"
    assert l2_body["video"]["has_authorized_media"] is True

    listing = client.get("/api/videos")
    assert listing.status_code == 200
    assert listing.json()["total"] == 1

    # Step 7: Replace existing media works and cleans up old file
    replaced = client.post(
        f"/api/videos/{SAMPLE_VIDEO_ID}/import-media",
        files={"file": ("updated.mp4", io.BytesIO(FAKE_ALT_MP4_BYTES), "video/mp4")},
        data={"authorization_confirmed": "true", "replace": "true"},
    )
    assert replaced.status_code == 200
    assert replaced.json()["video"]["original_filename"] == "updated.mp4"
    assert len(list(media_dir.iterdir())) == 1

    # Step 8: Delete removes DB row and stored file
    deleted = client.delete(f"/api/videos/{SAMPLE_VIDEO_ID}")
    assert deleted.status_code == 204
    assert client.get("/api/videos").json()["total"] == 0
    assert len(list(media_dir.iterdir())) == 0


def test_remix_activity_lifecycle_and_validation(isolated_env):
    """Workflow 1: Manual YouTube Remix activity logging validates URLs and preserves honesty flag."""
    client, _media_dir, _settings = isolated_env

    # Initially empty
    empty = client.get("/api/videos/remix-activity")
    assert empty.status_code == 200
    assert empty.json() == {"items": [], "total": 0}

    # Invalid Remix URL rejected
    bad_url = client.post(
        "/api/videos/remix-activity",
        json={
            "source_youtube_video_id": SAMPLE_VIDEO_ID,
            "remix_short_url": "https://evil.example.com/not-youtube",
            "remix_type": "cut",
        },
    )
    assert bad_url.status_code == 400
    assert bad_url.json()["detail"]["code"] == "invalid_remix_url"

    # Invalid source video ID rejected
    bad_src = client.post(
        "/api/videos/remix-activity",
        json={
            "source_youtube_video_id": "bad",
            "remix_short_url": f"https://www.youtube.com/shorts/{SAMPLE_VIDEO_ID}",
            "remix_type": "green_screen",
        },
    )
    assert bad_src.status_code == 422

    # Valid manual Remix log created with remix_eligibility_verified == False
    created = client.post(
        "/api/videos/remix-activity",
        json={
            "source_youtube_video_id": SAMPLE_VIDEO_ID,
            "remix_short_url": "https://www.youtube.com/shorts/dQw4w9WgXcQ",
            "remix_type": "collab",
            "notes": "Split-screen reaction Short",
        },
    )
    assert created.status_code == 201
    item = created.json()
    assert item["source_youtube_video_id"] == SAMPLE_VIDEO_ID
    assert item["remix_youtube_video_id"] == "dQw4w9WgXcQ"
    assert item["remix_type"] == "collab"
    assert item["notes"] == "Split-screen reaction Short"
    assert item["remix_eligibility_verified"] is False

    # Listed in activity history
    listing = client.get("/api/videos/remix-activity")
    assert listing.status_code == 200
    assert listing.json()["total"] == 1
    assert listing.json()["items"][0]["id"] == item["id"]

    # Delete works and returns 404 on repeat
    deleted = client.delete(f"/api/videos/remix-activity/{item['id']}")
    assert deleted.status_code == 204
    missing = client.delete(f"/api/videos/remix-activity/{item['id']}")
    assert missing.status_code == 404


# ---------------------------------------------------------------------------
# 4. Real Google YouTube Data API v3 Integration Test (Skipped without key)
# ---------------------------------------------------------------------------

@pytest.mark.integration
def test_real_google_youtube_api_lookup():
    """Calls the real Google YouTube Data API v3 when YOUTUBE_API_KEY is configured."""
    get_settings.cache_clear()
    settings = get_settings()
    if not (settings.youtube_api_key.strip() or os.getenv("YOUTUBE_API_KEY", "").strip()):
        pytest.skip("Real Google API integration test skipped: YOUTUBE_API_KEY is not configured.")

    try:
        metadata = fetch_video_metadata("jNQXAC9IVRw")
    except YouTubeAPIError as exc:
        pytest.fail(f"Real YouTube Data API lookup failed ({exc.code}): {exc.message}")

    assert metadata.video_id == "jNQXAC9IVRw"
    assert metadata.title
    assert metadata.channel_id
