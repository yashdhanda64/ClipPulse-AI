import { Menu, RefreshCw } from "lucide-react";
import type { ConnectedChannel, HealthResponse, NavPage } from "../types/api";
import { ChannelAvatar } from "./ChannelAvatar";
import { StatusBadge } from "./StatusBadge";

interface TopBarProps {
  activePage: NavPage;
  onOpenMobile: () => void;
  onRefresh: () => void;
  onNavigate?: (page: NavPage) => void;
  channel?: ConnectedChannel | null;
  refreshing: boolean;
  health: HealthResponse | null;
  healthError: string | null;
}

const PAGE_META: Record<NavPage, { section: string; title: string }> = {
  dashboard: { section: "Studio", title: "Dashboard" },
  "new-video": { section: "Ingest", title: "New Video" },
  "shorts-studio": { section: "Production", title: "Shorts Studio" },
  "youtube-channel": { section: "Distribution", title: "YouTube Channel" },
  "auto-publishing": { section: "Distribution", title: "Auto Publishing" },
  settings: { section: "System", title: "Settings" },
};

export function TopBar({
  activePage,
  onOpenMobile,
  onRefresh,
  onNavigate,
  channel,
  refreshing,
  health,
  healthError,
}: TopBarProps) {
  const meta = PAGE_META[activePage];
  const isOnline = health?.status === "ok" && !healthError;
  const isConnected = Boolean(channel?.connected);
  const avatarSrc = channel?.avatar_url ?? channel?.channel_thumbnail_url ?? channel?.thumbnail_url;

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-white/[0.06] bg-studio-bg/75 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open navigation menu"
          className="rounded-xl border border-white/[0.1] bg-studio-card p-2 text-studio-silver transition hover:border-brand-cyan/35 hover:text-studio-white lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="hidden text-studio-dim sm:inline">{meta.section}</span>
          <span className="hidden text-studio-dim/60 sm:inline">/</span>
          <h1 className="truncate font-semibold tracking-[-0.015em] text-studio-white">
            {meta.title}
          </h1>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {isConnected && (
          <button
            type="button"
            onClick={() => onNavigate?.("youtube-channel")}
            title={channel?.channel_title ?? "Connected YouTube Channel"}
            className="hidden items-center gap-2 rounded-full border border-white/[0.1] bg-studio-card/85 py-1 pl-1 pr-3 text-[12px] font-medium text-studio-silver transition hover:border-brand-cyan/40 hover:text-studio-white sm:inline-flex"
          >
            <ChannelAvatar
              src={avatarSrc}
              name={channel?.channel_title}
              sizeClass="h-6 w-6"
              borderClass="border border-emerald-400/50"
              fallbackIconClass="h-3 w-3"
              connected={isConnected}
            />
            <span className="max-w-[130px] truncate">{channel?.channel_title}</span>
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          </button>
        )}
        <StatusBadge
          tone={isOnline ? "emerald" : healthError ? "rose" : "amber"}
          dot
          pulse={isOnline}
        >
          {isOnline ? "Studio Live" : healthError ? "Offline" : "Connecting"}
        </StatusBadge>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh workspace data"
          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-studio-card/90 px-3 text-[12px] font-medium text-studio-silver transition hover:border-brand-purple/40 hover:text-studio-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
    </header>
  );
}
