import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ChevronRight,
  Scissors,
  Sparkles,
  Wand2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { AIAutoClipperWorkspace } from "../components/AIAutoClipperWorkspace";
import { STUDIO_EASE, STUDIO_SPRING } from "../components/motion";
import { StatusBadge } from "../components/StatusBadge";
import { YouTubeRemixStudio } from "../components/YouTubeRemixStudio";
import type { NavPage } from "../types/api";

interface NewVideoPageProps {
  youtubeApiConfigured?: boolean;
  onLibraryChanged?: () => void;
  onNavigate?: (page: NavPage) => void;
}

type StudioMode = "clipper" | "remix";

function getInitialMode(): StudioMode {
  const params = new URLSearchParams(window.location.search);
  return params.get("workflow") === "remix" ? "remix" : "clipper";
}

export function NewVideoPage({
  youtubeApiConfigured = false,
  onLibraryChanged,
  onNavigate,
}: NewVideoPageProps) {
  const [mode, setMode] = useState<StudioMode>(getInitialMode);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("page", "new-video");
    if (mode === "remix") {
      url.searchParams.set("workflow", "remix");
    } else {
      url.searchParams.delete("workflow");
    }
    window.history.replaceState({}, "", url.toString());
  }, [mode]);

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6">
      {/* ============================================================
          PREMIUM HEADER + BREADCRUMBS + MODE SWITCHER
      ============================================================ */}
      <motion.header
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: STUDIO_EASE }}
        className="gradient-border-card hero-animated-mesh relative overflow-hidden rounded-[22px] border border-white/[0.08] px-6 py-5 sm:px-7 sm:py-6"
      >
        <div className="studio-noise pointer-events-none absolute inset-0 opacity-75" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            {/* Breadcrumbs */}
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[11.5px] font-medium text-studio-dim">
              <button
                type="button"
                onClick={() => onNavigate?.("dashboard")}
                className="transition hover:text-studio-white"
              >
                Studio
              </button>
              <ChevronRight className="h-3.5 w-3.5 text-studio-dim/60" />
              <span className="text-[#98F1FB]">New Video</span>
            </nav>

            <h2 className="text-electric-gradient text-[28px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[34px]">
              New Video
            </h2>
            <p className="max-w-2xl text-[13.5px] leading-relaxed text-studio-silver/90">
              {mode === "clipper"
                ? "Fetch YouTube metadata, attach your authorized original media, configure AI clipping, and generate vertical 9:16 Shorts."
                : "Preview any public YouTube video and launch YouTube’s official Cut, Collab, Green Screen, or Sound Remix tools."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge tone={youtubeApiConfigured ? "emerald" : "amber"} dot pulse={youtubeApiConfigured}>
              {youtubeApiConfigured ? "YouTube API Connected" : "API Key Required"}
            </StatusBadge>

            {/* Compact Segmented Mode Switcher */}
            <div className="inline-flex items-center rounded-xl border border-white/[0.09] bg-studio-bg/80 p-1 backdrop-blur-md">
              <button
                type="button"
                onClick={() => setMode("clipper")}
                className={`relative inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold transition-colors ${
                  mode === "clipper" ? "text-studio-white" : "text-studio-muted hover:text-studio-silver"
                }`}
              >
                {mode === "clipper" && (
                  <motion.span
                    layoutId="new-video-mode-pill"
                    transition={STUDIO_SPRING}
                    className="absolute inset-0 rounded-lg border border-brand-purple/40 bg-gradient-to-r from-brand-purple/25 to-brand-blue/20"
                  />
                )}
                <Wand2 className="relative z-10 h-3.5 w-3.5 text-[#C9B6FF]" />
                <span className="relative z-10">AI Shorts Clipper</span>
              </button>

              <button
                type="button"
                onClick={() => setMode("remix")}
                className={`relative inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold transition-colors ${
                  mode === "remix" ? "text-studio-white" : "text-studio-muted hover:text-studio-silver"
                }`}
              >
                {mode === "remix" && (
                  <motion.span
                    layoutId="new-video-mode-pill"
                    transition={STUDIO_SPRING}
                    className="absolute inset-0 rounded-lg border border-brand-cyan/40 bg-gradient-to-r from-brand-blue/25 to-brand-cyan/20"
                  />
                )}
                <Scissors className="relative z-10 h-3.5 w-3.5 text-brand-cyan" />
                <span className="relative z-10">YouTube Remix</span>
              </button>
            </div>
          </div>
        </div>
      </motion.header>

      {/* Active Workspace */}
      <AnimatePresence mode="wait">
        {mode === "clipper" ? (
          <motion.div
            key="clipper"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: STUDIO_EASE }}
          >
            <AIAutoClipperWorkspace
              youtubeApiConfigured={youtubeApiConfigured}
              onLibraryChanged={onLibraryChanged}
              onNavigate={onNavigate}
              onSwitchToRemix={() => setMode("remix")}
            />
          </motion.div>
        ) : (
          <motion.div
            key="remix"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: STUDIO_EASE }}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-studio-sidebar/70 px-4 py-2.5 text-[12.5px] text-studio-silver">
              <span className="inline-flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-brand-cyan" />
                Own the original recording? Switch back to generate multiple AI Shorts automatically.
              </span>
              <button
                type="button"
                onClick={() => setMode("clipper")}
                className="inline-flex items-center gap-1 font-semibold text-[#98F1FB] hover:underline"
              >
                Open AI Shorts Clipper <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <YouTubeRemixStudio
              youtubeApiConfigured={youtubeApiConfigured}
              onLibraryChanged={onLibraryChanged}
              onSwitchToClipper={() => setMode("clipper")}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
