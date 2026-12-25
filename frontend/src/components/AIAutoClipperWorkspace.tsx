import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileVideo,
  FolderOpen,
  Globe,
  History,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music,
  PlayCircle,
  Scissors,
  Search,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
  Youtube,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { ApiError, api } from "../lib/api";
import { extractYouTubeIdClient, formatBytes } from "../lib/youtube";
import type {
  AllowedClipDuration,
  AllowedLanguage,
  ClipJobResponse,
  CompositionMode,
  JobStatus,
  MediaImportResponse,
  MediaLibraryRecord,
  NavPage,
  ProcessingMode,
  UrlHistoryItem,
} from "../types/api";
import { AudioWaveform } from "./AudioWaveform";
import { CopyButton } from "./CopyButton";
import { EmptyState } from "./EmptyState";
import { STUDIO_EASE, STUDIO_SPRING } from "./motion";
import { StatusBadge } from "./StatusBadge";

interface AIAutoClipperWorkspaceProps {
  youtubeApiConfigured: boolean;
  onLibraryChanged?: () => void;
  onNavigate?: (page: NavPage) => void;
  onSwitchToRemix?: () => void;
}

interface Notice {
  tone: "success" | "error" | "warning";
  title: string;
  message: string;
}

const CLIP_PRESETS = [2, 5, 10];
const DURATION_OPTIONS: AllowedClipDuration[] = [15, 30, 45, 60];
const LANGUAGE_OPTIONS: Array<{ value: AllowedLanguage; label: string }> = [
  { value: "auto", label: "Auto Detect" },
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi" },
];
const ACCEPTED_EXT = ".mp4,.mov,.mkv,.webm,.m4v,.avi";
const ACCEPTED_EXT_LIST = ["mp4", "mov", "mkv", "webm", "m4v", "avi"];

const REAL_STAGES: Array<{ key: JobStatus; label: string }> = [
  { key: "extracting_audio", label: "Audio Extract" },
  { key: "transcribing", label: "Whisper" },
  { key: "analyzing_highlights", label: "Gemini AI" },
  { key: "rendering_clips", label: "FFmpeg 9:16" },
  { key: "completed", label: "Shorts Ready" },
];

const STAGE_ORDER: Record<JobStatus, number> = {
  waiting: -1,
  extracting_audio: 0,
  transcribing: 1,
  analyzing_highlights: 2,
  rendering_clips: 3,
  completed: 4,
  failed: -2,
};

function formatDurationSeconds(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return "—";
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Real XHR multipart upload with byte-level progress callback (never fake progress). */
function uploadMediaWithProgress(
  videoId: string,
  file: File,
  authorizationConfirmed: boolean,
  onProgress: (percent: number) => void,
): Promise<MediaImportResponse> {
  return new Promise((resolve, reject) => {
    const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
    const url = `${base}/api/videos/${encodeURIComponent(videoId)}/import-media`;
    const formData = new FormData();
    formData.append("file", file);
    formData.append("authorization_confirmed", String(authorizationConfirmed));
    formData.append("replace", "false");

    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");

    xhr.upload.addEventListener("progress", (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    });

    xhr.addEventListener("load", () => {
      try {
        const parsed = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(parsed as MediaImportResponse);
          return;
        }
        const detail = parsed?.detail;
        const msg =
          typeof detail === "string"
            ? detail
            : detail?.message ?? `Upload failed (HTTP ${xhr.status}).`;
        reject(new Error(msg));
      } catch {
        reject(new Error(`Upload failed (HTTP ${xhr.status}).`));
      }
    });

    xhr.addEventListener("error", () => reject(new Error("Network error while uploading original video.")));
    xhr.addEventListener("abort", () => reject(new Error("Upload cancelled.")));
    xhr.send(formData);
  });
}

