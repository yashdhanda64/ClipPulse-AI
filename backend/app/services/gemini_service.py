"""Google Gemini AI highlight detection service using the official google-genai SDK.

Analyzes actual Whisper transcripts and segment timestamps to identify standalone
engaging Shorts segments. Strictly validates all returned timestamps and prevents
duplicate or overlapping clips. Never exposes GEMINI_API_KEY.
"""

from dataclasses import dataclass
import json
import re
import time
from typing import Any, Optional

from pydantic import BaseModel, Field, ValidationError

from app.config import get_settings


class GeminiAnalysisError(Exception):
    """Structured error raised for Gemini API highlight analysis failures."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class _RawHighlightCandidate(BaseModel):
    start_seconds: float
    end_seconds: float
    title: str = Field(..., min_length=1, max_length=100)
    description: str = Field(default="", max_length=500)
    hashtags: list[str] = Field(default_factory=list)
    explanation: str = Field(..., min_length=1, max_length=400)
    engagement_score: float = Field(..., ge=0, le=100)
    recommended_duration: int = Field(..., ge=5, le=90)


class _RawHighlightsPayload(BaseModel):
    highlights: list[_RawHighlightCandidate]


@dataclass(frozen=True)
class ValidatedHighlight:
    start_seconds: float
    end_seconds: float
    title: str
    description: str
    hashtags: list[str]
    explanation: str
    engagement_score: float
    recommended_duration: int


def _redact_secret(message: str, api_key: str) -> str:
    if api_key and api_key in message:
        return message.replace(api_key, "[REDACTED]")
    return message


def _clean_json_text(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _normalize_hashtags(tags: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for tag in tags:
        token = str(tag).strip().replace(" ", "")
        if not token:
            continue
        if not token.startswith("#"):
            token = f"#{token}"
        key = token.lower()
        if key not in seen:
            seen.add(key)
            cleaned.append(token)
    if "#shorts" not in seen:
        cleaned.append("#Shorts")
    return cleaned[:10]


def _overlaps_existing(start: float, end: float, existing: list[ValidatedHighlight]) -> bool:
    for item in existing:
        overlap = min(end, item.end_seconds) - max(start, item.start_seconds)
        if overlap > 0.5:
            return True
    return False


def validate_highlights(
    candidates: list[_RawHighlightCandidate],
    source_duration: float,
    target_duration: int,
    max_clips: int,
    segments: list[dict[str, Any]],
) -> list[ValidatedHighlight]:
    """Validate timestamps strictly inside video bounds and remove overlapping clips."""
    if source_duration <= 1.0:
        raise GeminiAnalysisError("invalid_duration", "Source video duration is too short for clipping.")

    min_allowed = max(3.0, min(source_duration, target_duration * 0.45))
    max_allowed = min(source_duration, target_duration * 1.35 + 2.0)

    # Sort highest engagement score first so best non-overlapping moments win
    ordered = sorted(candidates, key=lambda c: c.engagement_score, reverse=True)
    validated: list[ValidatedHighlight] = []

    for cand in ordered:
        start = max(0.0, round(float(cand.start_seconds), 2))
        end = min(source_duration, round(float(cand.end_seconds), 2))
        if end <= start:
            continue

        # Snap gently toward real segment boundaries when very close (<= 1.5s) to avoid cut sentences
        if segments:
            nearest_start = min(segments, key=lambda s: abs(float(s["start"]) - start))
            if abs(float(nearest_start["start"]) - start) <= 1.5:
                start = max(0.0, round(float(nearest_start["start"]), 2))
            nearest_end = min(segments, key=lambda s: abs(float(s["end"]) - end))
            if abs(float(nearest_end["end"]) - end) <= 1.5:
                end = min(source_duration, round(float(nearest_end["end"]), 2))

        if end <= start:
            continue

        dur = end - start
        if dur > max_allowed:
            end = min(source_duration, round(start + target_duration, 2))
            dur = end - start
        if dur < min_allowed and source_duration >= min_allowed:
            # Extend end cleanly inside source duration only if needed
            end = min(source_duration, round(start + min(target_duration, source_duration - start), 2))
            dur = end - start

        if dur < 3.0 or end > source_duration + 0.01:
            continue

        if _overlaps_existing(start, end, validated):
            continue

        validated.append(
            ValidatedHighlight(
                start_seconds=start,
                end_seconds=end,
                title=cand.title.strip(),
                description=cand.description.strip() or cand.explanation.strip(),
                hashtags=_normalize_hashtags(cand.hashtags),
                explanation=cand.explanation.strip(),
                engagement_score=round(float(cand.engagement_score), 1),
                recommended_duration=int(round(dur)),
            )
        )

        if len(validated) >= max_clips:
            break

    # Sort chronologically for clean presentation
    validated.sort(key=lambda h: h.start_seconds)
    return validated


def analyze_highlights(
    segments: list[dict[str, Any]],
    source_duration: float,
    num_clips: int,
    target_duration: int,
    language: str = "auto",
    video_title: str = "",
) -> list[ValidatedHighlight]:
    """Call Google Gemini API to identify validated standalone Shorts highlights."""
    settings = get_settings()
    api_key = settings.gemini_api_key.strip()
    if not api_key:
        raise GeminiAnalysisError(
            "missing_api_key",
            "GEMINI_API_KEY is not configured in backend/.env. Add your Google Gemini API key first.",
        )

    if not segments:
        raise GeminiAnalysisError(
            "empty_transcript",
            "No speech transcript segments are available to analyze for highlights.",
        )

    transcript_lines = [
        f"[{float(s['start']):.2f}s - {float(s['end']):.2f}s] {str(s['text']).strip()}"
        for s in segments
    ]
    transcript_block = "\n".join(transcript_lines)

    # Guard against exceeding reasonable single-call prompt size
    if len(transcript_block) > 60000:
        transcript_block = transcript_block[:60000]

    prompt = f"""You are an expert YouTube Shorts editor. Analyze the REAL transcript below and pick up to {num_clips} engaging, standalone highlights.

