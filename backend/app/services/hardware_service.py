"""Hardware detection, verified FFmpeg encoder probing, RAM monitoring & mode profiles.

Designed for resource-constrained Windows laptops (e.g. Intel Core i5 dual-core, 8 GB RAM).
Never assumes GPU acceleration is available without running a real test encode.
Zero external dependencies (uses Windows ctypes APIs directly).
"""

from dataclasses import dataclass
from functools import lru_cache
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile
import threading
from typing import Literal, Optional

from app.config import get_settings

ProcessingMode = Literal["fast", "balanced", "high_quality"]

# Single heavy worker gate keeps peak RAM safe on 8 GB systems.
HEAVY_JOB_SEMAPHORE = threading.Semaphore(1)
_active_heavy_lock = threading.Lock()
_active_heavy_jobs = 0


def enter_heavy_job() -> None:
    global _active_heavy_jobs
    HEAVY_JOB_SEMAPHORE.acquire()
    with _active_heavy_lock:
        _active_heavy_jobs += 1


def exit_heavy_job() -> None:
    global _active_heavy_jobs
    with _active_heavy_lock:
        _active_heavy_jobs = max(0, _active_heavy_jobs - 1)
    HEAVY_JOB_SEMAPHORE.release()


def get_active_heavy_jobs() -> int:
    with _active_heavy_lock:
        return _active_heavy_jobs


# ---------------------------------------------------------------------------
# Windows / Cross-Platform Memory Monitoring (no psutil required)
# ---------------------------------------------------------------------------

class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", wintypes.DWORD),
        ("dwMemoryLoad", wintypes.DWORD),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("PageFaultCount", wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
    ]


@dataclass(frozen=True)
class MemorySnapshot:
    total_ram_gb: float
    available_ram_gb: float
    process_rss_mb: float
    process_peak_rss_mb: float


def get_memory_snapshot() -> MemorySnapshot:
    """Read real system RAM and current process RSS / Peak Working Set."""
    total_gb = 0.0
    avail_gb = 0.0
    rss_mb = 0.0
    peak_mb = 0.0

    if os.name == "nt":
        try:
            ms = _MEMORYSTATUSEX()
            ms.dwLength = ctypes.sizeof(ms)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
                total_gb = round(ms.ullTotalPhys / (1024 ** 3), 2)
                avail_gb = round(ms.ullAvailPhys / (1024 ** 3), 2)
        except Exception:
            pass

        try:
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(_PROCESS_MEMORY_COUNTERS),
                wintypes.DWORD,
            ]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            handle = kernel32.GetCurrentProcess()
            pmc = _PROCESS_MEMORY_COUNTERS()
            pmc.cb = ctypes.sizeof(pmc)
            if psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                rss_mb = round(pmc.WorkingSetSize / (1024 ** 2), 1)
                peak_mb = round(pmc.PeakWorkingSetSize / (1024 ** 2), 1)
        except Exception:
            pass

    return MemorySnapshot(
        total_ram_gb=total_gb,
        available_ram_gb=avail_gb,
        process_rss_mb=rss_mb,
        process_peak_rss_mb=peak_mb,
    )


# ---------------------------------------------------------------------------
# Hardware Detection & Verified Encoder Probing
# ---------------------------------------------------------------------------

def _run_ps_json(command: str, timeout: float = 8.0) -> Optional[object]:
    if os.name != "nt":
        return None
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", command],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return None
        return json.loads(proc.stdout)
    except Exception:
        return None


@dataclass(frozen=True)
class VerifiedEncoder:
    name: str
    is_hardware: bool
    probe_seconds: float


@dataclass(frozen=True)
class HardwareProfile:
    cpu_model: str
    physical_cores: int
    logical_processors: int
    total_ram_gb: float
    available_ram_gb: float
    gpus: list[str]
    cuda_available: bool
    cuda_device_count: int
    verified_encoders: list[VerifiedEncoder]
    recommended_encoder: str
    recommended_mode: ProcessingMode
    recommended_cpu_threads: int
    max_concurrent_jobs: int
    ffmpeg_available: bool


