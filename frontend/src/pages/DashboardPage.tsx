import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Film,
  FolderOpen,
  Play,
  Sparkles,
  UploadCloud,
  Video,
  Wand2,
  XCircle,
  Youtube,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AmbientParticles } from "../components/AmbientParticles";
import { AudioWaveform } from "../components/AudioWaveform";
import { ChannelAvatar } from "../components/ChannelAvatar";
import { CopyButton } from "../components/CopyButton";
import { STAGGER_CONTAINER, STUDIO_EASE } from "../components/motion";
import { StatCard } from "../components/StatCard";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import type {
  ClipJobResponse,
  ConnectedYouTubeChannelDetail,
  DashboardSummaryResponse,
  GeneratedClipResponse,
  HealthResponse,
  MediaLibraryRecord,
  NavPage,
} from "../types/api";

interface DashboardPageProps {
  summary: DashboardSummaryResponse | null;
  health: HealthResponse | null;
  loading: boolean;
  error: string | null;
  onNavigate: (page: NavPage) => void;
}

const PIPELINE_STAGES = [
  { key: "extracting_audio", label: "Audio" },
  { key: "transcribing", label: "Whisper" },
  { key: "analyzing_highlights", label: "Gemini AI" },
  { key: "rendering_clips", label: "FFmpeg" },
  { key: "completed", label: "Ready" },
];

/** Architectural custom SVG illustration for the empty Processing Center state. */
function ProcessingIllustration() {
  return (
    <div className="float-slow relative flex h-28 w-44 items-center justify-center" aria-hidden="true">
      <div className="absolute inset-x-4 inset-y-2 rounded-full bg-gradient-to-tr from-brand-purple/20 via-brand-blue/12 to-brand-cyan/20 blur-xl" />
      <svg
        viewBox="0 0 180 112"
        fill="none"
        className="relative h-full w-full"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Back horizontal source track */}
        <rect x="10" y="34" width="160" height="44" rx="10" fill="#121A30" stroke="rgba(255,255,255,0.1)" />
        <line x1="24" y1="56" x2="156" y2="56" stroke="rgba(200,208,231,0.16)" strokeWidth="2" strokeDasharray="4 5" />
        {/* Cut highlight window */}
        <rect x="64" y="42" width="52" height="28" rx="6" fill="url(#cutGrad)" fillOpacity="0.22" stroke="url(#cutGrad)" strokeWidth="1.2" />
        {/* Vertical 9:16 Short frame rising from center */}
        <rect x="68" y="8" width="44" height="96" rx="10" fill="#0B1020" stroke="url(#frameGrad)" strokeWidth="1.5" />
        <rect x="75" y="18" width="30" height="48" rx="5" fill="#192541" />
        {/* Play glyph inside vertical frame */}
        <path d="M87 36L97 42L87 48V36Z" fill="#25D9ED" />
        {/* Mini caption bars */}
        <rect x="77" y="74" width="26" height="3.5" rx="1.75" fill="#F7F8FF" fillOpacity="0.72" />
        <rect x="82" y="82" width="16" height="3.5" rx="1.75" fill="#8957FF" fillOpacity="0.85" />
        {/* Side accent nodes */}
        <circle cx="34" cy="56" r="4" fill="#8957FF" fillOpacity="0.8" />
        <circle cx="146" cy="56" r="4" fill="#25D9ED" fillOpacity="0.8" />
        <defs>
          <linearGradient id="cutGrad" x1="64" y1="42" x2="116" y2="70" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8957FF" />
            <stop offset="1" stopColor="#25D9ED" />
          </linearGradient>
          <linearGradient id="frameGrad" x1="68" y1="8" x2="112" y2="104" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8957FF" />
            <stop offset="0.55" stopColor="#3978FF" />
            <stop offset="1" stopColor="#25D9ED" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );
}

