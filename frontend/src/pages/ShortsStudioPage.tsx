import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Subtitles,
  Tag,
  Trash2,
  Type,
  UploadCloud,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioWaveform } from "../components/AudioWaveform";
import { ChannelAvatar } from "../components/ChannelAvatar";
import { STUDIO_EASE, STUDIO_SPRING } from "../components/motion";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import { formatBytes } from "../lib/youtube";
import type {
  AllowedClipDuration,
  AllowedLanguage,
  AllowedNumClips,
  ClipJobResponse,
  CompositionMode,
  GeneratedClipResponse,
  JobStatus,
  MediaLibraryRecord,
  NavPage,
  PrivacyStatus,
  PublishableClipItem,
  PublishingOverviewResponse,
} from "../types/api";

interface ShortsStudioPageProps {
  geminiConfigured?: boolean;
  onNavigate?: (page: NavPage) => void;
  onOpenPublishingSettings?: () => void;
  onStudioChanged?: () => void;
}

type InspectorTab = "metadata" | "publish";
type ClipFilter = "all" | "draft" | "approved" | "uploaded";

const CLIP_OPTIONS: AllowedNumClips[] = [2, 5, 10];
const DURATION_OPTIONS: AllowedClipDuration[] = [15, 30, 45, 60];
const CATEGORIES = [
  { id: "20", label: "Gaming" },
  { id: "22", label: "People & Blogs" },
  { id: "24", label: "Entertainment" },
  { id: "26", label: "Howto & Style" },
  { id: "27", label: "Education" },
  { id: "28", label: "Science & Tech" },
];
const ACTIVE_STATUSES = new Set<JobStatus>([
  "waiting",
  "extracting_audio",
  "transcribing",
  "analyzing_highlights",
  "rendering_clips",
]);

