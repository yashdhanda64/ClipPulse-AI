import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState, type ReactNode } from "react";
import type { ConnectedChannel, HealthResponse, NavPage } from "../types/api";
import { AmbientParticles } from "./AmbientParticles";
import { PAGE_TRANSITION } from "./motion";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

interface LayoutProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  health: HealthResponse | null;
  healthError: string | null;
  channel: ConnectedChannel | null;
  refreshing: boolean;
  onRefresh: () => void;
  children: ReactNode;
}

const STORAGE_KEY = "clippulse_sidebar_collapsed";

export function Layout({
  activePage,
  onNavigate,
  health,
  healthError,
  channel,
  refreshing,
  onRefresh,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

  // Pause background GPU animations whenever the browser tab is hidden
  useEffect(() => {
    const onVisibility = () => {
      document.documentElement.classList.toggle("motion-paused", document.hidden);
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.documentElement.classList.remove("motion-paused");
    };
  }, []);

  return (
    <div className="relative min-h-screen overflow-x-clip bg-studio-bg text-studio-white">
      {/* Vibrant multi-color ambient aurora background (GPU-friendly) */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div
          className="aurora-blob-1 absolute -left-[12%] -top-[18%] h-[60vh] w-[60vw] rounded-full blur-[110px]"
          style={{
            background:
              "radial-gradient(circle, rgba(134,87,255,0.4) 0%, rgba(57,123,255,0.18) 45%, transparent 72%)",
          }}
        />
        <div
          className="aurora-blob-2 absolute -right-[14%] top-[4%] h-[56vh] w-[54vw] rounded-full blur-[115px]"
          style={{
            background:
              "radial-gradient(circle, rgba(33,213,234,0.32) 0%, rgba(57,123,255,0.16) 45%, transparent 72%)",
          }}
        />
        <div
          className="absolute bottom-[-18%] left-[22%] h-[48vh] w-[50vw] rounded-full blur-[120px]"
          style={{
            background:
              "radial-gradient(circle, rgba(230,78,181,0.22) 0%, rgba(134,87,255,0.12) 48%, transparent 72%)",
          }}
        />
        <div
          className="absolute right-[18%] bottom-[-14%] h-[36vh] w-[36vw] rounded-full blur-[110px]"
          style={{
            background:
              "radial-gradient(circle, rgba(64,217,160,0.16) 0%, transparent 70%)",
          }}
        />
        <div className="studio-grid-overlay absolute inset-0" />
        <AmbientParticles count={12} />
        <div className="studio-noise absolute inset-0 opacity-90" />
      </div>

      <Sidebar
        activePage={activePage}
        onNavigate={onNavigate}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        health={health}
        healthError={healthError}
        channel={channel}
      />

      <div
        className={`relative z-10 flex min-h-screen flex-col transition-[padding] duration-300 ${
          collapsed ? "lg:pl-[74px]" : "lg:pl-[254px]"
        }`}
        style={{ transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }}
      >
        <TopBar
          activePage={activePage}
          onOpenMobile={() => setMobileOpen(true)}
          onRefresh={onRefresh}
          onNavigate={onNavigate}
          channel={channel}
          refreshing={refreshing}
          health={health}
          healthError={healthError}
        />

        <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 sm:px-6 lg:px-9 lg:py-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activePage}
              initial={PAGE_TRANSITION.initial}
              animate={PAGE_TRANSITION.animate}
              exit={PAGE_TRANSITION.exit}
              transition={PAGE_TRANSITION.transition}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