VIDEO TITLE: {video_title or 'Authorized Video'}
SOURCE DURATION: {source_duration:.2f} seconds
TARGET CLIP DURATION: ~{target_duration} seconds each
LANGUAGE MODE: {language}

STRICT RULES:
1. Return ONLY valid JSON matching the schema below.
2. Every start_seconds and end_seconds MUST come directly from the transcript timestamps and stay strictly within 0.0 and {source_duration:.2f}.
3. Never invent highlights, quotes, or timestamps not present in the transcript.
4. Aim for complete, standalone sentences around {target_duration} seconds (shorter only if the source video itself is shorter).
5. Avoid overlapping or repeated segments.
6. Look for interesting moments, important statements, funny/surprising lines, or engaging gaming highlights.

JSON SCHEMA:
{{
  "highlights": [
    {{
      "start_seconds": 0.0,
      "end_seconds": 15.0,
      "title": "Short punchy title (max 80 chars)",
      "description": "Engaging YouTube Shorts description",
      "hashtags": ["#Shorts", "#TopicTag"],
      "explanation": "Why this moment is engaging",
      "engagement_score": 85,
      "recommended_duration": 15
    }}
  ]
}}

TRANSCRIPT:
{transcript_block}
"""

    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise GeminiAnalysisError(
            "missing_sdk",
            "google-genai SDK is not installed in backend/.venv.",
        ) from exc

    client = genai.Client(api_key=api_key)
    raw_text = ""
    last_exc: Optional[Exception] = None
    backoff_delays = (1.5, 3.5)
    for attempt in range(len(backoff_delays) + 1):
        try:
            response = client.models.generate_content(
                model=settings.gemini_model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.3,
                ),
            )
            raw_text = getattr(response, "text", None) or ""
            last_exc = None
            break
        except Exception as exc:
            last_exc = exc
            safe_msg = _redact_secret(str(exc), api_key)
            lowered = safe_msg.lower()
            is_transient = (
                "503" in lowered
                or "unavailable" in lowered
                or "deadline_exceeded" in lowered
                or "overloaded" in lowered
            )
            if is_transient and attempt < len(backoff_delays):
                time.sleep(backoff_delays[attempt])
                continue
            if "quota" in lowered or "429" in lowered or "resource_exhausted" in lowered:
                raise GeminiAnalysisError("quota_exceeded", f"Gemini API quota/rate limit reached: {safe_msg}") from exc
            raise GeminiAnalysisError("api_error", f"Gemini API request failed: {safe_msg}") from exc

    if last_exc is not None:
        safe_msg = _redact_secret(str(last_exc), api_key)
        raise GeminiAnalysisError("api_error", f"Gemini API request failed: {safe_msg}") from last_exc

    if not raw_text.strip():
        raise GeminiAnalysisError("empty_response", "Gemini API returned an empty response.")

    try:
        parsed_json = json.loads(_clean_json_text(raw_text))
        payload = _RawHighlightsPayload.model_validate(parsed_json)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise GeminiAnalysisError(
            "invalid_response",
            f"Gemini returned invalid structured highlight JSON: {exc}",
        ) from exc

    validated = validate_highlights(
        candidates=payload.highlights,
        source_duration=source_duration,
        target_duration=target_duration,
        max_clips=num_clips,
        segments=segments,
    )

    if not validated:
        raise GeminiAnalysisError(
            "no_valid_highlights",
            "Gemini did not return any valid non-overlapping highlights inside the video duration.",
        )

    return validated


class _RawShortMetadata(BaseModel):
    title: str = Field(..., min_length=1, max_length=100)
    description: str = Field(..., min_length=1, max_length=5000)
    hashtags: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    thumbnail_text: str = Field(default="", max_length=80)


@dataclass(frozen=True)
class GeneratedShortMetadata:
    title: str
    description: str
    hashtags: list[str]
    tags: list[str]
    thumbnail_text: str


def _normalize_tags(raw_tags: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    total_len = 0
    for item in raw_tags:
        tag = str(item).strip().lstrip("#")
        if not tag:
            continue
        key = tag.lower()
        if key in seen:
            continue
        if total_len + len(tag) + 1 > 480:
            break
        seen.add(key)
        cleaned.append(tag[:60])
        total_len += len(tag) + 1
    return cleaned[:20]


def generate_short_metadata(
    transcript_excerpt: str,
    source_title: str = "",
    current_title: str = "",
    language: str = "auto",
) -> GeneratedShortMetadata:
    """Generate accurate YouTube Shorts metadata from the actual clip transcript."""
    settings = get_settings()
    api_key = settings.gemini_api_key.strip()
    if not api_key:
        raise GeminiAnalysisError(
            "missing_api_key",
            "GEMINI_API_KEY is not configured in backend/.env.",
        )

    excerpt = (transcript_excerpt or "").strip()
    if not excerpt:
        raise GeminiAnalysisError(
            "empty_transcript",
            "No transcript excerpt is available to generate accurate metadata.",
        )

    prompt = f"""You are a senior YouTube Shorts strategist. Generate ACCURATE, non-misleading metadata strictly grounded in the clip transcript below.

