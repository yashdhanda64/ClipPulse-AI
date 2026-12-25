import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  History,
  Loader2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  Youtube,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChannelAvatar } from "../components/ChannelAvatar";
import { CountUpNumber } from "../components/CountUpNumber";
import { EmptyState } from "../components/EmptyState";
import { STUDIO_EASE, STUDIO_SPRING } from "../components/motion";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import type {
  NavPage,
  PrivacyStatus,
  PublishableClipItem,
  PublishingOverviewResponse,
  PublishingSettings,
  UploadHistoryItem,
} from "../types/api";

interface AutoPublishingPageProps {
  initialTabRequest?: { tab: "queue" | "settings"; seq: number } | null;
  onNavigate?: (page: NavPage) => void;
  onPublishingChanged?: () => void;
}

type AutoTab = "queue" | "calendar" | "settings" | "history";
type CalendarView = "month" | "week" | "day";
type HistoryStatusFilter = "all" | "uploaded" | "scheduled" | "failed";

const CATEGORIES = [
  { id: "20", label: "Gaming" },
  { id: "22", label: "People & Blogs" },
  { id: "24", label: "Entertainment" },
  { id: "26", label: "Howto & Style" },
  { id: "27", label: "Education" },
  { id: "28", label: "Science & Tech" },
];

