"""Local Whisper speech transcription service using faster-whisper.

Supports English, Hindi, and automatic language detection with word-level
timestamps, optimized for Windows CPU (int8) with lazy thread-safe model caching.
"""

from dataclasses import dataclass
from pathlib import Path
import threading
from typing import Any, Callable, Optional
import wave

import numpy as np

from app.config import get_settings


def _load_wav_as_float32(wav_path: Path) -> np.ndarray:
    """Decode a 16kHz mono PCM16 WAV into normalized float32 samples.

    Avoids PyAV `metadata_errors` incompatibility between faster-whisper and av 19+.
    """
    with wave.open(str(wav_path), "rb") as wf:
        if wf.getnchannels() != 1 or wf.getsampwidth() != 2:
            raise TranscriptionError(
                f"Expected mono 16-bit PCM WAV, got channels={wf.getnchannels()}, width={wf.getsampwidth()}."
            )
        sample_rate = wf.getframerate()
        raw_frames = wf.readframes(wf.getnframes())

    audio = np.frombuffer(raw_frames, dtype=np.int16).astype(np.float32) / 32768.0
    if sample_rate != 16000 and audio.size > 0:
        # Linear resample safety guard if non-16kHz WAV is supplied directly
        target_len = int(round(audio.size * (16000.0 / sample_rate)))
        old_idx = np.linspace(0.0, 1.0, num=audio.size, endpoint=False)
        new_idx = np.linspace(0.0, 1.0, num=max(1, target_len), endpoint=False)
        audio = np.interp(new_idx, old_idx, audio).astype(np.float32)
    return audio


class TranscriptionError(Exception):
    """Raised when Whisper transcription fails."""


@dataclass(frozen=True)
class TranscriptResult:
    full_text: str
    segments: list[dict[str, Any]]
    detected_language: Optional[str]
    language_probability: Optional[float]
    model_name: str


_model_lock = threading.Lock()
_cached_model: Any = None
_cached_model_key: Optional[tuple[str, str, str]] = None


def _get_model():
    global _cached_model, _cached_model_key
    settings = get_settings()
    key = (settings.whisper_model, settings.whisper_device, settings.whisper_compute_type)

    with _model_lock:
        if _cached_model is not None and _cached_model_key == key:
            return _cached_model
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise TranscriptionError(
                "faster-whisper is not installed in backend/.venv."
            ) from exc

        try:
            _cached_model = WhisperModel(
                settings.whisper_model,
                device=settings.whisper_device,
                compute_type=settings.whisper_compute_type,
            )
            _cached_model_key = key
        except Exception as exc:
            raise TranscriptionError(f"Failed to load Whisper model '{settings.whisper_model}': {exc}") from exc

        return _cached_model


def transcribe_audio(
    wav_path: Path,
    language: str = "auto",
    on_progress: Optional[Callable[[float, str], None]] = None,
) -> TranscriptResult:
    """Transcribe a WAV file with word timestamps.

    Args:
        wav_path: Path to 16kHz mono PCM WAV file.
        language: 'en', 'hi', or 'auto' (None passed to Whisper for auto-detect).
        on_progress: Optional callback receiving (fraction_0_to_1, message).
    """
    if not wav_path.is_file():
        raise TranscriptionError("Audio file for transcription was not found.")

    lang_arg: Optional[str] = None if language == "auto" else language
    model = _get_model()
    settings = get_settings()

    try:
        audio_samples = _load_wav_as_float32(wav_path)
        segments_iter, info = model.transcribe(
            audio_samples,
            language=lang_arg,
            word_timestamps=True,
            vad_filter=True,
        )

        total_dur = float(getattr(info, "duration", 0.0) or 0.0)
        segments: list[dict[str, Any]] = []
        text_parts: list[str] = []

        for idx, seg in enumerate(segments_iter):
            seg_text = str(seg.text or "").strip()
            if not seg_text:
                continue

            words_list: list[dict[str, Any]] = []
            for w in getattr(seg, "words", None) or []:
                word_txt = str(getattr(w, "word", "") or "").strip()
                if not word_txt:
                    continue
                words_list.append(
                    {
                        "word": word_txt,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                        "probability": round(float(getattr(w, "probability", 0.0)), 4),
                    }
                )

            segments.append(
                {
                    "id": idx,
                    "start": round(float(seg.start), 3),
                    "end": round(float(seg.end), 3),
                    "text": seg_text,
                    "words": words_list,
                }
            )
            text_parts.append(seg_text)

            if on_progress and total_dur > 0:
                frac = min(1.0, float(seg.end) / total_dur)
                on_progress(frac, f"Transcribed {int(frac * 100)}% of audio")

        return TranscriptResult(
            full_text=" ".join(text_parts).strip(),
            segments=segments,
            detected_language=getattr(info, "language", None),
            language_probability=(
                round(float(getattr(info, "language_probability", 0.0)), 4)
                if getattr(info, "language_probability", None) is not None
                else None
            ),
            model_name=settings.whisper_model,
        )
    except TranscriptionError:
        raise
    except Exception as exc:
        raise TranscriptionError(f"Whisper transcription failed: {exc}") from exc
