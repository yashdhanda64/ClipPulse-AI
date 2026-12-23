"""Official YouTube Data API v3 resumable video uploader (`videos.insert`).

Uses `google-api-python-client` with resumable chunked uploads, progress reporting,
exponential backoff on temporary server errors, metadata validation, and strict
secret/token redaction. Never logs or returns OAuth tokens.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
import random
import time
from typing import Any, Callable, Optional

from app.config import get_settings

YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload"
RESUMABLE_CHUNK_SIZE = 4 * 1024 * 1024  # 4 MiB chunks
RETRYABLE_STATUS_CODES = {500, 502, 503, 504}
SESSION_EXPIRED_CODES = {404, 410}


class YouTubeUploadError(Exception):
    """Structured error for YouTube video upload and verification failures."""

    def __init__(self, code: str, message: str, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True)
class ValidatedUploadMetadata:
    title: str
    description: str
    hashtags: list[str]
    tags: list[str]
    category_id: str
    privacy_status: str
    made_for_kids: bool
    publish_at_utc: Optional[str]


@dataclass(frozen=True)
class YouTubeUploadResult:
    video_id: str
    video_url: str
    privacy_status: str
    publish_at_utc: Optional[str]


def _redact(message: str, *extra_secrets: str) -> str:
    result = message
    s = get_settings()
    for secret in (
        s.google_client_secret,
        s.token_encryption_key,
        s.app_secret_key,
        s.youtube_api_key,
        s.gemini_api_key,
        *extra_secrets,
    ):
        cleaned = (secret or "").strip()
        if cleaned and cleaned in result:
            result = result.replace(cleaned, "[REDACTED]")
    return result


def validate_upload_metadata(
    title: str,
    description: str,
    hashtags: list[str],
    tags: list[str],
    category_id: str,
    privacy_status: str,
    made_for_kids: bool,
    publish_at_utc: Optional[str] = None,
    allow_public_publishing: bool = False,
) -> ValidatedUploadMetadata:
    """Validate YouTube upload metadata strictly against platform rules & safety defaults."""
    clean_title = (title or "").strip()
    if not clean_title:
        raise YouTubeUploadError("invalid_metadata", "Video title cannot be empty.")
    if len(clean_title) > 100:
        raise YouTubeUploadError("invalid_metadata", "YouTube video title cannot exceed 100 characters.")

    clean_hashtags: list[str] = []
    seen_h: set[str] = set()
    for raw in hashtags or []:
        tok = str(raw).strip().replace(" ", "")
        if not tok:
            continue
        if not tok.startswith("#"):
            tok = f"#{tok}"
        if tok.lower() not in seen_h:
            seen_h.add(tok.lower())
            clean_hashtags.append(tok)

    clean_tags: list[str] = []
    seen_t: set[str] = set()
    total_tag_len = 0
    for raw in tags or []:
        t = str(raw).strip().lstrip("#")
        if not t or t.lower() in seen_t:
            continue
        if total_tag_len + len(t) + 1 > 490:
            break
        seen_t.add(t.lower())
        clean_tags.append(t)
        total_tag_len += len(t) + 1

    clean_desc = (description or "").strip()
    # Append hashtags cleanly if not already present inside description
    missing_hashtags = [h for h in clean_hashtags if h.lower() not in clean_desc.lower()]
    if missing_hashtags:
        suffix = "\n\n" + " ".join(missing_hashtags)
        if len(clean_desc) + len(suffix) <= 5000:
            clean_desc = (clean_desc + suffix).strip()
    if len(clean_desc) > 5000:
        raise YouTubeUploadError("invalid_metadata", "YouTube video description cannot exceed 5000 characters.")

    clean_cat = (category_id or "22").strip()
    if not clean_cat.isdigit():
        raise YouTubeUploadError("invalid_metadata", "Invalid YouTube category ID.")

    effective_privacy = (privacy_status or "private").strip().lower()
    if effective_privacy not in {"private", "unlisted", "public"}:
        raise YouTubeUploadError("invalid_metadata", "Privacy status must be private, unlisted, or public.")

    normalized_publish_at: Optional[str] = None
    if publish_at_utc:
        try:
            dt = datetime.fromisoformat(publish_at_utc.replace("Z", "+00:00"))
        except ValueError as exc:
            raise YouTubeUploadError("invalid_schedule", "Scheduled publishAt timestamp is invalid.") from exc
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        dt_utc = dt.astimezone(timezone.utc)
        if dt_utc <= datetime.now(timezone.utc) + timedelta(minutes=2):
            raise YouTubeUploadError(
                "invalid_schedule",
                "Scheduled publish time must be at least 2 minutes in the future (UTC).",
            )
        normalized_publish_at = dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
        # YouTube requires privacyStatus='private' whenever publishAt is set
        effective_privacy = "private"
    elif effective_privacy == "public" and not allow_public_publishing:
        raise YouTubeUploadError(
            "public_publishing_disabled",
            "Public publishing is disabled by default. Enable 'Allow public publishing' in Automation Settings first.",
        )

    return ValidatedUploadMetadata(
        title=clean_title,
        description=clean_desc,
        hashtags=clean_hashtags,
        tags=clean_tags,
        category_id=clean_cat,
        privacy_status=effective_privacy,
        made_for_kids=bool(made_for_kids),
        publish_at_utc=normalized_publish_at,
    )


def _build_youtube_client(access_token: str):
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build

    creds = Credentials(token=access_token)
    return build("youtube", "v3", credentials=creds, cache_discovery=False)


def upload_short_resumable(
    access_token: str,
    mp4_path: Path,
    metadata: ValidatedUploadMetadata,
    on_progress: Optional[Callable[[int], None]] = None,
    max_chunk_retries: int = 4,
) -> YouTubeUploadResult:
    """Upload a generated MP4 Short using YouTube Data API v3 resumable `videos.insert`."""
    if not mp4_path.is_file() or mp4_path.stat().st_size == 0:
        raise YouTubeUploadError("file_missing", "Generated MP4 clip file is missing or empty.")

    from googleapiclient.errors import HttpError
    from googleapiclient.http import MediaFileUpload

    body: dict[str, Any] = {
        "snippet": {
            "title": metadata.title,
            "description": metadata.description,
            "tags": metadata.tags,
            "categoryId": metadata.category_id,
        },
        "status": {
            "privacyStatus": metadata.privacy_status,
            "selfDeclaredMadeForKids": metadata.made_for_kids,
        },
    }
    if metadata.publish_at_utc:
        body["status"]["publishAt"] = metadata.publish_at_utc
        body["status"]["privacyStatus"] = "private"

    youtube = _build_youtube_client(access_token)
    media = MediaFileUpload(
        str(mp4_path),
        mimetype="video/mp4",
        chunksize=RESUMABLE_CHUNK_SIZE,
        resumable=True,
    )

    request = youtube.videos().insert(
        part="snippet,status",
        body=body,
        media_body=media,
    )

    response: Optional[dict[str, Any]] = None
    attempt = 0

    while response is None:
        try:
            chunk_status, response = request.next_chunk()
            if chunk_status and on_progress:
                on_progress(min(99, int(chunk_status.progress() * 100)))
            attempt = 0
        except HttpError as exc:
            status_code = getattr(getattr(exc, "resp", None), "status", 0)
            safe_err = _redact(str(exc), access_token)
            if status_code in SESSION_EXPIRED_CODES:
                raise YouTubeUploadError(
                    "session_expired",
                    "Resumable upload session expired. Safe to retry with a fresh session.",
                    retryable=True,
                ) from exc
            if status_code in RETRYABLE_STATUS_CODES and attempt < max_chunk_retries:
                attempt += 1
                backoff = min(30.0, (2 ** attempt) + random.uniform(0.1, 0.9))
                time.sleep(backoff)
                continue
            if status_code in {401, 403}:
                lowered = safe_err.lower()
                if "quota" in lowered:
                    raise YouTubeUploadError("quota_exceeded", f"YouTube API quota exceeded: {safe_err}", retryable=False) from exc
                raise YouTubeUploadError("auth_error", f"YouTube denied upload: {safe_err}", retryable=False) from exc
            raise YouTubeUploadError(
                "upload_failed",
                f"YouTube upload failed (HTTP {status_code}): {safe_err}",
                retryable=status_code in RETRYABLE_STATUS_CODES,
            ) from exc
        except OSError as exc:
            if attempt < max_chunk_retries:
                attempt += 1
                backoff = min(30.0, (2 ** attempt) + random.uniform(0.1, 0.9))
                time.sleep(backoff)
                continue
            raise YouTubeUploadError(
                "network_error",
                f"Network error during resumable upload: {_redact(str(exc), access_token)}",
                retryable=True,
            ) from exc

    video_id = str(response.get("id") or "").strip()
    if not video_id:
        raise YouTubeUploadError("invalid_response", "YouTube did not return a video ID after upload.")

    if on_progress:
        on_progress(100)

    returned_status = (response.get("status") or {}).get("privacyStatus") or metadata.privacy_status
    returned_publish_at = (response.get("status") or {}).get("publishAt") or metadata.publish_at_utc

    return YouTubeUploadResult(
        video_id=video_id,
        video_url=f"https://www.youtube.com/shorts/{video_id}",
        privacy_status=returned_status,
        publish_at_utc=returned_publish_at,
    )


def verify_video_on_youtube(access_token: str, youtube_video_id: str) -> dict[str, Any]:
    """Verify uploaded or scheduled video status via official `videos.list`."""
    from googleapiclient.errors import HttpError

    youtube = _build_youtube_client(access_token)
    try:
        resp = youtube.videos().list(
            part="snippet,status",
            id=youtube_video_id,
        ).execute()
    except HttpError as exc:
        raise YouTubeUploadError(
            "verify_failed",
            f"Could not verify video status on YouTube: {_redact(str(exc), access_token)}",
        ) from exc

    items = resp.get("items") or []
    if not items:
        raise YouTubeUploadError("video_not_found", f"Video {youtube_video_id} was not found on YouTube.")

    item = items[0]
    status_obj = item.get("status") or {}
    snippet_obj = item.get("snippet") or {}
    return {
        "youtube_video_id": str(item.get("id") or youtube_video_id),
        "title": snippet_obj.get("title"),
        "privacy_status": status_obj.get("privacyStatus"),
        "upload_status": status_obj.get("uploadStatus"),
        "publish_at_utc": status_obj.get("publishAt"),
    }
