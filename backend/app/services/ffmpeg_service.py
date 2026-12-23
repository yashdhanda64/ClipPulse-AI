"""FFmpeg & FFprobe service for audio extraction, ASS subtitles, and 9:16 Shorts rendering."""

from dataclasses import dataclass
import json
from pathlib import Path
import subprocess
from typing import Any, Optional

from app.config import get_settings


class FFmpegError(Exception):
    """Raised when FFmpeg or FFprobe fails."""


@dataclass(frozen=True)
class MediaProbeInfo:
    duration_seconds: float
    width: int
    height: int
    has_audio: bool
    video_codec: Optional[str]
    audio_codec: Optional[str]


def _run_command(cmd: list[str], error_prefix: str) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
    except FileNotFoundError as exc:
        raise FFmpegError(f"{error_prefix}: executable not found ({cmd[0]}).") from exc
    except OSError as exc:
        raise FFmpegError(f"{error_prefix}: {exc}") from exc

    if result.returncode != 0:
        tail = (result.stderr or result.stdout or "").strip().splitlines()[-8:]
        raise FFmpegError(f"{error_prefix}: {' | '.join(tail)}")
    return result


def probe_media(media_path: Path) -> MediaProbeInfo:
    """Inspect duration, resolution, codecs, and audio presence using FFprobe."""
    if not media_path.is_file():
        raise FFmpegError("Source media file does not exist on disk.")

    ffprobe = get_settings().ffprobe_path
    cmd = [
        ffprobe,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(media_path),
    ]
    result = _run_command(cmd, "FFprobe failed")

    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise FFmpegError("FFprobe returned invalid JSON output.") from exc

    streams = data.get("streams") or []
    fmt = data.get("format") or {}

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    if not video_stream:
        raise FFmpegError("Source file does not contain a video stream.")

    duration = float(fmt.get("duration") or video_stream.get("duration") or 0.0)
    if duration <= 0:
        raise FFmpegError("Could not determine a valid positive duration for source video.")

    return MediaProbeInfo(
        duration_seconds=duration,
        width=int(video_stream.get("width") or 0),
        height=int(video_stream.get("height") or 0),
        has_audio=audio_stream is not None,
        video_codec=video_stream.get("codec_name"),
        audio_codec=audio_stream.get("codec_name") if audio_stream else None,
    )


def extract_audio_wav(source_path: Path, output_wav: Path) -> Path:
    """Extract 16kHz mono PCM WAV audio optimized for Whisper transcription."""
    output_wav.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg = get_settings().ffmpeg_path
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(source_path),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(output_wav),
    ]
    _run_command(cmd, "FFmpeg audio extraction failed")
    if not output_wav.is_file() or output_wav.stat().st_size == 0:
        raise FFmpegError("Extracted audio file is empty.")
    return output_wav


