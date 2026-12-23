"""Google OAuth 2.0 Web Server flow with PKCE (S256) for YouTube channel connection.

Required scopes:
- https://www.googleapis.com/auth/youtube.upload
- https://www.googleapis.com/auth/youtube.readonly

Strictly server-side: client secret, authorization codes, access tokens, and refresh
tokens are never logged or returned to the frontend.
"""

import base64
from dataclasses import dataclass
import hashlib
import secrets
from typing import Any, Optional
from urllib.parse import urlencode

import httpx

from app.config import get_settings

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
YOUTUBE_MY_CHANNEL_URL = "https://www.googleapis.com/youtube/v3/channels"

REQUIRED_YOUTUBE_SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]


class OAuthFlowError(Exception):
    """Structured error for OAuth 2.0 authorization, exchange, refresh, or profile lookup."""

    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class PKCEPair:
    code_verifier: str
    code_challenge: str
    method: str = "S256"


@dataclass(frozen=True)
class TokenExchangeResult:
    access_token: str
    refresh_token: Optional[str]
    scope: str
    expires_in: Optional[int]


@dataclass(frozen=True)
class AuthenticatedChannelProfile:
    channel_id: str
    channel_name: str
    thumbnail_url: Optional[str]
    subscriber_count: Optional[int]
    video_count: Optional[int]


def _redact(text: str, *secrets_to_hide: str) -> str:
    result = text
    settings = get_settings()
    for secret in (
        settings.google_client_secret,
        settings.youtube_api_key,
        settings.gemini_api_key,
        settings.token_encryption_key,
        *secrets_to_hide,
    ):
        cleaned = (secret or "").strip()
        if cleaned and cleaned in result:
            result = result.replace(cleaned, "[REDACTED]")
    return result


def generate_pkce_pair() -> PKCEPair:
    """Generate RFC 7636 PKCE verifier (86 chars) and S256 code challenge."""
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return PKCEPair(code_verifier=verifier, code_challenge=challenge, method="S256")


