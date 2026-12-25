export type NavPage =
  | "dashboard"
  | "new-video"
  | "shorts-studio"
  | "youtube-channel"
  | "auto-publishing"
  | "settings";

export interface RuntimeChecks {
  database: "connected" | "error";
  media_library_ready: boolean;
  ffmpeg_available: boolean;
  whisper_available: boolean;
}

export interface IntegrationStatus {
  gemini_configured: boolean;
  youtube_api_configured: boolean;
  google_oauth_configured: boolean;
  token_encryption_configured?: boolean;
  secret_key_configured: boolean;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  version: string;
  environment: string;
  phase: number;
  timestamp: string;
  checks: RuntimeChecks;
  integrations: IntegrationStatus;
}

export interface ConnectedChannel {
  connected: boolean;
  channel_id: string | null;
  channel_title: string | null;
  thumbnail_url: string | null;
  channel_thumbnail_url?: string | null;
  avatar_url?: string | null;
  subscriber_count: number | null;
  connected_at: string | null;
}

export interface ProcessingQueueItem {
  id: number;
  title: string;
  stage: string;
  status: string;
  scheduled_for: string | null;
  created_at: string;
}

export interface DashboardSummaryResponse {
  total_videos: number;
  generated_clips: number;
  successful_uploads: number;
  failed_uploads: number;
  queued_jobs: number;
  connected_channel: ConnectedChannel;
  processing_queue: ProcessingQueueItem[];
  media_library_ready: boolean;
  source_policy_note: string;
}

export interface SettingsStatusResponse {
  environment: string;
  database_engine: string;
  media_library_dir_name: string;
  ffmpeg_available: boolean;
  whisper_available: boolean;
  integrations: IntegrationStatus;
  pending_phases: string[];
}

export type MatchStatus = "ready_to_process" | "source_media_required";

export interface MediaLibraryRecord {
  id: number;
  youtube_video_id: string;
  youtube_url: string;
  embed_url?: string;
  remix_url?: string;
  remix_help_url?: string;
  title: string;
  description: string | null;
  thumbnail_url: string | null;
  channel_name: string | null;
  channel_id: string | null;
  published_at: string | null;
  duration_iso: string | null;
  duration_seconds: number | null;
  duration_formatted: string;
  privacy_status: string | null;
  has_authorized_media: boolean;
  original_filename: string | null;
  file_format: string | null;
  file_size_bytes: number | null;
  match_status: MatchStatus;
  processing_status: string;
  created_at: string;
  updated_at: string;
}

export interface UrlHistoryItem {
  id: number;
  youtube_video_id: string;
  youtube_url: string;
  embed_url: string;
  title: string;
  thumbnail_url: string | null;
  channel_name: string | null;
  duration_seconds: number | null;
  duration_formatted: string;
  has_authorized_media: boolean;
  lookup_count: number;
  last_looked_up_at: string;
}

export interface UrlHistoryListResponse {
  items: UrlHistoryItem[];
  total: number;
}

export type RemixType = "cut" | "collab" | "green_screen" | "sound" | "other";

export interface RemixActivityItem {
  id: number;
  source_youtube_video_id: string;
  source_title: string | null;
  source_thumbnail_url: string | null;
  source_youtube_url: string;
  remix_short_url: string;
  remix_youtube_video_id: string;
  remix_type: RemixType;
  notes: string | null;
  remix_eligibility_verified: boolean;
  created_at: string;
}

export interface RemixActivityListResponse {
  items: RemixActivityItem[];
  total: number;
}

export interface CreateRemixActivityPayload {
  source_youtube_video_id: string;
  remix_short_url: string;
  remix_type: RemixType;
  notes?: string;
}

export interface YouTubeLookupResponse {
  video: MediaLibraryRecord;
  already_in_library: boolean;
  status_label: "Ready to Process" | "Source Media Required";
  message: string;
}

export interface MediaImportResponse {
  video: MediaLibraryRecord;
  status_label: "Ready to Process" | "Source Media Required";
  message: string;
}

export interface MediaLibraryListResponse {
  items: MediaLibraryRecord[];
  total: number;
}

// --- Phase 3: Shorts Studio ---

export type JobStatus =
  | "waiting"
  | "extracting_audio"
  | "transcribing"
  | "analyzing_highlights"
  | "rendering_clips"
  | "completed"
  | "failed";

export type AllowedNumClips = number;
export type AllowedClipDuration = 15 | 30 | 45 | 60;
export type AllowedLanguage = "hi" | "en" | "auto";
export type CompositionMode = "center_crop" | "blur_fit";
export type ProcessingMode = "fast" | "balanced" | "high_quality";

export interface VerifiedEncoderInfo {
  name: string;
  is_hardware: boolean;
  probe_seconds: number;
}

export interface HardwareProfileResponse {
  cpu_model: string;
  physical_cores: number;
  logical_processors: number;
  total_ram_gb: number;
  available_ram_gb: number;
  process_rss_mb: number;
  process_peak_rss_mb: number;
  gpus: string[];
  cuda_available: boolean;
  cuda_device_count: number;
  verified_encoders: VerifiedEncoderInfo[];
  recommended_encoder: string;
  recommended_mode: ProcessingMode;
  recommended_cpu_threads: number;
  max_concurrent_jobs: number;
  active_heavy_jobs: number;
  ffmpeg_available: boolean;
  processing_mode: ProcessingMode;
}

export interface ProcessingSettings {
  processing_mode: ProcessingMode;
  max_concurrent_jobs: number;
  updated_at?: string | null;
}

