"""Official YouTube Data API v3 metadata client (videos.list).

Strictly metadata-only: never downloads videos, scrapes YouTube pages,
or exposes YOUTUBE_API_KEY in responses or error messages.
"""

from dataclasses import dataclass
import re
from typing import Any, Optional

import httpx

from app.config import get_settings

YOUTUBE_VIDEOS_LIST_URL = "https://www.googleapis.com/youtube/v3/videos"

ISO_DURATION_RE = re.compile(
    r"^P(?:(?P<days>\d+)D)?(?:T(?:(?P<hours>\d+)H)?(?:(?P<minutes>\d+)M)?(?:(?P<seconds>\d+)S)?)?$"
)


class YouTubeAPIError(Exception):
    """Structured error returned for YouTube Data API v3 failures."""

    def __init__(self, code: str, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class YouTubeVideoMetadata:
    video_id: str
    canonical_url: str
    title: str
    description: str
    thumbnail_url: Optional[str]
    channel_name: str
    channel_id: str
    published_at: Optional[str]
    duration_iso: Optional[str]
    duration_seconds: Optional[int]
    privacy_status: Optional[str]


def parse_iso8601_duration(duration: Optional[str]) -> Optional[int]:
    """Convert ISO 8601 duration (e.g. 'PT1H2M10S') into integer seconds."""
    if not duration:
        return None
    match = ISO_DURATION_RE.match(duration.strip())
    if not match:
        return None
    days = int(match.group("days") or 0)
    hours = int(match.group("hours") or 0)
    minutes = int(match.group("minutes") or 0)
    seconds = int(match.group("seconds") or 0)
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def format_duration(seconds: Optional[int]) -> str:
    """Format seconds into H:MM:SS or M:SS."""
    if seconds is None or seconds < 0:
        return "0:00"
    hrs, rem = divmod(seconds, 3600)
    mins, secs = divmod(rem, 60)
    if hrs > 0:
        return f"{hrs}:{mins:02d}:{secs:02d}"
    return f"{mins}:{secs:02d}"


def _pick_best_thumbnail(thumbnails: dict[str, Any]) -> Optional[str]:
    for key in ("maxres", "standard", "high", "medium", "default"):
        entry = thumbnails.get(key)
        if isinstance(entry, dict):
            url = entry.get("url")
            if isinstance(url, str) and url.startswith(("https://", "http://")):
                return url
    return None


def _extract_error_reason(payload: Any) -> str:
    if not isinstance(payload, dict):
        return ""
    error = payload.get("error")
    if not isinstance(error, dict):
        return ""
    errors = error.get("errors")
    if isinstance(errors, list) and errors and isinstance(errors[0], dict):
        return str(errors[0].get("reason", ""))
    return str(error.get("status", ""))


def _extract_error_message(payload: Any, fallback: str) -> str:
    if isinstance(payload, dict):
        err = payload.get("error")
        if isinstance(err, dict) and isinstance(err.get("message"), str):
            return err["message"]
    return fallback


def _handle_error_response(response: httpx.Response) -> None:
    try:
        payload = response.json()
    except ValueError:
        payload = None

    reason = _extract_error_reason(payload)
    raw_msg = _extract_error_message(payload, "YouTube Data API request failed.")
    # Never echo back any accidental key substring in upstream error messages.
    api_key = get_settings().youtube_api_key.strip()
    if api_key and api_key in raw_msg:
        raw_msg = raw_msg.replace(api_key, "[REDACTED]")

    if response.status_code == 429 or reason in {
        "quotaExceeded",
        "dailyLimitExceeded",
        "rateLimitExceeded",
        "userRateLimitExceeded",
    }:
        raise YouTubeAPIError(
            code="quota_exceeded",
            message="YouTube Data API quota exceeded. Please try again after your quota resets.",
            status_code=429,
        )

    if response.status_code == 400 and reason in {"invalidParameter", "badRequest"}:
        raise YouTubeAPIError(
            code="invalid_video_id",
            message="YouTube rejected the video ID parameter.",
            status_code=400,
        )

    if reason in {"keyInvalid", "keyExpired", "accessNotConfigured", "ipRefererBlocked"}:
        raise YouTubeAPIError(
            code="api_auth_error",
            message="YOUTUBE_API_KEY is invalid or YouTube Data API v3 is not enabled for this key.",
            status_code=403,
        )

    if response.status_code in {401, 403}:
        raise YouTubeAPIError(
            code="api_forbidden",
            message=f"YouTube Data API denied access: {raw_msg}",
            status_code=403,
        )

    if response.status_code == 404:
        raise YouTubeAPIError(
            code="video_not_found",
            message="YouTube video was not found.",
            status_code=404,
        )

    raise YouTubeAPIError(
        code="api_error",
        message=f"YouTube Data API returned HTTP {response.status_code}.",
        status_code=502,
    )


def fetch_video_metadata(video_id: str) -> YouTubeVideoMetadata:
    """Fetch snippet, contentDetails, and status via official videos.list endpoint."""
    settings = get_settings()
    api_key = settings.youtube_api_key.strip()
    if not api_key:
        raise YouTubeAPIError(
            code="missing_api_key",
            message=(
                "YOUTUBE_API_KEY is not configured in backend/.env. "
                "Add your YouTube Data API v3 key to enable live metadata lookup."
            ),
            status_code=503,
        )

    params = {
        "part": "snippet,contentDetails,status",
        "id": video_id,
        "key": api_key,
    }

    try:
        with httpx.Client(timeout=settings.youtube_api_timeout_seconds) as client:
            response = client.get(YOUTUBE_VIDEOS_LIST_URL, params=params)
    except httpx.TimeoutException as exc:
        raise YouTubeAPIError(
            code="network_error",
            message="Timed out while connecting to YouTube Data API v3.",
            status_code=504,
        ) from exc
    except httpx.RequestError as exc:
        raise YouTubeAPIError(
            code="network_error",
            message="Network error while connecting to YouTube Data API v3.",
            status_code=502,
        ) from exc

    if response.status_code != 200:
        _handle_error_response(response)

    try:
        data = response.json()
    except ValueError as exc:
        raise YouTubeAPIError(
            code="api_error",
            message="Received invalid JSON response from YouTube Data API v3.",
            status_code=502,
        ) from exc

    items = data.get("items")
    if not isinstance(items, list) or len(items) == 0:
        raise YouTubeAPIError(
            code="video_not_found",
            message=(
                "Video not found or unavailable. It may have been deleted, "
                "made private, or restricted from API access."
            ),
            status_code=404,
        )

    item = items[0]
    snippet = item.get("snippet") or {}
    content_details = item.get("contentDetails") or {}
    status_info = item.get("status") or {}

    privacy_status = status_info.get("privacyStatus")
    if privacy_status == "private":
        raise YouTubeAPIError(
            code="private_video",
            message="This YouTube video is private and cannot be processed through public metadata lookup.",
            status_code=403,
        )

    duration_iso = content_details.get("duration")
    duration_seconds = parse_iso8601_duration(duration_iso)
    resolved_id = str(item.get("id") or video_id)

    return YouTubeVideoMetadata(
        video_id=resolved_id,
        canonical_url=f"https://www.youtube.com/watch?v={resolved_id}",
        title=str(snippet.get("title") or "Untitled Video"),
        description=str(snippet.get("description") or ""),
        thumbnail_url=_pick_best_thumbnail(snippet.get("thumbnails") or {}),
        channel_name=str(snippet.get("channelTitle") or "Unknown Channel"),
        channel_id=str(snippet.get("channelId") or ""),
        published_at=snippet.get("publishedAt"),
        duration_iso=duration_iso,
        duration_seconds=duration_seconds,
        privacy_status=privacy_status,
    )