def build_authorization_url(state: str, code_challenge: str, redirect_uri: str) -> str:
    """Build official Google OAuth 2.0 consent URL requesting offline access and PKCE."""
    settings = get_settings()
    client_id = settings.google_client_id.strip()
    if not client_id or not settings.google_client_secret.strip():
        raise OAuthFlowError(
            "oauth_not_configured",
            "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured in backend/.env.",
            status_code=503,
        )

    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(REQUIRED_YOUTUBE_SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_code_for_tokens(
    code: str,
    code_verifier: str,
    redirect_uri: str,
) -> TokenExchangeResult:
    """Exchange authorization code + PKCE verifier for access and refresh tokens."""
    settings = get_settings()
    client_id = settings.google_client_id.strip()
    client_secret = settings.google_client_secret.strip()
    if not client_id or not client_secret:
        raise OAuthFlowError(
            "oauth_not_configured",
            "Google OAuth client credentials are missing in backend/.env.",
            status_code=503,
        )

    payload = {
        "client_id": client_id,
        "client_secret": client_secret,
        "code": code,
        "code_verifier": code_verifier,
        "grant_type": "authorization_code",
        "redirect_uri": redirect_uri,
    }

    try:
        with httpx.Client(timeout=15.0) as client:
            response = client.post(GOOGLE_TOKEN_URL, data=payload)
    except httpx.RequestError as exc:
        raise OAuthFlowError(
            "token_exchange_network_error",
            "Network error while contacting Google OAuth token endpoint.",
            status_code=502,
        ) from exc

    try:
        body: dict[str, Any] = response.json()
    except ValueError:
        body = {}

    if response.status_code != 200:
        err_desc = _redact(
            str(body.get("error_description") or body.get("error") or f"HTTP {response.status_code}"),
            code,
            code_verifier,
        )
        raise OAuthFlowError(
            "token_exchange_failed",
            f"Google authorization code exchange failed: {err_desc}",
            status_code=400,
        )

    access_token = str(body.get("access_token") or "")
    if not access_token:
        raise OAuthFlowError(
            "token_exchange_failed",
            "Google OAuth response did not include an access token.",
            status_code=502,
        )

    return TokenExchangeResult(
        access_token=access_token,
        refresh_token=body.get("refresh_token"),
        scope=str(body.get("scope") or " ".join(REQUIRED_YOUTUBE_SCOPES)),
        expires_in=int(body["expires_in"]) if body.get("expires_in") is not None else None,
    )


def refresh_access_token(refresh_token: str) -> TokenExchangeResult:
    """Use a stored refresh token to obtain a fresh Google OAuth access token."""
    settings = get_settings()
    client_id = settings.google_client_id.strip()
    client_secret = settings.google_client_secret.strip()
    if not client_id or not client_secret:
        raise OAuthFlowError(
            "oauth_not_configured",
            "Google OAuth client credentials are missing in backend/.env.",
            status_code=503,
        )

    payload = {
        "client_id": client_id,
        "client_secret": client_secret,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    }

    try:
        with httpx.Client(timeout=15.0) as client:
            response = client.post(GOOGLE_TOKEN_URL, data=payload)
    except httpx.RequestError as exc:
        raise OAuthFlowError(
            "token_refresh_network_error",
            "Network error while refreshing YouTube OAuth token.",
            status_code=502,
        ) from exc

    try:
        body: dict[str, Any] = response.json()
    except ValueError:
        body = {}

    if response.status_code != 200:
        err_code = str(body.get("error") or "")
        err_desc = _redact(
            str(body.get("error_description") or err_code or f"HTTP {response.status_code}"),
            refresh_token,
        )
        if err_code == "invalid_grant":
            raise OAuthFlowError(
                "refresh_token_revoked",
                "YouTube authorization expired or was revoked. Please reconnect your channel.",
                status_code=401,
            )
        raise OAuthFlowError(
            "token_refresh_failed",
            f"Failed to refresh YouTube access token: {err_desc}",
            status_code=502,
        )

    access_token = str(body.get("access_token") or "")
    if not access_token:
        raise OAuthFlowError(
            "token_refresh_failed",
            "Token refresh response did not include an access token.",
            status_code=502,
        )

    return TokenExchangeResult(
        access_token=access_token,
        refresh_token=body.get("refresh_token"),
        scope=str(body.get("scope") or " ".join(REQUIRED_YOUTUBE_SCOPES)),
        expires_in=int(body["expires_in"]) if body.get("expires_in") is not None else None,
    )


def fetch_authenticated_channel(access_token: str) -> AuthenticatedChannelProfile:
    """Retrieve the authenticated user's actual YouTube channel profile."""
    headers = {"Authorization": f"Bearer {access_token}"}
    params = {"part": "snippet,statistics", "mine": "true"}

    try:
        with httpx.Client(timeout=15.0) as client:
            response = client.get(YOUTUBE_MY_CHANNEL_URL, params=params, headers=headers)
    except httpx.RequestError as exc:
        raise OAuthFlowError(
            "channel_lookup_network_error",
            "Network error while fetching YouTube channel profile.",
            status_code=502,
        ) from exc

    if response.status_code != 200:
        raise OAuthFlowError(
            "channel_lookup_failed",
            f"YouTube API rejected channel profile request (HTTP {response.status_code}).",
            status_code=502 if response.status_code >= 500 else response.status_code,
        )

    data = response.json()
    items = data.get("items") or []
    if not items:
        raise OAuthFlowError(
            "no_channel_found",
            "This Google account does not have an associated YouTube channel.",
            status_code=404,
        )

    item = items[0]
    snippet = item.get("snippet") or {}
    stats = item.get("statistics") or {}
    thumbs = snippet.get("thumbnails") or {}
    thumb_url: Optional[str] = None
    for size in ("high", "medium", "default"):
        entry = thumbs.get(size)
        candidate = entry.get("url") if isinstance(entry, dict) else None
        if isinstance(candidate, str) and candidate.startswith("https://"):
            thumb_url = candidate
            break

    sub_count = stats.get("subscriberCount")
    vid_count = stats.get("videoCount")

    return AuthenticatedChannelProfile(
        channel_id=str(item.get("id") or ""),
        channel_name=str(snippet.get("title") or "YouTube Channel"),
        thumbnail_url=thumb_url,
        subscriber_count=int(sub_count) if sub_count is not None else None,
        video_count=int(vid_count) if vid_count is not None else None,
    )


def revoke_token_best_effort(token: str) -> bool:
    """Attempt to revoke the refresh token at Google's OAuth revocation endpoint."""
    try:
        with httpx.Client(timeout=10.0) as client:
            response = client.post(GOOGLE_REVOKE_URL, data={"token": token})
        return response.status_code == 200
    except httpx.RequestError:
        return False
