import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Music2,
  PlayCircle,
  Scissors,
  Search,
  ShieldAlert,
  SplitSquareHorizontal,
  Trash2,
  UserCheck,
  X,
  Youtube,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, api } from "../lib/api";
import { extractYouTubeIdClient } from "../lib/youtube";
import type {
  MediaLibraryRecord,
  RemixActivityItem,
  RemixType,
  UrlHistoryItem,
} from "../types/api";
import { CopyButton } from "./CopyButton";
import { EmptyState } from "./EmptyState";
import { STUDIO_EASE } from "./motion";
import { StatusBadge } from "./StatusBadge";

interface YouTubeRemixStudioProps {
  youtubeApiConfigured: boolean;
  onLibraryChanged?: () => void;
  onSwitchToClipper?: () => void;
}

interface Notice {
  tone: "success" | "error" | "warning";
  title: string;
  message: string;
}

const DEFAULT_REMIX_HELP_URL = "https://support.google.com/youtube/answer/10059070";

const REMIX_TOOLS: Array<{
  id: RemixType;
  title: string;
  description: string;
  steps: string;
  icon: typeof Scissors;
  accent: string;
}> = [
  {
    id: "cut",
    title: "Cut",
    description: "Select up to 5 seconds from the original video to clip directly into your Short.",
    steps: "Open video → Tap Remix → Cut → Choose segment → Publish",
    icon: Scissors,
    accent: "text-brand-cyan border-brand-cyan/30 bg-brand-cyan/10",
  },
  {
    id: "collab",
    title: "Collab",
    description: "Record side-by-side split-screen reactions or commentary with the source video.",
    steps: "Open video → Tap Remix → Collab → Pick layout → Record",
    icon: SplitSquareHorizontal,
    accent: "text-[#D8CBFF] border-brand-purple/30 bg-brand-purple/15",
  },
  {
    id: "green_screen",
    title: "Green Screen",
    description: "Place the original video clip behind you as an interactive background.",
    steps: "Open video → Tap Remix → Green Screen → Trim clip → Record",
    icon: Layers,
    accent: "text-emerald-300 border-emerald-400/30 bg-emerald-400/10",
  },
  {
    id: "sound",
    title: "Use This Sound",
    description: "Sample the original audio track to create your own original YouTube Short.",
    steps: "Open video → Tap Remix → Sound → Record with audio",
    icon: Music2,
    accent: "text-[#F2C46D] border-[#F2C46D]/30 bg-[#F2C46D]/10",
  },
];

const REMIX_TYPE_LABELS: Record<RemixType, string> = {
  cut: "Cut",
  collab: "Collab",
  green_screen: "Green Screen",
  sound: "Use This Sound",
  other: "Other Remix",
};

