"""Phase 4 test suite: Session auth, PKCE Google OAuth 2.0, Fernet encryption, channel API.

MOCKED UNIT/API TESTS run offline with an isolated SQLite database and mocked Google HTTP calls.
REAL OAUTH CHECK (`@pytest.mark.integration`) verifies real env readiness without faking consent.
"""

import base64
from datetime import datetime, timedelta, timezone
import hashlib
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import pytest

from app.config import Settings, get_settings
from app.database import get_db, init_db
from app.main import create_app
from app.services.crypto_service import CryptoConfigError, decrypt_secret, encrypt_secret
from app.services.youtube_oauth_service import (
    REQUIRED_YOUTUBE_SCOPES,
    AuthenticatedChannelProfile,
    TokenExchangeResult,
    generate_pkce_pair,
)

TEST_FERNET_KEY = Fernet.generate_key().decode()
FAKE_CLIENT_ID = "test-client-id.apps.googleusercontent.com"
FAKE_CLIENT_SECRET = "test-client-secret-never-leak"
FAKE_REFRESH_TOKEN = "1//test-refresh-token-secret"
FAKE_ACCESS_TOKEN = "ya29.test-access-token-secret"


@pytest.fixture()
def oauth_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "oauth_test.db"
    media_dir = tmp_path / "media_library"
    media_dir.mkdir(parents=True, exist_ok=True)

    test_settings = Settings(
        _env_file=None,
        app_env="testing",
        database_path=str(db_file),
        media_library_dir=str(media_dir),
        google_client_id=FAKE_CLIENT_ID,
        google_client_secret=FAKE_CLIENT_SECRET,
        google_redirect_uri="http://127.0.0.1:8000/api/auth/youtube/callback",
        frontend_url="http://127.0.0.1:5173",
        token_encryption_key=TEST_FERNET_KEY,
    )

    for path in (
        "app.config.get_settings",
        "app.database.get_settings",
        "app.routers.health.get_settings",
        "app.routers.dashboard.get_settings",
        "app.routers.auth_youtube.get_settings",
        "app.services.crypto_service.get_settings",
        "app.services.session_service.get_settings",
        "app.services.youtube_oauth_service.get_settings",
    ):
        monkeypatch.setattr(path, lambda: test_settings)

    init_db()
    with TestClient(create_app()) as client:
        yield client, test_settings


def _fake_channel() -> AuthenticatedChannelProfile:
    return AuthenticatedChannelProfile(
        channel_id="UC_real_test_001",
        channel_name="ClipPulse Creator Channel",
        thumbnail_url="https://yt3.ggpht.com/sample-avatar",
        subscriber_count=1250,
        video_count=42,
    )


def _fake_tokens(refresh_token: str | None = FAKE_REFRESH_TOKEN) -> TokenExchangeResult:
    return TokenExchangeResult(
        access_token=FAKE_ACCESS_TOKEN,
        refresh_token=refresh_token,
        scope=" ".join(REQUIRED_YOUTUBE_SCOPES),
        expires_in=3600,
    )


# ---------------------------------------------------------------------------
# 1. Mocked Unit & Security Tests
# ---------------------------------------------------------------------------

def test_pkce_s256_pair_valid():
    pair = generate_pkce_pair()
    assert 43 <= len(pair.code_verifier) <= 128
    assert pair.method == "S256"
    expected = base64.urlsafe_b64encode(
        hashlib.sha256(pair.code_verifier.encode("ascii")).digest()
    ).rstrip(b"=").decode("ascii")
    assert pair.code_challenge == expected


def test_fernet_encrypt_decrypt_and_bad_key(oauth_env, monkeypatch: pytest.MonkeyPatch):
    _client, _settings = oauth_env
    cipher = encrypt_secret(FAKE_REFRESH_TOKEN)
    assert cipher != FAKE_REFRESH_TOKEN
    assert FAKE_REFRESH_TOKEN not in cipher
    assert decrypt_secret(cipher) == FAKE_REFRESH_TOKEN

    wrong_settings = Settings(
        _env_file=None,
        token_encryption_key=Fernet.generate_key().decode(),
    )
    monkeypatch.setattr("app.services.crypto_service.get_settings", lambda: wrong_settings)
    with pytest.raises(CryptoConfigError):
        decrypt_secret(cipher)


