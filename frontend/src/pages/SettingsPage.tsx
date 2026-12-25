import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FolderOpen,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  X,
  Youtube,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ChannelAvatar } from "../components/ChannelAvatar";
import { STUDIO_EASE, STUDIO_SPRING } from "../components/motion";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import type {
  AllowedClipDuration,
  AllowedLanguage,
  DashboardSummaryResponse,
  HardwareProfileResponse,
  HealthResponse,
  ProcessingMode,
  PublishingSettings,
  SettingsStatusResponse,
  YouTubeOAuthStatusResponse,
} from "../types/api";

type SettingsTab = "all" | "general" | "ai" | "youtube" | "security" | "storage" | "processing";

interface LocalPrefs {
  defaultLanguage: AllowedLanguage;
  defaultDuration: AllowedClipDuration;
  defaultClipCount: number;
  notificationsEnabled: boolean;
}

const PREFS_KEY = "clippulse_workspace_prefs_v1";
const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Asia/Dubai",
  "Asia/Singapore",
];

function loadLocalPrefs(): LocalPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<LocalPrefs>;
      return {
        defaultLanguage: p.defaultLanguage === "en" || p.defaultLanguage === "hi" ? p.defaultLanguage : "auto",
        defaultDuration: p.defaultDuration === 15 || p.defaultDuration === 45 || p.defaultDuration === 60 ? p.defaultDuration : 30,
        defaultClipCount: p.defaultClipCount === 2 || p.defaultClipCount === 10 ? p.defaultClipCount : 5,
        notificationsEnabled: p.notificationsEnabled !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    defaultLanguage: "auto",
    defaultDuration: 30,
    defaultClipCount: 5,
    notificationsEnabled: true,
  };
}