function formatSeconds(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function StudioEmptyIllustration() {
  return (
    <div className="float-slow relative mx-auto flex h-36 w-56 items-center justify-center" aria-hidden="true">
      <div className="absolute inset-4 rounded-full bg-gradient-to-tr from-brand-purple/20 via-brand-blue/12 to-brand-cyan/20 blur-2xl" />
      <svg viewBox="0 0 220 140" fill="none" className="relative h-full w-full" xmlns="http://www.w3.org/2000/svg">
        {/* Horizontal multi-track timeline base */}
        <rect x="12" y="96" width="196" height="32" rx="8" fill="#0B1020" stroke="rgba(255,255,255,0.09)" />
        <rect x="22" y="104" width="118" height="6" rx="3" fill="url(#stVideo)" fillOpacity="0.55" />
        <rect x="22" y="114" width="84" height="5" rx="2.5" fill="#25D9ED" fillOpacity="0.35" />
        <rect x="112" y="114" width="60" height="5" rx="2.5" fill="#8957FF" fillOpacity="0.4" />
        <line x1="88" y1="92" x2="88" y2="132" stroke="#F7F8FF" strokeOpacity="0.7" strokeWidth="1.5" />
        {/* Center vertical 9:16 canvas */}
        <rect x="78" y="8" width="64" height="102" rx="12" fill="#070A16" stroke="url(#stFrame)" strokeWidth="1.6" />
        <rect x="86" y="17" width="48" height="62" rx="6" fill="#121A30" />
        <path d="M105 40L119 48L105 56V40Z" fill="#25D9ED" />
        <rect x="88" y="86" width="44" height="4" rx="2" fill="#F7F8FF" fillOpacity="0.7" />
        <rect x="94" y="94" width="32" height="3.5" rx="1.75" fill="#8957FF" fillOpacity="0.85" />
        {/* Side editor card hints */}
        <rect x="16" y="26" width="48" height="56" rx="8" fill="#0E1426" stroke="rgba(255,255,255,0.07)" />
        <rect x="24" y="36" width="32" height="18" rx="4" fill="#192541" />
        <rect x="24" y="60" width="28" height="4" rx="2" fill="rgba(255,255,255,0.2)" />
        <rect x="24" y="68" width="20" height="3" rx="1.5" fill="rgba(255,255,255,0.12)" />
        <rect x="156" y="26" width="48" height="56" rx="8" fill="#0E1426" stroke="rgba(255,255,255,0.07)" />
        <rect x="164" y="36" width="32" height="5" rx="2.5" fill="rgba(255,255,255,0.2)" />
        <rect x="164" y="46" width="26" height="4" rx="2" fill="#25D9ED" fillOpacity="0.45" />
        <rect x="164" y="56" width="32" height="16" rx="4" fill="#8957FF" fillOpacity="0.22" />
        <defs>
          <linearGradient id="stVideo" x1="22" y1="104" x2="140" y2="104" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8957FF" />
            <stop offset="1" stopColor="#25D9ED" />
          </linearGradient>
          <linearGradient id="stFrame" x1="78" y1="8" x2="142" y2="110" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8957FF" />
            <stop offset="0.55" stopColor="#3978FF" />
            <stop offset="1" stopColor="#25D9ED" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );
}

export function ShortsStudioPage({
  geminiConfigured = false,
  onNavigate,
  onOpenPublishingSettings,
  onStudioChanged,
}: ShortsStudioPageProps) {
  const [videos, setVideos] = useState<MediaLibraryRecord[]>([]);
  const [jobs, setJobs] = useState<ClipJobResponse[]>([]);
  const [clips, setClips] = useState<GeneratedClipResponse[]>([]);
  const [pubOverview, setPubOverview] = useState<PublishingOverviewResponse | null>(null);
  const [pubOverviewError, setPubOverviewError] = useState<string | null>(null);
  const [musicCount, setMusicCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const hydratedClipPrivacyRef = useRef<number | null>(null);

  const [selectedClipId, setSelectedClipId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [clipFilter, setClipFilter] = useState<ClipFilter>("all");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("metadata");
  const [showGenerator, setShowGenerator] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GeneratedClipResponse | null>(null);
  const [copiedMeta, setCopiedMeta] = useState(false);

  // Batch generation drawer state
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [numClips, setNumClips] = useState<AllowedNumClips>(5);
  const [clipDuration, setClipDuration] = useState<AllowedClipDuration>(30);
  const [language, setLanguage] = useState<AllowedLanguage>("auto");
  const [compositionMode, setCompositionMode] = useState<CompositionMode>("center_crop");
  const [enableSubtitles, setEnableSubtitles] = useState(true);
  const [enableProgressBar, setEnableProgressBar] = useState(true);
  const [enableMusic, setEnableMusic] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // AI Metadata & Upload settings state
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editHashtags, setEditHashtags] = useState<string[]>([]);
  const [hashtagDraft, setHashtagDraft] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [editThumbnailText, setEditThumbnailText] = useState("");
  const [editPrivacy, setEditPrivacy] = useState<PrivacyStatus>("private");
  const [editCategory, setEditCategory] = useState("22");
  const [editMadeForKids, setEditMadeForKids] = useState(false);

  const [savingMeta, setSavingMeta] = useState(false);
  const [generatingMeta, setGeneratingMeta] = useState(false);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [uploadingId, setUploadingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmPublicPublish, setConfirmPublicPublish] = useState(false);

  // Video player state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);

  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; message: string; link?: string } | null>(null);

  const pubMap = useMemo(() => {
    const m = new Map<number, PublishableClipItem>();
    for (const item of pubOverview?.clips ?? []) m.set(item.id, item);
    return m;
  }, [pubOverview]);

  const filteredClips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return clips.filter((clip) => {
      const pub = pubMap.get(clip.id);
      const isUploaded = pub?.upload_state === "uploaded";
      const isApproved = Boolean(pub?.approved);

      if (clipFilter === "uploaded" && !isUploaded) return false;
      if (clipFilter === "approved" && (!isApproved || isUploaded)) return false;
      if (clipFilter === "draft" && (isApproved || isUploaded)) return false;

      if (!q) return true;
      return (
        clip.title.toLowerCase().includes(q) ||
        clip.source_title.toLowerCase().includes(q) ||
        clip.youtube_video_id.toLowerCase().includes(q) ||
        clip.hashtags.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [clips, pubMap, searchQuery, clipFilter]);

  const selectedClip = useMemo(
    () =>
      clips.find((c) => c.id === selectedClipId) ??
      filteredClips[0] ??
      clips[0] ??
      null,
    [clips, filteredClips, selectedClipId],
  );
  const selectedPub = selectedClip ? pubMap.get(selectedClip.id) ?? null : null;
  const selectedVideo = useMemo(
    () => videos.find((v) => v.youtube_video_id === selectedVideoId) ?? null,
    [videos, selectedVideoId],
  );
  const hasActiveJobs = useMemo(() => jobs.some((j) => ACTIVE_STATUSES.has(j.status)), [jobs]);
  const allowPublic = Boolean(pubOverview?.settings.allow_public_publishing);
  const channelConnected = Boolean(pubOverview?.channel.connected);
  const hasUploadScope = Boolean(pubOverview?.has_upload_scope);
  const publicRequiresApproval = editPrivacy === "public" && !selectedPub?.approved;

  const pushFeedback = useCallback((tone: "success" | "error", message: string, link?: string) => {
    setFeedback({ tone, message, link });
  }, []);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    try {
      await api.ensureSession(signal);
      const [libRes, jobsRes, clipsRes, musicRes] = await Promise.all([
        api.listMediaLibrary(signal),
        api.listClipJobs(signal),
        api.listGeneratedClips(signal),
        api.listMusicTracks(signal),
      ]);
      setVideos(libRes.items);
      setJobs(jobsRes.items);
      setClips(clipsRes.items);
      setMusicCount(musicRes.length);
      try {
        const pubRes = await api.getPublishingOverview(signal);
        setPubOverview(pubRes);
        setPubOverviewError(null);
      } catch (pubErr) {
        if (pubErr instanceof DOMException && pubErr.name === "AbortError") return;
        setPubOverviewError(
          pubErr instanceof Error
            ? pubErr.message
            : "Could not load publishing settings.",
        );
      }
      setSelectedVideoId((prev) => {
        if (prev && libRes.items.some((v) => v.youtube_video_id === prev)) return prev;
        return libRes.items.find((v) => v.has_authorized_media)?.youtube_video_id ?? libRes.items[0]?.youtube_video_id ?? "";
      });
      setSelectedClipId((prev) => {
        if (prev && clipsRes.items.some((c) => c.id === prev)) return prev;
        return clipsRes.items[0]?.id ?? null;
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  // Refresh latest publishing settings whenever window/tab regains focus
  useEffect(() => {
    const refreshSettings = () => {
      void loadAll();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") refreshSettings();
    };
    window.addEventListener("focus", refreshSettings);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", refreshSettings);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadAll]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void loadAll();
      onStudioChanged?.();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, loadAll, onStudioChanged]);

  // Sync editor fields when selected clip changes
  useEffect(() => {
    if (!selectedClip) return;
    const pub = pubMap.get(selectedClip.id);
    setEditTitle(pub?.title ?? selectedClip.title);
    setEditDescription(pub?.description ?? selectedClip.description);
    setEditHashtags(pub?.hashtags ?? selectedClip.hashtags);
    setEditTags(pub?.tags ?? []);
    setEditThumbnailText(pub?.thumbnail_text ?? "");
    setEditPrivacy(pub?.privacy_status ?? "private");
    setEditCategory(pub?.category_id ?? "22");
    setEditMadeForKids(Boolean(pub?.made_for_kids));
    hydratedClipPrivacyRef.current = pub ? selectedClip.id : null;
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setVideoDuration(selectedClip.duration_seconds);
  }, [selectedClip?.id]);

  // Hydrate clip metadata once pubOverview arrives after initial mount (never overwrites user edits)
  useEffect(() => {
    if (!selectedClip || !pubOverview) return;
    if (hydratedClipPrivacyRef.current === selectedClip.id) return;
    const pub = pubMap.get(selectedClip.id);
    if (!pub) return;
    setEditTitle(pub.title);
    setEditDescription(pub.description);
    setEditHashtags(pub.hashtags);
    setEditTags(pub.tags ?? []);
    setEditThumbnailText(pub.thumbnail_text ?? "");
    setEditPrivacy(pub.privacy_status);
    setEditCategory(pub.category_id);
    setEditMadeForKids(Boolean(pub.made_for_kids));
    hydratedClipPrivacyRef.current = selectedClip.id;
  }, [selectedClip?.id, pubOverview, pubMap]);

  // Keep video element volume synced
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.volume = volume;
    el.muted = isMuted;
  }, [volume, isMuted, selectedClip?.id]);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  };

  const toggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  };

  const handleVolumeChange = (next: number) => {
    const clamped = Math.max(0, Math.min(1, next));
    setVolume(clamped);
    if (clamped > 0 && isMuted) setIsMuted(false);
    if (clamped === 0 && !isMuted) setIsMuted(true);
  };

  const handleSkip = (deltaSeconds: number) => {
    const el = videoRef.current;
    if (!el) return;
    const target = Math.max(0, Math.min(videoDuration || el.duration || 0, el.currentTime + deltaSeconds));
    el.currentTime = target;
    setCurrentTime(target);
  };

  const handleSeek = (ratio: number) => {
    const el = videoRef.current;
    if (!el || !videoDuration) return;
    const t = Math.max(0, Math.min(videoDuration, ratio * videoDuration));
    el.currentTime = t;
    setCurrentTime(t);
  };

  const handleFullscreen = () => {
    const el = videoRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el.requestFullscreen) void el.requestFullscreen();
  };

  const handleGenerate = async () => {
    setFeedback(null);
    if (!selectedVideo || !selectedVideo.has_authorized_media) {
      pushFeedback("error", "Original source media required. Import an authorized video in New Video first.");
      return;
    }
    setSubmitting(true);
    try {
      const job = await api.createClipJob({
        youtube_video_id: selectedVideo.youtube_video_id,
        num_clips: Math.max(1, Math.min(25, Math.round(numClips || 5))),
        clip_duration: clipDuration,
        language,
        enable_subtitles: enableSubtitles,
        enable_progress_bar: enableProgressBar,
        enable_background_music: enableMusic,
        composition_mode: compositionMode,
      });
      pushFeedback("success", `Generation job #${job.id} started.`);
      await loadAll();
      onStudioChanged?.();
    } catch (err) {
      pushFeedback("error", err instanceof Error ? err.message : "Failed to start generation job.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveMetadata = async () => {
    if (!selectedClip) return;
    setSavingMeta(true);
    setFeedback(null);
    try {
      await api.ensureSession();
      await api.updateClipMetadata(selectedClip.id, {
        title: editTitle,
        description: editDescription,
        hashtags: editHashtags,
        tags: editTags,
        thumbnail_text: editThumbnailText.trim() || null,
        category_id: editCategory,
        privacy_status: editPrivacy,
        made_for_kids: editMadeForKids,
      });
      pushFeedback("success", "Clip metadata and upload settings saved.");
      await loadAll();
    } catch (err) {
      pushFeedback("error", err instanceof Error ? err.message : "Failed to save metadata.");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleGenerateAiMeta = async () => {
    if (!selectedClip) return;
    setGeneratingMeta(true);
    setFeedback(null);
    try {
      await api.ensureSession();
      const meta = await api.generateClipMetadata(selectedClip.id);
      setEditTitle(meta.title);
      setEditDescription(meta.description);
      setEditHashtags(meta.hashtags);
      setEditTags(meta.tags ?? []);
      setEditThumbnailText(meta.thumbnail_text ?? "");
      pushFeedback("success", "Metadata regenerated with Gemini from the actual clip transcript.");
      await loadAll();
    } catch (err) {
      pushFeedback("error", err instanceof Error ? err.message : "Gemini metadata generation failed.");
    } finally {
      setGeneratingMeta(false);
    }
  };

  const handleCopyMetadata = async () => {
    const parts = [
      editTitle.trim(),
      "",
      editDescription.trim(),
      editHashtags.length ? `\n${editHashtags.join(" ")}` : "",
      editTags.length ? `\nTags: ${editTags.join(", ")}` : "",
      editThumbnailText.trim() ? `\nThumbnail Text: ${editThumbnailText.trim()}` : "",
    ]
      .join("\n")
      .trim();

    try {
      await navigator.clipboard.writeText(parts);
      setCopiedMeta(true);
      pushFeedback("success", "Metadata copied to clipboard.");
      window.setTimeout(() => setCopiedMeta(false), 1800);
    } catch {
      pushFeedback("error", "Clipboard access blocked by browser.");
    }
  };

  const handleApproveClip = async () => {
    if (!selectedClip) return;
    setApprovingId(selectedClip.id);
    setFeedback(null);
    try {
      await api.ensureSession();
      await api.approveClip(selectedClip.id);
      pushFeedback("success", `Clip #${selectedClip.id} approved for YouTube upload.`);
      await loadAll();
      onStudioChanged?.();
    } catch (err) {
      pushFeedback("error", err instanceof Error ? err.message : "Could not approve clip.");
    } finally {
      setApprovingId(null);
    }
  };

  const executeUploadNow = async (confirmedPublic: boolean) => {
    if (!selectedClip) return;
    if (!channelConnected || !hasUploadScope) {
      onNavigate?.("youtube-channel");
      return;
    }
    if (editPrivacy === "public" && !allowPublic) {
      pushFeedback("error", "Public publishing is locked. Enable 'Allow Public Publishing' in Auto Publishing settings first.");
      return;
    }
    if (publicRequiresApproval) {
      pushFeedback("error", "Approve this clip before publishing publicly to YouTube.");
      return;
    }
    setUploadingId(selectedClip.id);
    setFeedback(null);
    try {
      await api.ensureSession();
      const res = (await api.uploadClipNow(selectedClip.id, {
        title: editTitle,
        description: editDescription,
        hashtags: editHashtags,
        tags: editTags,
        category_id: editCategory,
        privacy_status: editPrivacy,
        made_for_kids: editMadeForKids,
        confirm_public: confirmedPublic,
      })) as { youtube_video_url?: string };
      pushFeedback(
        "success",
        `Upload queued for Short #${selectedClip.id} (${editPrivacy}). Checking YouTube status…`,
        res?.youtube_video_url,
      );
      await loadAll();
      onStudioChanged?.();
    } catch (err) {
      pushFeedback("error", err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingId(null);
    }
  };

  const handleUploadNow = async () => {
    if (!selectedClip) return;
    if (!channelConnected || !hasUploadScope) {
      onNavigate?.("youtube-channel");
      return;
    }
    if (editPrivacy === "public") {
      if (!allowPublic) {
        pushFeedback("error", "Public publishing is locked. Enable 'Allow Public Publishing' in Auto Publishing settings first.");
        return;
      }
      if (publicRequiresApproval) {
        pushFeedback("error", "Approve this clip before publishing publicly to YouTube.");
        return;
      }
      setConfirmPublicPublish(true);
      return;
    }
    await executeUploadNow(false);
  };

  const handleAddHashtag = () => {
    const clean = hashtagDraft.trim().replace(/\s+/g, "");
    if (!clean) return;
    const tag = clean.startsWith("#") ? clean : `#${clean}`;
    if (!editHashtags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      setEditHashtags((prev) => [...prev, tag]);
    }
    setHashtagDraft("");
  };

  const handleAddTag = () => {
    const clean = tagDraft.trim();
    if (!clean) return;
    if (!editTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setEditTags((prev) => [...prev, clean]);
    }
    setTagDraft("");
  };

  const confirmDeleteClip = async () => {
    if (!deleteTarget) return;
    setDeletingId(deleteTarget.id);
    setFeedback(null);
    try {
      await api.deleteGeneratedClip(deleteTarget.id);
      pushFeedback("success", `Deleted Short #${deleteTarget.id}.`);
      setDeleteTarget(null);
      await loadAll();
      onStudioChanged?.();
    } catch (err) {
      pushFeedback("error", err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setDeletingId(null);
    }
  };

  const progressRatio = videoDuration > 0 ? Math.min(1, currentTime / videoDuration) : 0;
  const durationLabel = videoDuration || selectedClip?.duration_seconds || 0;
  const rulerTicks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="space-y-4">
      {/* Compact Editor Header Toolbar */}
      <motion.header
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.26, ease: STUDIO_EASE }}
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0B0F1E]/95 px-5 py-3.5 backdrop-blur-md"
      >
        <div className="flex items-center gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-studio-dim">
              Obsidian Video Editor
            </p>
            <h2 className="text-[20px] font-bold tracking-[-0.025em] text-studio-white">
              Shorts Studio
            </h2>
          </div>
          <span className="hidden h-7 w-px bg-white/[0.08] sm:block" />
          <div className="hidden items-center gap-2 sm:flex">
            <StatusBadge tone="neutral">{clips.length} clips</StatusBadge>
            <StatusBadge tone={geminiConfigured ? "emerald" : "amber"} dot pulse={geminiConfigured}>
              {geminiConfigured ? "Gemini Ready" : "Gemini Key Needed"}
            </StatusBadge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowGenerator((v) => !v)}
            className="studio-btn-secondary py-1.5 text-[12px]"
          >
            <Wand2 className="h-3.5 w-3.5 text-brand-cyan" />
            Generate Batch
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showGenerator ? "rotate-180" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => onNavigate?.("new-video")}
            className="studio-btn-primary py-1.5 text-[12px]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Create New Short
          </button>
        </div>
      </motion.header>

      {/* Collapsible Batch Generator Drawer */}
      <AnimatePresence initial={false}>
        {showGenerator && (
          <motion.section
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.24, ease: STUDIO_EASE }}
            className="overflow-hidden"
          >
            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0F1E] p-5">
              {videos.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2C46D]/25 bg-[#F2C46D]/[0.06] p-3.5 text-[12.5px] text-[#FAD996]">
                  <span className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    Import an authorized source video in New Video first.
                  </span>
                  <button type="button" onClick={() => onNavigate?.("new-video")} className="studio-btn-primary py-1.5 text-[12px]">
                    Open New Video
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <select value={selectedVideoId} onChange={(e) => setSelectedVideoId(e.target.value)} className="studio-input py-2">
                    {videos.map((v) => (
                      <option key={v.youtube_video_id} value={v.youtube_video_id}>
                        {v.title} ({v.youtube_video_id}) — {v.has_authorized_media ? "Ready" : "Source media required"}
                      </option>
                    ))}
                  </select>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Clips</p>
                      <div className="flex items-center gap-1.5">
                        {CLIP_OPTIONS.map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => setNumClips(n)}
                            className={`rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition ${
                              numClips === n ? "border-brand-purple bg-brand-purple/25 text-white" : "border-white/[0.08] bg-[#070A16] text-studio-muted"
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={numClips}
                          onChange={(e) => setNumClips(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                          aria-label="Custom clip count"
                          className="studio-input w-14 py-1 text-center font-mono text-[12px]"
                        />
                      </div>
                    </div>

                    <div>
                      <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Duration</p>
                      <div className="flex gap-1.5">
                        {DURATION_OPTIONS.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setClipDuration(d)}
                            className={`rounded-lg border px-2 py-1 text-[12px] font-semibold transition ${
                              clipDuration === d ? "border-brand-cyan bg-brand-cyan/15 text-white" : "border-white/[0.08] bg-[#070A16] text-studio-muted"
                            }`}
                          >
                            {d}s
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Language</p>
                      <select value={language} onChange={(e) => setLanguage(e.target.value as AllowedLanguage)} className="studio-input py-1.5 text-[12px]">
                        <option value="auto">Auto Detect</option>
                        <option value="en">English</option>
                        <option value="hi">Hindi</option>
                      </select>
                    </div>

                    <div>
                      <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Smart Crop</p>
                      <select value={compositionMode} onChange={(e) => setCompositionMode(e.target.value as CompositionMode)} className="studio-input py-1.5 text-[12px]">
                        <option value="center_crop">Center Crop (9:16)</option>
                        <option value="blur_fit">Blur Fit (Gameplay)</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
                    <div className="flex flex-wrap gap-2 text-[11.5px]">
                      <MiniChip active={enableSubtitles} onClick={() => setEnableSubtitles((v) => !v)} icon={Subtitles} label="Subtitles" />
                      <MiniChip active={enableProgressBar} onClick={() => setEnableProgressBar((v) => !v)} icon={Clock} label="Progress Bar" />
                      <MiniChip active={enableMusic} onClick={() => setEnableMusic((v) => !v)} icon={Music} label={`Music${musicCount ? ` (${musicCount})` : ""}`} />
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleGenerate()}
                      disabled={submitting || !selectedVideo?.has_authorized_media}
                      className="studio-btn-primary px-5 py-2 text-[12.5px]"
                    >
                      {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      Generate Shorts
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Notification Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-[12.5px] ${
              feedback.tone === "success"
                ? "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-100"
                : "border-rose-400/25 bg-rose-400/[0.08] text-rose-100"
            }`}
          >
            <span className="flex items-center gap-2">
              {feedback.tone === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" /> : <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />}
              {feedback.message}
            </span>
            <div className="flex items-center gap-3">
              {feedback.link && (
                <a href={feedback.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[#98F1FB] hover:underline">
                  View on YouTube <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notification" className="opacity-70 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Real Active Processing Strip */}
      {hasActiveJobs && (
        <section className="rounded-xl border border-brand-cyan/25 bg-[#0B0F1E] p-4">
          {jobs.filter((j) => ACTIVE_STATUSES.has(j.status)).map((job) => (
            <div key={job.id} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="truncate text-[12.5px] font-medium text-studio-white">
                  Job #{job.id} · {job.stage_message}
                </p>
                <div className="flex items-center gap-2.5">
                  <AudioWaveform bars={8} height={16} active />
                  <span className="font-mono text-[12px] font-bold text-[#98F1FB]">{job.progress_percent}%</span>
                </div>
              </div>
              <div className="relative h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="progress-shimmer h-full rounded-full bg-gradient-to-r from-brand-purple via-brand-blue to-brand-cyan transition-all duration-300"
                  style={{ width: `${Math.max(5, job.progress_percent)}%` }}
                />
              </div>
            </div>
          ))}
        </section>
      )}

      {/* ============================================================
          THREE-PANEL EDITOR + BOTTOM TIMELINE
      ============================================================ */}
      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-12">
            <div className="h-[560px] animate-pulse rounded-2xl bg-[#0B0F1E] lg:col-span-3" />
            <div className="h-[560px] animate-pulse rounded-2xl bg-[#0B0F1E] lg:col-span-5" />
            <div className="h-[560px] animate-pulse rounded-2xl bg-[#0B0F1E] md:col-span-2 lg:col-span-4" />
          </div>
          <div className="h-40 animate-pulse rounded-2xl bg-[#0B0F1E]" />
        </div>
      ) : clips.length === 0 ? (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: STUDIO_EASE }}
          className="rounded-2xl border border-white/[0.08] bg-[#0B0F1E] px-6 py-16 text-center"
        >
          <StudioEmptyIllustration />
          <h3 className="mt-6 text-[19px] font-bold tracking-[-0.02em] text-studio-white">
            Your Shorts Studio Is Ready
          </h3>
          <p className="mx-auto mt-2 max-w-md text-[13px] leading-relaxed text-studio-muted">
            Import an authorized original video in <strong className="text-studio-silver">New Video</strong> and run AI clipping to transcribe, detect highlights, and render real 1080×1920 MP4 Shorts here.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate?.("new-video")}
              className="studio-btn-primary px-6 py-2.5 text-[13.5px]"
            >
              <Sparkles className="h-4 w-4" />
              Create New Short
            </button>
          </div>
        </motion.section>
      ) : (
        <div className="space-y-4">
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-12">
            {/* LEFT PANEL — CLIP LIBRARY (Search + Filter + Thumbnails) */}
            <aside className="order-2 flex max-h-[680px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0B0F1E] md:order-1 lg:col-span-3">
              <div className="space-y-2.5 border-b border-white/[0.06] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-studio-dim">
                    Clip Library
                  </span>
                  <span className="font-mono text-[10.5px] text-studio-muted">
                    {filteredClips.length} / {clips.length}
                  </span>
                </div>

                {/* Search */}
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-studio-dim" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search clips or tags…"
                    aria-label="Search generated clips"
                    className="w-full rounded-lg border border-white/[0.08] bg-[#070A16] py-1.5 pl-8 pr-2.5 text-[12px] text-studio-white placeholder-studio-dim outline-none transition focus:border-brand-cyan/55"
                  />
                </div>

                {/* Filter pills */}
                <div className="flex flex-wrap gap-1">
                  {(["all", "draft", "approved", "uploaded"] as ClipFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setClipFilter(f)}
                      className={`rounded-md px-2 py-1 text-[10.5px] font-semibold capitalize transition ${
                        clipFilter === f
                          ? "bg-brand-purple/25 text-white ring-1 ring-brand-purple/45"
                          : "bg-white/[0.03] text-studio-dim hover:text-studio-silver"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
                {filteredClips.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <Film className="h-6 w-6 text-studio-dim/60" />
                    <p className="mt-2 text-[12px] text-studio-muted">No matching clips</p>
                  </div>
                ) : (
                  filteredClips.map((clip, idx) => {
                    const active = selectedClip?.id === clip.id;
                    const pub = pubMap.get(clip.id);
                    const stateLabel =
                      pub?.upload_state === "uploaded"
                        ? "Uploaded"
                        : pub?.upload_state === "scheduled"
                          ? "Scheduled"
                          : pub?.approved
                            ? "Approved"
                            : "Draft";
                    const stateDot =
                      pub?.upload_state === "uploaded"
                        ? "bg-emerald-400"
                        : pub?.approved
                          ? "bg-brand-cyan"
                          : "bg-studio-dim";

                    return (
                      <motion.button
                        key={clip.id}
                        type="button"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: Math.min(idx * 0.025, 0.2) }}
                        onClick={() => setSelectedClipId(clip.id)}
                        className="group relative flex w-full items-center gap-3 rounded-xl p-2 text-left transition-transform duration-150 hover:-translate-y-[1px]"
                      >
                        {active && (
                          <motion.span
                            layoutId="studio-active-clip"
                            transition={STUDIO_SPRING}
                            className="pointer-events-none absolute inset-0 rounded-xl border border-[#397BFF]/70 bg-gradient-to-r from-[#397BFF]/20 via-[#8657FF]/15 to-[#21D5EA]/12 shadow-[0_8px_24px_-12px_rgba(57,123,255,0.65)]"
                          />
                        )}
                        {!active && (
                          <span className="pointer-events-none absolute inset-0 rounded-xl border border-white/[0.05] group-hover:border-[#397BFF]/40" />
                        )}
                        {active && (
                          <span className="pointer-events-none absolute left-0 top-1/2 h-9 w-[3px] -translate-y-1/2 rounded-r bg-gradient-to-b from-[#397BFF] via-[#21D5EA] to-[#E64EB5]" />
                        )}

                        <div className="relative z-10 aspect-[9/16] h-[74px] shrink-0 overflow-hidden rounded-lg border border-white/[0.09] bg-black">
                          <video src={clip.preview_url} preload="metadata" muted className="h-full w-full object-cover" />
                          <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 font-mono text-[9px] text-white">
                            {formatSeconds(clip.duration_seconds)}
                          </span>
                        </div>

                        <div className="relative z-10 min-w-0 flex-1 space-y-1">
                          <p className="font-mono text-[9.5px] uppercase tracking-wider text-studio-dim">
                            #{String(idx + 1).padStart(2, "0")}
                          </p>
                          <p className="line-clamp-2 text-[12px] font-semibold leading-snug text-studio-white">
                            {clip.title}
                          </p>
                          <div className="flex items-center gap-1.5 text-[10.5px] text-studio-muted">
                            <span className={`h-1.5 w-1.5 rounded-full ${stateDot}`} />
                            <span>{stateLabel}</span>
                            {clip.engagement_score !== null && (
                              <span className="font-mono text-studio-dim">· {Math.round(clip.engagement_score)}</span>
                            )}
                          </div>
                        </div>
                      </motion.button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* CENTER PANEL — CINEMATIC 9:16 VIDEO PREVIEW */}
            {selectedClip && (
              <div className="order-1 flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#05070F] md:order-2 lg:col-span-5">
                <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#0B0F1E] px-4 py-2.5">
                  <div className="flex items-center gap-2 font-mono text-[10.5px] text-studio-silver">
                    <span>{selectedClip.resolution}</span>
                    <span className="text-studio-dim">·</span>
                    <span>9:16</span>
                    {selectedClip.has_subtitles && (
                      <>
                        <span className="text-studio-dim">·</span>
                        <span className="text-brand-cyan">CC</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <a
                      href={selectedClip.download_url}
                      download
                      title="Download MP4"
                      className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[10.5px] font-medium text-studio-silver transition hover:border-brand-cyan/45 hover:text-white"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </a>
                    <button
                      type="button"
                      onClick={handleFullscreen}
                      title="Full-screen preview"
                      className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[10.5px] font-medium text-studio-silver transition hover:border-white/[0.2] hover:text-white"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-1 items-center justify-center p-5">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={selectedClip.id}
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.985 }}
                      transition={{ duration: 0.22, ease: STUDIO_EASE }}
                      className="relative w-full max-w-[300px] overflow-hidden rounded-xl border border-white/[0.12] bg-black shadow-[0_32px_80px_-24px_rgba(0,0,0,0.95)]"
                    >
                      <div className="relative aspect-[9/16] w-full bg-black">
                        {isBuffering && (
                          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/40 backdrop-blur-[2px]">
                            <Loader2 className="h-7 w-7 animate-spin text-brand-cyan" />
                          </div>
                        )}
                        <video
                          ref={videoRef}
                          src={selectedClip.preview_url}
                          preload="metadata"
                          playsInline
                          onClick={togglePlay}
                          onPlay={() => setIsPlaying(true)}
                          onPause={() => setIsPlaying(false)}
                          onEnded={() => setIsPlaying(false)}
                          onWaiting={() => setIsBuffering(true)}
                          onCanPlay={() => setIsBuffering(false)}
                          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                          onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration || selectedClip.duration_seconds)}
                          className="h-full w-full cursor-pointer bg-black object-contain"
                        />
                      </div>

                      {!isPlaying && !isBuffering && (
                        <button
                          type="button"
                          onClick={togglePlay}
                          aria-label="Play Short preview"
                          className="absolute inset-0 flex items-center justify-center bg-black/20 transition hover:bg-black/10"
                        >
                          <motion.span
                            whileHover={{ scale: 1.08 }}
                            whileTap={{ scale: 0.94 }}
                            className="flex h-13 w-13 items-center justify-center rounded-full border border-white/25 bg-black/60 p-3.5 text-white backdrop-blur-md"
                          >
                            <Play className="ml-0.5 h-5 w-5" />
                          </motion.span>
                        </button>
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>

                {/* Compact Monitor Transport Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] bg-[#0B0F1E] px-4 py-2.5 text-[11px]">
                  <div className="flex items-center gap-2 font-mono text-studio-silver">
                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? "Pause" : "Play"}
                      className="rounded-md border border-white/[0.08] bg-[#070A16] p-1 text-white transition hover:border-brand-cyan/50"
                    >
                      {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    </button>
                    <span>
                      {formatSeconds(currentTime)} <span className="text-studio-dim">/ {formatSeconds(durationLabel)}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button type="button" onClick={toggleMute} aria-label={isMuted ? "Unmute" : "Mute"} className="text-studio-silver hover:text-white">
                      {isMuted || volume === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      aria-label="Volume"
                      className="h-1 w-20 cursor-pointer accent-[#25D9ED]"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* RIGHT PANEL — AI METADATA EDITOR & YOUTUBE PUBLISHING */}
            {selectedClip && (
              <aside className="order-3 flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0B0F1E] md:col-span-2 lg:col-span-4">
                <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-2">
                  <div className="flex items-center gap-1">
                    {(["metadata", "publish"] as InspectorTab[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setInspectorTab(t)}
                        className={`relative rounded-lg px-3 py-1.5 text-[12px] font-semibold capitalize transition ${
                          inspectorTab === t ? "text-studio-white" : "text-studio-muted hover:text-studio-silver"
                        }`}
                      >
                        {inspectorTab === t && (
                          <motion.span
                            layoutId="shorts-inspector-tab"
                            transition={STUDIO_SPRING}
                            className="absolute inset-0 rounded-lg border border-white/[0.09] bg-[#141A2E]"
                          />
                        )}
                        <span className="relative z-10">{t}</span>
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyMetadata()}
                      title="Copy metadata"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px] font-medium text-studio-silver transition hover:text-white"
                    >
                      {copiedMeta ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleGenerateAiMeta()}
                      disabled={generatingMeta}
                      className="inline-flex items-center gap-1 rounded-lg border border-brand-cyan/30 bg-brand-cyan/10 px-2.5 py-1 text-[11px] font-semibold text-[#98F1FB] transition hover:bg-brand-cyan/20 disabled:opacity-50"
                    >
                      {generatingMeta ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      Regenerate
                    </button>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <AnimatePresence mode="wait">
                    {inspectorTab === "metadata" ? (
                      <motion.div
                        key="meta"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16 }}
                        className="space-y-3"
                      >
                        <div>
                          <div className="mb-1 flex items-center justify-between">
                            <label className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Title</label>
                            <span className="font-mono text-[10px] text-studio-dim">{editTitle.length}/100</span>
                          </div>
                          <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} maxLength={100} className="studio-input py-2 text-[12.5px]" />
                        </div>

                        <div>
                          <div className="mb-1 flex items-center justify-between">
                            <label className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Description</label>
                            <span className="font-mono text-[10px] text-studio-dim">{editDescription.length}</span>
                          </div>
                          <textarea value={editDescription} onChange={(e) => setEditDescription(e.target.value)} rows={3} className="studio-input py-2 text-[12.5px]" />
                        </div>

                        <div>
                          <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">
                            <Type className="h-3 w-3" /> Suggested Thumbnail Text
                          </label>
                          <input
                            value={editThumbnailText}
                            onChange={(e) => setEditThumbnailText(e.target.value)}
                            maxLength={80}
                            placeholder="e.g. INSANE CLUTCH!"
                            className="studio-input py-1.5 text-[12px]"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Hashtags</label>
                          <div className="flex flex-wrap gap-1.5 pb-1.5">
                            {editHashtags.map((tag) => (
                              <span key={tag} className="inline-flex items-center gap-1 rounded-md border border-brand-cyan/25 bg-brand-cyan/[0.08] px-2 py-0.5 font-mono text-[10.5px] text-[#98F1FB]">
                                {tag}
                                <button type="button" onClick={() => setEditHashtags((prev) => prev.filter((t) => t !== tag))} aria-label={`Remove ${tag}`}>×</button>
                              </span>
                            ))}
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              value={hashtagDraft}
                              onChange={(e) => setHashtagDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleAddHashtag();
                                }
                              }}
                              placeholder="#AddHashtag"
                              className="studio-input py-1.5 text-[12px]"
                            />
                            <button type="button" onClick={handleAddHashtag} className="studio-btn-secondary py-1.5 text-[12px]">Add</button>
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">
                            <Tag className="h-3 w-3" /> Search Tags
                          </label>
                          <div className="flex flex-wrap gap-1 pb-1.5">
                            {editTags.map((tag) => (
                              <span key={tag} className="inline-flex items-center gap-1 rounded-md border border-brand-purple/30 bg-brand-purple/15 px-2 py-0.5 text-[10.5px] text-[#D8CBFF]">
                                {tag}
                                <button type="button" onClick={() => setEditTags((prev) => prev.filter((t) => t !== tag))} aria-label={`Remove ${tag}`}>×</button>
                              </span>
                            ))}
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              value={tagDraft}
                              onChange={(e) => setTagDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleAddTag();
                                }
                              }}
                              placeholder="Add keyword tag"
                              className="studio-input py-1.5 text-[12px]"
                            />
                            <button type="button" onClick={handleAddTag} className="studio-btn-secondary py-1.5 text-[12px]">Add</button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.06] bg-[#070A16] px-3 py-2 text-[10.5px]">
                          <div>
                            <p className="text-studio-dim">File</p>
                            <p className="font-mono text-studio-silver">{formatBytes(selectedClip.file_size_bytes)}</p>
                          </div>
                          <div>
                            <p className="text-studio-dim">Subtitles</p>
                            <p className={selectedClip.has_subtitles ? "text-brand-cyan" : "text-studio-dim"}>
                              {selectedClip.has_subtitles ? "Synced" : "None"}
                            </p>
                          </div>
                          <div>
                            <p className="text-studio-dim">Score</p>
                            <p className="font-mono text-studio-silver">
                              {selectedClip.engagement_score !== null ? `${Math.round(selectedClip.engagement_score)}/100` : "—"}
                            </p>
                          </div>
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="pub"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16 }}
                        className="space-y-3.5"
                      >
                        {/* Connected Channel Strip */}
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#070A16] p-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <ChannelAvatar
                              src={pubOverview?.channel.avatar_url ?? pubOverview?.channel.channel_thumbnail_url}
                              name={pubOverview?.channel.channel_name}
                              sizeClass="h-8 w-8"
                              borderClass="border border-brand-cyan/40"
                              fallbackIconClass="h-3.5 w-3.5"
                              showConnectedDot
                              dotClass="h-2 w-2"
                              connected={channelConnected}
                            />
                            <div className="min-w-0">
                              <p className="truncate text-[12.5px] font-semibold text-studio-white">
                                {channelConnected ? pubOverview?.channel.channel_name : "No Channel Connected"}
                              </p>
                              <p className="text-[10.5px] text-studio-dim">
                                {channelConnected
                                  ? hasUploadScope
                                    ? "Upload scope verified"
                                    : "Missing youtube.upload scope"
                                  : "Connect in YouTube Channel"}
                              </p>
                            </div>
                          </div>
                          <StatusBadge tone={channelConnected && hasUploadScope ? "emerald" : "amber"} dot>
                            {channelConnected && hasUploadScope ? "Ready" : "Action"}
                          </StatusBadge>
                        </div>

                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">YouTube Privacy</label>
                          <select
                            value={editPrivacy}
                            onChange={(e) => setEditPrivacy(e.target.value as PrivacyStatus)}
                            className="studio-input py-2 text-[12.5px]"
                          >
                            <option value="private">Private (Safe Default)</option>
                            <option value="unlisted">Unlisted</option>
                            <option value="public" disabled={!allowPublic}>
                              Public{!allowPublic ? " (Locked — enable in Auto Publishing)" : ""}
                            </option>
                          </select>

                          {pubOverviewError && (
                            <div className="mt-2 rounded-lg border border-rose-400/25 bg-rose-400/[0.08] px-3 py-2 text-[11px] leading-relaxed text-rose-200">
                              <p>Failed to load publishing settings: {pubOverviewError}</p>
                              <button
                                type="button"
                                onClick={() => void loadAll()}
                                className="mt-1 inline-flex items-center gap-1 font-semibold text-[#98F1FB] hover:underline"
                              >
                                Retry
                              </button>
                            </div>
                          )}

                          {!pubOverviewError && !allowPublic && (
                            <div className="mt-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-[11px] leading-relaxed text-[#FAD996]">
                              <p>
                                Public publishing is disabled for safety. Enable{" "}
                                <strong className="font-semibold text-white">Allow Public Publishing</strong>{" "}
                                inside <em>Auto Publishing → Automation Settings</em> to unlock this option.
                              </p>
                              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPublishingSettings
                                      ? onOpenPublishingSettings()
                                      : onNavigate?.("auto-publishing")
                                  }
                                  className="inline-flex items-center gap-1 font-semibold text-[#98F1FB] hover:underline"
                                >
                                  Open Auto Publishing Settings
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void loadAll()}
                                  className="text-studio-silver hover:text-white hover:underline"
                                >
                                  Refresh Settings
                                </button>
                              </div>
                            </div>
                          )}

                          {allowPublic && editPrivacy === "public" && (
                            <p className="mt-1.5 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] px-2.5 py-1.5 text-[11px] leading-relaxed text-emerald-200">
                              Public videos are visible to everyone on YouTube.{" "}
                              {publicRequiresApproval
                                ? "Explicit clip approval is required before publishing."
                                : "You will confirm before publishing."}
                            </p>
                          )}
                        </div>

                        <div>
                          <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Category</label>
                          <select value={editCategory} onChange={(e) => setEditCategory(e.target.value)} className="studio-input py-2 text-[12.5px]">
                            {CATEGORIES.map((c) => (
                              <option key={c.id} value={c.id}>{c.label}</option>
                            ))}
                          </select>
                        </div>

                        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#070A16] px-3 py-2.5 text-[12px] text-studio-silver">
                          <input
                            type="checkbox"
                            checked={editMadeForKids}
                            onChange={(e) => setEditMadeForKids(e.target.checked)}
                            className="rounded accent-[#8957FF]"
                          />
                          Made for kids (COPPA declaration)
                        </label>

                        {/* Real Upload Status */}
                        <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-[#070A16] p-3 text-[11.5px]">
                          <div className="flex items-center justify-between">
                            <span className="text-studio-dim">Upload Status</span>
                            <StatusBadge
                              tone={
                                selectedPub?.upload_state === "uploaded"
                                  ? "emerald"
                                  : selectedPub?.upload_state === "failed"
                                    ? "rose"
                                    : selectedPub?.approved
                                      ? "cyan"
                                      : "neutral"
                              }
                              dot
                            >
                              {(selectedPub?.upload_state ?? "awaiting_upload").replace(/_/g, " ")}
                            </StatusBadge>
                          </div>
                          {selectedPub?.uploaded_privacy_status && (
                            <div className="flex items-center justify-between pt-0.5">
                              <span className="text-studio-dim">YouTube Privacy</span>
                              <span className="font-mono text-[10.5px] capitalize text-studio-silver">
                                {selectedPub.uploaded_privacy_status}
                              </span>
                            </div>
                          )}
                          {selectedPub?.uploaded_video_url && (
                            <a
                              href={selectedPub.uploaded_video_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-[#98F1FB] hover:underline"
                            >
                              Open on YouTube <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {selectedPub?.error_message && (
                            <p className="text-[11px] text-rose-300">{selectedPub.error_message}</p>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Action Footer */}
                  <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-3.5">
                    <button type="button" onClick={() => void handleSaveMetadata()} disabled={savingMeta} className="studio-btn-secondary w-full py-2 text-[12px]">
                      {savingMeta ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      Save Changes
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleApproveClip()}
                        disabled={approvingId === selectedClip.id || Boolean(selectedPub?.approved)}
                        className="studio-btn-secondary py-2 text-[12px] disabled:opacity-60"
                      >
                        {approvingId === selectedClip.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className={`h-3.5 w-3.5 ${selectedPub?.approved ? "text-emerald-400" : ""}`} />
                        )}
                        {selectedPub?.approved ? "Approved" : "Approve"}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleUploadNow()}
                        disabled={
                          uploadingId === selectedClip.id ||
                          publicRequiresApproval ||
                          (editPrivacy === "public" && !allowPublic) ||
                          selectedPub?.upload_state === "uploaded" ||
                          selectedPub?.upload_state === "uploading" ||
                          selectedPub?.upload_state === "queued"
                        }
                        className="studio-btn-primary py-2 text-[12px]"
                      >
                        {uploadingId === selectedClip.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                        {selectedPub?.upload_state === "uploaded" ? "Uploaded" : "Publish"}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <a href={selectedClip.download_url} download className="studio-btn-secondary py-1.5 text-[11.5px]">
                        <Download className="h-3.5 w-3.5" />
                        Download MP4
                      </a>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedClip)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[11.5px] font-medium text-rose-200 transition hover:border-rose-400/35 hover:bg-rose-400/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </aside>
            )}
          </section>

          {/* BOTTOM PANEL — PROFESSIONAL MULTI-TRACK TIMELINE */}
          {selectedClip && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#0B0F1E] p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSkip(-5)}
                    aria-label="Skip back 5 seconds"
                    className="rounded-lg border border-white/[0.08] bg-[#070A16] p-1.5 text-studio-silver transition hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-studio-white text-[#070A16] transition hover:scale-105"
                  >
                    {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSkip(5)}
                    aria-label="Skip forward 5 seconds"
                    className="rounded-lg border border-white/[0.08] bg-[#070A16] p-1.5 text-studio-silver transition hover:text-white"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <span className="ml-2 font-mono text-[12px] text-studio-white">
                    {formatSeconds(currentTime)} <span className="text-studio-dim">/ {formatSeconds(durationLabel)}</span>
                  </span>
                </div>

                <div className="hidden items-center gap-8 font-mono text-[10px] text-studio-dim sm:flex">
                  {rulerTicks.map((t) => (
                    <span key={t}>{formatSeconds(t * durationLabel)}</span>
                  ))}
                </div>
              </div>

              <div className="relative space-y-1.5">
                {/* Continuous Playhead */}
                <div className="pointer-events-none absolute inset-y-0 left-[76px] right-0 z-10">
                  <span className="absolute top-0 h-full w-px bg-white/85 shadow-[0_0_8px_rgba(255,255,255,0.75)]" style={{ left: `${progressRatio * 100}%` }} />
                </div>

                {/* Video Track */}
                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Video</span>
                  <div
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      handleSeek((e.clientX - rect.left) / rect.width);
                    }}
                    className="relative h-7 flex-1 cursor-pointer overflow-hidden rounded-md border border-white/[0.08] bg-[#070A16]"
                  >
                    <div
                      className="h-full bg-gradient-to-r from-brand-purple/60 via-brand-blue/55 to-brand-cyan/60 transition-[width] duration-75"
                      style={{ width: `${progressRatio * 100}%` }}
                    />
                  </div>
                </div>

                {/* Subtitle Track */}
                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#FFA6E3]">Subtitles</span>
                  <div className="flex h-6 flex-1 items-center gap-1.5 overflow-hidden rounded-md border border-[#E64EB5]/30 bg-[#0D0F24] px-2">
                    {selectedClip.has_subtitles ? (
                      <>
                        <Subtitles className="h-3 w-3 shrink-0 text-[#E64EB5]" />
                        <span className="h-2.5 flex-1 rounded-sm bg-gradient-to-r from-[#E64EB5]/55 to-[#FF718A]/45" />
                        <span className="h-2.5 flex-1 rounded-sm bg-gradient-to-r from-[#8657FF]/55 to-[#E64EB5]/50" />
                        <span className="h-2.5 flex-1 rounded-sm bg-gradient-to-r from-[#E64EB5]/55 to-[#21D5EA]/45" />
                      </>
                    ) : (
                      <span className="text-[10.5px] text-studio-dim">No subtitle track burned into this clip</span>
                    )}
                  </div>
                </div>

                {/* Audio Waveform Track */}
                <div className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-[0.1em] text-studio-dim">Audio</span>
                  <div className="flex h-8 flex-1 items-center overflow-hidden rounded-md border border-white/[0.06] bg-[#070A16] px-2.5">
                    <AudioWaveform bars={42} height={22} active={isPlaying && !isMuted && volume > 0} />
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Public Publish Confirmation Modal */}
      <AnimatePresence>
        {confirmPublicPublish && selectedClip && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmPublicPublish(false)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.2, ease: STUDIO_EASE }}
              className="relative z-10 w-full max-w-md space-y-4 rounded-2xl border border-amber-400/25 bg-[#0D1221] p-6 shadow-2xl"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/12 text-[#FAD996]">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-[17px] font-bold text-studio-white">Publish Publicly to YouTube?</h3>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-studio-muted">
                    <strong className="text-studio-white">{editTitle || selectedClip.title}</strong> will be uploaded with{" "}
                    <strong className="text-emerald-300">Public</strong> visibility and can be watched by everyone on YouTube.
                  </p>
                </div>
              </div>
              <p className="rounded-xl border border-white/[0.07] bg-studio-sidebar/80 px-3.5 py-2.5 text-[11.5px] text-studio-silver">
                After upload, ClipPulse AI verifies the actual privacy status returned by YouTube and records it in Upload History.
              </p>
              <div className="flex justify-end gap-2.5 pt-1">
                <button type="button" onClick={() => setConfirmPublicPublish(false)} className="studio-btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmPublicPublish(false);
                    void executeUploadNow(true);
                  }}
                  className="studio-btn-primary"
                >
                  <UploadCloud className="h-4 w-4" />
                  Confirm Public Upload
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDeleteTarget(null)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 4 }}
              transition={{ duration: 0.2, ease: STUDIO_EASE }}
              className="relative z-10 w-full max-w-md space-y-4 rounded-2xl border border-white/[0.1] bg-[#0D1221] p-6 shadow-2xl"
            >
              <h3 className="text-[17px] font-bold text-studio-white">Delete Short #{deleteTarget.id}?</h3>
              <p className="text-[13px] leading-relaxed text-studio-muted">
                Removes the rendered MP4 file and metadata for <strong className="text-studio-white">{deleteTarget.title}</strong>. Your original authorized source video is preserved.
              </p>
              <div className="flex justify-end gap-2.5 pt-2">
                <button type="button" onClick={() => setDeleteTarget(null)} className="studio-btn-secondary">Cancel</button>
                <button
                  type="button"
                  onClick={() => void confirmDeleteClip()}
                  disabled={deletingId === deleteTarget.id}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-500/85 px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {deletingId === deleteTarget.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Delete
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MiniChip({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Subtitles;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition ${
        active ? "border-brand-cyan/45 bg-brand-cyan/12 text-studio-white" : "border-white/[0.08] bg-[#070A16] text-studio-muted hover:text-studio-silver"
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}
