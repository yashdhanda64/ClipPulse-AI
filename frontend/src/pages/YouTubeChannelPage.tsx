import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Film,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlink,
  UploadCloud,
  Users,
  Video,
  X,
  Youtube,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ChannelAvatar } from "../components/ChannelAvatar";
import { CopyButton } from "../components/CopyButton";
import { CountUpNumber } from "../components/CountUpNumber";
import { EmptyState } from "../components/EmptyState";
import { STUDIO_EASE, STUDIO_SPRING } from "../components/motion";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import { formatDate } from "../lib/youtube";
import type { UploadHistoryItem, YouTubeOAuthStatusResponse } from "../types/api";

interface YouTubeChannelPageProps {
  onConnectionChanged?: () => void;
}

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google authorization was cancelled or denied.",
  missing_code_or_state: "OAuth callback was missing code or state.",
  missing_session: "Session cookie missing. Open http://127.0.0.1:5173 and retry.",
  invalid_state: "OAuth state validation failed. Please reconnect.",
  state_already_used: "This authorization link was already used.",
  state_session_mismatch: "OAuth state did not match your active session.",
  state_expired: "OAuth session expired (10 min limit). Please try again.",
  token_exchange_failed: "Google rejected code exchange. Verify client credentials and redirect URI.",
  missing_refresh_token: "Google did not return a refresh token. Re-authorize the app in your Google Account.",
  no_channel_found: "This Google account has no YouTube channel.",
  encryption_error: "TOKEN_ENCRYPTION_KEY could not encrypt/decrypt stored tokens.",
};

