import { MotionConfig } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { Layout } from "./components/Layout";
import { ToastViewport, type ToastMessage } from "./components/Toast";
import { api } from "./lib/api";
import { AutoPublishingPage } from "./pages/AutoPublishingPage";
import { DashboardPage } from "./pages/DashboardPage";
import { NewVideoPage } from "./pages/NewVideoPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ShortsStudioPage } from "./pages/ShortsStudioPage";
import { YouTubeChannelPage } from "./pages/YouTubeChannelPage";
import type { DashboardSummaryResponse, HealthResponse, NavPage } from "./types/api";

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>(() => {
    const params = new URLSearchParams(window.location.search);
    const pageParam = params.get("page");
    if (
      pageParam === "dashboard" ||
      pageParam === "new-video" ||
      pageParam === "shorts-studio" ||
      pageParam === "youtube-channel" ||
      pageParam === "auto-publishing" ||
      pageParam === "settings"
    ) {
      return pageParam;
    }
    return "dashboard";
  });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [autoPubTabRequest, setAutoPubTabRequest] = useState<{ tab: "queue" | "settings"; seq: number } | null>(null);
  const toastIdRef = useRef(1);

  const openAutoPublishingTab = useCallback((tab: "queue" | "settings") => {
    setAutoPubTabRequest((prev) => ({ tab, seq: (prev?.seq ?? 0) + 1 }));
    setActivePage("auto-publishing");
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (tone: ToastMessage["tone"], title: string, description?: string) => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, tone, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
    },
    [],
  );

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    }

    const [healthResult, summaryResult] = await Promise.allSettled([
      api.getHealth(),
      api.getDashboardSummary(),
    ]);

    if (healthResult.status === "fulfilled") {
      setHealth(healthResult.value);
      setHealthError(null);
    } else {
      setHealth(null);
      setHealthError(
        healthResult.reason instanceof Error
          ? healthResult.reason.message
          : "Health check failed",
      );
    }

    if (summaryResult.status === "fulfilled") {
      setSummary(summaryResult.value);
      setSummaryError(null);
    } else {
      setSummary(null);
      setSummaryError(
        summaryResult.reason instanceof Error
          ? summaryResult.reason.message
          : "Dashboard summary failed",
      );
    }

    setLoading(false);
    setRefreshing(false);
    if (isManualRefresh) {
      if (healthResult.status === "fulfilled" && summaryResult.status === "fulfilled") {
        pushToast("success", "Studio synced", "Latest backend metrics and status loaded.");
      } else {
        pushToast("error", "Refresh incomplete", "Could not reach one or more API endpoints.");
      }
    }
  }, [pushToast]);

  useEffect(() => {
    void loadData();
    const timer = window.setInterval(() => {
      void loadData();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  const renderPage = () => {
    switch (activePage) {
      case "dashboard":
        return (
          <DashboardPage
            summary={summary}
            health={health}
            loading={loading}
            error={summaryError ?? healthError}
            onNavigate={setActivePage}
          />
        );
      case "new-video":
        return (
          <NewVideoPage
            youtubeApiConfigured={health?.integrations.youtube_api_configured ?? false}
            onLibraryChanged={() => void loadData()}
            onNavigate={setActivePage}
          />
        );
      case "shorts-studio":
        return (
          <ShortsStudioPage
            geminiConfigured={health?.integrations.gemini_configured ?? false}
            onNavigate={setActivePage}
            onOpenPublishingSettings={() => openAutoPublishingTab("settings")}
            onStudioChanged={() => void loadData()}
          />
        );
      case "youtube-channel":
        return <YouTubeChannelPage onConnectionChanged={() => void loadData()} />;
      case "auto-publishing":
        return (
          <AutoPublishingPage
            initialTabRequest={autoPubTabRequest}
            onNavigate={setActivePage}
            onPublishingChanged={() => void loadData()}
          />
        );
      case "settings":
        return <SettingsPage />;
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <Layout
        activePage={activePage}
        onNavigate={setActivePage}
        health={health}
        healthError={healthError}
        channel={summary?.connected_channel ?? null}
        refreshing={refreshing}
        onRefresh={() => void loadData(true)}
      >
        {renderPage()}
      </Layout>
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
  );
}