export function DashboardPage({
  summary,
  health,
  loading,
  error,
  onNavigate,
}: DashboardPageProps) {
  const [recentVideos, setRecentVideos] = useState<MediaLibraryRecord[]>([]);
  const [clipJobs, setClipJobs] = useState<ClipJobResponse[]>([]);
  const [generatedClips, setGeneratedClips] = useState<GeneratedClipResponse[]>([]);
  const [channelDetail, setChannelDetail] = useState<ConnectedYouTubeChannelDetail | null>(null);
  const [loadingExtras, setLoadingExtras] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    Promise.allSettled([
      api.listMediaLibrary(controller.signal),
      api.listClipJobs(controller.signal),
      api.listGeneratedClips(controller.signal),
      api.ensureSession(controller.signal).then(() => api.getYouTubeOAuthStatus(controller.signal)),
    ]).then(([vidRes, jobRes, clipRes, oauthRes]) => {
      if (vidRes.status === "fulfilled") setRecentVideos(vidRes.value.items);
      if (jobRes.status === "fulfilled") setClipJobs(jobRes.value.items);
      if (clipRes.status === "fulfilled") setGeneratedClips(clipRes.value.items);
      if (oauthRes.status === "fulfilled") setChannelDetail(oauthRes.value.channel);
      setLoadingExtras(false);
    });
    return () => controller.abort();
  }, [summary?.total_videos, summary?.generated_clips, summary?.connected_channel?.connected]);

  const clipCountByVideo = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of generatedClips) {
      map.set(c.youtube_video_id, (map.get(c.youtube_video_id) ?? 0) + 1);
    }
    return map;
  }, [generatedClips]);

  const activeJob = useMemo(
    () =>
      clipJobs.find((j) =>
        [
          "waiting",
          "extracting_audio",
          "transcribing",
          "analyzing_highlights",
          "rendering_clips",
        ].includes(j.status),
      ) ?? null,
    [clipJobs],
  );

  const channel = summary?.connected_channel;
  const activeStageIdx = activeJob
    ? PIPELINE_STAGES.findIndex((s) => s.key === activeJob.status)
    : -1;

  // Honest integration readiness derived strictly from real GET /api/health
  const aiEngineReady = Boolean(
    health?.checks.ffmpeg_available &&
      health?.checks.whisper_available &&
      health?.integrations.gemini_configured,
  );

  return (
    <div className="space-y-7">
      {/* ============================================================
          1. CINEMATIC HERO SECTION (Refined Depth & Aurora)
      ============================================================ */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: STUDIO_EASE }}
        className="gradient-border-card hero-animated-mesh relative overflow-hidden rounded-[26px] border border-white/[0.09] p-6 sm:p-9 lg:p-10"
        style={{
          boxShadow:
            "0 1px 0 0 rgba(255,255,255,0.09) inset, 0 28px 64px -32px rgba(0,0,0,0.92)",
        }}
      >
        {/* Vibrant breathing aurora wash inside hero */}
        <div
          aria-hidden="true"
          className="hero-aurora-orb pointer-events-none absolute -left-24 -top-28 h-[360px] w-[440px] rounded-full blur-[95px]"
          style={{
            background:
              "radial-gradient(circle, rgba(134,87,255,0.52) 0%, rgba(57,123,255,0.22) 50%, transparent 74%)",
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 right-[-60px] h-[320px] w-[400px] rounded-full blur-[95px]"
          style={{
            background:
              "radial-gradient(circle, rgba(33,213,234,0.38) 0%, rgba(230,78,181,0.18) 54%, transparent 75%)",
          }}
        />
        <AmbientParticles count={7} className="opacity-70" />
        <div className="studio-noise pointer-events-none absolute inset-0 opacity-80" aria-hidden="true" />

        <div className="relative flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge tone={aiEngineReady ? "cyan" : "amber"} dot pulse={Boolean(activeJob)}>
                {aiEngineReady ? "Pipeline Engines Ready" : "Engine Setup Incomplete"}
              </StatusBadge>
              <button
                type="button"
                onClick={() => onNavigate("youtube-channel")}
                className="inline-flex items-center gap-2 rounded-full border border-white/[0.11] bg-studio-bg/65 px-3 py-1 text-[11px] font-medium text-studio-silver backdrop-blur-md transition hover:border-white/[0.22] hover:text-studio-white"
              >
                <ChannelAvatar
                  src={channel?.avatar_url ?? channel?.channel_thumbnail_url ?? channel?.thumbnail_url}
                  name={channel?.channel_title}
                  sizeClass="h-4 w-4"
                  borderClass="border border-[#21D5EA]/40"
                  fallbackIconClass="h-2.5 w-2.5"
                  connected={Boolean(channel?.connected)}
                />
                <span className="max-w-[160px] truncate">
                  {channel?.connected
                    ? channel.channel_title ?? "YouTube Connected"
                    : "No Channel Connected"}
                </span>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    channel?.connected ? "bg-emerald-400" : "bg-[#F2C46D]"
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2.5">
              <motion.h2
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.06, ease: STUDIO_EASE }}
                className="text-electric-gradient text-[34px] font-extrabold leading-[1.06] tracking-[-0.04em] sm:text-[44px]"
              >
                Your Creative Studio
              </motion.h2>
              <motion.p
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.12, ease: STUDIO_EASE }}
                className="max-w-lg text-[15px] leading-relaxed text-studio-silver/90"
              >
                Turn long videos into engaging Shorts with AI.
              </motion.p>
            </div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.18, ease: STUDIO_EASE }}
              className="flex flex-wrap items-center gap-3 pt-1"
            >
              <button
                type="button"
                onClick={() => onNavigate("new-video")}
                className="studio-btn-primary px-6 py-3 text-[13.5px]"
              >
                <Sparkles className="h-4 w-4" />
                Create Shorts
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate("shorts-studio")}
                className="studio-btn-secondary px-5 py-3 text-[13px]"
              >
                <Play className="h-3.5 w-3.5 text-brand-cyan" />
                Open Shorts Studio
              </button>
            </motion.div>
          </div>

          {/* Right studio audio/render deck (honest idle vs active state) */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.48, delay: 0.14, ease: STUDIO_EASE }}
            className="hidden shrink-0 rounded-2xl border border-white/[0.09] bg-studio-bg/60 p-5 backdrop-blur-xl sm:block lg:w-[296px]"
            style={{
              boxShadow: "0 1px 0 0 rgba(255,255,255,0.06) inset",
            }}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-studio-silver">Audio Signal Monitor</span>
              <span
                className={`font-mono text-[10px] font-semibold ${
                  activeJob ? "text-brand-cyan" : "text-studio-dim"
                }`}
              >
                {activeJob ? `${activeJob.progress_percent}% LIVE` : "IDLE"}
              </span>
            </div>
            <div className="studio-timeline-grid relative my-4 flex items-center justify-center overflow-hidden rounded-xl border border-white/[0.06] bg-studio-sidebar/85 px-4 py-6">
              {activeJob && (
                <div
                  aria-hidden="true"
                  className="scan-line pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-transparent via-[#21D5EA]/35 to-transparent"
                />
              )}
              <AudioWaveform bars={22} height={54} active={Boolean(activeJob)} />
            </div>
            <div className="flex items-center justify-between text-[11px] text-studio-muted">
              <span>{health?.checks.whisper_available ? "Whisper ready" : "Whisper missing"}</span>
              <span className="font-mono text-studio-silver">1080×1920</span>
            </div>
          </motion.div>
        </div>
      </motion.section>

      {/* Real backend error banner */}
      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-400/25 bg-rose-400/[0.08] p-4 text-[13px] text-rose-100">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div>
            <p className="font-semibold">Unable to reach FastAPI backend</p>
            <p className="mt-0.5 text-[12px] opacity-85">{error}</p>
          </div>
        </div>
      )}

      {/* ============================================================
          2. REFINED STATISTICS CARDS (Real SQLite Data Only)
      ============================================================ */}
      <motion.section
        variants={STAGGER_CONTAINER}
        initial="hidden"
        animate="show"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <StatCard
          label="Source Videos"
          value={summary?.total_videos ?? 0}
          sublabel="Matched in authorized library"
          icon={Video}
          accent="blue"
          loading={loading}
        />
        <StatCard
          label="Generated Shorts"
          value={summary?.generated_clips ?? 0}
          sublabel="Rendered 9:16 vertical MP4s"
          icon={Film}
          accent="violet"
          loading={loading}
        />
        <StatCard
          label="Successful Uploads"
          value={summary?.successful_uploads ?? 0}
          sublabel="Published & scheduled Shorts"
          icon={CheckCircle2}
          accent="emerald"
          loading={loading}
        />
        <StatCard
          label="Failed Uploads"
          value={summary?.failed_uploads ?? 0}
          sublabel="Jobs requiring retry or review"
          icon={XCircle}
          accent="rose"
          loading={loading}
        />
      </motion.section>

      {/* ============================================================
          3. AI PROCESSING CENTER + YOUTUBE CHANNEL CARD
      ============================================================ */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* AI Processing Center (Visual Centerpiece) */}
        <div className="studio-card gradient-border-card flex flex-col overflow-hidden p-6 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.065] pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-brand-cyan/25 bg-gradient-to-br from-brand-purple/20 to-brand-cyan/15 text-[#98F1FB]">
                <Wand2 className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-studio-white">
                  AI Processing Center
                </h3>
                <p className="text-[11.5px] text-studio-muted">
                  Real-time audio extraction, transcription, highlight analysis & rendering
                </p>
              </div>
            </div>
            <StatusBadge
              tone={activeJob ? "cyan" : "neutral"}
              dot
              pulse={Boolean(activeJob)}
            >
              {activeJob ? activeJob.status.replace(/_/g, " ") : "Standing By"}
            </StatusBadge>
          </div>

          {activeJob ? (
            <div className="mt-5 flex flex-1 flex-col justify-between space-y-6">
              <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-studio-sidebar/80 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-[14px] font-semibold text-studio-white">
                    Job #{activeJob.id} · {activeJob.source_title ?? activeJob.youtube_video_id}
                  </p>
                  <p className="text-[12px] text-studio-muted">
                    {activeJob.stage_message}
                  </p>
                </div>
                <AudioWaveform bars={16} height={34} active className="shrink-0" />
              </div>

              {/* Smooth animated progress bar */}
              <div className="space-y-2.5">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-studio-silver">Live Pipeline Progress</span>
                  <span className="font-mono font-semibold text-brand-cyan">
                    {activeJob.progress_percent}%
                  </span>
                </div>
                <div className="relative h-2.5 overflow-hidden rounded-full bg-white/[0.07]">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.max(5, activeJob.progress_percent)}%` }}
                    transition={{ duration: 0.45, ease: STUDIO_EASE }}
                    className="progress-shimmer relative h-full overflow-hidden rounded-full bg-gradient-to-r from-brand-purple via-brand-blue to-brand-cyan"
                  />
                </div>
              </div>

              {/* Connected 5-stage indicator rail */}
              <div className="relative grid grid-cols-5 gap-2">
                {PIPELINE_STAGES.map((stage, idx) => {
                  const done = activeStageIdx > idx;
                  const current = activeStageIdx === idx;
                  return (
                    <div
                      key={stage.key}
                      className={`rounded-xl border px-2 py-2.5 text-center text-[11px] font-medium transition-all ${
                        current
                          ? "border-brand-cyan/45 bg-brand-cyan/12 text-studio-white"
                          : done
                            ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                            : "border-white/[0.06] bg-studio-sidebar/55 text-studio-dim"
                      }`}
                    >
                      {stage.label}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="studio-timeline-grid mt-5 flex flex-1 flex-col items-center justify-center rounded-2xl border border-white/[0.065] bg-studio-sidebar/60 px-6 py-8 text-center">
              <ProcessingIllustration />

              <div className="mt-2 space-y-1.5">
                <h4 className="text-[16px] font-semibold tracking-[-0.015em] text-studio-white">
                  No active jobs running
                </h4>
                <p className="max-w-md text-[12.5px] leading-relaxed text-studio-muted">
                  Import an authorized source video to activate Whisper transcription, Gemini AI highlight detection, and FFmpeg 9:16 rendering.
                </p>
              </div>

              {/* Quiet pipeline roadmap rail */}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {PIPELINE_STAGES.map((stage, idx) => (
                  <div key={stage.key} className="flex items-center gap-2">
                    <span className="rounded-lg border border-white/[0.075] bg-studio-card/90 px-2.5 py-1 text-[11px] font-medium text-studio-silver">
                      {stage.label}
                    </span>
                    {idx < PIPELINE_STAGES.length - 1 && (
                      <span className="h-px w-3 bg-white/[0.12]" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onNavigate("new-video")}
                className="studio-btn-primary mt-6 px-6"
              >
                <Sparkles className="h-4 w-4" />
                Create Your First Short
              </button>
            </div>
          )}
        </div>

        {/* YouTube Channel Card (Refined Avatar Ring & Real Data) */}
        <motion.div
          whileHover={{ y: -2, transition: { duration: 0.2, ease: STUDIO_EASE } }}
          className="studio-card gradient-border-card flex flex-col justify-between overflow-hidden p-6"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.065] pb-4">
              <div className="flex items-center gap-2">
                <Youtube className="h-4 w-4 text-studio-silver" />
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-studio-white">
                  YouTube Channel
                </h3>
              </div>
              <StatusBadge
                tone={channel?.connected ? "emerald" : "amber"}
                dot
                pulse={Boolean(channel?.connected)}
              >
                {channel?.connected ? "Connected" : "Disconnected"}
              </StatusBadge>
            </div>

            {channel?.connected ? (
              <div className="mt-6 space-y-5">
                <div className="flex items-center gap-4">
                  {/* Subtle hairline gradient avatar ring */}
                  <div className="relative shrink-0 rounded-full bg-gradient-to-tr from-emerald-400/80 via-brand-cyan/75 to-brand-purple/80 p-[2px]">
                    <ChannelAvatar
                      src={channel.avatar_url ?? channel.channel_thumbnail_url ?? channel.thumbnail_url}
                      name={channel.channel_title}
                      sizeClass="h-14 w-14"
                      borderClass="border-2 border-studio-card"
                      fallbackIconClass="h-6 w-6"
                      showConnectedDot
                      dotClass="h-3.5 w-3.5"
                      connected={Boolean(channel.connected)}
                    />
                  </div>

                  <div className="min-w-0">
                    <p className="truncate text-[17px] font-bold tracking-[-0.02em] text-studio-white">
                      {channel.channel_title}
                    </p>
                    <p className="mt-0.5 text-[11.5px] font-medium text-emerald-300/90">
                      Google OAuth 2.0 verified
                    </p>
                  </div>
                </div>

                {/* Real channel stats grid */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                    <p className="studio-eyebrow">Subscribers</p>
                    <p className="mt-1.5 text-[22px] font-bold leading-none text-studio-white tabular-nums">
                      {channel.subscriber_count !== null
                        ? channel.subscriber_count.toLocaleString()
                        : "—"}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                    <p className="studio-eyebrow">Videos</p>
                    <p className="mt-1.5 text-[22px] font-bold leading-none text-studio-white tabular-nums">
                      {channelDetail?.video_count !== null &&
                      channelDetail?.video_count !== undefined
                        ? channelDetail.video_count.toLocaleString()
                        : "—"}
                    </p>
                  </div>
                </div>

                {channel.channel_id && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-[0.08em] text-studio-dim">
                        Channel ID
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-studio-silver">
                        {channel.channel_id}
                      </p>
                    </div>
                    <CopyButton text={channel.channel_id} label="Copy" />
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-6 flex flex-col items-center py-5 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.1] bg-studio-sidebar text-studio-muted">
                  <UploadCloud className="h-6 w-6" />
                </div>
                <p className="mt-3.5 text-[14px] font-semibold text-studio-white">
                  No Channel Linked
                </p>
                <p className="mt-1 max-w-[240px] text-[12px] leading-relaxed text-studio-muted">
                  Connect your YouTube account via Google OAuth 2.0 to manage uploads and scheduling.
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate("youtube-channel")}
            className="studio-btn-secondary mt-5 w-full"
          >
            {channel?.connected ? "Manage Channel" : "Connect Channel"}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </motion.div>
      </section>

      {/* ============================================================
          4. RECENT SOURCE VIDEOS (Real SQLite Data)
      ============================================================ */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[17px] font-bold tracking-[-0.02em] text-studio-white">
              Recent Source Videos
            </h3>
            <p className="text-[12px] text-studio-muted">
              Authorized videos stored in your local media library
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("new-video")}
            className="studio-btn-secondary py-1.5 text-[12px]"
          >
            Add Video
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {loadingExtras ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="studio-card overflow-hidden">
                <div className="progress-shimmer relative aspect-video overflow-hidden bg-studio-elevated/50" />
                <div className="space-y-2.5 p-4">
                  <div className="h-4 w-3/4 animate-pulse rounded bg-white/[0.07]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-white/[0.05]" />
                </div>
              </div>
            ))}
          </div>
        ) : recentVideos.length === 0 ? (
          <div className="studio-card flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.09] bg-studio-sidebar text-brand-cyan">
              <Film className="h-5 w-5" />
            </div>
            <h4 className="mt-4 text-[14.5px] font-semibold text-studio-white">
              No source videos imported yet
            </h4>
            <p className="mt-1.5 max-w-md text-[12.5px] text-studio-muted">
              Look up a YouTube URL and attach your authorized original media file to get started.
            </p>
            <button
              type="button"
              onClick={() => onNavigate("new-video")}
              className="studio-btn-primary mt-5"
            >
              Add Your First Video
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {recentVideos.slice(0, 6).map((video) => {
              const clipsForVideo = clipCountByVideo.get(video.youtube_video_id) ?? 0;
              return (
                <motion.article
                  key={video.youtube_video_id}
                  whileHover={{ y: -3, transition: { duration: 0.2, ease: STUDIO_EASE } }}
                  className="studio-card group overflow-hidden hover:border-white/[0.15]"
                >
                  <div className="relative aspect-video overflow-hidden bg-studio-bg">
                    {video.thumbnail_url ? (
                      <img
                        src={video.thumbnail_url}
                        alt={video.title}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-studio-dim">
                        <Youtube className="h-8 w-8" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-studio-bg/85 via-transparent to-transparent" />
                    <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-md bg-black/80 px-2 py-0.5 font-mono text-[10.5px] text-white backdrop-blur-sm">
                      <Clock className="h-3 w-3 text-brand-cyan" />
                      {video.duration_formatted}
                    </span>
                    <div className="absolute left-2.5 top-2.5">
                      <StatusBadge
                        tone={video.has_authorized_media ? "emerald" : "amber"}
                        dot
                      >
                        {video.has_authorized_media ? "Ready" : "Source Required"}
                      </StatusBadge>
                    </div>
                  </div>

                  <div className="space-y-3 p-4">
                    <h4 className="line-clamp-2 text-[14px] font-semibold leading-snug text-studio-white">
                      {video.title}
                    </h4>
                    <div className="flex items-center justify-between text-[11.5px] text-studio-muted">
                      <span className="truncate">{video.channel_name || "YouTube"}</span>
                      <span className="shrink-0 font-mono text-studio-silver">
                        {clipsForVideo} {clipsForVideo === 1 ? "clip" : "clips"}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate("shorts-studio")}
                      className="studio-btn-secondary w-full py-1.5 text-[12px]"
                    >
                      View Studio
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </motion.article>
              );
            })}
          </div>
        )}
      </section>

      {/* ============================================================
          5. REAL ENGINE TELEMETRY STRIP (Strictly from /api/health)
      ============================================================ */}
      <section className="studio-card-muted p-4 sm:px-5 sm:py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 text-studio-dim" />
            <span className="studio-eyebrow">Integration Health</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={health?.checks.database === "connected" ? "emerald" : "rose"} dot>
              <Database className="h-3 w-3" /> SQLite
            </StatusBadge>
            <StatusBadge tone={health?.checks.media_library_ready ? "emerald" : "amber"} dot>
              <FolderOpen className="h-3 w-3" /> Library
            </StatusBadge>
            <StatusBadge tone={health?.checks.ffmpeg_available ? "blue" : "rose"} dot>
              FFmpeg
            </StatusBadge>
            <StatusBadge tone={health?.checks.whisper_available ? "violet" : "amber"} dot>
              Whisper
            </StatusBadge>
            <StatusBadge tone={health?.integrations.gemini_configured ? "cyan" : "amber"} dot>
              Gemini
            </StatusBadge>
            <StatusBadge tone={health?.integrations.youtube_api_configured ? "emerald" : "amber"} dot>
              YouTube API
            </StatusBadge>
          </div>
        </div>
      </section>
    </div>
  );
}