export function YouTubeRemixStudio({
  youtubeApiConfigured,
  onLibraryChanged,
  onSwitchToClipper,
}: YouTubeRemixStudioProps) {
  const [urlInput, setUrlInput] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [activeVideo, setActiveVideo] = useState<MediaLibraryRecord | null>(null);
  const [previewMode, setPreviewMode] = useState<"embed" | "thumbnail">("embed");

  const [urlHistory, setUrlHistory] = useState<UrlHistoryItem[]>([]);
  const [library, setLibrary] = useState<MediaLibraryRecord[]>([]);
  const [remixHistory, setRemixHistory] = useState<RemixActivityItem[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(true);

  // Manual completed Remix logging form
  const [remixShortUrl, setRemixShortUrl] = useState("");
  const [remixType, setRemixType] = useState<RemixType>("cut");
  const [remixNotes, setRemixNotes] = useState("");
  const [savingRemix, setSavingRemix] = useState(false);
  const [deletingActivityId, setDeletingActivityId] = useState<number | null>(null);

  const [notice, setNotice] = useState<Notice | null>(null);

  const detectedVideoId = useMemo(() => extractYouTubeIdClient(urlInput), [urlInput]);
  const detectedRemixId = useMemo(() => extractYouTubeIdClient(remixShortUrl), [remixShortUrl]);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    try {
      const [histRes, libRes, remixRes] = await Promise.all([
        api.listUrlHistory(signal),
        api.listMediaLibrary(signal),
        api.listRemixActivity(signal),
      ]);
      setUrlHistory(histRes.items);
      setLibrary(libRes.items);
      setRemixHistory(remixRes.items);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    } finally {
      setLoadingActivity(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const lookupUrl = async (rawUrl: string) => {
    setNotice(null);
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setNotice({
        tone: "error",
        title: "Paste a YouTube URL",
        message: "Enter any public YouTube video link to preview it for official Remix.",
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
      setPreviewMode("embed");
      setNotice({
        tone: "warning",
        title: "Metadata Loaded · Check Remix Availability on YouTube",
        message:
          "YouTube Data API does not automatically report Remix eligibility. Open the video in YouTube to confirm whether Cut, Collab, Green Screen, or Use This Sound are enabled by the creator.",
      });
      await loadData();
      onLibraryChanged?.();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Metadata lookup failed.";
      setNotice({ tone: "error", title: "Lookup Failed", message: msg });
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
      setPreviewMode("embed");
      setNotice(null);
    } else {
      void lookupUrl(item.youtube_url);
    }
  };

  const handleDeleteHistory = async (videoId: string) => {
    try {
      await api.deleteUrlHistoryItem(videoId);
      setUrlHistory((prev) => prev.filter((h) => h.youtube_video_id !== videoId));
    } catch {
      // Ignore silent history delete errors
    }
  };

  const handleRecordRemix = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeVideo) return;
    setNotice(null);

    const trimmed = remixShortUrl.trim();
    if (!trimmed || !extractYouTubeIdClient(trimmed)) {
      setNotice({
        tone: "error",
        title: "Invalid Remix Short URL",
        message: "Paste a valid YouTube Shorts or video URL for the Remix you published on YouTube.",
      });
      return;
    }

    setSavingRemix(true);
    try {
      await api.createRemixActivity({
        source_youtube_video_id: activeVideo.youtube_video_id,
        remix_short_url: trimmed,
        remix_type: remixType,
        notes: remixNotes.trim() || undefined,
      });
      setRemixShortUrl("");
      setRemixNotes("");
      setNotice({
        tone: "success",
        title: "Remix Recorded in Activity History",
        message: "Your manually completed YouTube Remix URL has been saved to ClipPulse AI.",
      });
      await loadData();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Could not save Remix URL.";
      setNotice({ tone: "error", title: "Save Failed", message: msg });
    } finally {
      setSavingRemix(false);
    }
  };

  const handleDeleteRemix = async (activityId: number) => {
    setDeletingActivityId(activityId);
    try {
      await api.deleteRemixActivity(activityId);
      setRemixHistory((prev) => prev.filter((item) => item.id !== activityId));
    } catch (err) {
      setNotice({
        tone: "error",
        title: "Delete Failed",
        message: err instanceof Error ? err.message : "Could not delete activity entry.",
      });
    } finally {
      setDeletingActivityId(null);
    }
  };

  const embedUrl = activeVideo
    ? activeVideo.embed_url ?? `https://www.youtube-nocookie.com/embed/${activeVideo.youtube_video_id}?rel=0`
    : "";
  const remixUrl = activeVideo
    ? activeVideo.remix_url ?? `https://www.youtube.com/watch?v=${activeVideo.youtube_video_id}`
    : "";
  const remixHelpUrl = activeVideo?.remix_help_url ?? DEFAULT_REMIX_HELP_URL;

  return (
    <div className="space-y-7">
      {/* Studio Header & URL Input */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, ease: STUDIO_EASE }}
        className="gradient-border-card hero-animated-mesh relative overflow-hidden rounded-[26px] border border-white/[0.09] p-6 sm:p-8"
      >
        <div className="studio-noise pointer-events-none absolute inset-0 opacity-70" aria-hidden="true" />
        <div className="relative space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-cyan/35 bg-brand-cyan/10 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#98F1FB]">
                  <Scissors className="h-3 w-3" />
                  Workflow 1
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-0.5 text-[10.5px] font-medium text-studio-silver">
                  Official YouTube Tools Only
                </span>
              </div>
              <h2 className="text-electric-gradient text-[28px] font-extrabold tracking-[-0.03em] sm:text-[32px]">
                YouTube Remix Studio
              </h2>
              <p className="max-w-2xl text-[13.5px] text-studio-silver/90">
                Paste any public YouTube URL to inspect its metadata, preview the player, and launch YouTube’s official Remix creation tools (<strong className="text-studio-white">Cut</strong>, <strong className="text-studio-white">Collab</strong>, <strong className="text-studio-white">Green Screen</strong>, or <strong className="text-studio-white">Use This Sound</strong>).
              </p>
            </div>
            <StatusBadge tone={youtubeApiConfigured ? "emerald" : "amber"} dot pulse={youtubeApiConfigured}>
              {youtubeApiConfigured ? "YouTube API Ready" : "API Key Required"}
            </StatusBadge>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
            <div className="group relative flex-1">
              <Link2 className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-studio-dim transition-colors group-focus-within:text-brand-cyan" />
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste any public YouTube video URL (watch, youtu.be, shorts, live)…"
                aria-label="Public YouTube URL for Remix"
                className="w-full rounded-2xl border border-white/[0.13] bg-studio-bg/85 py-4 pl-12 pr-32 text-[14.5px] text-studio-white placeholder-studio-dim outline-none backdrop-blur-md transition-all focus:border-brand-cyan/65 focus:ring-2 focus:ring-brand-cyan/20"
              />
              {urlInput.trim() && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                  <span
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                      detectedVideoId
                        ? "border-emerald-400/35 bg-emerald-400/12 text-emerald-300"
                        : "border-rose-400/35 bg-rose-400/12 text-rose-300"
                    }`}
                  >
                    {detectedVideoId ?? "Invalid ID"}
                  </span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={lookingUp}
              className="studio-btn-primary h-[58px] shrink-0 rounded-2xl px-7 text-[14px]"
            >
              {lookingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {lookingUp ? "Fetching…" : "Fetch & Preview"}
            </button>
          </form>

          {/* URL History */}
          {urlHistory.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-studio-dim">
                <History className="h-3.5 w-3.5" />
                <span>Recent YouTube URLs</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {urlHistory.slice(0, 6).map((h) => (
                  <div
                    key={h.youtube_video_id}
                    className="group inline-flex max-w-[290px] items-center gap-2 rounded-full border border-white/[0.09] bg-studio-bg/65 py-1 pl-2 pr-2 text-[11.5px] text-studio-silver backdrop-blur-md transition hover:border-brand-cyan/40 hover:text-studio-white"
                  >
                    <button
                      type="button"
                      onClick={() => handleHistoryClick(h)}
                      className="flex min-w-0 items-center gap-2 text-left"
                    >
                      <Youtube className="h-3 w-3 shrink-0 text-brand-cyan" />
                      <span className="truncate">{h.title}</span>
                      <span className="shrink-0 font-mono text-[10px] text-studio-dim">
                        {h.duration_formatted}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteHistory(h.youtube_video_id)}
                      aria-label={`Remove ${h.title} from history`}
                      className="rounded-full p-0.5 text-studio-dim hover:bg-white/10 hover:text-rose-300"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </motion.section>

      {/* Notice */}
      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={`flex items-start gap-3 rounded-2xl border p-4 text-[13px] ${
              notice.tone === "success"
                ? "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-100"
                : notice.tone === "warning"
                  ? "border-[#F2C46D]/25 bg-[#F2C46D]/[0.08] text-[#FAD996]"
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
            <div>
              <p className="font-semibold">{notice.title}</p>
              <p className="mt-0.5 text-[12px] opacity-85">{notice.message}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Loading skeleton */}
      {lookingUp && (
        <div className="studio-card overflow-hidden">
          <div className="progress-shimmer aspect-video max-h-[420px] w-full bg-studio-elevated/60" />
          <div className="space-y-3 p-6">
            <div className="h-5 w-2/3 animate-pulse rounded bg-white/[0.08]" />
            <div className="h-4 w-1/3 animate-pulse rounded bg-white/[0.05]" />
          </div>
        </div>
      )}

      {/* Embedded Preview + Open in YouTube to Remix */}
      {!lookingUp && activeVideo && (
        <div className="space-y-6">
          <section className="studio-card gradient-border-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.065] px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone="amber" dot>
                  Remix Eligibility: Verify on YouTube
                </StatusBadge>
                {activeVideo.has_authorized_media && onSwitchToClipper && (
                  <button
                    type="button"
                    onClick={onSwitchToClipper}
                    className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-400/20"
                  >
                    Authorized file matched — Open AI Auto Clipper →
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-studio-sidebar p-1 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setPreviewMode("embed")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                    previewMode === "embed" ? "bg-studio-elevated text-studio-white" : "text-studio-muted hover:text-studio-white"
                  }`}
                >
                  <PlayCircle className="h-3.5 w-3.5 text-brand-cyan" />
                  Embedded Player
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode("thumbnail")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                    previewMode === "thumbnail" ? "bg-studio-elevated text-studio-white" : "text-studio-muted hover:text-studio-white"
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Thumbnail
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12">
              <div className="relative aspect-video bg-black lg:col-span-8">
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
                  <img src={activeVideo.thumbnail_url} alt={activeVideo.title} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-studio-dim">
                    <Youtube className="h-12 w-12" />
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-between space-y-5 p-6 lg:col-span-4">
                <div className="space-y-4">
                  {activeVideo.thumbnail_url && previewMode === "embed" && (
                    <img
                      src={activeVideo.thumbnail_url}
                      alt={activeVideo.title}
                      className="h-24 w-44 rounded-lg border border-white/[0.1] object-cover"
                    />
                  )}
                  <h3 className="text-[19px] font-bold leading-snug tracking-[-0.02em] text-studio-white">
                    {activeVideo.title}
                  </h3>
                  <div className="space-y-2 text-[12.5px] text-studio-muted">
                    <p className="flex items-center gap-2 text-studio-silver">
                      <UserCheck className="h-4 w-4 text-brand-cyan" />
                      {activeVideo.channel_name || "Unknown Channel"}
                    </p>
                    <p className="flex items-center gap-2 font-mono text-studio-silver">
                      <Clock className="h-4 w-4 text-brand-purple" />
                      {activeVideo.duration_formatted}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg border border-white/[0.08] bg-studio-sidebar px-2.5 py-1 font-mono text-[11px] text-studio-silver">
                      ID: {activeVideo.youtube_video_id}
                    </span>
                    <CopyButton text={activeVideo.youtube_video_id} label="Copy" />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <a
                    href={remixUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-btn-primary w-full py-3 text-[13.5px]"
                  >
                    <Youtube className="h-4 w-4" />
                    Open in YouTube to Remix
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <a
                    href={remixHelpUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-btn-secondary w-full text-[12.5px]"
                  >
                    Official YouTube Remix Guide
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </div>
          </section>

          {/* Record Completed Remix URL */}
          <section className="studio-card space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.065] pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-brand-cyan/30 bg-brand-cyan/10 text-brand-cyan">
                  <BookmarkPlus className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-studio-white">
                    Log Your Completed Remix URL
                  </h3>
                  <p className="text-[12px] text-studio-muted">
                    After publishing your Remix inside YouTube, paste the resulting Short link to track it in ClipPulse AI.
                  </p>
                </div>
              </div>
              <StatusBadge tone="neutral">Manual Entry</StatusBadge>
            </div>

            <form onSubmit={(e) => void handleRecordRemix(e)} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <label className="studio-eyebrow mb-1.5 block">Completed Remix Short URL</label>
                <input
                  type="url"
                  value={remixShortUrl}
                  onChange={(e) => setRemixShortUrl(e.target.value)}
                  placeholder="https://www.youtube.com/shorts/..."
                  className="studio-input py-2.5"
                />
                {remixShortUrl.trim() && (
                  <p className={`mt-1 text-[11px] ${detectedRemixId ? "text-emerald-300" : "text-rose-300"}`}>
                    {detectedRemixId ? `Valid YouTube ID: ${detectedRemixId}` : "Enter a valid YouTube URL"}
                  </p>
                )}
              </div>

              <div className="lg:col-span-2">
                <label className="studio-eyebrow mb-1.5 block">Remix Option Used</label>
                <select
                  value={remixType}
                  onChange={(e) => setRemixType(e.target.value as RemixType)}
                  className="studio-input py-2.5"
                >
                  <option value="cut">Cut</option>
                  <option value="collab">Collab</option>
                  <option value="green_screen">Green Screen</option>
                  <option value="sound">Use This Sound</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div className="lg:col-span-3">
                <label className="studio-eyebrow mb-1.5 block">Notes (Optional)</label>
                <input
                  type="text"
                  value={remixNotes}
                  onChange={(e) => setRemixNotes(e.target.value)}
                  maxLength={400}
                  placeholder="e.g. Highlight reaction Short"
                  className="studio-input py-2.5"
                />
              </div>

              <div className="flex items-end lg:col-span-2">
                <button
                  type="submit"
                  disabled={savingRemix || !detectedRemixId}
                  className="studio-btn-primary w-full py-2.5 text-[13px]"
                >
                  {savingRemix ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookmarkPlus className="h-4 w-4" />}
                  Save Remix
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Official YouTube Remix Options Guide */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-semibold text-studio-white">
              Official YouTube Remix Options
            </h3>
            <p className="text-[12.5px] text-studio-muted">
              All Remix creation takes place inside YouTube’s official app or web creation tools — never via downloading or scraping.
            </p>
          </div>
          <a
            href={DEFAULT_REMIX_HELP_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-cyan transition hover:text-[#98F1FB]"
          >
            YouTube Help Documentation
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {REMIX_TOOLS.map((tool) => {
            const Icon = tool.icon;
            return (
              <div key={tool.id} className="studio-card flex flex-col justify-between space-y-3 p-5">
                <div className="space-y-3">
                  <div className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${tool.accent}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <h4 className="text-[15px] font-semibold text-studio-white">{tool.title}</h4>
                  <p className="text-[12.5px] leading-relaxed text-studio-muted">{tool.description}</p>
                </div>
                <p className="rounded-lg border border-white/[0.06] bg-studio-sidebar/80 px-3 py-2 text-[11px] text-studio-silver">
                  {tool.steps}
                </p>
              </div>
            );
          })}
        </div>

        {/* Honest Policy & Eligibility Notice */}
        <div className="flex items-start gap-3 rounded-2xl border border-[#F2C46D]/25 bg-[#F2C46D]/[0.06] p-4 text-[12.5px] text-[#FAD996]">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#F2C46D]" />
          <div className="space-y-1">
            <p className="font-semibold">Important Remix Eligibility & Copyright Notice</p>
            <p className="opacity-90">
              Some videos may not support Remix because of creator Remix settings, privacy settings, or copyright/Content ID restrictions. The YouTube Data API v3 does <strong className="text-white">not</strong> expose Remix eligibility, so ClipPulse AI never claims Remix availability is automatically verified — always check the <strong className="text-white">Remix</strong> button directly on YouTube.
            </p>
          </div>
        </div>
      </section>

      {/* Saved Remix Activity History */}
      <section className="studio-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/[0.065] px-6 py-4">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-brand-cyan" />
            <h3 className="text-[14px] font-semibold text-studio-white">Remix Activity History</h3>
          </div>
          <StatusBadge tone="neutral">{remixHistory.length} logged</StatusBadge>
        </div>

        {loadingActivity ? (
          <div className="space-y-3 p-5">
            {[1, 2].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />
            ))}
          </div>
        ) : remixHistory.length === 0 ? (
          <EmptyState
            icon={Scissors}
            title="No completed Remixes logged yet"
            description="Open a video in YouTube to create an official Remix, then paste your finished Short URL above to keep track of it here."
          />
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {remixHistory.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 px-6 py-4 transition hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-studio-bg">
                    {item.source_thumbnail_url ? (
                      <img src={item.source_thumbnail_url} alt={item.source_title ?? "Source video"} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-studio-dim">
                        <Youtube className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-[13px] font-semibold text-studio-white">
                        {item.source_title || `Source ${item.source_youtube_video_id}`}
                      </p>
                      <StatusBadge tone="cyan">{REMIX_TYPE_LABELS[item.remix_type]}</StatusBadge>
                    </div>
                    <p className="truncate text-[11.5px] text-studio-muted">
                      Remix Short:{" "}
                      <a
                        href={item.remix_short_url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[#98F1FB] hover:underline"
                      >
                        {item.remix_short_url}
                      </a>
                    </p>
                    {item.notes && <p className="text-[11.5px] text-studio-silver/80">{item.notes}</p>}
                    <p className="text-[10.5px] text-studio-dim">
                      Logged {item.created_at} · Eligibility not auto-verified
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  <a
                    href={item.remix_short_url}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-btn-secondary py-1.5 text-[11.5px]"
                  >
                    Open Remix
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleDeleteRemix(item.id)}
                    disabled={deletingActivityId === item.id}
                    aria-label="Delete Remix activity entry"
                    className="rounded-lg border border-white/[0.08] p-1.5 text-studio-dim transition hover:border-rose-400/35 hover:bg-rose-400/10 hover:text-rose-300 disabled:opacity-50"
                  >
                    {deletingActivityId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
