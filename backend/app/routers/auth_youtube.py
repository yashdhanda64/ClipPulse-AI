"""Phase 4 endpoints: Session auth & Google OAuth 2.0 YouTube channel connection."""

from datetime import datetime, timedelta, timezone
import time
from urllib.parse import urlencode, urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse

from app.config import get_settings
from app.database import get_db
from app.models import (
    ConnectedYouTubeChannelDetail,
    SessionInfoResponse,
    YouTubeOAuthDisconnectResponse,
    YouTubeOAuthStartResponse,
    YouTubeOAuthStatusResponse,
)
from app.services.crypto_service import (
    CryptoConfigError,
    decrypt_secret,
    encrypt_secret,
    generate_opaque_token,
    hash_opaque_token,
)
from app.services.session_service import (
    SessionInfo,
    create_session,
    get_optional_session,
    require_session,
)
from app.services.youtube_oauth_service import (
    REQUIRED_YOUTUBE_SCOPES,
    OAuthFlowError,
    build_authorization_url,
    exchange_code_for_tokens,
    fetch_authenticated_channel,
    generate_pkce_pair,
    refresh_access_token,
    revoke_token_best_effort,
)

router = APIRouter(prefix="/api/auth", tags=["Auth & YouTube OAuth"])

_ALLOWED_AVATAR_HOSTS = {
    "yt3.ggpht.com",
    "yt3.googleusercontent.com",
    "lh3.googleusercontent.com",
}
_AVATAR_CACHE: dict[str, tuple[float, bytes, str]] = {}
_AVATAR_TTL_SECONDS = 1800.0


def _is_safe_google_avatar_url(raw_url: str | None) -> bool:
    if not raw_url or not isinstance(raw_url, str):
        return False
    parsed = urlparse(raw_url.strip())
    return (
        parsed.scheme == "https"
        and (parsed.hostname or "").lower() in _ALLOWED_AVATAR_HOSTS
        and not parsed.username
        and not parsed.password
    )


def _frontend_redirect(params: dict[str, str]) -> RedirectResponse:
    base = get_settings().frontend_url.rstrip("/")
    query = urlencode({"page": "youtube-channel", **params})
    return RedirectResponse(url=f"{base}/?{query}", status_code=status.HTTP_302_FOUND)


def _load_connected_channel(user_id: str) -> ConnectedYouTubeChannelDetail:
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
        return ConnectedYouTubeChannelDetail(connected=False)

    scopes = [s for s in str(row["oauth_scopes"] or "").split() if s]
    raw_thumb = row["channel_thumbnail_url"]
    safe_thumb = raw_thumb if isinstance(raw_thumb, str) and raw_thumb.startswith("https://") else None
    return ConnectedYouTubeChannelDetail(
        connected=True,
        youtube_channel_id=row["youtube_channel_id"],
        channel_name=row["channel_name"],
        channel_thumbnail_url=safe_thumb,
        avatar_url=safe_thumb,
        subscriber_count=row["subscriber_count"],
        video_count=row["video_count"],
        oauth_scopes=scopes,
        connected_at=row["connected_at"],
        updated_at=row["updated_at"],
    )


def _check_oauth_readiness() -> tuple[bool, bool, bool]:
    settings = get_settings()
    oauth_ok = bool(settings.google_client_id.strip() and settings.google_client_secret.strip())
    enc_ok = bool(settings.token_encryption_key.strip())
    return oauth_ok, enc_ok, (oauth_ok and enc_ok)


@router.get("/session", response_model=SessionInfoResponse)
def ensure_workspace_session(request: Request, response: Response) -> SessionInfoResponse:
    """Return active server-side session or securely create one (HttpOnly cookie)."""
    existing = get_optional_session(request)
    if existing:
        return SessionInfoResponse(authenticated=True, user_id=existing.user_id)
    created = create_session(response)
    return SessionInfoResponse(authenticated=True, user_id=created.user_id)


@router.get("/youtube/status", response_model=YouTubeOAuthStatusResponse)
def get_youtube_oauth_status(request: Request) -> YouTubeOAuthStatusResponse:
    """Return safe OAuth readiness booleans and actual connected channel (no tokens/secrets)."""
    settings = get_settings()
    oauth_ok, enc_ok, ready = _check_oauth_readiness()
    session = get_optional_session(request)
    channel = (
        _load_connected_channel(session.user_id)
        if session
        else ConnectedYouTubeChannelDetail(connected=False)
    )
    return YouTubeOAuthStatusResponse(
        google_oauth_configured=oauth_ok,
        token_encryption_configured=enc_ok,
        ready_to_connect=ready,
        redirect_uri=settings.google_redirect_uri,
        frontend_origin=settings.frontend_url,
        required_scopes=REQUIRED_YOUTUBE_SCOPES,
        channel=channel,
    )


