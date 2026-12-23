import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarClock,
  Film,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  PlusSquare,
  Settings,
  Sparkles,
  X,
  Youtube,
} from "lucide-react";
import type { ComponentType } from "react";
import type { ConnectedChannel, HealthResponse, NavPage } from "../types/api";
import { ChannelAvatar } from "./ChannelAvatar";
import { STUDIO_EASE, STUDIO_SPRING } from "./motion";

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  health: HealthResponse | null;
  healthError: string | null;
  channel: ConnectedChannel | null;
}

interface NavItem {
  id: NavPage;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV_ITEMS: Array<NavItem & { activeColor: string; activeBg: string }> = [
  {
    id: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    activeColor: "text-[#9DF4FF]",
    activeBg: "from-[#8657FF]/28 via-[#397BFF]/16 to-[#21D5EA]/14 border-[#21D5EA]/35",
  },
  {
    id: "new-video",
    label: "New Video",
    icon: PlusSquare,
    activeColor: "text-[#B8D2FF]",
    activeBg: "from-[#397BFF]/28 via-[#8657FF]/18 to-[#21D5EA]/12 border-[#397BFF]/35",
  },
  {
    id: "shorts-studio",
    label: "Shorts Studio",
    icon: Film,
    activeColor: "text-[#FFA6E3]",
    activeBg: "from-[#E64EB5]/25 via-[#8657FF]/20 to-[#21D5EA]/12 border-[#E64EB5]/35",
  },
  {
    id: "youtube-channel",
    label: "YouTube Channel",
    icon: Youtube,
    activeColor: "text-[#FFB6C4]",
    activeBg: "from-[#FF718A]/24 via-[#E64EB5]/14 to-[#8657FF]/12 border-[#FF718A]/35",
  },
  {
    id: "auto-publishing",
    label: "Auto Publishing",
    icon: CalendarClock,
    activeColor: "text-[#FFE0A0]",
    activeBg: "from-[#F4BC59]/24 via-[#E64EB5]/12 to-[#8657FF]/14 border-[#F4BC59]/35",
  },
  {
    id: "settings",
    label: "Settings",
    icon: Settings,
    activeColor: "text-[#96F3D0]",
    activeBg: "from-[#40D9A0]/24 via-[#21D5EA]/14 to-[#397BFF]/12 border-[#40D9A0]/35",
  },
];

export function Sidebar({
  activePage,
  onNavigate,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  health,
  healthError,
  channel,
}: SidebarProps) {
  const isOnline = health?.status === "ok" && !healthError;
  const isConnected = Boolean(channel?.connected);

  const renderInner = (isMobile = false) => {
    const isCollapsed = !isMobile && collapsed;

    return (
      <div className="flex h-full flex-col border-r border-white/[0.065] bg-studio-sidebar/95 backdrop-blur-xl">
        {/* Refined Brand Header */}
        <div
          className={`flex h-16 shrink-0 items-center border-b border-white/[0.055] ${
            isCollapsed ? "justify-center px-2" : "justify-between px-5"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onNavigate("dashboard");
              if (isMobile) onCloseMobile();
            }}
            title="ClipPulse AI"
            className="group flex items-center gap-3 text-left focus:outline-none"
          >
            <motion.div
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.96 }}
              transition={STUDIO_SPRING}
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.24] bg-gradient-to-br from-[#8657FF] via-[#397BFF] to-[#E64EB5] shadow-[0_6px_22px_-6px_rgba(134,87,255,0.75)]"
            >
              <Sparkles className="h-[17px] w-[17px] text-white" strokeWidth={2.2} />
            </motion.div>

            {!isCollapsed && (
              <motion.div
                initial={{ opacity: 0, x: -4 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -4 }}
                transition={{ duration: 0.16, ease: STUDIO_EASE }}
                className="min-w-0 leading-none"
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-[15px] font-bold tracking-[-0.025em] text-studio-white">
                    ClipPulse
                  </span>
                  <span className="rounded-[5px] border border-brand-cyan/25 bg-brand-cyan/10 px-1.5 py-[2px] text-[9px] font-bold uppercase tracking-[0.09em] text-[#98F1FB]">
                    AI
                  </span>
                </div>
                <p className="mt-1 text-[10.5px] font-medium tracking-[0.01em] text-studio-dim">
                  Creator Studio
                </p>
              </motion.div>
            )}
          </button>

          {isMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="rounded-lg p-1.5 text-studio-muted transition hover:bg-white/[0.06] hover:text-studio-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-5">
          {!isCollapsed && (
            <p className="studio-eyebrow mb-3 px-3">Studio Menu</p>
          )}

          {NAV_ITEMS.map(({ id, label, icon: Icon, activeColor, activeBg }) => {
            const active = activePage === id;
            return (
              <button
                key={id}
                type="button"
                title={isCollapsed ? label : undefined}
                onClick={() => {
                  onNavigate(id);
                  if (isMobile) onCloseMobile();
                }}
                className={`group relative flex w-full items-center rounded-xl text-[13px] font-medium transition-colors duration-150 ${
                  isCollapsed ? "justify-center px-0 py-2.5" : "gap-3 px-3 py-2.5"
                } ${
                  active
                    ? "text-studio-white"
                    : "text-studio-muted hover:bg-white/[0.045] hover:text-studio-silver"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId={isMobile ? "mobile-sidebar-active" : "desktop-sidebar-active"}
                    transition={STUDIO_SPRING}
                    className={`absolute inset-0 rounded-xl border bg-gradient-to-r ${activeBg}`}
                    style={{
                      boxShadow: "0 1px 0 0 rgba(255,255,255,0.08) inset",
                    }}
                  />
                )}
                {active && (
                  <motion.span
                    layoutId={isMobile ? "mobile-sidebar-rail" : "desktop-sidebar-rail"}
                    transition={STUDIO_SPRING}
                    className="absolute left-0 top-1/2 h-[20px] w-[3px] -translate-y-1/2 rounded-r-full bg-gradient-to-b from-[#8657FF] via-[#21D5EA] to-[#E64EB5]"
                  />
                )}
                <Icon
                  className={`relative z-10 h-[17px] w-[17px] shrink-0 transition-transform duration-150 group-hover:translate-x-[1px] ${
                    active
                      ? activeColor
                      : "text-studio-dim group-hover:text-studio-silver"
                  }`}
                />
                {!isCollapsed && (
                  <span className="relative z-10 truncate tracking-[-0.005em]">
                    {label}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Refined Profile Card & Collapse Control */}
        <div className="space-y-2.5 border-t border-white/[0.055] p-3">
          <button
            type="button"
            title={
              isCollapsed
                ? isConnected
                  ? channel?.channel_title ?? "YouTube Connected"
                  : "Connect YouTube Channel"
                : undefined
            }
            onClick={() => {
              onNavigate("youtube-channel");
              if (isMobile) onCloseMobile();
            }}
            className={`group flex w-full items-center rounded-xl border border-white/[0.07] bg-studio-card/75 transition-all duration-200 hover:border-white/[0.15] hover:bg-studio-elevated/70 ${
              isCollapsed ? "justify-center p-2" : "gap-3 p-2.5 text-left"
            }`}
          >
            <div className="relative shrink-0">
              <div
                className={`rounded-full p-[1.5px] ${
                  isConnected
                    ? "bg-gradient-to-tr from-emerald-400/80 via-brand-cyan/70 to-brand-purple/70"
                    : "bg-white/[0.12]"
                }`}
              >
                <ChannelAvatar
                  src={channel?.avatar_url ?? channel?.channel_thumbnail_url ?? channel?.thumbnail_url}
                  name={channel?.channel_title}
                  sizeClass="h-7 w-7"
                  borderClass="border border-studio-sidebar"
                  fallbackIconClass="h-3.5 w-3.5"
                  showConnectedDot
                  dotClass="h-2.5 w-2.5"
                  connected={isConnected}
                />
              </div>
            </div>

            {!isCollapsed && (
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[12.5px] font-semibold text-studio-white">
                  {isConnected
                    ? channel?.channel_title ?? "YouTube Channel"
                    : "Connect Channel"}
                </p>
                <p className="mt-0.5 truncate text-[10.5px] text-studio-muted">
                  {isConnected ? "YouTube OAuth verified" : "Disconnected"}
                </p>
              </div>
            )}
          </button>

          <div
            className={`flex items-center ${
              isCollapsed ? "justify-center" : "justify-between px-1.5"
            }`}
          >
            {!isCollapsed && (
              <div className="flex items-center gap-2 text-[10.5px] text-studio-dim">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isOnline ? "bg-emerald-400" : "bg-rose-400"
                  }`}
                />
                <span className="font-mono">
                  {isOnline ? `Phase ${health?.phase ?? 5} · Live` : "API Offline"}
                </span>
              </div>
            )}

            {!isMobile && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="rounded-lg p-1.5 text-studio-dim transition hover:bg-white/[0.06] hover:text-studio-white"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <motion.aside
        initial={false}
        animate={{ width: collapsed ? 74 : 254 }}
        transition={STUDIO_SPRING}
        className="hidden shrink-0 lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block"
      >
        {renderInner(false)}
      </motion.aside>

      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/70 backdrop-blur-sm"
              onClick={onCloseMobile}
              aria-hidden="true"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={STUDIO_SPRING}
              className="relative z-10 w-[260px] max-w-[82vw]"
            >
              {renderInner(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