export function SettingsPage() {
  const [tab, setTab] = useState<SettingsTab>("all");
  const [settings, setSettings] = useState<SettingsStatusResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [oauthStatus, setOauthStatus] = useState<YouTubeOAuthStatusResponse | null>(null);
  const [pubSettings, setPubSettings] = useState<PublishingSettings | null>(null);
  const [hardware, setHardware] = useState<HardwareProfileResponse | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);

  const [localPrefs, setLocalPrefs] = useState<LocalPrefs>(loadLocalPrefs);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingEngine, setCheckingEngine] = useState<string | null>(null);
  const [savingBackend, setSavingBackend] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);

  const loadAll = useCallback(async (signal?: AbortSignal, isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const sessionRes = await api.ensureSession(signal).catch(() => null);
      setSessionActive(Boolean(sessionRes?.authenticated));

      const [settingsRes, healthRes, summaryRes, oauthRes, pubRes, hwRes] = await Promise.allSettled([
        api.getSettingsStatus(signal),
        api.getHealth(signal),
        api.getDashboardSummary(signal),
        api.getYouTubeOAuthStatus(signal),
        api.getPublishingOverview(signal),
        api.getHardwareProfile(signal),
      ]);

      if (settingsRes.status === "fulfilled") setSettings(settingsRes.value);
      if (healthRes.status === "fulfilled") setHealth(healthRes.value);
      if (summaryRes.status === "fulfilled") setSummary(summaryRes.value);
      if (oauthRes.status === "fulfilled") setOauthStatus(oauthRes.value);
      if (pubRes.status === "fulfilled") setPubSettings(pubRes.value.settings);
      if (hwRes.status === "fulfilled") setHardware(hwRes.value);

      setLastRefreshed(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      if (isRefresh) {
        setFeedback({ tone: "success", message: "System diagnostics and integration status refreshed." });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Failed to load settings." });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  const handleSaveLocalPrefs = (next: LocalPrefs) => {
    setLocalPrefs(next);
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      setFeedback({ tone: "success", message: "Workspace default preferences saved in your browser." });
    } catch {
      setFeedback({ tone: "error", message: "Could not save preferences to browser storage." });
    }
  };

  const handleSavePublishingDefaults = async () => {
    if (!pubSettings) return;
    setSavingBackend(true);
    setFeedback(null);
    try {
      const saved = await api.updatePublishingSettings(pubSettings);
      setPubSettings(saved);
      setFeedback({ tone: "success", message: "Publishing timezone & backend defaults saved to SQLite." });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Could not save backend defaults." });
    } finally {
      setSavingBackend(false);
    }
  };

  const handleCheckEngine = async (engineKey: "gemini" | "whisper" | "ffmpeg", label: string) => {
    setCheckingEngine(engineKey);
    setFeedback(null);
    try {
      const fresh = await api.getHealth();
      setHealth(fresh);
      const ok =
        engineKey === "gemini"
          ? fresh.integrations.gemini_configured
          : engineKey === "whisper"
            ? fresh.checks.whisper_available
            : fresh.checks.ffmpeg_available;
      setFeedback({
        tone: ok ? "success" : "error",
        message: ok
          ? `${label} verified as available by backend health check.`
          : `${label} is missing or not configured on the backend.`,
      });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : `${label} check failed.` });
    } finally {
      setCheckingEngine(null);
    }
  };

  const channel = oauthStatus?.channel;
  const isConnected = Boolean(channel?.connected);
  const hasUploadScope = Boolean(
    channel?.oauth_scopes?.includes("https://www.googleapis.com/auth/youtube.upload"),
  );
  const isOperational = health?.status === "ok";
  const showSection = (key: Exclude<SettingsTab, "all">) => tab === "all" || tab === key;

  return (
    <div className="mx-auto w-full max-w-[1220px] space-y-6">
      {/* ============================================================
          1. SETTINGS HEADER
      ============================================================ */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, ease: STUDIO_EASE }}
        className="gradient-border-card hero-animated-mesh relative overflow-hidden rounded-[24px] border border-white/[0.085] p-6 sm:p-8"
      >
        <div className="studio-noise pointer-events-none absolute inset-0 opacity-75" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <p className="studio-eyebrow text-[#98F1FB]">System Configuration Center</p>
            <h2 className="text-electric-gradient text-[28px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[34px]">
              Settings
            </h2>
            <p className="max-w-xl text-[13.5px] text-studio-silver/90">
              Monitor live AI engines, YouTube OAuth permissions, storage diagnostics, and workspace defaults. API secrets remain strictly in{" "}
              <code className="font-mono text-studio-white">backend/.env</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <StatusBadge tone={isOperational ? "emerald" : "amber"} dot pulse={isOperational}>
              {isOperational ? "All Systems Operational" : loading ? "Checking…" : "Degraded"}
            </StatusBadge>
            <button
              type="button"
              onClick={() => void loadAll(undefined, true)}
              disabled={refreshing}
              className="studio-btn-secondary py-2 text-[12px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {lastRefreshed ? `Synced ${lastRefreshed}` : "Refresh"}
            </button>
          </div>
        </div>
      </motion.section>

      {/* Section Tabs */}
      <div className="flex items-center gap-5 overflow-x-auto border-b border-white/[0.07]">
        {(
          [
            { id: "all", label: "Overview" },
            { id: "general", label: "General" },
            { id: "ai", label: "AI Engines" },
            { id: "youtube", label: "YouTube" },
            { id: "security", label: "Security" },
            { id: "storage", label: "Storage" },
            { id: "processing", label: "Processing" },
          ] as const
        ).map(({ id, label }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`relative shrink-0 pb-3 text-[13px] font-medium transition-colors ${
                active ? "text-studio-white" : "text-studio-muted hover:text-studio-silver"
              }`}
            >
              {label}
              {active && (
                <motion.span
                  layoutId="settings-active-tab"
                  transition={STUDIO_SPRING}
                  className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-gradient-to-r from-brand-purple to-brand-cyan"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Notification Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={`flex items-start justify-between gap-2 rounded-xl border px-4 py-3 text-[12.5px] ${
              feedback.tone === "success"
                ? "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-100"
                : "border-rose-400/25 bg-rose-400/[0.08] text-rose-100"
            }`}
          >
            <span className="flex items-start gap-2.5">
              {feedback.tone === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              <span>{feedback.message}</span>
            </span>
            <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notification" className="opacity-70 hover:opacity-100">
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ============================================================
          SECTIONS GRID
      ============================================================ */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 2. GENERAL SETTINGS */}
        {showSection("general") && (
          <SettingsCard
            icon={Settings2}
            accent="blue"
            title="General Settings"
            subtitle="Theme, workspace defaults, and backend timezone"
          >
            <ReadonlyRow label="Application Theme" desc="Approved obsidian, midnight navy, violet & cyan" value="Creator Studio" />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="studio-eyebrow mb-1.5 flex items-center gap-1">
                  <Globe className="h-3 w-3" /> Default Language
                </label>
                <select
                  value={localPrefs.defaultLanguage}
                  onChange={(e) => handleSaveLocalPrefs({ ...localPrefs, defaultLanguage: e.target.value as AllowedLanguage })}
                  className="studio-input py-2 text-[12.5px]"
                >
                  <option value="auto">Auto Detect</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                </select>
              </div>

              <div>
                <label className="studio-eyebrow mb-1.5 block">Default Clip Duration</label>
                <select
                  value={localPrefs.defaultDuration}
                  onChange={(e) => handleSaveLocalPrefs({ ...localPrefs, defaultDuration: Number(e.target.value) as AllowedClipDuration })}
                  className="studio-input py-2 text-[12.5px]"
                >
                  <option value={15}>15 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={45}>45 seconds</option>
                  <option value={60}>60 seconds</option>
                </select>
              </div>

              <div>
                <label className="studio-eyebrow mb-1.5 block">Default Clip Count</label>
                <select
                  value={localPrefs.defaultClipCount}
                  onChange={(e) => handleSaveLocalPrefs({ ...localPrefs, defaultClipCount: Number(e.target.value) })}
                  className="studio-input py-2 text-[12.5px]"
                >
                  <option value={2}>2 Shorts</option>
                  <option value={5}>5 Shorts</option>
                  <option value={10}>10 Shorts</option>
                </select>
              </div>

              <div>
                <label className="studio-eyebrow mb-1.5 block">Backend Timezone</label>
                <select
                  value={pubSettings?.timezone_name ?? "Asia/Kolkata"}
                  disabled={!pubSettings}
                  onChange={(e) => pubSettings && setPubSettings({ ...pubSettings, timezone_name: e.target.value })}
                  className="studio-input py-2 text-[12.5px]"
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>{tz}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <Bell className="h-4 w-4 text-brand-cyan" />
                <div>
                  <p className="text-[12.5px] font-medium text-studio-white">Studio Notifications</p>
                  <p className="text-[10.5px] text-studio-dim">Saved in browser workspace</p>
                </div>
              </div>
              <SpringSwitch
                checked={localPrefs.notificationsEnabled}
                onChange={(v) => handleSaveLocalPrefs({ ...localPrefs, notificationsEnabled: v })}
              />
            </div>

            {pubSettings && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={savingBackend}
                  onClick={() => void handleSavePublishingDefaults()}
                  className="studio-btn-secondary py-1.5 text-[12px]"
                >
                  {savingBackend ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Timezone to Backend
                </button>
              </div>
            )}
          </SettingsCard>
        )}

        {/* 3. AI ENGINE CONFIGURATION */}
        {showSection("ai") && (
          <SettingsCard
            icon={Sparkles}
            accent="violet"
            title="AI Engine Configuration"
            subtitle="Live availability from /api/health (no secrets exposed)"
          >
            <EngineCard
              name="Google Gemini API"
              meta="Highlight detection & AI metadata · GEMINI_API_KEY"
              ok={Boolean(health?.integrations.gemini_configured)}
              checking={checkingEngine === "gemini"}
              buttonLabel="Verify Config"
              onCheck={() => void handleCheckEngine("gemini", "Google Gemini API")}
            />
            <EngineCard
              name="Whisper Transcription"
              meta="faster-whisper · Auto / English / Hindi (CPU int8)"
              ok={Boolean(health?.checks.whisper_available)}
              checking={checkingEngine === "whisper"}
              buttonLabel="Check Engine"
              onCheck={() => void handleCheckEngine("whisper", "Whisper")}
            />
            <EngineCard
              name="FFmpeg Video Renderer"
              meta="1080×1920 H.264 / AAC / libass animated subtitles"
              ok={Boolean(health?.checks.ffmpeg_available)}
              checking={checkingEngine === "ffmpeg"}
              buttonLabel="Check Binary"
              onCheck={() => void handleCheckEngine("ffmpeg", "FFmpeg")}
            />
          </SettingsCard>
        )}

        {/* 4. YOUTUBE INTEGRATION */}
        {showSection("youtube") && (
          <SettingsCard
            icon={Youtube}
            accent="coral"
            title="YouTube Integration"
            subtitle="OAuth 2.0 channel profile and Data API v3 metadata access"
          >
            {isConnected && channel ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-studio-sidebar/85 p-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <ChannelAvatar
                    src={channel.avatar_url ?? channel.channel_thumbnail_url}
                    name={channel.channel_name}
                    sizeClass="h-11 w-11"
                    borderClass="border border-brand-cyan/50"
                    fallbackIconClass="h-5 w-5"
                    showConnectedDot
                    dotClass="h-3 w-3"
                    connected
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold text-studio-white">{channel.channel_name}</p>
                    <p className="truncate font-mono text-[10.5px] text-studio-muted">{channel.youtube_channel_id}</p>
                  </div>
                </div>
                <StatusBadge tone="emerald" dot>Connected</StatusBadge>
              </div>
            ) : (
              <div className="rounded-xl border border-[#F2C46D]/25 bg-[#F2C46D]/[0.06] px-3.5 py-3 text-[12px] text-[#FAD996]">
                No YouTube channel is currently connected.
              </div>
            )}

            <FlagRow label="YouTube Data API v3" envKey="YOUTUBE_API_KEY" ok={Boolean(settings?.integrations.youtube_api_configured)} />
            <FlagRow label="Google OAuth Verification" envKey="GOOGLE_CLIENT_ID / SECRET" ok={Boolean(settings?.integrations.google_oauth_configured && isConnected)} />
            <FlagRow label="Upload Permission" envKey="youtube.upload scope" ok={isConnected && hasUploadScope} />

            <div className="flex justify-end pt-1">
              <a href="/?page=youtube-channel" className="studio-btn-secondary py-1.5 text-[12px]">
                Manage / Reconnect Channel
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </SettingsCard>
        )}

        {/* 5. SECURITY CENTER */}
        {showSection("security") && (
          <SettingsCard
            icon={ShieldCheck}
            accent="mint"
            title="Security Center"
            subtitle="Configured / Missing / Error status only — secrets stay hidden"
          >
            <FlagRow label="Application Authentication" envKey="HttpOnly SameSite=Lax session cookie" ok={sessionActive} />
            <FlagRow label="OAuth Token Encryption" envKey="TOKEN_ENCRYPTION_KEY (Fernet)" ok={Boolean(settings?.integrations.token_encryption_configured)} />
            <FlagRow label="Application Secret Key" envKey="APP_SECRET_KEY" ok={Boolean(settings?.integrations.secret_key_configured)} />
            <FlagRow label="Environment API Secrets" envKey="backend/.env (never sent to frontend)" ok={Boolean(settings?.integrations.gemini_configured && settings?.integrations.youtube_api_configured && settings?.integrations.google_oauth_configured)} />
            <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-studio-sidebar/75 px-3.5 py-2.5 text-[11.5px] text-studio-muted">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-cyan" />
              <span>Git secret protection rules exclude <code className="font-mono">.env</code>, <code className="font-mono">.env.*</code>, database files, and local media via <code className="font-mono">.gitignore</code>.</span>
            </div>
          </SettingsCard>
        )}

        {/* 6. STORAGE & MEDIA LIBRARY */}
        {showSection("storage") && (
          <SettingsCard
            icon={FolderOpen}
            accent="cyan"
            title="Storage & Media Library"
            subtitle="Real SQLite database and authorized media counts"
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                <p className="studio-eyebrow">Source Videos</p>
                <p className="mt-1.5 text-[24px] font-bold tabular-nums text-studio-white">
                  {summary?.total_videos ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                <p className="studio-eyebrow">Generated Clips</p>
                <p className="mt-1.5 text-[24px] font-bold tabular-nums text-studio-white">
                  {summary?.generated_clips ?? 0}
                </p>
              </div>
            </div>

            <FlagRow
              label="Database Status"
              envKey={`${settings?.database_engine ?? "SQLite"} (WAL mode)`}
              ok={health?.checks.database === "connected"}
            />
            <ReadonlyRow
              label="Storage Directory"
              desc="Authorized original source recordings"
              value={`backend/data/${settings?.media_library_dir_name ?? "media_library"}`}
              mono
            />
            <FlagRow
              label="Media Library Ready"
              envKey="Writable local directory check"
              ok={Boolean(health?.checks.media_library_ready)}
            />

            <div className="flex justify-end pt-1">
              <a href="/?page=new-video" className="studio-btn-secondary py-1.5 text-[12px]">
                Open Media Library
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </SettingsCard>
        )}

        {/* 7. PROCESSING CONFIGURATION */}
        {showSection("processing") && (
          <SettingsCard
            icon={Cpu}
            accent="magenta"
            title="Processing Configuration"
            subtitle="Vertical Shorts output spec & persistent publishing defaults"
          >
            <ReadonlyRow label="Output Resolution" desc="Vertical YouTube Shorts standard" value="1080×1920" mono />
            <ReadonlyRow label="Video Format & Audio" desc="Universal streaming compatibility" value="MP4 (H.264 / AAC)" mono />
            <ReadonlyRow label="Default Aspect Ratio" desc="Center Crop or Blur Fit framing" value="9:16" mono />
            <ReadonlyRow label="Subtitles Engine" desc="Synchronized word-highlighted captions" value="ASS (libass)" mono />

            {hardware && (
              <div className="space-y-2 border-t border-white/[0.06] pt-3">
                <p className="studio-eyebrow">Detected Hardware & Mode</p>
                <ReadonlyRow
                  label="CPU"
                  desc={`${hardware.physical_cores} cores / ${hardware.logical_processors} threads`}
                  value={hardware.cpu_model}
                />
                <ReadonlyRow
                  label="System RAM"
                  desc={`App RSS: ${hardware.process_rss_mb.toFixed(0)} MB (Peak ${hardware.process_peak_rss_mb.toFixed(0)} MB)`}
                  value={`${hardware.available_ram_gb.toFixed(2)} / ${hardware.total_ram_gb.toFixed(2)} GB free`}
                  mono
                />
                <ReadonlyRow
                  label="GPU / CUDA"
                  desc={hardware.cuda_available ? `${hardware.cuda_device_count} CUDA device(s)` : "CUDA unavailable — CPU/QSV mode"}
                  value={hardware.gpus.join(", ") || "None detected"}
                />
                <ReadonlyRow
                  label="Verified Encoder"
                  desc={`Active workers: ${hardware.active_heavy_jobs}/${hardware.max_concurrent_jobs} (8 GB safe limit)`}
                  value={hardware.recommended_encoder}
                  mono
                />

                <div className="pt-1">
                  <p className="studio-eyebrow mb-1.5">Processing Mode (Default: Fast)</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: "fast", label: "Fast Mode", sub: "Recommended" },
                        { id: "balanced", label: "Balanced", sub: "beam=3" },
                        { id: "high_quality", label: "High Quality", sub: "beam=5" },
                      ] as Array<{ id: ProcessingMode; label: string; sub: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={savingMode}
                        onClick={() => {
                          setSavingMode(true);
                          void api
                            .updateProcessingSettings(opt.id)
                            .then((saved) => {
                              setHardware((prev) => (prev ? { ...prev, processing_mode: saved.processing_mode } : prev));
                              setFeedback({ tone: "success", message: `Processing mode saved: ${opt.label}.` });
                            })
                            .catch((err) => {
                              setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Failed to save processing mode." });
                            })
                            .finally(() => setSavingMode(false));
                        }}
                        className={`rounded-xl border px-2 py-2 text-center transition ${
                          hardware.processing_mode === opt.id
                            ? "border-brand-cyan/70 bg-brand-cyan/18 text-white"
                            : "border-white/[0.08] bg-studio-sidebar text-studio-muted hover:border-white/[0.16] hover:text-studio-white"
                        }`}
                      >
                        <p className="text-[12px] font-semibold">{opt.label}</p>
                        <p className="text-[9.5px] text-studio-dim">{opt.sub}</p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {pubSettings && (
              <div className="grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-3">
                <div>
                  <label className="studio-eyebrow mb-1 block">Daily Upload Cap</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={pubSettings.max_uploads_per_day}
                    onChange={(e) =>
                      setPubSettings({
                        ...pubSettings,
                        max_uploads_per_day: Math.max(1, Math.min(20, Number(e.target.value) || 2)),
                      })
                    }
                    className="studio-input py-1.5 font-mono text-[12.5px]"
                  />
                </div>
                <div>
                  <label className="studio-eyebrow mb-1 block">Daily Publish Time</label>
                  <input
                    type="time"
                    value={pubSettings.daily_publish_time}
                    onChange={(e) => setPubSettings({ ...pubSettings, daily_publish_time: e.target.value })}
                    className="studio-input py-1.5 font-mono text-[12.5px]"
                  />
                </div>
              </div>
            )}

            {pubSettings && (
              <div className="flex items-center justify-between pt-1">
                <span className="flex items-center gap-1.5 text-[11px] text-studio-dim">
                  <Database className="h-3.5 w-3.5" /> Saved directly in SQLite
                </span>
                <button
                  type="button"
                  disabled={savingBackend}
                  onClick={() => void handleSavePublishingDefaults()}
                  className="studio-btn-primary py-1.5 text-[12px]"
                >
                  {savingBackend ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Defaults
                </button>
              </div>
            )}
          </SettingsCard>
        )}
      </div>

      {/* Footer Info Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.065] bg-studio-sidebar/65 px-5 py-3 text-[11.5px] text-studio-muted">
        <span>
          <strong className="text-studio-white">{health?.service ?? "ClipPulse AI"}</strong> · v{health?.version ?? "0.1.0"} · Phase {health?.phase ?? 5} · {settings?.environment ?? "development"}
        </span>
        <span className="font-mono text-studio-dim">No API keys or OAuth tokens exposed to frontend</span>
      </footer>
    </div>
  );
}

function SettingsCard({
  icon: Icon,
  accent = "cyan",
  title,
  subtitle,
  children,
}: {
  icon: LucideIcon;
  accent?: "blue" | "violet" | "coral" | "mint" | "cyan" | "magenta";
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const accentMap = {
    blue: { bar: "from-[#397BFF] to-[#21D5EA]", icon: "border-[#397BFF]/40 bg-[#397BFF]/18 text-[#B8D2FF]" },
    violet: { bar: "from-[#8657FF] to-[#E64EB5]", icon: "border-[#8657FF]/40 bg-[#8657FF]/20 text-[#DFD1FF]" },
    coral: { bar: "from-[#FF718A] to-[#F4BC59]", icon: "border-[#FF718A]/40 bg-[#FF718A]/18 text-[#FFB6C4]" },
    mint: { bar: "from-[#40D9A0] to-[#21D5EA]", icon: "border-[#40D9A0]/40 bg-[#40D9A0]/18 text-[#96F3D0]" },
    cyan: { bar: "from-[#21D5EA] to-[#397BFF]", icon: "border-[#21D5EA]/40 bg-[#21D5EA]/18 text-[#9DF4FF]" },
    magenta: { bar: "from-[#E64EB5] to-[#8657FF]", icon: "border-[#E64EB5]/40 bg-[#E64EB5]/18 text-[#FFA6E3]" },
  }[accent];

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, ease: STUDIO_EASE }}
      className="studio-card overflow-hidden space-y-3.5 p-6"
    >
      <span className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${accentMap.bar}`} />
      <div className="flex items-start gap-3 border-b border-white/[0.065] pb-3.5">
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${accentMap.icon}`}>
          <Icon className="h-4.5 w-4.5" />
        </div>
        <div>
          <h3 className="text-[15px] font-semibold text-studio-white">{title}</h3>
          <p className="text-[11.5px] text-studio-muted">{subtitle}</p>
        </div>
      </div>
      <div className="space-y-2.5">{children}</div>
    </motion.section>
  );
}

function EngineCard({
  name,
  meta,
  ok,
  checking,
  buttonLabel,
  onCheck,
}: {
  name: string;
  meta: string;
  ok: boolean;
  checking: boolean;
  buttonLabel: string;
  onCheck: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-[13px] font-semibold text-studio-white">{name}</p>
          <StatusBadge tone={ok ? "emerald" : "amber"} dot>
            {ok ? "Configured" : "Missing"}
          </StatusBadge>
        </div>
        <p className="mt-0.5 text-[11px] text-studio-dim">{meta}</p>
      </div>
      <button
        type="button"
        disabled={checking}
        onClick={onCheck}
        className="studio-btn-secondary py-1.5 text-[11.5px]"
      >
        <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} />
        {buttonLabel}
      </button>
    </div>
  );
}

function FlagRow({ label, envKey, ok }: { label: string; envKey: string; ok: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-3.5 py-2.5">
      <div className="flex items-center gap-2.5">
        <KeyRound className="h-3.5 w-3.5 shrink-0 text-studio-dim" />
        <div>
          <p className="text-[12.5px] font-medium text-studio-white">{label}</p>
          <p className="font-mono text-[10.5px] text-studio-dim">{envKey}</p>
        </div>
      </div>
      <StatusBadge tone={ok ? "emerald" : "amber"} dot>
        {ok ? "Configured" : "Missing"}
      </StatusBadge>
    </div>
  );
}

function ReadonlyRow({
  label,
  desc,
  value,
  mono = false,
}: {
  label: string;
  desc: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="text-[12.5px] font-medium text-studio-white">{label}</p>
        <p className="text-[10.5px] text-studio-dim">{desc}</p>
      </div>
      <span className={`shrink-0 text-[12px] font-semibold text-studio-silver ${mono ? "font-mono" : ""}`}>
        {value}
      </span>
    </div>
  );
}

function SpringSwitch({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors ${
        checked ? "border-brand-cyan/60 bg-gradient-to-r from-brand-purple to-brand-cyan" : "border-white/[0.14] bg-studio-bg"
      }`}
    >
      <motion.span layout transition={STUDIO_SPRING} className={`h-4 w-4 rounded-full bg-white shadow ${checked ? "ml-auto" : "mr-auto"}`} />
    </button>
  );
}