def _format_ass_time(seconds: float) -> str:
    clamped = max(0.0, seconds)
    hrs = int(clamped // 3600)
    mins = int((clamped % 3600) // 60)
    secs = int(clamped % 60)
    centis = int(round((clamped - int(clamped)) * 100))
    if centis == 100:
        secs += 1
        centis = 0
    if secs == 60:
        mins += 1
        secs = 0
    if mins == 60:
        hrs += 1
        mins = 0
    return f"{hrs}:{mins:02d}:{secs:02d}.{centis:02d}"


def _escape_ass_text(text: str) -> str:
    return (
        text.replace("\\", r"\\")
        .replace("{", r"\{")
        .replace("}", r"\}")
        .replace("\n", " ")
        .strip()
    )


def _extract_words_for_clip(
    segments: list[dict[str, Any]],
    clip_start: float,
    clip_end: float,
) -> list[dict[str, Any]]:
    """Collect word-level timestamps relative to [0, clip_duration]."""
    clip_words: list[dict[str, Any]] = []
    for seg in segments:
        seg_start = float(seg.get("start", 0.0))
        seg_end = float(seg.get("end", 0.0))
        if seg_end <= clip_start or seg_start >= clip_end:
            continue

        words = seg.get("words") or []
        if words:
            for w in words:
                w_start = float(w.get("start", seg_start))
                w_end = float(w.get("end", seg_end))
                if w_end <= clip_start or w_start >= clip_end:
                    continue
                token = str(w.get("word", "")).strip()
                if not token:
                    continue
                clip_words.append(
                    {
                        "word": token,
                        "start": max(0.0, w_start - clip_start),
                        "end": min(clip_end - clip_start, max(w_start - clip_start + 0.08, w_end - clip_start)),
                    }
                )
        else:
            # Evenly distribute segment text if word timestamps are unavailable
            raw_tokens = str(seg.get("text", "")).strip().split()
            if not raw_tokens:
                continue
            ov_start = max(seg_start, clip_start)
            ov_end = min(seg_end, clip_end)
            step = max(0.08, (ov_end - ov_start) / len(raw_tokens))
            for idx, token in enumerate(raw_tokens):
                ws = (ov_start - clip_start) + idx * step
                we = min(clip_end - clip_start, ws + step)
                clip_words.append({"word": token, "start": max(0.0, ws), "end": max(ws + 0.05, we)})

    return clip_words


def generate_ass_subtitle(
    segments: list[dict[str, Any]],
    clip_start: float,
    clip_end: float,
    output_ass: Path,
    chunk_size: int = 4,
) -> Path:
    """Create a 1080x1920 ASS subtitle file with active-word cyan/yellow highlighting."""
    output_ass.parent.mkdir(parents=True, exist_ok=True)
    words = _extract_words_for_clip(segments, clip_start, clip_end)

    # Note: ASS colors are &HAABBGGRR (BGR order)
    # Active highlight word: vibrant electric yellow/cyan accent (&H0038E8FF& = warm gold-yellow)
    # Default spoken text: crisp pure white (&H00FFFFFF&)
    header = """[Script Info]
Title: ClipPulse AI Short Subtitles
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,68,&H00FFFFFF,&H0038E8FF,&H00090E1A,&H90090E1A,-1,0,0,0,100,100,1,0,1,5,2,2,70,70,310,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    dialogue_lines: list[str] = []
    for i in range(0, len(words), chunk_size):
        chunk = words[i : i + chunk_size]
        for active_idx, active_word in enumerate(chunk):
            event_start = active_word["start"]
            if active_idx + 1 < len(chunk):
                event_end = max(event_start + 0.05, chunk[active_idx + 1]["start"])
            else:
                event_end = max(event_start + 0.1, active_word["end"])

            rendered_tokens: list[str] = []
            for j, token_obj in enumerate(chunk):
                safe = _escape_ass_text(token_obj["word"])
                if j == active_idx:
                    # Highlighted active word in bright electric yellow with subtle pop
                    rendered_tokens.append(
                        r"{\c&H0038E8FF&\fscx110\fscy110}" + safe + r"{\c&H00FFFFFF&\fscx100\fscy100}"
                    )
                else:
                    rendered_tokens.append(safe)

            text = " ".join(rendered_tokens)
            dialogue_lines.append(
                f"Dialogue: 0,{_format_ass_time(event_start)},{_format_ass_time(event_end)},Default,,0,0,0,,{text}"
            )

    output_ass.write_text(header + "\n".join(dialogue_lines) + "\n", encoding="utf-8")
    return output_ass


def _escape_ffmpeg_filter_path(path: Path) -> str:
    """Escape a Windows/POSIX path safely for FFmpeg libass filter argument."""
    posix = path.resolve().as_posix()
    posix = posix.replace(":", r"\:")
    posix = posix.replace("'", r"\'")
    return posix


def render_short_clip(
    source_path: Path,
    output_mp4: Path,
    start_seconds: float,
    end_seconds: float,
    subtitle_ass: Optional[Path] = None,
    enable_progress_bar: bool = True,
    composition_mode: str = "center_crop",
    background_music_path: Optional[Path] = None,
    has_source_audio: bool = True,
) -> Path:
    """Render a vertical 1080x1920 H.264/AAC Short without stretching the source."""
    duration = max(0.5, end_seconds - start_seconds)
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg = get_settings().ffmpeg_path

    # Base vertical composition (never stretches aspect ratio)
    if composition_mode == "blur_fit":
        # Great for widescreen gameplay where HUD/edges matter
        base_graph = (
            "[0:v]split=2[bg][fg];"
            "[bg]scale=1080:1920:force_original_aspect_ratio=increase,"
            "crop=1080:1920,boxblur=24:6,eq=brightness=-0.12[bg_out];"
            "[fg]scale=1080:-2:force_original_aspect_ratio=decrease[fg_out];"
            "[bg_out][fg_out]overlay=(W-w)/2:(H-h)/2[composed]"
        )
    else:
        # Clean intelligent center crop preserving exact aspect ratio
        base_graph = (
            "[0:v]scale=-2:1920:force_original_aspect_ratio=increase,"
            "crop=1080:1920:(in_w-1080)/2:(in_h-1920)/2[composed]"
        )

    post_filters: list[str] = ["setsar=1"]

    if enable_progress_bar:
        # Subtle dark track + animated cyan-purple progress bar at bottom edge
        post_filters.append("drawbox=x=0:y=1904:w=1080:h=16:color=#0B1020@0.75:t=fill")
        post_filters.append(
            f"drawbox=x=0:y=1904:w=max(2\\,trunc(1080*min(1\\,t/{duration:.3f}))):h=16:color=#22D3EE@0.95:t=fill"
        )

    if subtitle_ass and subtitle_ass.is_file():
        escaped = _escape_ffmpeg_filter_path(subtitle_ass)
        post_filters.append(f"ass='{escaped}'")

    filter_parts = [f"{base_graph};[composed]{','.join(post_filters)}[vout]"]

    cmd: list[str] = [
        ffmpeg,
        "-y",
        "-ss",
        f"{max(0.0, start_seconds):.3f}",
        "-t",
        f"{duration:.3f}",
        "-i",
        str(source_path),
    ]

    use_music = bool(background_music_path and background_music_path.is_file())
    if use_music:
        cmd.extend(["-stream_loop", "-1", "-i", str(background_music_path)])

    if has_source_audio and use_music:
        filter_parts.append(
            "[0:a]aresample=44100,volume=1.0[orig_a];"
            "[1:a]aresample=44100,volume=0.12[bgm_a];"
            "[orig_a][bgm_a]amix=inputs=2:duration=first:dropout_transition=2[aout]"
        )
        map_audio = "[aout]"
    elif has_source_audio:
        map_audio = "0:a:0"
    elif use_music:
        filter_parts.append("[1:a]aresample=44100,volume=0.35[aout]")
        map_audio = "[aout]"
    else:
        map_audio = None

    cmd.extend(["-filter_complex", ";".join(filter_parts), "-map", "[vout]"])
    if map_audio:
        cmd.extend(["-map", map_audio])

    cmd.extend(
        [
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "30",
        ]
    )

    if map_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-shortest"])

    cmd.extend(["-movflags", "+faststart", str(output_mp4)])

    _run_command(cmd, "FFmpeg Shorts rendering failed")
    if not output_mp4.is_file() or output_mp4.stat().st_size == 0:
        raise FFmpegError("Rendered Short MP4 file is missing or empty.")
    return output_mp4
