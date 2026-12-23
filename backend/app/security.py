"""Input URL validation, SSRF protection, and authorized media upload guards."""

import ipaddress
from pathlib import Path
import re
import socket
from urllib.parse import parse_qs, urlparse

YOUTUBE_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
ALLOWED_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "www.youtu.be",
}

ALLOWED_MEDIA_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}
ALLOWED_MEDIA_MIME_PREFIXES = ("video/",)
ALLOWED_GENERIC_MIMES = {"", "application/octet-stream"}
DISALLOWED_HEADER_PREFIXES = (
    b"<!DOCTYPE",
    b"<!doctype",
    b"<html",
    b"<HTML",
    b"<svg",
    b"<SVG",
    b"<?php",
    b"#!",
    b"MZ",
)


def validate_youtube_video_id(video_id: str) -> str:
    """Validate an 11-character YouTube video ID strictly."""
    cleaned = video_id.strip()
    if not YOUTUBE_VIDEO_ID_RE.match(cleaned):
        raise ValueError("Invalid YouTube video ID. Expected exactly 11 allowed characters.")
    return cleaned


def extract_youtube_video_id(raw_url: str) -> str:
    """Validate a YouTube URL and return its 11-character video ID.

    Supports:
    - youtube.com/watch?v=VIDEO_ID
    - youtu.be/VIDEO_ID
    - youtube.com/shorts/VIDEO_ID
    - youtube.com/embed/VIDEO_ID
    - youtube.com/live/VIDEO_ID
    """
    cleaned = raw_url.strip()
    if not cleaned:
        raise ValueError("YouTube URL cannot be empty.")

    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError("Only HTTP and HTTPS URLs are allowed.")
    if parsed.username or parsed.password:
        raise ValueError("URLs containing embedded credentials are not allowed.")

    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_YOUTUBE_HOSTS:
        raise ValueError("Only official YouTube URLs (youtube.com or youtu.be) are supported.")

    video_id = ""
    path = parsed.path or ""

    if host in {"youtu.be", "www.youtu.be"}:
        segments = [seg for seg in path.split("/") if seg]
        video_id = segments[0] if segments else ""
    elif path == "/watch":
        video_id = parse_qs(parsed.query).get("v", [""])[0]
    elif path.startswith(("/shorts/", "/embed/", "/live/")):
        parts = [seg for seg in path.split("/") if seg]
        video_id = parts[1] if len(parts) >= 2 else ""

    if not YOUTUBE_VIDEO_ID_RE.match(video_id):
        raise ValueError("Could not extract a valid 11-character YouTube video ID.")

    return video_id


def assert_safe_external_url(raw_url: str) -> str:
    """Guard server-side outbound requests against SSRF.

    Blocks non-HTTP(S) schemes, credentials, localhost, and private/reserved IP ranges.
    """
    cleaned = raw_url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError("Only HTTP and HTTPS schemes are permitted.")
    if parsed.username or parsed.password:
        raise ValueError("Embedded URL credentials are not permitted.")
    if not parsed.hostname:
        raise ValueError("URL hostname is missing.")

    hostname = parsed.hostname.lower()
    if hostname in {"localhost", "localhost.localdomain"} or hostname.endswith(".local"):
        raise ValueError("Localhost and local network URLs are blocked.")

    try:
        addr_info = socket.getaddrinfo(
            hostname, parsed.port or (443 if parsed.scheme == "https" else 80)
        )
    except socket.gaierror as exc:
        raise ValueError("Hostname could not be resolved.") from exc

    for entry in addr_info:
        ip_str = entry[4][0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ValueError("URLs resolving to private or reserved IP addresses are blocked.")

    return cleaned


def validate_media_extension_and_mime(filename: str, content_type: str | None) -> str:
    """Validate uploaded original video filename & MIME type, returning normalized extension."""
    cleaned_name = Path(filename or "").name.strip()
    if not cleaned_name:
        raise ValueError("Uploaded file must include a valid filename.")

    ext = Path(cleaned_name).suffix.lower()
    if ext not in ALLOWED_MEDIA_EXTENSIONS:
        allowed = ", ".join(sorted(e.lstrip(".").upper() for e in ALLOWED_MEDIA_EXTENSIONS))
        raise ValueError(f"Unsupported video file format '{ext or 'none'}'. Allowed: {allowed}.")

    mime = (content_type or "").split(";", 1)[0].strip().lower()
    if mime not in ALLOWED_GENERIC_MIMES and not mime.startswith(ALLOWED_MEDIA_MIME_PREFIXES):
        raise ValueError(f"Unsupported content type '{mime}'. Please upload a valid video file.")

    return ext


def validate_media_header_bytes(header: bytes, ext: str) -> None:
    """Basic file signature sanity check to reject obviously non-video payloads."""
    if not header:
        raise ValueError("Uploaded video file is empty.")

    stripped = header.lstrip()
    for prefix in DISALLOWED_HEADER_PREFIXES:
        if stripped.startswith(prefix):
            raise ValueError("Uploaded file does not appear to be a valid video file.")

    normalized = ext.lower()
    if normalized in {".mp4", ".mov", ".m4v"}:
        if len(header) >= 8 and b"ftyp" in header[:32]:
            return
        if normalized == ".mov" and len(header) >= 8 and header[4:8] in {b"moov", b"mdat", b"wide", b"free", b"skip"}:
            return
        raise ValueError("Invalid MP4/MOV/M4V file signature. Please upload an original video file.")

    if normalized in {".mkv", ".webm"}:
        if not header.startswith(b"\x1a\x45\xdf\xa3"):
            raise ValueError("Invalid MKV/WebM file signature. Please upload an original video file.")

    if normalized == ".avi":
        if not (len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"AVI "):
            raise ValueError("Invalid AVI file signature. Please upload an original video file.")


def resolve_safe_media_path(media_dir: Path, stored_filename: str) -> Path:
    """Resolve a stored media filename strictly inside the configured media library directory."""
    safe_name = Path(stored_filename).name
    if not safe_name or safe_name != stored_filename:
        raise ValueError("Invalid stored media filename.")
    root = media_dir.resolve()
    candidate = (root / safe_name).resolve()
    if not candidate.is_relative_to(root):
        raise ValueError("Resolved media path escapes the authorized media library directory.")
    return candidate
