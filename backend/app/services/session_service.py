"""Server-side opaque HttpOnly session management backed by SQLite."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException, Request, Response, status

from app.config import get_settings
from app.database import get_db
from app.services.crypto_service import generate_opaque_token, hash_opaque_token

DEFAULT_LOCAL_USER_ID = "local_workspace_owner"


@dataclass(frozen=True)
class SessionInfo:
    user_id: str
    token_hash: str


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_iso(ts: str) -> datetime:
    parsed = datetime.fromisoformat(ts)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed


def create_session(response: Response, user_id: str = DEFAULT_LOCAL_USER_ID) -> SessionInfo:
    """Create a cryptographically random opaque server-side session and set HttpOnly cookie."""
    settings = get_settings()
    raw_token = generate_opaque_token(32)
    token_hash = hash_opaque_token(raw_token)
    expires_at = (_utc_now() + timedelta(seconds=settings.session_ttl_seconds)).isoformat()

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO app_sessions (session_token_hash, user_id, expires_at)
            VALUES (?, ?, ?)
            """,
            (token_hash, user_id, expires_at),
        )
        conn.commit()

    is_https = settings.frontend_url.lower().startswith("https://")
    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_token,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )
    return SessionInfo(user_id=user_id, token_hash=token_hash)


def get_optional_session(request: Request) -> Optional[SessionInfo]:
    """Validate incoming session cookie against SQLite `app_sessions`."""
    settings = get_settings()
    raw_token = request.cookies.get(settings.session_cookie_name, "").strip()
    if not raw_token:
        return None

    token_hash = hash_opaque_token(raw_token)
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT user_id, expires_at
            FROM app_sessions
            WHERE session_token_hash = ?
            """,
            (token_hash,),
        ).fetchone()

        if not row:
            return None

        if _parse_iso(row["expires_at"]) <= _utc_now():
            conn.execute(
                "DELETE FROM app_sessions WHERE session_token_hash = ?",
                (token_hash,),
            )
            conn.commit()
            return None

        conn.execute(
            "UPDATE app_sessions SET last_seen_at = datetime('now') WHERE session_token_hash = ?",
            (token_hash,),
        )
        conn.commit()

    return SessionInfo(user_id=row["user_id"], token_hash=token_hash)


def require_session(request: Request) -> SessionInfo:
    """FastAPI dependency enforcing an active server-side session."""
    session = get_optional_session(request)
    if not session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "unauthorized",
                "message": "Valid application session required. Reload the page to initialize a session.",
            },
        )
    return session