@router.post("/youtube/start", response_model=YouTubeOAuthStartResponse)
def start_youtube_oauth(
    session: SessionInfo = Depends(require_session),
) -> YouTubeOAuthStartResponse:
    """Generate secure single-use OAuth state + PKCE (S256) authorization URL."""
    settings = get_settings()
    oauth_ok, enc_ok, _ = _check_oauth_readiness()

    if not oauth_ok:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "oauth_not_configured",
                "message": "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required in backend/.env.",
            },
        )
    if not enc_ok:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "encryption_key_missing",
                "message": "TOKEN_ENCRYPTION_KEY is required in backend/.env to encrypt refresh tokens.",
            },
        )

    pkce = generate_pkce_pair()
    raw_state = generate_opaque_token(32)
    state_hash = hash_opaque_token(raw_state)
    expires_at = (
        datetime.now(timezone.utc) + timedelta(seconds=settings.oauth_state_ttl_seconds)
    ).isoformat()

    try:
        encrypted_verifier = encrypt_secret(pkce.code_verifier)
        auth_url = build_authorization_url(
            state=raw_state,
            code_challenge=pkce.code_challenge,
            redirect_uri=settings.google_redirect_uri,
        )
    except CryptoConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "encryption_key_invalid", "message": str(exc)},
        ) from exc
    except OAuthFlowError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    with get_db() as conn:
        # Clean up expired states opportunistically
        conn.execute(
            "DELETE FROM oauth_states WHERE expires_at < ?",
            (datetime.now(timezone.utc).isoformat(),),
        )
        conn.execute(
            """
            INSERT INTO oauth_states (state_hash, user_id, encrypted_code_verifier, redirect_uri, expires_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                state_hash,
                session.user_id,
                encrypted_verifier,
                settings.google_redirect_uri,
                expires_at,
            ),
        )
        conn.commit()

    return YouTubeOAuthStartResponse(
        authorization_url=auth_url,
        redirect_uri=settings.google_redirect_uri,
        scopes=REQUIRED_YOUTUBE_SCOPES,
    )


@router.get("/youtube/callback")
def youtube_oauth_callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
):
    """Handle Google OAuth 2.0 callback, validate state & PKCE, encrypt & persist refresh token."""
    if error:
        return _frontend_redirect({"oauth_error": error})

    if not code or not state:
        return _frontend_redirect({"oauth_error": "missing_code_or_state"})

    session = get_optional_session(request)
    if not session:
        return _frontend_redirect({"oauth_error": "missing_session"})

    state_hash = hash_opaque_token(state)
    now_utc = datetime.now(timezone.utc)

    with get_db() as conn:
        state_row = conn.execute(
            """
            SELECT id, user_id, encrypted_code_verifier, redirect_uri, expires_at, used_at
            FROM oauth_states
            WHERE state_hash = ?
            """,
            (state_hash,),
        ).fetchone()

        if not state_row:
            return _frontend_redirect({"oauth_error": "invalid_state"})
        if state_row["used_at"] is not None:
            return _frontend_redirect({"oauth_error": "state_already_used"})
        if state_row["user_id"] != session.user_id:
            return _frontend_redirect({"oauth_error": "state_session_mismatch"})

        expires_at = datetime.fromisoformat(state_row["expires_at"])
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at <= now_utc:
            return _frontend_redirect({"oauth_error": "state_expired"})

        # Mark state consumed immediately (single-use)
        conn.execute(
            "UPDATE oauth_states SET used_at = datetime('now') WHERE id = ?",
            (state_row["id"],),
        )
        conn.commit()

    try:
        code_verifier = decrypt_secret(state_row["encrypted_code_verifier"])
        tokens = exchange_code_for_tokens(
            code=code,
            code_verifier=code_verifier,
            redirect_uri=state_row["redirect_uri"],
        )
        channel = fetch_authenticated_channel(tokens.access_token)
    except CryptoConfigError:
        return _frontend_redirect({"oauth_error": "encryption_error"})
    except OAuthFlowError as exc:
        return _frontend_redirect({"oauth_error": exc.code})

    with get_db() as conn:
        existing = conn.execute(
            "SELECT encrypted_refresh_token FROM connected_youtube_channels WHERE user_id = ?",
            (session.user_id,),
        ).fetchone()

        if tokens.refresh_token:
            encrypted_refresh = encrypt_secret(tokens.refresh_token)
        elif existing and existing["encrypted_refresh_token"]:
            # Preserve existing refresh token if Google omits it on reconnect
            encrypted_refresh = existing["encrypted_refresh_token"]
        else:
            return _frontend_redirect({"oauth_error": "missing_refresh_token"})

        conn.execute(
            """
            INSERT INTO connected_youtube_channels (
                user_id,
                youtube_channel_id,
                channel_name,
                channel_thumbnail_url,
                subscriber_count,
                video_count,
                encrypted_refresh_token,
                oauth_scopes,
                connected_at,
                updated_at,
                is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'), 1)
            ON CONFLICT(user_id) DO UPDATE SET
                youtube_channel_id = excluded.youtube_channel_id,
                channel_name = excluded.channel_name,
                channel_thumbnail_url = excluded.channel_thumbnail_url,
                subscriber_count = excluded.subscriber_count,
                video_count = excluded.video_count,
                encrypted_refresh_token = excluded.encrypted_refresh_token,
                oauth_scopes = excluded.oauth_scopes,
                updated_at = datetime('now'),
                is_active = 1
            """,
            (
                session.user_id,
                channel.channel_id,
                channel.channel_name,
                channel.thumbnail_url,
                channel.subscriber_count,
                channel.video_count,
                encrypted_refresh,
                tokens.scope,
            ),
        )
        conn.commit()

    return _frontend_redirect({"oauth": "connected"})


@router.post("/youtube/refresh", response_model=ConnectedYouTubeChannelDetail)
def refresh_youtube_channel(
    session: SessionInfo = Depends(require_session),
) -> ConnectedYouTubeChannelDetail:
    """Refresh OAuth access token using encrypted refresh token and re-fetch real channel profile."""
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT encrypted_refresh_token, oauth_scopes
            FROM connected_youtube_channels
            WHERE user_id = ? AND is_active = 1
            """,
            (session.user_id,),
        ).fetchone()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_connected", "message": "No YouTube channel is currently connected."},
        )

    try:
        plain_refresh = decrypt_secret(row["encrypted_refresh_token"])
        tokens = refresh_access_token(plain_refresh)
        profile = fetch_authenticated_channel(tokens.access_token)
        new_encrypted_refresh = (
            encrypt_secret(tokens.refresh_token)
            if tokens.refresh_token
            else row["encrypted_refresh_token"]
        )
    except CryptoConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "encryption_error", "message": str(exc)},
        ) from exc
    except OAuthFlowError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    with get_db() as conn:
        conn.execute(
            """
            UPDATE connected_youtube_channels
            SET youtube_channel_id = ?,
                channel_name = ?,
                channel_thumbnail_url = ?,
                subscriber_count = ?,
                video_count = ?,
                encrypted_refresh_token = ?,
                updated_at = datetime('now')
            WHERE user_id = ?
            """,
            (
                profile.channel_id,
                profile.channel_name,
                profile.thumbnail_url,
                profile.subscriber_count,
                profile.video_count,
                new_encrypted_refresh,
                session.user_id,
            ),
        )
        conn.commit()

    return _load_connected_channel(session.user_id)


