import type {
  ClipJobListResponse,
  ClipJobResponse,
  ConnectedYouTubeChannelDetail,
  CreateClipJobPayload,
  CreateRemixActivityPayload,
  DashboardSummaryResponse,
  GeneratedClipListResponse,
  GeneratedMetadataResponse,
  HardwareProfileResponse,
  HealthResponse,
  MediaImportResponse,
  MediaLibraryListResponse,
  MediaLibraryRecord,
  PrivacyStatus,
  ProcessingMode,
  ProcessingSettings,
  PublishingOverviewResponse,
  PublishingSettings,
  RemixActivityItem,
  RemixActivityListResponse,
  SessionInfoResponse,
  SettingsStatusResponse,
  UploadHistoryResponse,
  UrlHistoryListResponse,
  YouTubeLookupResponse,
  YouTubeOAuthDisconnectResponse,
  YouTubeOAuthStartResponse,
  YouTubeOAuthStatusResponse,
} from "../types/api";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as {
      detail?: string | { code?: string; message?: string };
    };
    if (typeof body.detail === "string") {
      return new ApiError(body.detail, response.status);
    }
    if (body.detail && typeof body.detail === "object") {
      return new ApiError(
        body.detail.message ?? `Request failed (${response.status})`,
        response.status,
        body.detail.code,
      );
    }
  } catch {
    // Fall through to status text.
  }
  return new ApiError(
    `Request failed (${response.status}): ${response.statusText}`,
    response.status,
  );
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init?.body instanceof FormData
        ? {}
        : init?.body
          ? { "Content-Type": "application/json" }
          : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const api = {
  getHealth: (signal?: AbortSignal) =>
    fetchJson<HealthResponse>("/api/health", { method: "GET", signal }),

  getDashboardSummary: (signal?: AbortSignal) =>
    fetchJson<DashboardSummaryResponse>("/api/dashboard/summary", {
      method: "GET",
      signal,
    }),

  getSettingsStatus: (signal?: AbortSignal) =>
    fetchJson<SettingsStatusResponse>("/api/settings/status", {
      method: "GET",
      signal,
    }),

  lookupYouTubeVideo: (url: string) =>
    fetchJson<YouTubeLookupResponse>("/api/videos/lookup", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),

  listMediaLibrary: (signal?: AbortSignal) =>
    fetchJson<MediaLibraryListResponse>("/api/videos", {
      method: "GET",
      signal,
    }),

  getMediaLibraryItem: (videoId: string) =>
    fetchJson<MediaLibraryRecord>(`/api/videos/${encodeURIComponent(videoId)}`, {
      method: "GET",
    }),

  importAuthorizedMedia: (
    videoId: string,
    file: File,
    authorizationConfirmed: boolean,
    replace = false,
  ) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("authorization_confirmed", String(authorizationConfirmed));
    formData.append("replace", String(replace));
    return fetchJson<MediaImportResponse>(
      `/api/videos/${encodeURIComponent(videoId)}/import-media`,
      {
        method: "POST",
        body: formData,
      },
    );
  },

  deleteMediaLibraryItem: (videoId: string) =>
    fetchJson<void>(`/api/videos/${encodeURIComponent(videoId)}`, {
      method: "DELETE",
    }),

  listUrlHistory: (signal?: AbortSignal) =>
    fetchJson<UrlHistoryListResponse>("/api/videos/history", {
      method: "GET",
      signal,
    }),

  deleteUrlHistoryItem: (videoId: string) =>
    fetchJson<void>(`/api/videos/history/${encodeURIComponent(videoId)}`, {
      method: "DELETE",
    }),

  listRemixActivity: (signal?: AbortSignal) =>
    fetchJson<RemixActivityListResponse>("/api/videos/remix-activity", {
      method: "GET",
      signal,
    }),

  createRemixActivity: (payload: CreateRemixActivityPayload) =>
    fetchJson<RemixActivityItem>("/api/videos/remix-activity", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteRemixActivity: (activityId: number) =>
    fetchJson<void>(`/api/videos/remix-activity/${activityId}`, {
      method: "DELETE",
    }),

  // --- Phase 3: Shorts Studio ---

  createClipJob: (payload: CreateClipJobPayload) =>
    fetchJson<ClipJobResponse>("/api/studio/jobs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resumeClipJob: (jobId: number) =>
    fetchJson<ClipJobResponse>(`/api/studio/jobs/${jobId}/resume`, {
      method: "POST",
    }),

  getHardwareProfile: (signal?: AbortSignal) =>
    fetchJson<HardwareProfileResponse>("/api/studio/hardware", {
      method: "GET",
      cache: "no-store",
      signal,
    }),

  getProcessingSettings: (signal?: AbortSignal) =>
    fetchJson<ProcessingSettings>("/api/studio/processing-settings", {
      method: "GET",
      cache: "no-store",
      signal,
    }),

  updateProcessingSettings: (processing_mode: ProcessingMode) =>
    fetchJson<ProcessingSettings>("/api/studio/processing-settings", {
      method: "PUT",
      body: JSON.stringify({ processing_mode }),
    }),

  listClipJobs: (signal?: AbortSignal) =>
    fetchJson<ClipJobListResponse>("/api/studio/jobs", {
      method: "GET",
      signal,
    }),

  listGeneratedClips: (signal?: AbortSignal) =>
    fetchJson<GeneratedClipListResponse>("/api/studio/clips", {
      method: "GET",
      signal,
    }),

  deleteGeneratedClip: (clipId: number) =>
    fetchJson<void>(`/api/studio/clips/${clipId}`, {
      method: "DELETE",
    }),

  listMusicTracks: (signal?: AbortSignal) =>
    fetchJson<Array<{ filename: string; size_bytes: number }>>(
      "/api/studio/music",
      { method: "GET", signal },
    ),

  // --- Phase 4: Auth Session & YouTube OAuth 2.0 ---

  ensureSession: (signal?: AbortSignal) =>
    fetchJson<SessionInfoResponse>("/api/auth/session", {
      method: "GET",
      signal,
    }),

  getYouTubeOAuthStatus: (signal?: AbortSignal) =>
    fetchJson<YouTubeOAuthStatusResponse>("/api/auth/youtube/status", {
      method: "GET",
      signal,
    }),

  startYouTubeOAuth: () =>
    fetchJson<YouTubeOAuthStartResponse>("/api/auth/youtube/start", {
      method: "POST",
    }),

  refreshYouTubeChannel: () =>
    fetchJson<ConnectedYouTubeChannelDetail>("/api/auth/youtube/refresh", {
      method: "POST",
    }),

  disconnectYouTubeChannel: () =>
    fetchJson<YouTubeOAuthDisconnectResponse>("/api/auth/youtube/disconnect", {
      method: "DELETE",
    }),

  // --- Phase 5: Auto Publishing & Scheduling ---

  getPublishingOverview: (signal?: AbortSignal) =>
    fetchJson<PublishingOverviewResponse>("/api/publishing/overview", {
      method: "GET",
      cache: "no-store",
      signal,
    }),

  getPublishingSettings: (signal?: AbortSignal) =>
    fetchJson<PublishingSettings>("/api/publishing/settings", {
      method: "GET",
      cache: "no-store",
      signal,
    }),

  updatePublishingSettings: (payload: PublishingSettings) =>
    fetchJson<PublishingSettings>("/api/publishing/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  pausePublishingQueue: () =>
    fetchJson<PublishingSettings>("/api/publishing/settings/pause", {
      method: "POST",
    }),

  resumePublishingQueue: () =>
    fetchJson<PublishingSettings>("/api/publishing/settings/resume", {
      method: "POST",
    }),

  generateClipMetadata: (clipId: number) =>
    fetchJson<GeneratedMetadataResponse>(
      `/api/publishing/clips/${clipId}/generate-metadata`,
      { method: "POST" },
    ),

  updateClipMetadata: (
    clipId: number,
    payload: {
      title: string;
      description: string;
      hashtags: string[];
      tags: string[];
      thumbnail_text?: string | null;
      category_id: string;
      privacy_status: PrivacyStatus;
      made_for_kids: boolean;
    },
  ) =>
    fetchJson<{ status: string }>(`/api/publishing/clips/${clipId}/metadata`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  approveClip: (clipId: number) =>
    fetchJson<{ clip_id: number; approved: boolean }>(
      `/api/publishing/clips/${clipId}/approve`,
      { method: "POST" },
    ),

  uploadClipNow: (
    clipId: number,
    payload: {
      title?: string;
      description?: string;
      hashtags?: string[];
      tags?: string[];
      category_id?: string;
      privacy_status?: PrivacyStatus;
      made_for_kids?: boolean;
      confirm_public?: boolean;
    },
  ) =>
    fetchJson<unknown>(`/api/publishing/clips/${clipId}/upload`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  scheduleClipUpload: (
    clipId: number,
    payload: {
      title?: string;
      description?: string;
      hashtags?: string[];
      tags?: string[];
      category_id?: string;
      privacy_status?: PrivacyStatus;
      made_for_kids?: boolean;
      publish_at_local: string;
      timezone_name: string;
    },
  ) =>
    fetchJson<unknown>(`/api/publishing/clips/${clipId}/schedule`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  retryUploadJob: (jobId: number) =>
    fetchJson<unknown>(`/api/publishing/jobs/${jobId}/retry`, {
      method: "POST",
    }),

  verifyUploadJob: (jobId: number) =>
    fetchJson<{
      youtube_video_id: string;
      privacy_status?: string;
      upload_status?: string;
      publish_at_utc?: string;
    }>(`/api/publishing/jobs/${jobId}/verify`, { method: "POST" }),

  getUploadHistory: (signal?: AbortSignal) =>
    fetchJson<UploadHistoryResponse>("/api/publishing/history", {
      method: "GET",
      signal,
    }),
};