export function YouTubeChannelPage({ onConnectionChanged }: YouTubeChannelPageProps) {
  const [status, setStatus] = useState<YouTubeOAuthStatusResponse | null>(null);
  const [uploads, setUploads] = useState<UploadHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingUploads, setLoadingUploads] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    try {
      await api.ensureSession(signal);
      const [statusRes, historyRes] = await Promise.allSettled([
        api.getYouTubeOAuthStatus(signal),
        api.getUploadHistory(signal),
      ]);
      if (statusRes.status === "fulfilled") {
        setStatus(statusRes.value);
      } else if (!(statusRes.reason instanceof DOMException && statusRes.reason.name === "AbortError")) {
        setFeedback({
          tone: "error",
          message: statusRes.reason instanceof Error ? statusRes.reason.message : "Failed to load channel status.",
        });
      }
      if (historyRes.status === "fulfilled") {
        setUploads(historyRes.value.items);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Failed to load account center." });
    } finally {
      setLoading(false);
      setLoadingUploads(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);

    const params = new URLSearchParams(window.location.search);
    const oauthResult = params.get("oauth");
    const oauthError = params.get("oauth_error");
    if (oauthResult === "connected") {
      setFeedback({ tone: "success", message: "YouTube channel connected via Google OAuth 2.0 (PKCE)." });
      onConnectionChanged?.();
      window.history.replaceState({}, "", window.location.pathname);
    } else if (oauthError) {
      setFeedback({ tone: "error", message: ERROR_MESSAGES[oauthError] ?? `Google OAuth failed (${oauthError}).` });
      window.history.replaceState({}, "", window.location.pathname);
    }
    return () => controller.abort();
  }, [loadData, onConnectionChanged]);

  const handleConnect = async () => {
    setConnecting(true);
    setFeedback(null);
    try {
      await api.ensureSession();
      const res = await api.startYouTubeOAuth();
      window.location.assign(res.authorization_url);
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Could not start OAuth." });
      setConnecting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setFeedback(null);
    try {
      await api.refreshYouTubeChannel();
      await loadData();
      onConnectionChanged?.();
      setFeedback({ tone: "success", message: "Channel data and avatar refreshed from the YouTube Data API." });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Refresh failed." });
    } finally {
      setRefreshing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setFeedback(null);
    try {
      const res = await api.disconnectYouTubeChannel();
      setConfirmDisconnect(false);
      await loadData();
      onConnectionChanged?.();
      setFeedback({ tone: "success", message: res.message });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Disconnect failed." });
    } finally {
      setDisconnecting(false);
    }
  };

  const channel = status?.channel;
  const connected = Boolean(channel?.connected);
  const avatarSrc = channel?.avatar_url ?? channel?.channel_thumbnail_url ?? null;
  const hasUploadScope = Boolean(
    channel?.oauth_scopes?.includes("https://www.googleapis.com/auth/youtube.upload"),
  );
  const hasReadScope = Boolean(
    channel?.oauth_scopes?.includes("https://www.googleapis.com/auth/youtube.readonly"),
  );

  return (
    <div className="mx-auto w-full max-w-[1220px] space-y-6">
      {/* Notification Toast/Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: STUDIO_EASE }}
            className={`flex items-start justify-between gap-3 rounded-2xl border p-4 text-[13px] ${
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
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Dismiss notification"
              className="opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ============================================================
          1. PREMIUM CHANNEL PROFILE HEADER
      ============================================================ */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, ease: STUDIO_EASE }}
        className="gradient-border-card overflow-hidden rounded-[24px] border border-white/[0.08] bg-studio-card/90 shadow-card"
      >
        {/* Vibrant V6 Gradient Header Banner */}
        <div
          className="relative h-32 border-b border-white/[0.08] sm:h-40"
          style={{
            background:
              "radial-gradient(ellipse 58% 115% at 12% 100%, rgba(134,87,255,0.42), transparent 62%), radial-gradient(ellipse 52% 95% at 88% 0%, rgba(33,213,234,0.34), transparent 60%), radial-gradient(ellipse 46% 75% at 52% 20%, rgba(230,78,181,0.22), transparent 62%), linear-gradient(155deg, #171B3D 0%, #0D1128 60%, #080B19 100%)",
          }}
        >
          <div className="studio-noise pointer-events-none absolute inset-0 opacity-80" aria-hidden="true" />
          <div className="relative flex h-full items-start justify-between p-5 sm:px-8 sm:pt-6">
            <div>
              <p className="studio-eyebrow text-[#98F1FB]">Creator Account Center</p>
              <p className="mt-1 text-[12px] text-studio-silver/80">
                Verified YouTube channel &amp; OAuth 2.0 publishing identity
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {connected && (
                <StatusBadge tone="cyan">
                  <ShieldCheck className="h-3 w-3" />
                  OAuth Verified
                </StatusBadge>
              )}
              <StatusBadge tone={connected ? "emerald" : "amber"} dot pulse={connected}>
                {connected ? "Connected" : "Disconnected"}
              </StatusBadge>
            </div>
          </div>
        </div>

        {/* Profile Identity Row */}
        <div className="px-6 pb-7 sm:px-8">
          {loading ? (
            <div className="-mt-14 flex items-end gap-5">
              <div className="h-28 w-28 animate-pulse rounded-full border-4 border-studio-card bg-white/[0.08]" />
              <div className="mb-3 space-y-2">
                <div className="h-7 w-52 animate-pulse rounded bg-white/[0.08]" />
                <div className="h-4 w-36 animate-pulse rounded bg-white/[0.05]" />
              </div>
            </div>
          ) : connected && channel ? (
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6">
                {/* Large Circular Avatar with Subtle Rotating Conic Ring */}
                <motion.div
                  initial={{ opacity: 0, scale: 0.88 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={STUDIO_SPRING}
                  whileHover={{ scale: 1.04 }}
                  className="relative -mt-14 w-fit rounded-full p-[3px] shadow-[0_20px_48px_-16px_rgba(134,87,255,0.5)] sm:-mt-16"
                >
                  <span
                    aria-hidden="true"
                    className="avatar-ring-spin pointer-events-none absolute inset-0 rounded-full"
                    style={{
                      background:
                        "conic-gradient(from 0deg, #8657FF, #397BFF, #21D5EA, #40D9A0, #E64EB5, #8657FF)",
                    }}
                  />
                  <div className="relative z-10">
                    <ChannelAvatar
                      src={avatarSrc}
                      name={channel.channel_name}
                      sizeClass="h-24 w-24 sm:h-28 sm:w-28"
                      borderClass="border-[3px] border-studio-card"
                      fallbackIconClass="h-10 w-10"
                      showConnectedDot
                      dotClass="h-4 w-4 sm:h-5 sm:w-5"
                      connected={connected}
                    />
                  </div>
                </motion.div>

                <div className="space-y-2 pb-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-electric-gradient text-[28px] font-extrabold leading-none tracking-[-0.03em] sm:text-[34px]">
                      {channel.channel_name}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-studio-muted">
                    <span className="rounded-lg border border-white/[0.08] bg-studio-sidebar px-2.5 py-1 font-mono text-[11px] text-studio-silver">
                      {channel.youtube_channel_id}
                    </span>
                    {channel.youtube_channel_id && (
                      <CopyButton text={channel.youtube_channel_id} label="Copy ID" />
                    )}
                    <span className="hidden text-studio-dim sm:inline">·</span>
                    <span>Connected {formatDate(channel.connected_at)}</span>
                  </div>
                </div>
              </div>

              {/* Header Primary Actions */}
              <div className="flex flex-wrap items-center gap-2.5 pb-1">
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={refreshing}
                  className="studio-btn-secondary py-2 text-[12.5px]"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                  Refresh Channel Data
                </button>
                {channel.youtube_channel_id && (
                  <a
                    href={`https://www.youtube.com/channel/${channel.youtube_channel_id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-btn-primary py-2 text-[12.5px]"
                  >
                    <Youtube className="h-4 w-4" />
                    Open Channel
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-5 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-studio-sidebar text-studio-muted">
                  <UploadCloud className="h-7 w-7" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-[20px] font-bold text-studio-white">No YouTube Channel Connected</h2>
                  <p className="max-w-lg text-[13px] text-studio-muted">
                    Authorize your Google account using OAuth 2.0 Web Server flow with PKCE to view your real channel profile and publish approved Shorts.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleConnect()}
                disabled={connecting || !status?.ready_to_connect}
                className="studio-btn-primary shrink-0 px-6 py-2.5"
              >
                {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Youtube className="h-4 w-4" />}
                Connect YouTube
              </button>
            </div>
          )}
        </div>
      </motion.section>

      {/* ============================================================
          2. CHANNEL ANALYTICS (Real API Data Only)
      ============================================================ */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AnalyticsTile
          icon={Users}
          accent="cyan"
          label="Subscribers"
          numericValue={connected ? channel?.subscriber_count : null}
          value={
            connected && channel?.subscriber_count !== null && channel?.subscriber_count !== undefined
              ? channel.subscriber_count.toLocaleString()
              : "Not Available"
          }
          subtitle="From YouTube statistics"
        />
        <AnalyticsTile
          icon={Video}
          accent="violet"
          label="Total Videos"
          numericValue={connected ? channel?.video_count : null}
          value={
            connected && channel?.video_count !== null && channel?.video_count !== undefined
              ? channel.video_count.toLocaleString()
              : "Not Available"
          }
          subtitle="Published on channel"
        />
        <AnalyticsTile
          icon={ShieldCheck}
          accent="emerald"
          label="Upload Scope"
          value={connected ? (hasUploadScope ? "Granted" : "Missing") : "Not Available"}
          subtitle="youtube.upload"
        />
        <AnalyticsTile
          icon={Clock}
          accent="neutral"
          label="Last Verified"
          value={connected && channel?.updated_at ? formatDate(channel.updated_at) : "Not Available"}
          subtitle="Last API profile sync"
          smallValue
        />
      </section>

      {/* ============================================================
          3. CONNECTION MANAGEMENT & PERMISSIONS
      ============================================================ */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Connection Status Card */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05, ease: STUDIO_EASE }}
          className="studio-card flex flex-col justify-between space-y-5 p-6 lg:col-span-7"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.065] pb-4">
              <div className="flex items-center gap-2.5">
                <KeyRound className="h-4.5 w-4.5 text-[#C4B0FF]" />
                <div>
                  <h3 className="text-[15.5px] font-semibold text-studio-white">Connection Management</h3>
                  <p className="text-[12px] text-studio-muted">Manage your Google OAuth 2.0 session and encrypted tokens.</p>
                </div>
              </div>
              <StatusBadge tone={connected ? "emerald" : "amber"} dot>
                {connected ? "Active Session" : "Disconnected"}
              </StatusBadge>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ConnectionRow
                label="Connected Account"
                value={connected && channel?.channel_name ? channel.channel_name : "None"}
                ok={connected}
              />
              <ConnectionRow
                label="Google OAuth Status"
                value={status?.google_oauth_configured ? (connected ? "Authorized (PKCE)" : "Ready to Connect") : "Not Configured"}
                ok={Boolean(status?.google_oauth_configured && connected)}
              />
              <ConnectionRow
                label="Upload Permission"
                value={connected && hasUploadScope ? "Granted" : "Missing"}
                ok={connected && hasUploadScope}
              />
              <ConnectionRow
                label="Read-Only Permission"
                value={connected && hasReadScope ? "Granted" : "Missing"}
                ok={connected && hasReadScope}
              />
            </div>

            <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">
                  <Lock className="h-3 w-3" /> Authorized Callback URI
                </span>
                <CopyButton text={status?.redirect_uri ?? "http://127.0.0.1:8000/api/auth/youtube/callback"} label="Copy" />
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-studio-silver">
                {status?.redirect_uri ?? "http://127.0.0.1:8000/api/auth/youtube/callback"}
              </p>
            </div>

            {!status?.ready_to_connect && (
              <div className="flex items-start gap-2 rounded-xl border border-[#F2C46D]/25 bg-[#F2C46D]/[0.07] p-3 text-[12px] text-[#FAD996]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p>Complete OAuth variables in <code className="font-mono">backend/.env</code> to enable connection.</p>
              </div>
            )}
          </div>

          {/* Functional Management Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 border-t border-white/[0.065] pt-4">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing || !connected}
              className="studio-btn-secondary py-2 text-[12.5px]"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              Refresh Channel Data
            </button>
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={connecting || !status?.ready_to_connect}
              className="studio-btn-primary py-2 text-[12.5px]"
            >
              {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Youtube className="h-4 w-4" />}
              {connected ? "Reconnect YouTube" : "Connect YouTube"}
            </button>
            {connected && (
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-400/[0.07] px-4 py-2 text-[12.5px] font-medium text-rose-200 transition hover:bg-rose-400/15"
              >
                <Unlink className="h-4 w-4" />
                Disconnect YouTube
              </button>
            )}
          </div>
        </motion.div>

        {/* Channel Card Preview (displays real avatar_url & details) */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.1, ease: STUDIO_EASE }}
          className="studio-card flex flex-col justify-between space-y-5 p-6 lg:col-span-5"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-white/[0.065] pb-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4.5 w-4.5 text-brand-cyan" />
                <h3 className="text-[15.5px] font-semibold text-studio-white">Permission Details</h3>
              </div>
              <StatusBadge tone={status?.token_encryption_configured ? "emerald" : "amber"} dot>
                {status?.token_encryption_configured ? "Fernet Encrypted" : "Key Missing"}
              </StatusBadge>
            </div>

            {connected && channel && (
              <div className="flex items-center gap-3.5 rounded-xl border border-white/[0.07] bg-studio-sidebar/80 p-3.5">
                <ChannelAvatar
                  src={avatarSrc}
                  name={channel.channel_name}
                  sizeClass="h-12 w-12"
                  borderClass="border border-brand-cyan/45"
                  fallbackIconClass="h-5 w-5"
                  showConnectedDot
                  dotClass="h-3 w-3"
                  connected={connected}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold text-studio-white">{channel.channel_name}</p>
                  <p className="truncate font-mono text-[11px] text-studio-muted">{channel.youtube_channel_id}</p>
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              <ScopeCard
                scope="https://www.googleapis.com/auth/youtube.readonly"
                description="Reads channel name, profile avatar, ID, subscriber count, and video count."
                granted={connected && hasReadScope}
              />
              <ScopeCard
                scope="https://www.googleapis.com/auth/youtube.upload"
                description="Enables resumable Shorts uploads when you approve and publish clips."
                granted={connected && hasUploadScope}
              />
            </div>
          </div>

          <p className="text-[11.5px] leading-relaxed text-studio-dim">
            OAuth refresh tokens remain encrypted server-side in SQLite and are never exposed to frontend requests.
          </p>
        </motion.div>
      </section>

      {/* ============================================================
          4. RECENT UPLOADS (Real Upload History from SQLite)
      ============================================================ */}
      <section className="studio-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.065] px-6 py-4">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-brand-cyan" />
            <h3 className="text-[15px] font-semibold text-studio-white">Recent Uploads</h3>
          </div>
          <StatusBadge tone="neutral">{uploads.length} records</StatusBadge>
        </div>

        {loadingUploads ? (
          <div className="space-y-3 p-6">
            {[1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-white/[0.04]" />
            ))}
          </div>
        ) : uploads.length === 0 ? (
          <EmptyState
            icon={UploadCloud}
            title="No Shorts uploaded yet"
            description="Approved Shorts published through Shorts Studio or Auto Publishing will appear here with real thumbnails, privacy status, and YouTube links."
          />
        ) : (
          <div className="divide-y divide-white/[0.055]">
            {uploads.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 px-6 py-4 transition hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-white/[0.09] bg-black">
                    {item.thumbnail_url ? (
                      <img src={item.thumbnail_url} alt={item.title} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-studio-dim">
                        <Youtube className="h-5 w-5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-[13.5px] font-semibold text-studio-white">{item.title}</p>
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-studio-muted">
                      <span>{item.completed_at_ist ?? formatDate(item.completed_at ?? item.created_at)}</span>
                      <span className="text-studio-dim">·</span>
                      <span className="font-mono text-studio-silver">{item.youtube_video_id ?? "Pending ID"}</span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 self-end sm:self-center">
                  <StatusBadge tone="neutral">{item.privacy_status}</StatusBadge>
                  <StatusBadge
                    tone={
                      item.status === "uploaded"
                        ? "emerald"
                        : item.status === "failed"
                          ? "rose"
                          : "cyan"
                    }
                    dot
                  >
                    {item.status}
                  </StatusBadge>
                  {item.youtube_video_url && (
                    <a
                      href={item.youtube_video_url}
                      target="_blank"
                      rel="noreferrer"
                      className="studio-btn-secondary py-1.5 text-[11.5px]"
                    >
                      Open on YouTube
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Disconnect Confirmation Modal */}
      <AnimatePresence>
        {confirmDisconnect && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmDisconnect(false)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.2, ease: STUDIO_EASE }}
              className="studio-card relative z-10 w-full max-w-md space-y-4 p-6"
            >
              <h3 className="text-[17px] font-bold text-studio-white">
                Disconnect {channel?.channel_name ?? "YouTube Channel"}?
              </h3>
              <p className="text-[13px] leading-relaxed text-studio-muted">
                This attempts to revoke your OAuth refresh token at Google and deletes the encrypted token record from SQLite. You can reconnect anytime.
              </p>
              <div className="flex justify-end gap-2.5 pt-2">
                <button type="button" onClick={() => setConfirmDisconnect(false)} className="studio-btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  disabled={disconnecting}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-500/85 px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {disconnecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlink className="h-4 w-4" />}
                  Disconnect YouTube
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AnalyticsTile({
  icon: Icon,
  accent,
  label,
  value,
  numericValue,
  subtitle,
  smallValue = false,
}: {
  icon: typeof Users;
  accent: "cyan" | "violet" | "emerald" | "neutral";
  label: string;
  value: string;
  numericValue?: number | null;
  subtitle: string;
  smallValue?: boolean;
}) {
  const iconTone =
    accent === "cyan"
      ? "border-[#21D5EA]/45 bg-[#21D5EA]/18 text-[#9DF4FF] shadow-[0_0_18px_-6px_rgba(33,213,234,0.55)]"
      : accent === "violet"
        ? "border-[#8657FF]/45 bg-[#8657FF]/22 text-[#DFD1FF] shadow-[0_0_18px_-6px_rgba(134,87,255,0.6)]"
        : accent === "emerald"
          ? "border-[#40D9A0]/45 bg-[#40D9A0]/18 text-[#96F3D0] shadow-[0_0_18px_-6px_rgba(64,217,160,0.55)]"
          : "border-[#F4BC59]/45 bg-[#F4BC59]/18 text-[#FFE0A0] shadow-[0_0_18px_-6px_rgba(244,188,89,0.5)]";

  const topBar =
    accent === "cyan"
      ? "from-[#397BFF] to-[#21D5EA]"
      : accent === "violet"
        ? "from-[#8657FF] to-[#E64EB5]"
        : accent === "emerald"
          ? "from-[#40D9A0] to-[#21D5EA]"
          : "from-[#F4BC59] to-[#FF718A]";

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.2, ease: STUDIO_EASE }}
      className="studio-card overflow-hidden p-5"
    >
      <span className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${topBar}`} />
      <div className="flex items-start justify-between gap-2">
        <p className="studio-eyebrow">{label}</p>
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg border ${iconTone}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <p
        className={`mt-3 font-bold tabular-nums tracking-[-0.02em] ${
          value === "Not Available"
            ? "text-[16px] text-studio-dim"
            : smallValue
              ? "text-[15px] text-studio-white"
              : "text-[26px] leading-none text-studio-white"
        }`}
      >
        {numericValue !== null && numericValue !== undefined ? (
          <CountUpNumber value={numericValue} />
        ) : (
          value
        )}
      </p>
      <p className="mt-2 text-[11.5px] text-studio-muted">{subtitle}</p>
    </motion.div>
  );
}

function ConnectionRow({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-4 py-3">
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-studio-dim">{label}</p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-semibold text-studio-white">{value}</span>
        <span className={`h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-[#F2C46D]"}`} />
      </div>
    </div>
  );
}

function ScopeCard({ scope, description, granted }: { scope: string; description: string; granted: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all font-mono text-[10.5px] text-studio-white">{scope}</span>
        <StatusBadge tone={granted ? "emerald" : "neutral"} dot>
          {granted ? "Granted" : "Required"}
        </StatusBadge>
      </div>
      <p className="mt-1.5 text-[11.5px] text-studio-muted">{description}</p>
    </div>
  );
}