@router.get("/youtube/avatar")
def get_connected_youtube_avatar() -> Response:
    """Serve the connected channel's real Google avatar bytes cleanly (no Referer, SSRF-allowlisted).

    Only fetches the exact URL stored from authenticated YouTube channels.list; never accepts
    arbitrary user-supplied URLs and never exposes OAuth tokens.
    """
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT channel_thumbnail_url
            FROM connected_youtube_channels
            WHERE is_active = 1
            ORDER BY connected_at DESC
            LIMIT 1
            """
        ).fetchone()

    avatar_url = row["channel_thumbnail_url"] if row else None
    if not _is_safe_google_avatar_url(avatar_url):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "avatar_unavailable", "message": "No verified YouTube channel avatar stored."},
        )

    assert isinstance(avatar_url, str)
    now = time.monotonic()
    cached = _AVATAR_CACHE.get(avatar_url)
    if cached and (now - cached[0]) < _AVATAR_TTL_SECONDS:
        return Response(
            content=cached[1],
            media_type=cached[2],
            headers={"Cache-Control": "public, max-age=1800"},
        )

    try:
        with httpx.Client(timeout=10.0, follow_redirects=False) as client:
            upstream = client.get(avatar_url)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "avatar_fetch_failed", "message": "Unable to reach YouTube avatar CDN."},
        ) from exc

    content_type = (upstream.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    if upstream.status_code != 200 or not content_type.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "avatar_upstream_error", "message": "YouTube avatar CDN rejected request."},
        )

    body = upstream.content
    if len(body) > 2 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "avatar_too_large", "message": "Avatar payload exceeds safe size limit."},
        )

    _AVATAR_CACHE.clear()
    _AVATAR_CACHE[avatar_url] = (now, body, content_type)
    return Response(
        content=body,
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=1800"},
    )


@router.delete("/youtube/disconnect", response_model=YouTubeOAuthDisconnectResponse)
def disconnect_youtube_channel(
    session: SessionInfo = Depends(require_session),
) -> YouTubeOAuthDisconnectResponse:
    """Revoke refresh token at Google (best effort) and remove encrypted credentials from DB."""
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT encrypted_refresh_token
            FROM connected_youtube_channels
            WHERE user_id = ? AND is_active = 1
            """,
            (session.user_id,),
        ).fetchone()

    revoked = False
    if row and row["encrypted_refresh_token"]:
        try:
            plain_refresh = decrypt_secret(row["encrypted_refresh_token"])
            revoked = revoke_token_best_effort(plain_refresh)
        except CryptoConfigError:
            revoked = False

    with get_db() as conn:
        conn.execute(
            "DELETE FROM connected_youtube_channels WHERE user_id = ?",
            (session.user_id,),
        )
        conn.commit()

    return YouTubeOAuthDisconnectResponse(
        connected=False,
        revoked_at_google=revoked,
        message=(
            "YouTube channel disconnected and token revoked at Google."
            if revoked
            else "YouTube channel disconnected and stored encrypted credentials deleted."
        ),
    )