def test_unauthorized_requests_blocked_without_session(oauth_env):
    client, _settings = oauth_env
    assert client.post("/api/auth/youtube/start").status_code == 401
    assert client.post("/api/auth/youtube/refresh").status_code == 401
    assert client.delete("/api/auth/youtube/disconnect").status_code == 401


def test_oauth_start_generates_pkce_url_and_hashes_state(oauth_env):
    client, _settings = oauth_env
    sess_resp = client.get("/api/auth/session")
    assert sess_resp.status_code == 200
    assert sess_resp.json()["authenticated"] is True
    assert "httponly" in sess_resp.headers.get("set-cookie", "").lower()

    start_resp = client.post("/api/auth/youtube/start")
    assert start_resp.status_code == 200
    body = start_resp.json()
    assert FAKE_CLIENT_SECRET not in start_resp.text

    parsed = urlparse(body["authorization_url"])
    qs = parse_qs(parsed.query)
    assert parsed.netloc == "accounts.google.com"
    assert qs["redirect_uri"] == ["http://127.0.0.1:8000/api/auth/youtube/callback"]
    assert qs["access_type"] == ["offline"]
    assert qs["prompt"] == ["consent"]
    assert qs["code_challenge_method"] == ["S256"]
    assert qs["code_challenge"][0]
    assert set(qs["scope"][0].split()) == set(REQUIRED_YOUTUBE_SCOPES)
    raw_state = qs["state"][0]

    # Verify DB never stores raw state or plaintext verifier
    with get_db() as conn:
        row = conn.execute("SELECT state_hash, encrypted_code_verifier FROM oauth_states").fetchone()
        assert row is not None
        assert row["state_hash"] != raw_state
        assert len(row["encrypted_code_verifier"]) > 40