SOURCE VIDEO TITLE: {source_title or 'Authorized Video'}
EXISTING CLIP TITLE: {current_title or ''}
LANGUAGE: {language}

RULES:
1. Return ONLY valid JSON matching the schema below.
2. Title must be engaging, accurate, and <= 90 characters (never clickbait or unrelated).
3. Description must accurately summarize what happens in this clip.
4. Include 3 to 7 relevant hashtags including #Shorts.
5. Include 5 to 12 search-friendly tags without # prefix.
6. Suggest concise, punchy thumbnail overlay text (2 to 5 words).

JSON SCHEMA:
{{
  "title": "Accurate punchy Short title",
  "description": "Accurate concise video description",
  "hashtags": ["#Shorts", "#Topic"],
  "tags": ["topic keyword", "shorts"],
  "thumbnail_text": "SHORT PUNCHY TEXT"
}}

CLIP TRANSCRIPT:
{excerpt[:12000]}
"""

    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise GeminiAnalysisError(
            "missing_sdk",
            "google-genai SDK is not installed in backend/.venv.",
        ) from exc

    try:
        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.35,
            ),
        )
        raw_text = getattr(response, "text", None) or ""
    except Exception as exc:
        safe_msg = _redact_secret(str(exc), api_key)
        lowered = safe_msg.lower()
        if "quota" in lowered or "429" in lowered or "resource_exhausted" in lowered:
            raise GeminiAnalysisError("quota_exceeded", f"Gemini API quota reached: {safe_msg}") from exc
        raise GeminiAnalysisError("api_error", f"Gemini metadata generation failed: {safe_msg}") from exc

    try:
        parsed = _RawShortMetadata.model_validate(json.loads(_clean_json_text(raw_text)))
    except (json.JSONDecodeError, ValidationError) as exc:
        raise GeminiAnalysisError("invalid_response", f"Gemini returned invalid metadata JSON: {exc}") from exc

    return GeneratedShortMetadata(
        title=parsed.title.strip()[:100],
        description=parsed.description.strip()[:5000],
        hashtags=_normalize_hashtags(parsed.hashtags),
        tags=_normalize_tags(parsed.tags),
        thumbnail_text=parsed.thumbnail_text.strip()[:80],
    )