def _probe_single_encoder(ffmpeg_path: str, name: str, flags: list[str]) -> Optional[VerifiedEncoder]:
    """Actually encode a tiny 1-second 1080x1920 clip to verify the encoder truly works."""
    import time

    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / f"probe_{name}.mp4"
        cmd = [
            ffmpeg_path,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=1080x1920:rate=30:duration=1",
            *flags,
            "-r",
            "30",
            "-t",
            "1",
            str(out),
        ]
        t0 = time.perf_counter()
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
        except Exception:
            return None
        dt = round(time.perf_counter() - t0, 2)
        if proc.returncode == 0 and out.is_file() and out.stat().st_size > 0:
            is_hw = name in {"h264_nvenc", "h264_qsv", "h264_amf", "h264_mf"}
            return VerifiedEncoder(name=name, is_hardware=is_hw, probe_seconds=dt)
    return None


@lru_cache(maxsize=1)
def detect_hardware_profile() -> HardwareProfile:
    """Detect real CPU, RAM, GPU, CUDA, and actually working FFmpeg H.264 encoders."""
    cpu_model = platform.processor() or "Unknown CPU"
    logical = os.cpu_count() or 2
    physical = max(1, logical // 2)
    gpus: list[str] = []

    if os.name == "nt":
        cpu_info = _run_ps_json(
            "Get-CimInstance Win32_Processor | Select-Object -First 1 Name, NumberOfCores, NumberOfLogicalProcessors | ConvertTo-Json -Compress"
        )
        if isinstance(cpu_info, dict):
            cpu_model = str(cpu_info.get("Name") or cpu_model).strip()
            physical = int(cpu_info.get("NumberOfCores") or physical)
            logical = int(cpu_info.get("NumberOfLogicalProcessors") or logical)

        gpu_info = _run_ps_json(
            "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress"
        )
        if isinstance(gpu_info, str) and gpu_info.strip():
            gpus = [gpu_info.strip()]
        elif isinstance(gpu_info, list):
            gpus = [str(g).strip() for g in gpu_info if str(g).strip()]

    mem = get_memory_snapshot()

    cuda_count = 0
    try:
        import ctranslate2

        cuda_count = int(ctranslate2.get_cuda_device_count() or 0)
    except Exception:
        cuda_count = 0

    ffmpeg_path = get_settings().ffmpeg_path
    ffmpeg_ok = shutil.which(ffmpeg_path) is not None
    verified: list[VerifiedEncoder] = []

    if ffmpeg_ok:
        candidates = [
            ("h264_nvenc", ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23", "-pix_fmt", "yuv420p"]),
            ("h264_qsv", ["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "23", "-pix_fmt", "nv12"]),
            ("h264_amf", ["-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "23", "-qp_p", "23"]),
            ("libx264", ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"]),
        ]
        for enc_name, flags in candidates:
            res = _probe_single_encoder(ffmpeg_path, enc_name, flags)
            if res is not None:
                verified.append(res)

    # Prefer fastest verified hardware encoder (NVENC > QSV > AMF), else CPU libx264
    hw_names = {e.name for e in verified if e.is_hardware}
    if "h264_nvenc" in hw_names:
        rec_enc = "h264_nvenc"
    elif "h264_qsv" in hw_names:
        rec_enc = "h264_qsv"
    elif "h264_amf" in hw_names:
        rec_enc = "h264_amf"
    else:
        rec_enc = "libx264"

    # Recommend Fast Mode and 1 concurrent job for <= 8.5 GB RAM or <= 4 logical CPUs
    low_resource = (mem.total_ram_gb > 0 and mem.total_ram_gb <= 9.0) or logical <= 4
    rec_mode: ProcessingMode = "fast" if low_resource else "balanced"
    rec_threads = max(1, min(4, logical))

    return HardwareProfile(
        cpu_model=cpu_model,
        physical_cores=physical,
        logical_processors=logical,
        total_ram_gb=mem.total_ram_gb,
        available_ram_gb=mem.available_ram_gb,
        gpus=gpus,
        cuda_available=cuda_count > 0,
        cuda_device_count=cuda_count,
        verified_encoders=verified,
        recommended_encoder=rec_enc,
        recommended_mode=rec_mode,
        recommended_cpu_threads=rec_threads,
        max_concurrent_jobs=1,
        ffmpeg_available=ffmpeg_ok,
    )


@dataclass(frozen=True)
class ModeExecutionConfig:
    mode: ProcessingMode
    whisper_model: str
    whisper_compute_type: str
    cpu_threads: int
    beam_size: int
    best_of: int
    condition_on_previous_text: bool
    vad_filter: bool
    encoder_name: str
    encoder_args: list[str]
    cpu_fallback_args: list[str]


def get_mode_execution_config(
    mode: ProcessingMode,
    profile: Optional[HardwareProfile] = None,
) -> ModeExecutionConfig:
    """Resolve safe, verified Whisper + FFmpeg flags for Fast / Balanced / High Quality."""
    hw = profile or detect_hardware_profile()
    settings = get_settings()
    threads = hw.recommended_cpu_threads
    enc = hw.recommended_encoder

    # Whisper defaults — base int8 on CPU keeps RAM usage low and Hindi/English accurate.
    if mode == "high_quality":
        beam, best_of, cond_prev = 5, 5, True
        cpu_preset, cpu_crf = "fast", "20"
        qsv_preset, qsv_q = "slow", "19"
        nvenc_preset, nvenc_cq = "p5", "20"
        amf_qual, amf_qp = "quality", "20"
    elif mode == "balanced":
        beam, best_of, cond_prev = 3, 3, False
        cpu_preset, cpu_crf = "veryfast", "21"
        qsv_preset, qsv_q = "medium", "21"
        nvenc_preset, nvenc_cq = "p4", "21"
        amf_qual, amf_qp = "balanced", "21"
    else:  # fast (default for Core i5 + 8 GB RAM)
        beam, best_of, cond_prev = 1, 1, False
        cpu_preset, cpu_crf = "veryfast", "23"
        qsv_preset, qsv_q = "veryfast", "23"
        nvenc_preset, nvenc_cq = "p2", "23"
        amf_qual, amf_qp = "speed", "23"

    cpu_fallback_args = [
        "-c:v",
        "libx264",
        "-preset",
        cpu_preset,
        "-crf",
        cpu_crf,
        "-pix_fmt",
        "yuv420p",
        "-threads",
        str(threads),
    ]

    if enc == "h264_qsv":
        encoder_args = [
            "-c:v",
            "h264_qsv",
            "-preset",
            qsv_preset,
            "-global_quality",
            qsv_q,
            "-pix_fmt",
            "nv12",
        ]
    elif enc == "h264_nvenc":
        encoder_args = [
            "-c:v",
            "h264_nvenc",
            "-preset",
            nvenc_preset,
            "-cq",
            nvenc_cq,
            "-pix_fmt",
            "yuv420p",
        ]
    elif enc == "h264_amf":
        encoder_args = [
            "-c:v",
            "h264_amf",
            "-quality",
            amf_qual,
            "-rc",
            "cqp",
            "-qp_i",
            amf_qp,
            "-qp_p",
            amf_qp,
            "-pix_fmt",
            "yuv420p",
        ]
    else:
        enc = "libx264"
        encoder_args = list(cpu_fallback_args)

    return ModeExecutionConfig(
        mode=mode,
        whisper_model=settings.whisper_model or "base",
        whisper_compute_type=settings.whisper_compute_type or "int8",
        cpu_threads=threads,
        beam_size=beam,
        best_of=best_of,
        condition_on_previous_text=cond_prev,
        vad_filter=True,
        encoder_name=enc,
        encoder_args=encoder_args,
        cpu_fallback_args=cpu_fallback_args,
    )