export function AIAutoClipperWorkspace({
  onLibraryChanged,
  onNavigate,
  onSwitchToRemix,
}: AIAutoClipperWorkspaceProps) {
  const [urlInput, setUrlInput] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [activeVideo, setActiveVideo] = useState<MediaLibraryRecord | null>(null);
  const [previewMode, setPreviewMode] = useState<"thumbnail" | "embed">("thumbnail");
  const autoSelectedRef = useRef(false);

  const [urlHistory, setUrlHistory] = useState<UrlHistoryItem[]>([]);
  const [library, setLibrary] = useState<MediaLibraryRecord[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [activeJob, setActiveJob] = useState<ClipJobResponse | null>(null);
  const [latestJob, setLatestJob] = useState<ClipJobResponse | null>(null);

  // Step 03: Authorized media import + drag-and-drop + real XHR upload progress
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileDuration, setSelectedFileDuration] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [authConfirmed, setAuthConfirmed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Step 04: Clip Configuration
  const [numClips, setNumClips] = useState<number>(5);
  const [clipDuration, setClipDuration] = useState<AllowedClipDuration>(30);
  const [language, setLanguage] = useState<AllowedLanguage>("auto");
  const [compositionMode, setCompositionMode] = useState<CompositionMode>("center_crop");
  const [enableSubtitles, setEnableSubtitles] = useState(true);
  const [enableProgressBar, setEnableProgressBar] = useState(true);
  const [enableMusic, setEnableMusic] = useState(false);
  const [processingMode, setProcessingMode] = useState<ProcessingMode>("fast");
  const [musicCount, setMusicCount] = useState(0);
  const [launching, setLaunching] = useState(false);

  const [notice, setNotice] = useState<Notice | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const detectedVideoId = useMemo(() => extractYouTubeIdClient(urlInput), [urlInput]);

  const loadWorkspace = useCallback(async (signal?: AbortSignal) => {
    try {
      const [libRes, histRes, jobsRes, musicRes, procRes] = await Promise.all([
        api.listMediaLibrary(signal),
        api.listUrlHistory(signal),
        api.listClipJobs(signal),
        api.listMusicTracks(signal),
        api.getProcessingSettings(signal).catch(() => null),
      ]);
      setLibrary(libRes.items);
      setUrlHistory(histRes.items);
      setMusicCount(musicRes.length);
      if (procRes) setProcessingMode(procRes.processing_mode);

      if (!autoSelectedRef.current) {
        autoSelectedRef.current = true;
        const firstAuthorized = libRes.items.find((i) => i.has_authorized_media);
        const pick = firstAuthorized ?? libRes.items[0] ?? null;
        if (pick) {
          setActiveVideo(pick);
          setUrlInput(pick.youtube_url);
        }
      }

      const running = jobsRes.items.find((j) =>
        ["waiting", "extracting_audio", "transcribing", "analyzing_highlights", "rendering_clips"].includes(j.status),
      );
      setActiveJob(running ?? null);
      setLatestJob(running ?? jobsRes.items[0] ?? null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    } finally {
      setLoadingLibrary(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadWorkspace(controller.signal);
    return () => controller.abort();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!activeJob) return;
    const timer = window.setInterval(() => void loadWorkspace(), 2500);
    return () => window.clearInterval(timer);
  }, [activeJob, loadWorkspace]);

  // Read selected local video duration client-side without uploading
  useEffect(() => {
    if (!selectedFile) {
      setSelectedFileDuration(null);
      return;
    }
    const objUrl = URL.createObjectURL(selectedFile);
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      setSelectedFileDuration(Number.isFinite(probe.duration) ? probe.duration : null);
      URL.revokeObjectURL(objUrl);
    };
    probe.onerror = () => {
      setSelectedFileDuration(null);
      URL.revokeObjectURL(objUrl);
    };
    probe.src = objUrl;
  }, [selectedFile]);

  const handlePickedFile = (file: File | null) => {
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!ACCEPTED_EXT_LIST.includes(ext)) {
      setNotice({
        tone: "error",
        title: "Unsupported File Format",
        message: `Select a valid video file: ${ACCEPTED_EXT_LIST.map((e) => e.toUpperCase()).join(", ")}.`,
      });
      return;
    }
    setNotice(null);
    setUploadPercent(0);
    setSelectedFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    handlePickedFile(dropped);
  };

  const lookupUrl = async (rawUrl: string) => {
    setNotice(null);
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setNotice({
        tone: "error",
        title: "Enter a YouTube URL",
        message: "Paste a public YouTube watch, youtu.be, Shorts, embed, or live link.",
      });
      return;
    }
    if (!extractYouTubeIdClient(trimmed)) {
      setNotice({
        tone: "error",
        title: "Invalid YouTube URL",
        message: "Use a valid youtube.com or youtu.be URL with an 11-character video ID.",
      });
      return;
    }

    setLookingUp(true);
    try {
      const res = await api.lookupYouTubeVideo(trimmed);
      setActiveVideo(res.video);
      setPreviewMode("thumbnail");
      setSelectedFile(null);
      setAuthConfirmed(false);
      setUploadPercent(0);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice({
        tone: res.video.has_authorized_media ? "success" : "warning",
        title: res.video.has_authorized_media ? "Ready to Process" : "Source Media Required",
        message: res.video.has_authorized_media
          ? `Matched authorized original file (${res.video.original_filename}). Configure your Shorts and click Generate.`
          : "Metadata retrieved via YouTube Data API v3. Import your authorized original recording in Step 03 or switch to YouTube Remix.",
      });
      await loadWorkspace();
      onLibraryChanged?.();
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Metadata Lookup Failed",
        message: err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Lookup failed.",
      });
    } finally {
      setLookingUp(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void lookupUrl(urlInput);
  };

  const handleHistoryClick = (item: UrlHistoryItem) => {
    setUrlInput(item.youtube_url);
    const existing = library.find((v) => v.youtube_video_id === item.youtube_video_id);
    if (existing) {
      setActiveVideo(existing);
      setPreviewMode("thumbnail");
      setNotice(null);
    } else {
      void lookupUrl(item.youtube_url);
    }
  };

  const handleImport = async () => {
    if (!activeVideo || !selectedFile || !authConfirmed) return;
    setImporting(true);
    setUploadPercent(0);
    setNotice(null);
    try {
      const res = await uploadMediaWithProgress(
        activeVideo.youtube_video_id,
        selectedFile,
        authConfirmed,
        setUploadPercent,
      );
      setActiveVideo(res.video);
      setSelectedFile(null);
      setAuthConfirmed(false);
      setUploadPercent(100);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice({
        tone: "success",
        title: "Original Source Imported",
        message: "Video ID matched and verified. Configure your clips in Step 04 and generate AI Shorts.",
      });
      await loadWorkspace();
      onLibraryChanged?.();
    } catch (err) {
      setUploadPercent(0);
      setNotice({
        tone: "error",
        title: "Import Failed",
        message: err instanceof Error ? err.message : "Upload failed.",
      });
    } finally {
      setImporting(false);
    }
  };

  const handleGenerate = async () => {
    if (!activeVideo?.has_authorized_media) return;
    const clampedCount = Math.max(1, Math.min(25, Math.round(numClips || 5)));
    setLaunching(true);
    setNotice(null);
    try {
      const job = await api.createClipJob({
        youtube_video_id: activeVideo.youtube_video_id,
        num_clips: clampedCount,
        clip_duration: clipDuration,
        language,
        enable_subtitles: enableSubtitles,
        enable_progress_bar: enableProgressBar,
        enable_background_music: enableMusic,
        composition_mode: compositionMode,
        processing_mode: processingMode,
      });
      setActiveJob(job);
      setLatestJob(job);
      onLibraryChanged?.();
      setNotice({
        tone: "success",
        title: `AI Shorts Job #${job.id} Started`,
        message: `Processing ${clampedCount} vertical Shorts with Whisper, Gemini AI, and FFmpeg.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Generation Failed",
        message: err instanceof Error ? err.message : "Could not launch job.",
      });
    } finally {
      setLaunching(false);
    }
  };

  const handleDeleteLibraryItem = async (videoId: string) => {
    setDeletingId(videoId);
    try {
      await api.deleteMediaLibraryItem(videoId);
      if (activeVideo?.youtube_video_id === videoId) setActiveVideo(null);
      await loadWorkspace();
      onLibraryChanged?.();
    } finally {
      setDeletingId(null);
    }
  };

  const embedUrl = activeVideo
    ? activeVideo.embed_url ?? `https://www.youtube-nocookie.com/embed/${activeVideo.youtube_video_id}?rel=0`
    : "";
  const displayJob =
    latestJob && activeVideo && latestJob.youtube_video_id === activeVideo.youtube_video_id
      ? latestJob
      : activeJob;
  const stageIdx = displayJob ? STAGE_ORDER[displayJob.status] : -99;
  const selectedFileExt = selectedFile?.name.split(".").pop()?.toUpperCase() ?? null;

  return (
    <div className="space-y-6">
      {/* Notification Toast/Banner */}
      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: STUDIO_EASE }}
            className={`flex items-start gap-3 rounded-2xl border p-4 text-[13px] ${
              notice.tone === "success"
                ? "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-100"
                : notice.tone === "warning"
                  ? "border-[#F2C46D]/25 bg-[#F2C46D]/[0.07] text-[#FAD996]"
                  : "border-rose-400/25 bg-rose-400/[0.08] text-rose-100"
            }`}
          >
            {notice.tone === "success" ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            ) : notice.tone === "warning" ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#F2C46D]" />
            ) : (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            )}
            <div className="min-w-0">
              <p className="font-semibold">{notice.title}</p>
              <p className="mt-0.5 text-[12px] opacity-85">{notice.message}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ============================================================
          BALANCED TWO-COLUMN WORKSPACE (12-column desktop, stacked mobile)
      ============================================================ */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN (Steps 01, 02 + Live Processing Telemetry) */}
        <div className="min-w-0 space-y-6 lg:col-span-7">
          {/* STEP 01 — YOUTUBE VIDEO */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: STUDIO_EASE }}
            className="studio-card overflow-hidden p-5 sm:p-6"
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#8657FF] via-[#397BFF] to-[#21D5EA]" />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <StepBadge step="01" title="YouTube Video" subtitle="Paste a supported YouTube URL to fetch official metadata." />
              {urlInput.trim() && (
                <StatusBadge tone={detectedVideoId ? "emerald" : "rose"} dot>
                  {detectedVideoId ? `ID: ${detectedVideoId}` : "Invalid URL"}
                </StatusBadge>
              )}
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
              <div className="group relative min-w-0 flex-1">
                <Link2 className="pointer-events-none absolute left-4 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-studio-dim transition-colors duration-200 group-focus-within:text-brand-cyan" />
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=...  or  youtu.be/..."
                  aria-label="YouTube video URL"
                  className="w-full rounded-xl border border-white/[0.12] bg-[#070A16]/90 py-3.5 pl-11 pr-4 text-[14px] text-studio-white placeholder-studio-dim outline-none transition-all duration-200 focus:border-brand-cyan/65 focus:ring-2 focus:ring-brand-purple/25"
                />
              </div>

              <motion.button
                type="submit"
                disabled={lookingUp}
                whileTap={{ scale: 0.98 }}
                transition={{ duration: 0.15 }}
                className="studio-btn-primary h-[50px] shrink-0 px-6 text-[13.5px]"
              >
                {lookingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                {lookingUp ? "Fetching…" : "Fetch Metadata"}
              </motion.button>
            </form>

            {urlHistory.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-studio-dim">
                  <History className="h-3.5 w-3.5" />
                  Recent:
                </span>
                {urlHistory.slice(0, 4).map((h) => (
                  <button
                    key={h.youtube_video_id}
                    type="button"
                    onClick={() => handleHistoryClick(h)}
                    className="inline-flex max-w-[230px] items-center gap-1.5 rounded-full border border-white/[0.08] bg-studio-sidebar px-2.5 py-1 text-[11px] text-studio-silver transition hover:border-brand-cyan/40 hover:text-studio-white"
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${h.has_authorized_media ? "bg-emerald-400" : "bg-[#F2C46D]"}`} />
                    <span className="truncate">{h.title}</span>
                  </button>
                ))}
              </div>
            )}
          </motion.section>

          {/* STEP 02 — VIDEO PREVIEW */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.05, ease: STUDIO_EASE }}
            className="studio-card overflow-hidden"
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] bg-gradient-to-r from-[#E64EB5] via-[#8657FF] to-[#397BFF]" />
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.065] px-5 py-4 sm:px-6">
              <StepBadge step="02" title="Video Preview" subtitle="Verified title, channel, duration, and thumbnail." />

              {activeVideo && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-studio-sidebar p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("thumbnail")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                      previewMode === "thumbnail" ? "bg-studio-elevated text-studio-white" : "text-studio-muted hover:text-studio-white"
                    }`}
                  >
                    <ImageIcon className="h-3 w-3" /> Thumbnail
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("embed")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                      previewMode === "embed" ? "bg-studio-elevated text-studio-white" : "text-studio-muted hover:text-studio-white"
                    }`}
                  >
                    <PlayCircle className="h-3 w-3 text-brand-cyan" /> Embed
                  </button>
                </div>
              )}
            </div>

            {lookingUp ? (
              <div className="space-y-4 p-5 sm:p-6">
                <div className="progress-shimmer aspect-video w-full overflow-hidden rounded-xl bg-studio-elevated/60" />
                <div className="h-5 w-3/4 animate-pulse rounded bg-white/[0.08]" />
                <div className="h-4 w-1/3 animate-pulse rounded bg-white/[0.05]" />
              </div>
            ) : activeVideo ? (
              <div className="space-y-5 p-5 sm:p-6">
                <div className="group relative aspect-video w-full overflow-hidden rounded-xl border border-white/[0.09] bg-black shadow-[0_18px_45px_-20px_rgba(0,0,0,0.9)]">
                  {previewMode === "embed" ? (
                    <iframe
                      src={embedUrl}
                      title={activeVideo.title}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      className="h-full w-full border-0"
                    />
                  ) : activeVideo.thumbnail_url ? (
                    <img
                      src={activeVideo.thumbnail_url}
                      alt={activeVideo.title}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-studio-dim">
                      <Youtube className="h-12 w-12" />
                    </div>
                  )}

                  {previewMode === "thumbnail" && (
                    <span className="absolute bottom-3 right-3 rounded-lg border border-white/[0.12] bg-black/80 px-2.5 py-1 font-mono text-[12px] font-semibold text-white backdrop-blur-sm">
                      {activeVideo.duration_formatted}
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-2">
                    <h3 className="text-[19px] font-bold leading-snug tracking-[-0.02em] text-studio-white">
                      {activeVideo.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-studio-muted">
                      <span className="inline-flex items-center gap-1.5 font-medium text-studio-silver">
                        <UserCheck className="h-4 w-4 text-brand-cyan" />
                        {activeVideo.channel_name || "YouTube Channel"}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-studio-silver">
                        <Clock className="h-4 w-4 text-brand-purple" />
                        {activeVideo.duration_formatted}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="rounded-lg border border-white/[0.08] bg-studio-sidebar px-2.5 py-1 font-mono text-[11px] text-studio-silver">
                        ID: {activeVideo.youtube_video_id}
                      </span>
                      <CopyButton text={activeVideo.youtube_video_id} label="Copy ID" />
                    </div>
                  </div>

                  <a
                    href={activeVideo.youtube_url}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-btn-secondary shrink-0 py-2 text-[12px]"
                  >
                    Open YouTube
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            ) : (
              <div className="flex aspect-video flex-col items-center justify-center bg-studio-sidebar/50 p-8 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.09] bg-studio-card text-studio-dim">
                  <Youtube className="h-7 w-7" />
                </div>
                <p className="mt-4 text-[14.5px] font-semibold text-studio-white">Ready for your YouTube URL</p>
                <p className="mt-1 max-w-sm text-[12.5px] text-studio-muted">
                  Paste any public link in Step 01 and click Fetch Metadata to preview thumbnail, duration, and channel details.
                </p>
              </div>
            )}
          </motion.section>

          {/* Real Processing Pipeline Status (only displays actual backend job data) */}
          {displayJob && (
            <motion.section
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="studio-card space-y-4 p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone={displayJob.status === "completed" ? "emerald" : displayJob.status === "failed" ? "rose" : "cyan"}
                      dot
                      pulse={Boolean(activeJob)}
                    >
                      {displayJob.status.replace(/_/g, " ")}
                    </StatusBadge>
                    <span className="text-[13.5px] font-semibold text-studio-white">
                      Job #{displayJob.id} · {displayJob.num_clips} Shorts
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] text-studio-muted">
                    {displayJob.error_message || displayJob.stage_message}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  {activeJob && <AudioWaveform bars={10} height={20} active />}
                  <span className="font-mono text-[14px] font-bold text-studio-white">
                    {displayJob.progress_percent}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {REAL_STAGES.map((stage, idx) => {
                  const done = displayJob.status === "completed" || stageIdx > idx;
                  const active = stageIdx === idx && displayJob.status !== "completed" && displayJob.status !== "failed";
                  return (
                    <div
                      key={stage.key}
                      className={`rounded-xl border px-2.5 py-2 text-center text-[11px] font-medium transition ${
                        done
                          ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-300"
                          : active
                            ? "border-brand-cyan/50 bg-brand-cyan/15 text-studio-white"
                            : "border-white/[0.07] bg-studio-sidebar text-studio-dim"
                      }`}
                    >
                      <span className="block font-mono text-[9.5px] opacity-75">0{idx + 1}</span>
                      <span className="mt-0.5 block truncate">{stage.label}</span>
                    </div>
                  );
                })}
              </div>

              <div className="relative h-2 overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    displayJob.status === "failed"
                      ? "bg-rose-400"
                      : displayJob.status === "completed"
                        ? "bg-emerald-400"
                        : "progress-shimmer bg-gradient-to-r from-brand-purple via-brand-blue to-brand-cyan"
                  }`}
                  style={{ width: `${Math.max(displayJob.status === "waiting" ? 4 : 0, displayJob.progress_percent)}%` }}
                />
              </div>

              {displayJob.status === "completed" && (
                <div className="flex justify-end">
                  <button type="button" onClick={() => onNavigate?.("shorts-studio")} className="studio-btn-secondary py-1.5 text-[12px]">
                    Open Shorts Studio <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </motion.section>
          )}
        </div>

        {/* RIGHT COLUMN (Steps 03 & 04 + Generate AI Shorts CTA) */}
        <div className="min-w-0 space-y-6 lg:col-span-5">
          {/* STEP 03 — AUTHORIZED SOURCE MEDIA */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.08, ease: STUDIO_EASE }}
            className="studio-card overflow-hidden space-y-4 p-5 sm:p-6"
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#397BFF] to-[#21D5EA]" />
            <div className="flex flex-wrap items-start justify-between gap-2">
              <StepBadge step="03" title="Authorized Source Media" subtitle="Original local file matched by YouTube ID." />
              <StatusBadge tone={activeVideo?.has_authorized_media ? "emerald" : "amber"} dot>
                {activeVideo?.has_authorized_media ? "Ready" : "Source Required"}
              </StatusBadge>
            </div>

            {!activeVideo ? (
              <div className="rounded-xl border border-white/[0.07] bg-studio-sidebar/75 p-4 text-[12.5px] text-studio-muted">
                Fetch a YouTube URL first so we can check your Authorized Media Library for a matching video ID.
              </div>
            ) : activeVideo.has_authorized_media ? (
              <div className="space-y-3 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold text-emerald-100">Ready to Process</p>
                    <p className="mt-0.5 truncate font-mono text-[11.5px] text-emerald-300/90">
                      {activeVideo.original_filename}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 border-t border-emerald-400/15 pt-3 text-[11px]">
                  <div>
                    <p className="text-studio-dim">Format</p>
                    <p className="font-mono font-semibold text-studio-white">{activeVideo.file_format?.toUpperCase() ?? "MP4"}</p>
                  </div>
                  <div>
                    <p className="text-studio-dim">Size</p>
                    <p className="font-mono font-semibold text-studio-white">{formatBytes(activeVideo.file_size_bytes)}</p>
                  </div>
                  <div>
                    <p className="text-studio-dim">Duration</p>
                    <p className="font-mono font-semibold text-studio-white">{activeVideo.duration_formatted}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-[12px] leading-relaxed text-studio-muted">
                  YouTube Data API provides metadata only — import your authorized original file to generate Shorts.
                </p>

                {/* Drag & Drop Upload Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-7 text-center transition-all duration-200 ${
                    isDragging
                      ? "border-brand-cyan bg-brand-cyan/[0.1] shadow-[0_0_28px_-10px_rgba(37,217,237,0.5)]"
                      : "border-white/[0.18] bg-studio-sidebar/75 hover:border-brand-cyan/55 hover:bg-studio-elevated/55"
                  }`}
                >
                  <FileVideo className={`h-7 w-7 transition ${isDragging ? "scale-110 text-brand-cyan" : "text-brand-cyan/85"}`} />
                  <p className="mt-2.5 max-w-full truncate text-[13px] font-semibold text-studio-white">
                    {selectedFile ? selectedFile.name : "Drag & drop or click to import video"}
                  </p>
                  <p className="mt-1 text-[11px] text-studio-dim">
                    {selectedFile
                      ? `${selectedFileExt ?? "VIDEO"} · ${formatBytes(selectedFile.size)} · ${formatDurationSeconds(selectedFileDuration)}`
                      : "MP4, MOV, MKV, WEBM, M4V, AVI"}
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_EXT}
                  onChange={(e) => handlePickedFile(e.target.files?.[0] ?? null)}
                  className="hidden"
                />

                {/* Real Upload Progress Bar */}
                {importing && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="text-studio-silver">Uploading original source…</span>
                      <span className="font-mono font-bold text-[#98F1FB]">{uploadPercent}%</span>
                    </div>
                    <div className="relative h-2 overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className="progress-shimmer h-full rounded-full bg-gradient-to-r from-brand-purple via-brand-blue to-brand-cyan transition-all duration-150"
                        style={{ width: `${Math.max(4, uploadPercent)}%` }}
                      />
                    </div>
                  </div>
                )}

                <label className="flex cursor-pointer items-start gap-2.5 text-[12px] text-studio-silver">
                  <input
                    type="checkbox"
                    checked={authConfirmed}
                    onChange={(e) => setAuthConfirmed(e.target.checked)}
                    className="mt-0.5 rounded accent-[#8957FF]"
                  />
                  <span>I own or am authorized to process this original recording.</span>
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleImport()}
                    disabled={importing || !selectedFile || !authConfirmed}
                    className="studio-btn-secondary flex-1 py-2.5 text-[12.5px]"
                  >
                    {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {importing ? `Uploading ${uploadPercent}%` : "Import Original Video"}
                  </button>
                  {onSwitchToRemix && (
                    <button
                      type="button"
                      onClick={onSwitchToRemix}
                      className="studio-btn-secondary py-2.5 text-[12.5px]"
                      title="Use official YouTube Remix instead"
                    >
                      <Scissors className="h-3.5 w-3.5 text-brand-cyan" />
                      Remix
                    </button>
                  )}
                </div>
              </div>
            )}
          </motion.section>

          {/* STEP 04 — CLIP CONFIGURATION + GENERATE CTA */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.12, ease: STUDIO_EASE }}
            className="studio-card gradient-border-card overflow-hidden space-y-5 p-5 sm:p-6"
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#8657FF] via-[#E64EB5] to-[#21D5EA]" />
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.065] pb-4">
              <StepBadge step="04" title="Clip Configuration" subtitle="Tune AI highlight count, duration, and styling." />
              <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-studio-sidebar px-2 py-0.5 font-mono text-[10.5px] text-studio-silver">
                <Smartphone className="h-3 w-3 text-brand-cyan" /> 9:16
              </span>
            </div>

            {/* Number of clips */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-semibold text-studio-white">Number of Clips</label>
                <span className="text-[11px] text-studio-dim">Choose 2, 5, 10 or custom</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {CLIP_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setNumClips(n)}
                    className={`rounded-xl border py-2.5 text-[13.5px] font-bold transition-all duration-150 ${
                      numClips === n
                        ? "border-brand-purple/75 bg-brand-purple/25 text-white shadow-[0_8px_20px_-10px_rgba(137,87,255,0.7)]"
                        : "border-white/[0.08] bg-studio-sidebar text-studio-muted hover:border-white/[0.16] hover:text-studio-white"
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={numClips}
                  onChange={(e) => setNumClips(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                  aria-label="Custom number of clips"
                  className="studio-input py-2.5 text-center font-mono text-[13px] font-semibold"
                />
              </div>
            </div>

            {/* Duration */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-semibold text-studio-white">Target Clip Duration</label>
                <span className="text-[11px] text-studio-dim">Seconds per Short</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {DURATION_OPTIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setClipDuration(d)}
                    className={`rounded-xl border py-2 text-[12.5px] font-semibold transition-all duration-150 ${
                      clipDuration === d
                        ? "border-brand-cyan/65 bg-brand-cyan/20 text-white"
                        : "border-white/[0.08] bg-studio-sidebar text-studio-muted hover:border-white/[0.16] hover:text-studio-white"
                    }`}
                  >
                    {d}s
                  </button>
                ))}
              </div>
            </div>

            {/* Language & Smart Crop */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-studio-white">
                  <Globe className="h-3.5 w-3.5 text-brand-cyan" /> Language
                </label>
                <select value={language} onChange={(e) => setLanguage(e.target.value as AllowedLanguage)} className="studio-input py-2.5 text-[12.5px]">
                  {LANGUAGE_OPTIONS.map((l) => (
                    <option key={l.value} value={l.value}>{l.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-studio-white">Smart Crop (9:16)</label>
                <select value={compositionMode} onChange={(e) => setCompositionMode(e.target.value as CompositionMode)} className="studio-input py-2.5 text-[12.5px]">
                  <option value="center_crop">Center Crop (Fill 9:16)</option>
                  <option value="blur_fit">Blur Fit (Keep Full Frame)</option>
                </select>
              </div>
            </div>

            {/* Processing Mode (Hardware-Adaptive) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-semibold text-studio-white">Processing Mode</label>
                <span className="text-[11px] text-studio-dim">Optimized for Core i5 / 8 GB RAM</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "fast", label: "Fast", hint: "Default · Low RAM" },
                    { id: "balanced", label: "Balanced", hint: "Higher quality" },
                    { id: "high_quality", label: "High Quality", hint: "Slower encode" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setProcessingMode(opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-center transition-all duration-150 ${
                      processingMode === opt.id
                        ? "border-brand-cyan/70 bg-brand-cyan/18 text-white"
                        : "border-white/[0.08] bg-studio-sidebar text-studio-muted hover:border-white/[0.16] hover:text-studio-white"
                    }`}
                  >
                    <p className="text-[12px] font-semibold">{opt.label}</p>
                    <p className="text-[9.5px] text-studio-dim">{opt.hint}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Toggle Switches with Clear Descriptions */}
            <div className="space-y-2.5 border-t border-white/[0.065] pt-4">
              <SettingToggle
                checked={enableSubtitles}
                onChange={setEnableSubtitles}
                icon={Subtitles}
                title="Animated Subtitles"
                description="Word-highlighted ASS captions synced with Whisper."
              />
              <SettingToggle
                checked={enableProgressBar}
                onChange={setEnableProgressBar}
                icon={Clock}
                title="Progress Bar"
                description="Subtle top retention bar animated across each Short."
              />
              <SettingToggle
                checked={enableMusic}
                onChange={setEnableMusic}
                icon={Music}
                title="Background Music"
                description={musicCount > 0 ? `Mix licensed track (${musicCount} available).` : "No licensed tracks added yet."}
              />
            </div>

            {/* Large Premium Generate AI Shorts Button */}
            <div className="space-y-2 pt-2">
              <motion.button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={launching || !activeVideo?.has_authorized_media}
                whileHover={activeVideo?.has_authorized_media ? { scale: 1.015 } : undefined}
                whileTap={activeVideo?.has_authorized_media ? { scale: 0.985 } : undefined}
                transition={STUDIO_SPRING}
                className="studio-btn-primary h-[54px] w-full rounded-2xl text-[15px] font-bold shadow-[0_16px_42px_-12px_rgba(137,87,255,0.72)] disabled:opacity-45"
              >
                {launching ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
                {launching ? "Starting AI Pipeline…" : `Generate ${numClips} AI Shorts`}
                <ArrowRight className="h-4.5 w-4.5" />
              </motion.button>
              {!activeVideo?.has_authorized_media && (
                <p className="text-center text-[11px] text-studio-dim">
                  Import an authorized original video in Step 03 to enable AI generation.
                </p>
              )}
            </div>
          </motion.section>
        </div>
      </div>

      {/* ============================================================
          FULL-WIDTH AUTHORIZED MEDIA LIBRARY GRID
      ============================================================ */}
      <section className="space-y-4 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-brand-cyan" />
            <h3 className="text-[16px] font-bold tracking-[-0.02em] text-studio-white">
              Authorized Media Library
            </h3>
            <StatusBadge tone="neutral">{library.length}</StatusBadge>
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.("shorts-studio")}
            className="studio-btn-secondary py-1.5 text-[12px]"
          >
            View Shorts Studio <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {loadingLibrary ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="studio-card overflow-hidden">
                <div className="progress-shimmer aspect-video bg-studio-elevated/50" />
                <div className="space-y-2 p-4">
                  <div className="h-4 w-3/4 animate-pulse rounded bg-white/[0.08]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-white/[0.05]" />
                </div>
              </div>
            ))}
          </div>
        ) : library.length === 0 ? (
          <div className="studio-card">
            <EmptyState
              icon={Wand2}
              title="No videos in your library yet"
              description="Fetch a YouTube URL in Step 01 and import your authorized original file to start creating Shorts."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {library.map((item) => {
              const isSelected = activeVideo?.youtube_video_id === item.youtube_video_id;
              return (
                <article
                  key={item.youtube_video_id}
                  className={`studio-card group overflow-hidden transition-all duration-200 hover:-translate-y-0.5 ${
                    isSelected ? "border-brand-cyan/50 ring-1 ring-brand-cyan/25" : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveVideo(item);
                      setUrlInput(item.youtube_url);
                      setPreviewMode("thumbnail");
                      setNotice(null);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="block w-full text-left"
                  >
                    <div className="relative aspect-video overflow-hidden bg-black">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-studio-dim">
                          <Youtube className="h-8 w-8" />
                        </div>
                      )}
                      <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                        {item.duration_formatted}
                      </span>
                    </div>
                    <div className="space-y-1.5 p-4">
                      <p className="line-clamp-1 text-[13.5px] font-semibold text-studio-white">{item.title}</p>
                      <p className="truncate text-[11.5px] text-studio-muted">
                        {item.channel_name || "YouTube"} · <span className="font-mono text-studio-silver">{item.youtube_video_id}</span>
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center justify-between border-t border-white/[0.06] px-4 py-2.5">
                    <StatusBadge tone={item.has_authorized_media ? "emerald" : "amber"} dot>
                      {item.has_authorized_media ? "Ready" : "Source Required"}
                    </StatusBadge>
                    <button
                      type="button"
                      onClick={() => void handleDeleteLibraryItem(item.youtube_video_id)}
                      disabled={deletingId === item.youtube_video_id}
                      aria-label={`Remove ${item.title}`}
                      className="rounded-lg border border-white/[0.08] p-1.5 text-studio-dim transition hover:border-rose-400/35 hover:bg-rose-400/10 hover:text-rose-300 disabled:opacity-50"
                    >
                      {deletingId === item.youtube_video_id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function StepBadge({ step, title, subtitle }: { step: string; title: string; subtitle: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-brand-cyan/35 bg-gradient-to-br from-brand-purple/25 to-brand-cyan/20 font-mono text-[11px] font-bold text-white">
        {step}
      </span>
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-studio-white">{title}</h3>
        <p className="text-[11.5px] text-studio-muted">{subtitle}</p>
      </div>
    </div>
  );
}

function SettingToggle({
  checked,
  onChange,
  icon: Icon,
  title,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  icon: typeof Subtitles;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-studio-sidebar/80 px-3.5 py-2.5 text-left transition hover:border-white/[0.14]"
    >
      <div className="flex min-w-0 items-center gap-3">
        <Icon className={`h-4 w-4 shrink-0 ${checked ? "text-brand-cyan" : "text-studio-dim"}`} />
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-studio-white">{title}</p>
          <p className="truncate text-[11px] text-studio-muted">{description}</p>
        </div>
      </div>

      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked ? "border-brand-cyan/60 bg-gradient-to-r from-brand-purple to-brand-cyan" : "border-white/[0.12] bg-studio-card"
        }`}
      >
        <span
          className={`h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-[18px]" : "translate-x-[2px]"
          }`}
        />
      </span>
    </button>
  );
}