const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Asia/Dubai",
  "Asia/Singapore",
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function deleteUploadJobReal(jobId: number): Promise<void> {
  const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
  const res = await fetch(`${base}/api/publishing/jobs/${jobId}`, {
    method: "DELETE",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!res.ok && res.status !== 204) {
    let msg = `Failed to remove job (${res.status}).`;
    try {
      const body = await res.json();
      if (body?.detail?.message) msg = body.detail.message;
      else if (typeof body?.detail === "string") msg = body.detail;
    } catch {
      // ignore parse error
    }
    throw new Error(msg);
  }
}

function dateKeyInTz(date: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function AutoPublishingPage({
  initialTabRequest,
  onNavigate,
  onPublishingChanged,
}: AutoPublishingPageProps) {
  const [tab, setTab] = useState<AutoTab>(() => initialTabRequest?.tab ?? "queue");

  useEffect(() => {
    if (initialTabRequest) {
      setTab(initialTabRequest.tab);
    }
  }, [initialTabRequest?.seq]);
  const [overview, setOverview] = useState<PublishingOverviewResponse | null>(null);
  const [history, setHistory] = useState<UploadHistoryItem[]>([]);
  const [settingsDraft, setSettingsDraft] = useState<PublishingSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmAllowPublicModal, setConfirmAllowPublicModal] = useState(false);

  // Calendar state
  const [calView, setCalView] = useState<CalendarView>("month");
  const [calAnchor, setCalAnchor] = useState(() => new Date());
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<PublishableClipItem | null>(null);
  const [rescheduleInput, setRescheduleInput] = useState("");
  const [rescheduling, setRescheduling] = useState(false);

  // History filters
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState<HistoryStatusFilter>("all");
  const [historyPrivacy, setHistoryPrivacy] = useState<"all" | PrivacyStatus>("all");

  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    try {
      await api.ensureSession(signal);
      const [ov, hist] = await Promise.all([
        api.getPublishingOverview(signal),
        api.getUploadHistory(signal),
      ]);
      setOverview(ov);
      setHistory(hist.items);
      setSettingsDraft((prev) => prev ?? ov.settings);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Failed to load publishing center." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  useEffect(() => {
    if (!overview?.clips.some((c) => c.upload_state === "uploading" || c.upload_state === "queued")) return;
    const timer = window.setInterval(() => {
      void loadData();
      onPublishingChanged?.();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [overview, loadData, onPublishingChanged]);

  const handleSaveSettings = async (next: PublishingSettings) => {
    setSavingSettings(true);
    setFeedback(null);
    try {
      const saved = await api.updatePublishingSettings(next);
      setSettingsDraft(saved);
      await loadData();
      onPublishingChanged?.();
      setFeedback({
        tone: "success",
        message: `Settings saved — Auto Publishing: ${saved.auto_publish_enabled ? "ON" : "OFF"} · Allow Public Publishing: ${saved.allow_public_publishing ? "ON" : "OFF"}.`,
      });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Failed to save settings." });
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePauseToggle = async () => {
    if (!overview) return;
    setFeedback(null);
    try {
      const updated = overview.settings.queue_paused
        ? await api.resumePublishingQueue()
        : await api.pausePublishingQueue();
      setSettingsDraft(updated);
      await loadData();
      setFeedback({
        tone: "success",
        message: updated.queue_paused ? "Publishing queue paused." : "Publishing queue resumed.",
      });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Failed to update queue state." });
    }
  };

  const tzName = overview?.settings.timezone_name || "Asia/Kolkata";

  const scheduledByDate = useMemo(() => {
    const map = new Map<string, PublishableClipItem[]>();
    for (const clip of overview?.clips ?? []) {
      if (!clip.scheduled_for_utc) continue;
      const dt = new Date(clip.scheduled_for_utc);
      if (Number.isNaN(dt.getTime())) continue;
      const key = dateKeyInTz(dt, tzName);
      map.set(key, [...(map.get(key) ?? []), clip]);
    }
    return map;
  }, [overview, tzName]);

  const nextScheduled = useMemo(() => {
    const upcoming = (overview?.clips ?? [])
      .filter((c) => c.scheduled_for_utc && c.upload_state === "scheduled")
      .sort((a, b) => new Date(a.scheduled_for_utc!).getTime() - new Date(b.scheduled_for_utc!).getTime());
    return upcoming[0] ?? null;
  }, [overview]);

  const totalPending = useMemo(() => {
    const c = overview?.counts;
    if (!c) return 0;
    return c.awaiting_upload + c.approved + c.uploading + c.scheduled;
  }, [overview]);

  const monthCells = useMemo(() => {
    const year = calAnchor.getFullYear();
    const month = calAnchor.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number | null; key: string }> = [];
    for (let i = 0; i < firstDay; i++) cells.push({ day: null, key: `empty-${i}` });
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        key: `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      });
    }
    return cells;
  }, [calAnchor]);

  const weekDays = useMemo(() => {
    const start = new Date(calAnchor);
    start.setDate(start.getDate() - start.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(start);
      dt.setDate(start.getDate() + i);
      return { date: dt, key: dateKeyInTz(dt, tzName) };
    });
  }, [calAnchor, tzName]);

  const activeDayKey = selectedDateKey ?? dateKeyInTz(calAnchor, tzName);
  const activeDayClips = scheduledByDate.get(activeDayKey) ?? [];

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return history.filter((item) => {
      if (historyStatus !== "all" && item.status !== historyStatus) return false;
      if (historyPrivacy !== "all" && item.privacy_status !== historyPrivacy) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.youtube_video_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [history, historySearch, historyStatus, historyPrivacy]);

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget || !rescheduleInput) return;
    setRescheduling(true);
    setFeedback(null);
    try {
      await api.scheduleClipUpload(rescheduleTarget.id, {
        title: rescheduleTarget.title,
        description: rescheduleTarget.description,
        hashtags: rescheduleTarget.hashtags,
        tags: rescheduleTarget.tags,
        category_id: rescheduleTarget.category_id,
        privacy_status: "private",
        made_for_kids: rescheduleTarget.made_for_kids,
        publish_at_local: rescheduleInput,
        timezone_name: tzName,
      });
      setRescheduleTarget(null);
      setRescheduleInput("");
      await loadData();
      onPublishingChanged?.();
      setFeedback({ tone: "success", message: "Upload rescheduled (set to private per YouTube publishAt rules)." });
    } catch (err) {
      setFeedback({ tone: "error", message: err instanceof Error ? err.message : "Reschedule failed." });
    } finally {
      setRescheduling(false);
    }
  };

  const shiftCalendar = (dir: -1 | 1) => {
    const next = new Date(calAnchor);
    if (calView === "month") next.setMonth(next.getMonth() + dir);
    else if (calView === "week") next.setDate(next.getDate() + dir * 7);
    else next.setDate(next.getDate() + dir);
    setCalAnchor(next);
    setSelectedDateKey(dateKeyInTz(next, tzName));
  };

  const channel = overview?.channel;
  const counts = overview?.counts;
  const queuePaused = Boolean(overview?.settings.queue_paused);
  const autoEnabled = Boolean(settingsDraft?.auto_publish_enabled);

  return (
    <div className="mx-auto w-full max-w-[1260px] space-y-6">
      {/* ============================================================
          1. AUTOMATION HERO SECTION
      ============================================================ */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, ease: STUDIO_EASE }}
        className="gradient-border-card hero-animated-mesh relative overflow-hidden rounded-[24px] border border-white/[0.085] p-6 sm:p-8"
      >
        <div className="studio-noise pointer-events-none absolute inset-0 opacity-75" aria-hidden="true" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {channel?.connected && (
                <button
                  type="button"
                  onClick={() => onNavigate?.("youtube-channel")}
                  className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-studio-bg/80 py-1 pl-1 pr-3 text-[12px] font-medium text-studio-white transition hover:border-brand-cyan/45"
                >
                  <ChannelAvatar
                    src={channel.avatar_url ?? channel.channel_thumbnail_url}
                    name={channel.channel_name}
                    sizeClass="h-6 w-6"
                    borderClass="border border-brand-cyan/45"
                    fallbackIconClass="h-3 w-3"
                    showConnectedDot
                    dotClass="h-2 w-2"
                    connected
                  />
                  <span>{channel.channel_name}</span>
                </button>
              )}
              <StatusBadge tone={autoEnabled && !queuePaused ? "emerald" : "amber"} dot pulse={autoEnabled && !queuePaused}>
                {queuePaused ? "Queue Paused" : autoEnabled ? "Automation Active" : "Auto Publish OFF (Safe Default)"}
              </StatusBadge>
              <StatusBadge
                tone={overview?.settings.allow_public_publishing ? "emerald" : "neutral"}
                dot
              >
                {overview?.settings.allow_public_publishing ? "Public: Allowed" : "Public: Locked"}
              </StatusBadge>
              <StatusBadge tone="neutral">
                {overview?.settings.uploads_used_today ?? 0} / {overview?.settings.max_uploads_per_day ?? 2} today
              </StatusBadge>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-electric-gradient text-[28px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[34px]">
                Auto Publishing
              </h2>
              <p className="max-w-xl text-[13.5px] text-studio-silver/90">
                Schedule and automate approved YouTube Shorts in <span className="font-mono text-studio-white">{tzName}</span> with manual approval protection and resumable uploads.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1 text-[12px] text-studio-muted">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4 text-brand-cyan" />
                Next upload:{" "}
                <strong className="font-medium text-studio-white">
                  {nextScheduled?.scheduled_for_ist ?? "None scheduled"}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-[#C4B0FF]" />
                Pending queue: <strong className="font-mono text-studio-white">{totalPending}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {settingsDraft && (
              <div className="flex items-center gap-3 rounded-xl border border-white/[0.1] bg-studio-bg/75 px-4 py-2.5 backdrop-blur-md">
                <div>
                  <p className="text-[12px] font-semibold text-studio-white">Automation</p>
                  <p className="text-[10.5px] text-studio-dim">{autoEnabled ? "Enabled" : "Disabled"}</p>
                </div>
                <SpringSwitch
                  checked={settingsDraft.auto_publish_enabled}
                  disabled={savingSettings}
                  onChange={(v) => {
                    const updated = { ...settingsDraft, auto_publish_enabled: v };
                    setSettingsDraft(updated);
                    void handleSaveSettings(updated);
                  }}
                />
              </div>
            )}

            <button type="button" onClick={() => void handlePauseToggle()} className="studio-btn-secondary py-2.5">
              {queuePaused ? <Play className="h-4 w-4 text-emerald-400" /> : <Pause className="h-4 w-4 text-[#F2C46D]" />}
              {queuePaused ? "Resume Queue" : "Pause Queue"}
            </button>
          </div>
        </div>
      </motion.section>

      {/* Channel Permission Guard */}
      {!loading && (!channel?.connected || !overview?.has_upload_scope) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F2C46D]/25 bg-[#F2C46D]/[0.07] p-4 text-[12.5px] text-[#FAD996]">
          <span className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            {!channel?.connected
              ? "Connect your YouTube channel before uploading or scheduling Shorts."
              : "Missing youtube.upload scope. Reconnect your YouTube channel to publish."}
          </span>
          <button type="button" onClick={() => onNavigate?.("youtube-channel")} className="studio-btn-secondary py-1.5 text-[12px]">
            Manage Channel
          </button>
        </div>
      )}

      {/* ============================================================
          2. PUBLISHING STATISTICS (4 Premium Real-Data Cards)
      ============================================================ */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard
          label="Pending Approval"
          value={counts?.awaiting_upload ?? 0}
          subtitle="Awaiting review"
          icon={Clock}
          accent="amber"
        />
        <MetricCard
          label="Scheduled Shorts"
          value={counts?.scheduled ?? 0}
          subtitle={`In ${tzName}`}
          icon={CalendarClock}
          accent="violet"
        />
        <MetricCard
          label="Successfully Uploaded"
          value={counts?.uploaded ?? 0}
          subtitle="Verified on YouTube"
          icon={CheckCircle2}
          accent="emerald"
        />
        <MetricCard
          label="Failed Uploads"
          value={counts?.failed ?? 0}
          subtitle="Eligible for retry"
          icon={AlertCircle}
          accent="rose"
        />
      </section>

      {/* Gliding Navigation Tabs */}
      <div className="flex items-center gap-6 overflow-x-auto border-b border-white/[0.07]">
        {(
          [
            { id: "queue", label: "Upload Queue", icon: UploadCloud },
            { id: "calendar", label: "Publishing Calendar", icon: Calendar },
            { id: "settings", label: "Automation Settings", icon: Settings2 },
            { id: "history", label: "Upload History", icon: History },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`relative flex shrink-0 items-center gap-2 pb-3 text-[13px] font-medium transition-colors ${
                active ? "text-studio-white" : "text-studio-muted hover:text-studio-silver"
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? "text-brand-cyan" : ""}`} />
              {label}
              {active && (
                <motion.span
                  layoutId="autopub-active-tab"
                  transition={STUDIO_SPRING}
                  className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-gradient-to-r from-brand-purple to-brand-cyan"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={`flex items-start justify-between gap-2 rounded-xl border p-3.5 text-[12.5px] ${
              feedback.tone === "success"
                ? "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-100"
                : "border-rose-400/25 bg-rose-400/[0.08] text-rose-100"
            }`}
          >
            <span className="flex items-start gap-2.5">
              {feedback.tone === "success" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />}
              <span>{feedback.message}</span>
            </span>
            <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notification" className="opacity-70 hover:opacity-100">
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ============================================================
          TAB 1: UPLOAD QUEUE
      ============================================================ */}
      {tab === "queue" && (
        <section className="space-y-4">
          {loading ? (
            <div className="studio-card h-44 animate-pulse" />
          ) : !overview || overview.clips.length === 0 ? (
            <div className="studio-card">
              <EmptyState
                icon={UploadCloud}
                title="Publishing queue is empty"
                description="Generate Shorts in Shorts Studio first. Every clip defaults to Private and stays protected by manual approval."
                action={
                  <button type="button" onClick={() => onNavigate?.("shorts-studio")} className="studio-btn-secondary">
                    Open Shorts Studio
                  </button>
                }
              />
            </div>
          ) : (
            overview.clips.map((clip) => (
              <QueueClipCard
                key={clip.id}
                clip={clip}
                channel={channel ?? null}
                settings={overview.settings}
                canUpload={Boolean(channel?.connected && overview.has_upload_scope)}
                onNotify={setFeedback}
                onOpenSettings={() => setTab("settings")}
                onReschedule={() => {
                  setRescheduleTarget(clip);
                  setRescheduleInput("");
                }}
                onChanged={() => {
                  void loadData();
                  onPublishingChanged?.();
                }}
              />
            ))
          )}
        </section>
      )}

      {/* ============================================================
          TAB 2: INTERACTIVE PUBLISHING CALENDAR (Month / Week / Day)
      ============================================================ */}
      {tab === "calendar" && (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="studio-card p-5 sm:p-6 lg:col-span-8">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-studio-white">
                  {calView === "month"
                    ? calAnchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
                    : calView === "week"
                      ? `Week of ${weekDays[0].date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
                      : calAnchor.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
                </h3>
                <p className="text-[11.5px] text-studio-muted">
                  Real <code className="font-mono">publishAt</code> schedules in {tzName}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-white/[0.08] bg-studio-sidebar p-0.5 text-[11px]">
                  {(["month", "week", "day"] as CalendarView[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setCalView(v)}
                      className={`rounded-md px-2.5 py-1 font-semibold capitalize transition ${
                        calView === v ? "bg-studio-elevated text-white" : "text-studio-muted hover:text-studio-white"
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => shiftCalendar(-1)} className="studio-btn-secondary p-2" aria-label="Previous">
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={() => shiftCalendar(1)} className="studio-btn-secondary p-2" aria-label="Next">
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {calView === "month" && (
              <>
                <div className="grid grid-cols-7 gap-2 pb-2 text-center">
                  {WEEKDAYS.map((day) => (
                    <div key={day} className="studio-eyebrow">{day}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-2">
                  {monthCells.map((cell) => {
                    const items = cell.day ? scheduledByDate.get(cell.key) ?? [] : [];
                    const isSelected = cell.key === activeDayKey;
                    return (
                      <button
                        key={cell.key}
                        type="button"
                        disabled={!cell.day}
                        onClick={() => cell.day && setSelectedDateKey(cell.key)}
                        className={`min-h-[82px] rounded-xl border p-2 text-left transition ${
                          !cell.day
                            ? "border-transparent bg-transparent"
                            : isSelected
                              ? "border-brand-cyan/60 bg-brand-cyan/[0.08]"
                              : "border-white/[0.065] bg-studio-sidebar/75 hover:border-white/[0.15]"
                        }`}
                      >
                        {cell.day && (
                          <>
                            <span className="font-mono text-[11px] text-studio-muted">{cell.day}</span>
                            <div className="mt-1 space-y-1">
                              {items.slice(0, 2).map((it) => (
                                <div key={it.id} className="truncate rounded bg-brand-purple/25 px-1.5 py-0.5 text-[9.5px] font-medium text-[#E0D4FF]">
                                  {it.title}
                                </div>
                              ))}
                              {items.length > 2 && (
                                <span className="text-[9.5px] text-brand-cyan">+{items.length - 2} more</span>
                              )}
                            </div>
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {calView === "week" && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-7">
                {weekDays.map(({ date, key }) => {
                  const items = scheduledByDate.get(key) ?? [];
                  const isSelected = key === activeDayKey;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedDateKey(key)}
                      className={`min-h-[180px] rounded-xl border p-3 text-left transition ${
                        isSelected ? "border-brand-cyan/60 bg-brand-cyan/[0.08]" : "border-white/[0.065] bg-studio-sidebar/75 hover:border-white/[0.15]"
                      }`}
                    >
                      <p className="studio-eyebrow">{WEEKDAYS[date.getDay()]}</p>
                      <p className="mt-0.5 font-mono text-[15px] font-bold text-studio-white">{date.getDate()}</p>
                      <div className="mt-2.5 space-y-1.5">
                        {items.map((it) => (
                          <div key={it.id} className="rounded-lg border border-brand-purple/35 bg-brand-purple/20 p-1.5 text-[10.5px] text-[#E0D4FF]">
                            <p className="line-clamp-2 font-medium">{it.title}</p>
                            <p className="mt-0.5 font-mono text-[9.5px] text-studio-silver">{it.scheduled_for_ist}</p>
                          </div>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {calView === "day" && (
              <div className="space-y-3 rounded-xl border border-white/[0.065] bg-studio-sidebar/75 p-4">
                {activeDayClips.length === 0 ? (
                  <p className="py-10 text-center text-[12.5px] text-studio-muted">
                    No uploads scheduled for {activeDayKey}.
                  </p>
                ) : (
                  activeDayClips.map((clip) => (
                    <div key={clip.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-studio-card p-3.5">
                      <div>
                        <p className="text-[13.5px] font-semibold text-studio-white">{clip.title}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#98F1FB]">{clip.scheduled_for_ist}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRescheduleTarget(clip);
                          setRescheduleInput("");
                        }}
                        className="studio-btn-secondary py-1.5 text-[11.5px]"
                      >
                        <CalendarClock className="h-3.5 w-3.5" /> Reschedule
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Right Day Detail Inspector */}
          <aside className="studio-card space-y-4 p-5 lg:col-span-4">
            <div className="border-b border-white/[0.065] pb-3">
              <p className="studio-eyebrow">Selected Date</p>
              <h4 className="mt-1 font-mono text-[15px] font-bold text-studio-white">{activeDayKey}</h4>
            </div>

            {activeDayClips.length === 0 ? (
              <p className="py-8 text-center text-[12.5px] text-studio-muted">
                No scheduled Shorts on this date. Use the Upload Queue tab to schedule approved clips.
              </p>
            ) : (
              <div className="space-y-3">
                {activeDayClips.map((clip) => (
                  <div key={clip.id} className="space-y-2 rounded-xl border border-white/[0.07] bg-studio-sidebar/80 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="line-clamp-2 text-[13px] font-semibold text-studio-white">{clip.title}</p>
                      <StatusBadge tone="violet" dot>Scheduled</StatusBadge>
                    </div>
                    <p className="font-mono text-[11px] text-[#98F1FB]">{clip.scheduled_for_ist}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setRescheduleTarget(clip);
                        setRescheduleInput("");
                      }}
                      className="studio-btn-secondary w-full py-1.5 text-[11.5px]"
                    >
                      <CalendarClock className="h-3.5 w-3.5" /> Reschedule Upload
                    </button>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </section>
      )}

      {/* ============================================================
          TAB 3: AUTOMATION SETTINGS
      ============================================================ */}
      {tab === "settings" && settingsDraft && (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="studio-card space-y-5 p-6 lg:col-span-8">
            <div className="border-b border-white/[0.065] pb-4">
              <h3 className="text-[16px] font-semibold text-studio-white">Automation & Safety Controls</h3>
              <p className="mt-0.5 text-[12px] text-studio-muted">
                Safe defaults keep Auto Publishing OFF, Manual Approval ON, Private privacy, max 2/day, and Asia/Kolkata timezone.
              </p>
            </div>

            <div className="space-y-3">
              <SettingRow
                title="Enable Auto Publishing"
                description="Automatically publish approved clips according to your daily schedule."
                control={
                  <SpringSwitch
                    checked={settingsDraft.auto_publish_enabled}
                    disabled={savingSettings}
                    onChange={(v) => setSettingsDraft({ ...settingsDraft, auto_publish_enabled: v })}
                  />
                }
              />
              <SettingRow
                title="Manual Approval Required"
                description="Block all unapproved clips from uploading automatically."
                control={
                  <SpringSwitch
                    checked={settingsDraft.manual_approval_required}
                    disabled={savingSettings}
                    onChange={(v) => setSettingsDraft({ ...settingsDraft, manual_approval_required: v })}
                  />
                }
              />
              <SettingRow
                title="Allow Public Publishing"
                description="Default OFF. Enable to unlock Public as a privacy option in Shorts Studio and Auto Publishing. Public videos are visible to everyone on YouTube."
                control={
                  <SpringSwitch
                    checked={settingsDraft.allow_public_publishing}
                    disabled={savingSettings}
                    onChange={(v) => {
                      if (v) {
                        setConfirmAllowPublicModal(true);
                      } else {
                        const updated: PublishingSettings = {
                          ...settingsDraft,
                          allow_public_publishing: false,
                          default_privacy_status:
                            settingsDraft.default_privacy_status === "public"
                              ? "private"
                              : settingsDraft.default_privacy_status,
                        };
                        setSettingsDraft(updated);
                        void handleSaveSettings(updated);
                      }
                    }}
                  />
                }
              />
              <SettingRow
                title="Pause Automation Queue"
                description="Temporarily halt scheduled and automated uploads."
                control={
                  <SpringSwitch
                    checked={settingsDraft.queue_paused}
                    disabled={savingSettings}
                    onChange={(v) => setSettingsDraft({ ...settingsDraft, queue_paused: v })}
                  />
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-white/[0.065] pt-5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="studio-eyebrow mb-1.5 block">Daily Upload Limit</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={settingsDraft.max_uploads_per_day}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, max_uploads_per_day: Math.max(1, Math.min(20, Number(e.target.value) || 2)) })}
                  className="studio-input py-2 font-mono"
                />
              </div>

              <div>
                <label className="studio-eyebrow mb-1.5 block">Publishing Time</label>
                <input
                  type="time"
                  value={settingsDraft.daily_publish_time}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, daily_publish_time: e.target.value })}
                  className="studio-input py-2 font-mono"
                />
              </div>

              <div>
                <label className="studio-eyebrow mb-1.5 block">Timezone</label>
                <select
                  value={settingsDraft.timezone_name}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, timezone_name: e.target.value })}
                  className="studio-input py-2 text-[12.5px]"
                >
                  {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </div>

              <div>
                <label className="studio-eyebrow mb-1.5 block">Default Privacy</label>
                <select
                  value={settingsDraft.default_privacy_status}
                  onChange={(e) => setSettingsDraft({ ...settingsDraft, default_privacy_status: e.target.value as PrivacyStatus })}
                  className="studio-input py-2 text-[12.5px]"
                >
                  <option value="private">Private</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="public" disabled={!settingsDraft.allow_public_publishing}>
                    Public{!settingsDraft.allow_public_publishing ? " (Locked)" : ""}
                  </option>
                </select>
                {!settingsDraft.allow_public_publishing && (
                  <p className="mt-1 text-[10.5px] text-studio-dim">
                    Turn on Allow Public Publishing above to unlock Public.
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end border-t border-white/[0.065] pt-4">
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleSaveSettings(settingsDraft)}
                className="studio-btn-primary px-6 py-2.5"
              >
                {savingSettings ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save Automation Settings
              </button>
            </div>
          </div>

          <aside className="studio-card space-y-4 p-6 lg:col-span-4">
            <h4 className="text-[14.5px] font-semibold text-studio-white">Reliability Policy</h4>
            <div className="space-y-3 text-[12.5px] text-studio-muted">
              <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-studio-dim">Maximum Retries</p>
                <p className="mt-1 font-mono text-[18px] font-bold text-studio-white">3 attempts</p>
                <p className="mt-1 text-[11.5px]">Exponential backoff on transient YouTube 5xx errors (enforced server-side).</p>
              </div>
              <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-studio-dim">Duplicate Guard</p>
                <p className="mt-1 text-[12px] text-studio-silver">Database upload locks and YouTube video ID verification prevent duplicate uploads.</p>
              </div>
              <div className="rounded-xl border border-white/[0.065] bg-studio-sidebar/80 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-studio-dim">Resumable Sessions</p>
                <p className="mt-1 text-[12px] text-studio-silver">Session URIs are Fernet-encrypted and recovered safely after backend restart.</p>
              </div>
            </div>
          </aside>
        </section>
      )}

      {/* ============================================================
          TAB 4: UPLOAD HISTORY (Search + Status + Privacy Filters)
      ============================================================ */}
      {tab === "history" && (
        <section className="studio-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.065] px-5 py-4">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-studio-dim" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search title or video ID…"
                className="studio-input py-2 pl-9 text-[12.5px]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={historyStatus}
                onChange={(e) => setHistoryStatus(e.target.value as HistoryStatusFilter)}
                className="studio-input w-auto py-2 text-[12px]"
              >
                <option value="all">All Statuses</option>
                <option value="uploaded">Uploaded</option>
                <option value="scheduled">Scheduled</option>
                <option value="failed">Failed</option>
              </select>

              <select
                value={historyPrivacy}
                onChange={(e) => setHistoryPrivacy(e.target.value as "all" | PrivacyStatus)}
                className="studio-input w-auto py-2 text-[12px]"
              >
                <option value="all">All Privacy</option>
                <option value="private">Private</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <EmptyState
              icon={History}
              title="No upload history matches"
              description={history.length === 0 ? "Completed, scheduled, and failed YouTube uploads appear here with real video IDs and links." : "Try adjusting your search or filter selection."}
            />
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {filteredHistory.map((item) => (
                <div key={item.id} className="flex flex-col gap-3 px-6 py-4 transition hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg border border-white/[0.08] bg-black">
                      {item.thumbnail_url ? (
                        <img src={item.thumbnail_url} alt={item.title} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-studio-dim"><Youtube className="h-4 w-4" /></div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-studio-white">{item.title}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-studio-muted">
                        <StatusBadge
                          tone={
                            item.privacy_status === "public"
                              ? "emerald"
                              : item.privacy_status === "unlisted"
                                ? "amber"
                                : "neutral"
                          }
                        >
                          {item.privacy_status}
                        </StatusBadge>
                        {item.youtube_video_id && <span className="font-mono text-studio-silver">{item.youtube_video_id}</span>}
                        <span>{item.completed_at_ist ?? item.created_at}</span>
                      </div>
                      {item.scheduled_for_ist && <p className="mt-0.5 text-[11px] text-[#98F1FB]">Scheduled: {item.scheduled_for_ist}</p>}
                      {item.error_details && <p className="mt-1 text-[11px] text-rose-300">{item.error_details}</p>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                    <StatusBadge tone={item.status === "uploaded" ? "emerald" : item.status === "scheduled" ? "violet" : "rose"} dot>
                      {item.status}
                    </StatusBadge>
                    {item.youtube_video_url && (
                      <a href={item.youtube_video_url} target="_blank" rel="noreferrer" className="studio-btn-secondary py-1 text-[11px]">
                        Watch <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Confirm Allow Public Publishing Modal */}
      <AnimatePresence>
        {confirmAllowPublicModal && settingsDraft && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmAllowPublicModal(false)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.2, ease: STUDIO_EASE }}
              className="studio-card relative z-10 w-full max-w-md space-y-4 border-amber-400/25 p-6"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/12 text-[#FAD996]">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-[17px] font-bold text-studio-white">Enable Public Publishing?</h3>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-studio-muted">
                    Public YouTube videos are <strong className="text-studio-white">visible to everyone</strong>, can appear in search results, and can be shared immediately once uploaded.
                  </p>
                </div>
              </div>
              <ul className="space-y-1.5 rounded-xl border border-white/[0.07] bg-studio-sidebar/80 px-4 py-3 text-[11.5px] text-studio-silver">
                <li>• Unlocks the <strong>Public</strong> option in Shorts Studio and Auto Publishing.</li>
                <li>• Explicit clip approval is still required before every public upload.</li>
                <li>• Existing uploaded videos will <strong>not</strong> have their privacy changed.</li>
              </ul>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmAllowPublicModal(false)}
                  className="studio-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() => {
                    const updated: PublishingSettings = { ...settingsDraft, allow_public_publishing: true };
                    setConfirmAllowPublicModal(false);
                    setSettingsDraft(updated);
                    void handleSaveSettings(updated);
                  }}
                  className="studio-btn-primary"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Enable Public Publishing
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Reschedule Modal */}
      <AnimatePresence>
        {rescheduleTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setRescheduleTarget(null)} className="fixed inset-0 bg-black/75 backdrop-blur-sm" />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.2, ease: STUDIO_EASE }}
              className="studio-card relative z-10 w-full max-w-md space-y-4 p-6"
            >
              <h3 className="text-[17px] font-bold text-studio-white">Reschedule Upload</h3>
              <p className="text-[12.5px] text-studio-muted">
                Choose a new date & time in <span className="font-mono text-studio-white">{tzName}</span> for <strong className="text-studio-white">{rescheduleTarget.title}</strong>.
              </p>
              <p className="rounded-xl border border-brand-cyan/20 bg-brand-cyan/[0.06] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-studio-silver">
                YouTube requires scheduled uploads to be uploaded initially as <strong className="text-white">Private</strong> with <code className="font-mono text-[#98F1FB]">status.publishAt</code> set to your chosen future timestamp. ClipPulse AI confirms the scheduled status via the YouTube API.
              </p>
              <input
                type="datetime-local"
                value={rescheduleInput}
                onChange={(e) => setRescheduleInput(e.target.value)}
                className="studio-input py-2.5"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setRescheduleTarget(null)} className="studio-btn-secondary">Cancel</button>
                <button type="button" disabled={!rescheduleInput || rescheduling} onClick={() => void handleConfirmReschedule()} className="studio-btn-primary">
                  {rescheduling ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
                  Confirm Schedule
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number;
  subtitle: string;
  icon: typeof Clock;
  accent: "amber" | "violet" | "emerald" | "rose";
}) {
  const iconTone =
    accent === "emerald"
      ? "border-[#40D9A0]/45 bg-[#40D9A0]/18 text-[#96F3D0] shadow-[0_0_18px_-6px_rgba(64,217,160,0.6)]"
      : accent === "rose"
        ? "border-[#FF718A]/45 bg-[#FF718A]/18 text-[#FFB6C4] shadow-[0_0_18px_-6px_rgba(255,113,138,0.6)]"
        : accent === "violet"
          ? "border-[#8657FF]/45 bg-[#8657FF]/22 text-[#DFD1FF] shadow-[0_0_18px_-6px_rgba(134,87,255,0.6)]"
          : "border-[#F4BC59]/45 bg-[#F4BC59]/18 text-[#FFE0A0] shadow-[0_0_18px_-6px_rgba(244,188,89,0.55)]";

  const topBar =
    accent === "emerald"
      ? "from-[#40D9A0] to-[#21D5EA]"
      : accent === "rose"
        ? "from-[#FF718A] to-[#E64EB5]"
        : accent === "violet"
          ? "from-[#8657FF] to-[#E64EB5]"
          : "from-[#F4BC59] to-[#FF718A]";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.22, ease: STUDIO_EASE }}
      className="studio-card overflow-hidden p-5"
    >
      <span className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${topBar}`} />
      <div className="flex items-start justify-between gap-2">
        <p className="studio-eyebrow">{label}</p>
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg border ${iconTone}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <p className="mt-3 text-[28px] font-bold leading-none tabular-nums text-studio-white">
        <CountUpNumber value={value} />
      </p>
      <p className="mt-2 text-[11.5px] text-studio-muted">{subtitle}</p>
    </motion.div>
  );
}

function SettingRow({
  title,
  description,
  control,
}: {
  title: string;
  description: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.065] bg-studio-sidebar/80 px-4 py-3.5">
      <div>
        <p className="text-[13px] font-semibold text-studio-white">{title}</p>
        <p className="mt-0.5 text-[11.5px] text-studio-muted">{description}</p>
      </div>
      {control}
    </div>
  );
}

function SpringSwitch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors disabled:opacity-50 ${
        checked ? "border-brand-cyan/60 bg-gradient-to-r from-brand-purple to-brand-cyan" : "border-white/[0.14] bg-studio-bg"
      }`}
    >
      <motion.span layout transition={STUDIO_SPRING} className={`h-4 w-4 rounded-full bg-white shadow ${checked ? "ml-auto" : "mr-auto"}`} />
    </button>
  );
}

function QueueClipCard({
  clip,
  channel,
  settings,
  canUpload,
  onNotify,
  onOpenSettings,
  onReschedule,
  onChanged,
}: {
  clip: PublishableClipItem;
  channel: PublishingOverviewResponse["channel"] | null;
  settings: PublishingSettings;
  canUpload: boolean;
  onNotify: (n: { tone: "success" | "error"; message: string }) => void;
  onOpenSettings: () => void;
  onReschedule: () => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(clip.title);
  const [description, setDescription] = useState(clip.description);
  const [hashtagsText, setHashtagsText] = useState(clip.hashtags.join(" "));
  const [categoryId, setCategoryId] = useState(clip.category_id || "22");
  const [privacy, setPrivacy] = useState<PrivacyStatus>(clip.privacy_status || "private");
  const [madeForKids, setMadeForKids] = useState(clip.made_for_kids);
  const [confirmPublicUpload, setConfirmPublicUpload] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const displayedPrivacy = clip.uploaded_privacy_status ?? privacy;

  const parseTags = (raw: string) => raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const isDone = clip.upload_state === "uploaded" || clip.upload_state === "scheduled";
  const isUploading = clip.upload_state === "uploading" || clip.upload_state === "queued";

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      onChanged();
    } catch (err) {
      onNotify({ tone: "error", message: err instanceof Error ? err.message : "Action failed." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: STUDIO_EASE }}
      className="studio-card overflow-hidden p-5"
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        {/* Thumbnail / Preview */}
        <div className="relative aspect-[9/16] w-full max-w-[140px] shrink-0 overflow-hidden rounded-xl border border-white/[0.1] bg-black">
          <video src={clip.preview_url} preload="metadata" muted playsInline className="h-full w-full object-cover" />
        </div>

        {/* Details & Actions */}
        <div className="flex min-w-0 flex-1 flex-col justify-between space-y-4">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  tone={clip.upload_state === "uploaded" ? "emerald" : clip.upload_state === "failed" ? "rose" : clip.upload_state === "scheduled" || isUploading ? "violet" : "amber"}
                  dot
                  pulse={isUploading}
                >
                  {clip.upload_state.replace(/_/g, " ")}
                </StatusBadge>
                <StatusBadge tone="neutral">{displayedPrivacy}</StatusBadge>
                {clip.retry_count > 0 && <StatusBadge tone="amber">Retry {clip.retry_count}/3</StatusBadge>}
              </div>

              {channel?.connected && (
                <div className="inline-flex items-center gap-1.5 text-[11.5px] text-studio-muted">
                  <ChannelAvatar
                    src={channel.avatar_url ?? channel.channel_thumbnail_url}
                    name={channel.channel_name}
                    sizeClass="h-5 w-5"
                    borderClass="border border-white/[0.12]"
                    fallbackIconClass="h-2.5 w-2.5"
                    connected
                  />
                  <span>{channel.channel_name}</span>
                </div>
              )}
            </div>

            <h3 className="text-[16px] font-bold tracking-[-0.015em] text-studio-white">{title}</h3>
            <p className="line-clamp-2 text-[12.5px] text-studio-muted">{description || "No description yet."}</p>

            {clip.scheduled_for_ist && (
              <p className="inline-flex items-center gap-1.5 text-[12px] text-[#98F1FB]">
                <CalendarClock className="h-3.5 w-3.5" /> Scheduled: {clip.scheduled_for_ist}
              </p>
            )}
            {clip.error_message && (
              <p className="rounded-lg border border-rose-400/25 bg-rose-400/[0.08] px-3 py-2 text-[12px] text-rose-200">{clip.error_message}</p>
            )}
            {isUploading && (
              <div className="relative h-2 overflow-hidden rounded-full bg-white/[0.08]">
                <div className="progress-shimmer h-full rounded-full bg-gradient-to-r from-brand-purple to-brand-cyan" style={{ width: `${Math.max(6, clip.upload_progress)}%` }} />
              </div>
            )}
          </div>

          {/* Expandable Inline Metadata Editor */}
          <AnimatePresence initial={false}>
            {editing && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="space-y-3 rounded-xl border border-white/[0.07] bg-studio-sidebar/80 p-4">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction("ai", async () => {
                          const gen = await api.generateClipMetadata(clip.id);
                          setTitle(gen.title);
                          setDescription(gen.description);
                          setHashtagsText(gen.hashtags.join(" "));
                          onNotify({ tone: "success", message: `AI metadata generated for Clip #${clip.id}.` });
                        })
                      }
                      className="studio-btn-secondary py-1 text-[11px]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-brand-cyan" /> AI Rewrite
                    </button>
                  </div>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} className="studio-input py-2" placeholder="Video title" />
                  <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="studio-input py-2" placeholder="Description" />
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <input value={hashtagsText} onChange={(e) => setHashtagsText(e.target.value)} className="studio-input py-1.5 font-mono text-[12px]" placeholder="#Shorts" />
                    <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="studio-input py-1.5 text-[12px]">
                      {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                    </select>
                    <select value={privacy} onChange={(e) => setPrivacy(e.target.value as PrivacyStatus)} className="studio-input py-1.5 text-[12px]">
                      <option value="private">Private</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="public" disabled={!settings.allow_public_publishing}>
                        Public{!settings.allow_public_publishing ? " (Locked)" : ""}
                      </option>
                    </select>
                  </div>
                  {!settings.allow_public_publishing && (
                    <p className="text-[11px] text-[#FAD996]">
                      Public publishing is locked.{" "}
                      <button type="button" onClick={onOpenSettings} className="font-semibold text-[#98F1FB] hover:underline">
                        Enable Allow Public Publishing in Automation Settings
                      </button>
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-studio-silver">
                      <input type="checkbox" checked={madeForKids} onChange={(e) => setMadeForKids(e.target.checked)} className="rounded accent-[#8957FF]" />
                      Made for kids
                    </label>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction("save", async () => {
                          await api.updateClipMetadata(clip.id, {
                            title,
                            description,
                            hashtags: parseTags(hashtagsText),
                            tags: clip.tags,
                            category_id: categoryId,
                            privacy_status: privacy,
                            made_for_kids: madeForKids,
                          });
                          setEditing(false);
                          onNotify({ tone: "success", message: `Saved metadata for Clip #${clip.id}.` });
                        })
                      }
                      className="studio-btn-primary py-1.5 text-[12px]"
                    >
                      <Save className="h-3.5 w-3.5" /> Save
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.065] pt-3.5">
            <div className="flex flex-wrap gap-2">
              {!clip.approved && !isDone && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction("approve", async () => {
                      await api.approveClip(clip.id);
                      onNotify({ tone: "success", message: `Clip #${clip.id} approved.` });
                    })
                  }
                  className="studio-btn-secondary py-1.5 text-[12px] text-emerald-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                </button>
              )}

              <button type="button" onClick={() => setEditing((v) => !v)} className="studio-btn-secondary py-1.5 text-[12px]">
                <Pencil className="h-3.5 w-3.5" />
                {editing ? "Close Editor" : "Edit Metadata"}
                <ChevronDown className={`h-3 w-3 transition-transform ${editing ? "rotate-180" : ""}`} />
              </button>

              {clip.upload_state === "failed" && clip.latest_job_id && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction("retry", async () => {
                      await api.retryUploadJob(clip.latest_job_id!);
                      onNotify({ tone: "success", message: `Retrying upload job #${clip.latest_job_id}.` });
                    })
                  }
                  className="studio-btn-secondary py-1.5 text-[12px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry
                </button>
              )}

              {isDone && clip.latest_job_id && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction("verify", async () => {
                      const v = await api.verifyUploadJob(clip.latest_job_id!);
                      onNotify({ tone: "success", message: `Verified ${v.youtube_video_id} (${v.privacy_status}).` });
                    })
                  }
                  className="studio-btn-secondary py-1.5 text-[12px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Verify
                </button>
              )}

              {clip.uploaded_video_url && (
                <a href={clip.uploaded_video_url} target="_blank" rel="noreferrer" className="studio-btn-secondary py-1.5 text-[12px]">
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {!isDone && !isUploading && (
                <>
                  <button
                    type="button"
                    disabled={busy !== null || !canUpload || (settings.manual_approval_required && !clip.approved)}
                    onClick={onReschedule}
                    className="studio-btn-secondary py-1.5 text-[12px]"
                  >
                    <CalendarClock className="h-3.5 w-3.5" /> Reschedule
                  </button>
                  <button
                    type="button"
                    disabled={
                      busy !== null ||
                      !canUpload ||
                      (settings.manual_approval_required && !clip.approved) ||
                      (privacy === "public" && (!settings.allow_public_publishing || !clip.approved))
                    }
                    onClick={() => {
                      if (privacy === "public") {
                        setConfirmPublicUpload(true);
                        return;
                      }
                      void runAction("upload", async () => {
                        await api.uploadClipNow(clip.id, {
                          title,
                          description,
                          hashtags: parseTags(hashtagsText),
                          tags: clip.tags,
                          category_id: categoryId,
                          privacy_status: privacy,
                          made_for_kids: madeForKids,
                          confirm_public: false,
                        });
                        onNotify({ tone: "success", message: `Upload queued for Clip #${clip.id} (${privacy}). Checking YouTube status…` });
                      });
                    }}
                    className="studio-btn-primary py-1.5 text-[12px]"
                  >
                    {busy === "upload" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                    Publish Now
                  </button>
                </>
              )}

              {confirmPublicUpload && !isDone && !isUploading && (
                <div className="w-full rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-3 text-[12px] text-[#FAD996]">
                  <p>
                    Public videos are visible to everyone on YouTube. Confirm publishing{" "}
                    <strong className="text-white">{title}</strong> publicly?
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmPublicUpload(false)}
                      className="studio-btn-secondary py-1 text-[11.5px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmPublicUpload(false);
                        void runAction("upload", async () => {
                          await api.uploadClipNow(clip.id, {
                            title,
                            description,
                            hashtags: parseTags(hashtagsText),
                            tags: clip.tags,
                            category_id: categoryId,
                            privacy_status: "public",
                            made_for_kids: madeForKids,
                            confirm_public: true,
                          });
                          onNotify({ tone: "success", message: `Public upload queued for Clip #${clip.id}. Checking YouTube status…` });
                        });
                      }}
                      className="studio-btn-primary py-1 text-[11.5px]"
                    >
                      Confirm Public Upload
                    </button>
                  </div>
                </div>
              )}

              {clip.latest_job_id && clip.upload_state !== "uploaded" && clip.upload_state !== "uploading" && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction("remove", async () => {
                      await deleteUploadJobReal(clip.latest_job_id!);
                      onNotify({ tone: "success", message: `Removed job #${clip.latest_job_id} from queue.` });
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[12px] font-medium text-rose-200 transition hover:border-rose-400/35 hover:bg-rose-400/10"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </motion.article>
  );
}