export interface CreateClipJobPayload {
  youtube_video_id: string;
  num_clips: AllowedNumClips;
  clip_duration: AllowedClipDuration;
  language: AllowedLanguage;
  enable_subtitles: boolean;
  enable_progress_bar: boolean;
  enable_background_music: boolean;
  composition_mode: CompositionMode;
  processing_mode?: ProcessingMode;
}

export interface ClipJobResponse {
  id: number;
  source_video_id: number;
  youtube_video_id: string;
  source_title: string | null;
  status: JobStatus;
  progress_percent: number;
  stage_message: string;
  error_message: string | null;
  num_clips: number;
  clip_duration: number;
  language: string;
  enable_subtitles: boolean;
  enable_progress_bar: boolean;
  enable_background_music: boolean;
  composition_mode: string;
  processing_mode?: string;
  encoder_used?: string | null;
  transcription_seconds?: number | null;
  gemini_seconds?: number | null;
  render_seconds?: number | null;
  total_seconds?: number | null;
  peak_ram_mb?: number | null;
  transcript_id: number | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface ClipJobListResponse {
  items: ClipJobResponse[];
  total: number;
}

export interface GeneratedClipResponse {
  id: number;
  source_video_id: number;
  youtube_video_id: string;
  source_title: string;
  job_id: number | null;
  transcript_id: number | null;
  title: string;
  description: string;
  hashtags: string[];
  explanation: string | null;
  engagement_score: number | null;
  recommended_duration: number | null;
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
  clip_filename: string;
  has_subtitles: boolean;
  resolution: string;
  file_size_bytes: number;
  status: string;
  preview_url: string;
  download_url: string;
  created_at: string;
}

export interface GeneratedClipListResponse {
  items: GeneratedClipResponse[];
  total: number;
}

// --- Phase 4: Google OAuth 2.0 & Connected YouTube Channel ---

export interface SessionInfoResponse {
  authenticated: boolean;
  user_id: string;
}

export interface ConnectedYouTubeChannelDetail {
  connected: boolean;
  youtube_channel_id: string | null;
  channel_name: string | null;
  channel_thumbnail_url: string | null;
  avatar_url?: string | null;
  subscriber_count: number | null;
  video_count: number | null;
  oauth_scopes: string[];
  connected_at: string | null;
  updated_at: string | null;
}

export interface YouTubeOAuthStatusResponse {
  google_oauth_configured: boolean;
  token_encryption_configured: boolean;
  ready_to_connect: boolean;
  redirect_uri: string;
  frontend_origin: string;
  required_scopes: string[];
  channel: ConnectedYouTubeChannelDetail;
}

export interface YouTubeOAuthStartResponse {
  authorization_url: string;
  redirect_uri: string;
  scopes: string[];
}

export interface YouTubeOAuthDisconnectResponse {
  connected: boolean;
  revoked_at_google: boolean;
  message: string;
}

// --- Phase 5: YouTube Auto Upload & Scheduling ---

export type PrivacyStatus = "private" | "unlisted" | "public";

export interface PublishingSettings {
  user_id?: string;
  auto_publish_enabled: boolean;
  manual_approval_required: boolean;
  default_privacy_status: PrivacyStatus;
  allow_public_publishing: boolean;
  max_uploads_per_day: number;
  daily_publish_time: string;
  timezone_name: string;
  queue_paused: boolean;
  default_category_id: string;
  default_made_for_kids: boolean;
  uploads_used_today?: number;
  updated_at?: string | null;
}

export interface PublishableClipItem {
  id: number;
  youtube_video_id: string;
  source_title: string;
  thumbnail_url: string | null;
  preview_url: string;
  download_url: string;
  duration_seconds: number;
  resolution: string;
  title: string;
  description: string;
  hashtags: string[];
  tags: string[];
  thumbnail_text: string | null;
  category_id: string;
  privacy_status: PrivacyStatus;
  made_for_kids: boolean;
  approved: boolean;
  approved_at: string | null;
  upload_state:
    | "awaiting_upload"
    | "approved"
    | "queued"
    | "scheduled"
    | "uploading"
    | "uploaded"
    | "failed";
  latest_job_id: number | null;
  upload_progress: number;
  uploaded_video_id: string | null;
  uploaded_video_url: string | null;
  uploaded_privacy_status?: string | null;
  scheduled_for_utc: string | null;
  scheduled_for_ist: string | null;
  error_message: string | null;
  retry_count: number;
  created_at: string;
}

export interface PublishingOverviewResponse {
  channel: ConnectedYouTubeChannelDetail;
  has_upload_scope: boolean;
  settings: PublishingSettings;
  counts: {
    awaiting_upload: number;
    approved: number;
    uploading: number;
    scheduled: number;
    uploaded: number;
    failed: number;
  };
  clips: PublishableClipItem[];
}

export interface UploadHistoryItem {
  id: number;
  job_id: number | null;
  clip_id: number;
  title: string;
  thumbnail_url: string | null;
  youtube_channel_id: string | null;
  youtube_video_id: string | null;
  youtube_video_url: string | null;
  privacy_status: string;
  status: string;
  scheduled_for_utc: string | null;
  scheduled_for_ist: string | null;
  error_details: string | null;
  retry_count: number;
  completed_at: string | null;
  completed_at_ist: string | null;
  created_at: string;
}

export interface UploadHistoryResponse {
  items: UploadHistoryItem[];
  total: number;
}

export interface GeneratedMetadataResponse {
  clip_id: number;
  title: string;
  description: string;
  hashtags: string[];
  tags: string[];
  thumbnail_text: string;
}