def test_full_oauth_callback_refresh_disconnect_lifecycle_mocked(oauth_env):
    client, _settings = oauth_env
    assert client.get("/api/auth/session").status_code == 200

    start_resp = client.post("/api/auth/youtube/start")
    raw_state = parse_qs(urlparse(start_resp.json()["authorization_url"]).query)["state"][0]

    # Callback completes exchange, encrypts refresh token, stores channel, redirects cleanly
    with patch("app.routers.auth_youtube.exchange_code_for_tokens", return_value=_fake_tokens()) as mock_ex, \
         patch("app.routers.auth_youtube.fetch_authenticated_channel", return_value=_fake_channel()):
        cb = client.get(
            f"/api/auth/youtube/callback?code=auth_code_123&state={raw_state}",
            follow_redirects=False,
        )

    assert cb.status_code == 302
    assert "oauth=connected" in cb.headers["location"]
    assert mock_ex.call_args.kwargs["code_verifier"]  # PKCE verifier sent!

    # Stored refresh token MUST be encrypted (never plaintext)
    with get_db() as conn:
        row = conn.execute(
            "SELECT youtube_channel_id, channel_name, encrypted_refresh_token FROM connected_youtube_channels"
        ).fetchone()
    assert row["youtube_channel_id"] == "UC_real_test_001"
    assert row["encrypted_refresh_token"] != FAKE_REFRESH_TOKEN
    assert FAKE_REFRESH_TOKEN not in row["encrypted_refresh_token"]

    # Replaying the exact same state MUST fail
    replay = client.get(
        f"/api/auth/youtube/callback?code=auth_code_456&state={raw_state}",
        follow_redirects=False,
    )
    assert replay.status_code == 302
    assert "oauth_error=state_already_used" in replay.headers["location"]

    # Status endpoint exposes real channel info, NEVER tokens or secrets
    status_resp = client.get("/api/auth/youtube/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["channel"]["connected"] is True
    assert status_resp.json()["channel"]["channel_name"] == "ClipPulse Creator Channel"
    for forbidden in (FAKE_CLIENT_SECRET, FAKE_REFRESH_TOKEN, FAKE_ACCESS_TOKEN, TEST_FERNET_KEY):
        assert forbidden not in status_resp.text

    # Token refresh updates live channel info securely
    updated_channel = AuthenticatedChannelProfile(
        channel_id="UC_real_test_001",
        channel_name="ClipPulse Updated Name",
        thumbnail_url="https://yt3.ggpht.com/updated",
        subscriber_count=1300,
        video_count=43,
    )
    with patch("app.routers.auth_youtube.refresh_access_token", return_value=_fake_tokens(None)), \
         patch("app.routers.auth_youtube.fetch_authenticated_channel", return_value=updated_channel):
        ref = client.post("/api/auth/youtube/refresh")
    assert ref.status_code == 200
    assert ref.json()["channel_name"] == "ClipPulse Updated Name"
    assert ref.json()["subscriber_count"] == 1300
    assert FAKE_REFRESH_TOKEN not in ref.text

    # Disconnect revokes & deletes credentials
    with patch("app.routers.auth_youtube.revoke_token_best_effort", return_value=True) as mock_rev:
        disc = client.delete("/api/auth/youtube/disconnect")
    assert disc.status_code == 200
    assert disc.json()["connected"] is False
    assert disc.json()["revoked_at_google"] is True
    mock_rev.assert_called_once_with(FAKE_REFRESH_TOKEN)
    assert client.get("/api/auth/youtube/status").json()["channel"]["connected"] is False


def test_callback_rejects_invalid_expired_and_denied_states(oauth_env):
    client, _settings = oauth_env
    client.get("/api/auth/session")

    # Access denied
    denied = client.get("/api/auth/youtube/callback?error=access_denied", follow_redirects=False)
    assert "oauth_error=access_denied" in denied.headers["location"]

    # Invalid unknown state
    bad = client.get(
        "/api/auth/youtube/callback?code=abc&state=totally_invalid_state",
        follow_redirects=False,
    )
    assert "oauth_error=invalid_state" in bad.headers["location"]

    # Expired state
    start_resp = client.post("/api/auth/youtube/start")
    raw_state = parse_qs(urlparse(start_resp.json()["authorization_url"]).query)["state"][0]
    past = (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat()
    with get_db() as conn:
        conn.execute("UPDATE oauth_states SET expires_at = ?", (past,))
        conn.commit()
    expired = client.get(
        f"/api/auth/youtube/callback?code=abc&state={raw_state}",
        follow_redirects=False,
    )
    assert "oauth_error=state_expired" in expired.headers["location"]


def test_callback_rejects_cross_session_csrf(oauth_env):
    client, _settings = oauth_env
    client.get("/api/auth/session")
    start_resp = client.post("/api/auth/youtube/start")
    raw_state = parse_qs(urlparse(start_resp.json()["authorization_url"]).query)["state"][0]

    # Force a different user_id on the state row to simulate CSRF from another session
    with get_db() as conn:
        conn.execute("UPDATE oauth_states SET user_id = 'attacker_user'")
        conn.commit()

    csrf = client.get(
        f"/api/auth/youtube/callback?code=abc&state={raw_state}",
        follow_redirects=False,
    )
    assert "oauth_error=state_session_mismatch" in csrf.headers["location"]


def test_start_oauth_fails_cleanly_when_unconfigured(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    empty_settings = Settings(
        _env_file=None,
        database_path=str(tmp_path / "empty_oauth.db"),
        google_client_id="",
        google_client_secret="",
        token_encryption_key="",
    )
    for path in (
        "app.config.get_settings",
        "app.database.get_settings",
        "app.routers.auth_youtube.get_settings",
        "app.services.session_service.get_settings",
    ):
        monkeypatch.setattr(path, lambda: empty_settings)
    init_db()

    with TestClient(create_app()) as client:
        client.get("/api/auth/session")
        resp = client.post("/api/auth/youtube/start")
        assert resp.status_code == 503
        assert resp.json()["detail"]["code"] == "oauth_not_configured"


# ---------------------------------------------------------------------------
# 2. Real Google OAuth Readiness Check (Skipped until credentials are added)
# ---------------------------------------------------------------------------

@pytest.mark.integration
def test_real_google_oauth_env_readiness():
    """Verifies real Google OAuth credentials + Fernet key when configured in backend/.env."""
    get_settings.cache_clear()
    settings = get_settings()
    if not (
        settings.google_client_id.strip()
        and settings.google_client_secret.strip()
        and settings.token_encryption_key.strip()
    ):
        pytest.skip(
            "Real Google OAuth verification skipped: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, "
            "and/or TOKEN_ENCRYPTION_KEY are not yet configured in backend/.env."
        )

    # Confirm Fernet key is valid without exposing it
    cipher = encrypt_secret("readiness-probe")
    assert decrypt_secret(cipher) == "readiness-probe"
    assert settings.google_redirect_uri == "http://127.0.0.1:8000/api/auth/youtube/callback"
