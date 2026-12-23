"""Pydantic response and request schemas for Phase 1, 2 & 3 endpoints."""

from typing import Literal, Optional

from pydantic import BaseModel, Field


class RuntimeChecks(BaseModel):
    database: Literal["connected", "error"]
    media_library_ready: bool
    ffmpeg_available: bool
    whisper_available: bool


class IntegrationStatus(BaseModel):
    gemini_configured: bool
    youtube_api_configured: bool
    google_oauth_configured: bool
    token_encryption_configured: bool = False
    secret_key_configured: bool


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    environment: str
    phase: int
    timestamp: str
    checks: RuntimeChecks
    integrations: IntegrationStatus


class ConnectedChannel(BaseModel):
    connected: bool
    channel_id: Optional[str] = None
    channel_title: Optional[str] = None
    thumbnail_url: Optional[str] = None
    channel_thumbnail_url: Optional[str] = None
    avatar_url: Optional[str] = None
    subscriber_count: Optional[int] = None
    connected_at: Optional[str] = None


class ProcessingQueueItem(BaseModel):
    id: int
    title: str
    stage: str
    status: str
    scheduled_for: Optional[str] = None
    created_at: str


class DashboardSummaryResponse(BaseModel):
    total_videos: int
    generated_clips: int
    successful_uploads: int
    failed_uploads: int
    queued_jobs: int
    connected_channel: ConnectedChannel
    processing_queue: list[ProcessingQueueItem]
    media_library_ready: bool
    source_policy_note: str


class SettingsStatusResponse(BaseModel):
    environment: str
    database_engine: str
    media_library_dir_name: str
    ffmpeg_available: bool
    whisper_available: bool
    integrations: IntegrationStatus
    pending_phases: list[str]


# --- Phase 2: YouTube URL Lookup & Authorized Media Library ---

MatchStatus = Literal["ready_to_process", "source_media_required"]


class YouTubeLookupRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=500)


class MediaLibraryRecord(BaseModel):
    id: int
    youtube_video_id: str
    youtube_url: str
    embed_url: str
    remix_url: str
    remix_help_url: str
    title: str
    description: Optional[str] = None
    thumbnail_url: Optional[str] = None
    channel_name: Optional[str] = None
    channel_id: Optional[str] = None
    published_at: Optional[str] = None
    duration_iso: Optional[str] = None
    duration_seconds: Optional[int] = None
    duration_formatted: str
    privacy_status: Optional[str] = None
    has_authorized_media: bool
    original_filename: Optional[str] = None
    file_format: Optional[str] = None
    file_size_bytes: Optional[int] = None
    match_status: MatchStatus
    processing_status: str
    created_at: str
    updated_at: str


class UrlHistoryItem(BaseModel):
    id: int
    youtube_video_id: str
    youtube_url: str
    embed_url: str
    title: str
    thumbnail_url: Optional[str] = None
    channel_name: Optional[str] = None
    duration_seconds: Optional[int] = None
    duration_formatted: str
    has_authorized_media: bool
    lookup_count: int
    last_looked_up_at: str


class UrlHistoryListResponse(BaseModel):
    items: list[UrlHistoryItem]
    total: int


RemixType = Literal["cut", "collab", "green_screen", "sound", "other"]


class CreateRemixActivityRequest(BaseModel):
    source_youtube_video_id: str = Field(..., min_length=11, max_length=11)
    remix_short_url: str = Field(..., min_length=1, max_length=500)
    remix_type: RemixType = "cut"
    notes: Optional[str] = Field(default=None, max_length=400)


class RemixActivityItem(BaseModel):
    id: int
    source_youtube_video_id: str
    source_title: Optional[str] = None
    source_thumbnail_url: Optional[str] = None
    source_youtube_url: str
    remix_short_url: str
    remix_youtube_video_id: str
    remix_type: RemixType
    notes: Optional[str] = None
    remix_eligibility_verified: bool = False
    created_at: str


class RemixActivityListResponse(BaseModel):
    items: list[RemixActivityItem]
    total: int


class YouTubeLookupResponse(BaseModel):
    video: MediaLibraryRecord
    already_in_library: bool
    status_label: Literal["Ready to Process", "Source Media Required"]
    message: str


class MediaImportResponse(BaseModel):
    video: MediaLibraryRecord
    status_label: Literal["Ready to Process", "Source Media Required"]
    message: str


class MediaLibraryListResponse(BaseModel):
    items: list[MediaLibraryRecord]
    total: int


# --- Phase 3: AI Shorts Generation Engine ---

JobStatus = Literal[
    "waiting",
    "extracting_audio",
    "transcribing",
    "analyzing_highlights",
    "rendering_clips",
    "completed",
    "failed",
]

AllowedClipDuration = Literal[15, 30, 45, 60]
AllowedLanguage = Literal["hi", "en", "auto"]
CompositionMode = Literal["center_crop", "blur_fit"]


class CreateClipJobRequest(BaseModel):
    youtube_video_id: str = Field(..., min_length=11, max_length=11)
    num_clips: int = Field(default=5, ge=1, le=25)
    clip_duration: AllowedClipDuration = 30
    language: AllowedLanguage = "auto"
    enable_subtitles: bool = True
    enable_progress_bar: bool = True
    enable_background_music: bool = False
    composition_mode: CompositionMode = "center_crop"


class ClipJobResponse(BaseModel):
    id: int
    source_video_id: int
    youtube_video_id: str
    source_title: Optional[str] = None
    status: JobStatus
    progress_percent: int
    stage_message: str
    error_message: Optional[str] = None
    num_clips: int
    clip_duration: int
    language: str
    enable_subtitles: bool
    enable_progress_bar: bool
    enable_background_music: bool
    composition_mode: str
    transcript_id: Optional[int] = None
    created_at: str
    updated_at: str
    completed_at: Optional[str] = None


class ClipJobListResponse(BaseModel):
    items: list[ClipJobResponse]
    total: int


class GeneratedClipResponse(BaseModel):
    id: int
    source_video_id: int
    youtube_video_id: str
    source_title: str
    job_id: Optional[int] = None
    transcript_id: Optional[int] = None
    title: str
    description: str
    hashtags: list[str]
    explanation: Optional[str] = None
    engagement_score: Optional[float] = None
    recommended_duration: Optional[int] = None
    start_seconds: float
    end_seconds: float
    duration_seconds: float
    clip_filename: str
    has_subtitles: bool
    resolution: str
    file_size_bytes: int
    status: str
    preview_url: str
    download_url: str
    created_at: str


class GeneratedClipListResponse(BaseModel):
    items: list[GeneratedClipResponse]
    total: int


class TranscriptWord(BaseModel):
    word: str
    start: float
    end: float
    probability: Optional[float] = None


class TranscriptSegment(BaseModel):
    id: int
    start: float
    end: float
    text: str
    words: list[TranscriptWord] = []


class TranscriptResponse(BaseModel):
    id: int
    source_video_id: int
    requested_language: str
    detected_language: Optional[str] = None
    language_probability: Optional[float] = None
    model_name: str
    full_text: str
    segments: list[TranscriptSegment]
    created_at: str


class MusicTrackInfo(BaseModel):
    filename: str
    size_bytes: int


# --- Phase 4: Google OAuth 2.0 & Connected YouTube Channel ---


class SessionInfoResponse(BaseModel):
    authenticated: bool
    user_id: str


class ConnectedYouTubeChannelDetail(BaseModel):
    connected: bool
    youtube_channel_id: Optional[str] = None
    channel_name: Optional[str] = None
    channel_thumbnail_url: Optional[str] = None
    avatar_url: Optional[str] = None
    subscriber_count: Optional[int] = None
    video_count: Optional[int] = None
    oauth_scopes: list[str] = []
    connected_at: Optional[str] = None
    updated_at: Optional[str] = None


class YouTubeOAuthStatusResponse(BaseModel):
    google_oauth_configured: bool
    token_encryption_configured: bool
    ready_to_connect: bool
    redirect_uri: str
    frontend_origin: str
    required_scopes: list[str]
    channel: ConnectedYouTubeChannelDetail


class YouTubeOAuthStartResponse(BaseModel):
    authorization_url: str
    redirect_uri: str
    scopes: list[str]


class YouTubeOAuthDisconnectResponse(BaseModel):
    connected: bool
    revoked_at_google: bool
    message: str


# --- Phase 5: YouTube Auto Upload & Scheduling ---

PrivacyStatus = Literal["private", "unlisted", "public"]
UploadJobStatus = Literal[
    "pending_approval",
    "approved",
    "queued",
    "scheduled",
    "uploading",
    "uploaded",
    "failed",
    "cancelled",
]


class PublishingSettingsPayload(BaseModel):
    auto_publish_enabled: bool = False
    manual_approval_required: bool = True
    default_privacy_status: PrivacyStatus = "private"
    allow_public_publishing: bool = False
    max_uploads_per_day: int = Field(default=2, ge=1, le=20)
    daily_publish_time: str = Field(default="18:00", pattern=r"^\d{2}:\d{2}$")
    timezone_name: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)
    queue_paused: bool = False
    default_category_id: str = Field(default="22", pattern=r"^\d{1,3}$")
    default_made_for_kids: bool = False


class PublishingSettingsResponse(PublishingSettingsPayload):
    user_id: str
    uploads_used_today: int = 0
    updated_at: Optional[str] = None


class ClipMetadataUpdateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=100)
    description: str = Field(default="", max_length=5000)
    hashtags: list[str] = Field(default_factory=list, max_length=15)
    tags: list[str] = Field(default_factory=list, max_length=30)
    thumbnail_text: Optional[str] = Field(default=None, max_length=80)
    category_id: str = Field(default="22", pattern=r"^\d{1,3}$")
    privacy_status: PrivacyStatus = "private"
    made_for_kids: bool = False


class ClipUploadRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=100)
    description: Optional[str] = Field(default=None, max_length=5000)
    hashtags: Optional[list[str]] = None
    tags: Optional[list[str]] = None
    category_id: Optional[str] = Field(default=None, pattern=r"^\d{1,3}$")
    privacy_status: Optional[PrivacyStatus] = None
    made_for_kids: Optional[bool] = None
    confirm_public: bool = False


class ClipScheduleRequest(ClipUploadRequest):
    # Accept either ISO string with offset OR local naive datetime interpreted in `timezone_name`
    publish_at_local: str = Field(..., min_length=10, max_length=64)
    timezone_name: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)


class PublishableClipItem(BaseModel):
    id: int
    youtube_video_id: str
    source_title: str
    thumbnail_url: Optional[str] = None
    preview_url: str
    download_url: str
    duration_seconds: float
    resolution: str
    title: str
    description: str
    hashtags: list[str]
    tags: list[str]
    thumbnail_text: Optional[str] = None
    category_id: str
    privacy_status: PrivacyStatus
    made_for_kids: bool
    approved: bool
    approved_at: Optional[str] = None
    upload_state: Literal["awaiting_upload", "approved", "queued", "scheduled", "uploading", "uploaded", "failed"]
    latest_job_id: Optional[int] = None
    upload_progress: int = 0
    uploaded_video_id: Optional[str] = None
    uploaded_video_url: Optional[str] = None
    scheduled_for_utc: Optional[str] = None
    scheduled_for_ist: Optional[str] = None
    error_message: Optional[str] = None
    retry_count: int = 0
    created_at: str


class PublishingOverviewResponse(BaseModel):
    channel: ConnectedYouTubeChannelDetail
    has_upload_scope: bool
    settings: PublishingSettingsResponse
    counts: dict[str, int]
    clips: list[PublishableClipItem]


class UploadJobResponse(BaseModel):
    id: int
    clip_id: int
    youtube_channel_id: Optional[str] = None
    status: str
    title: Optional[str] = None
    privacy_status: str
    made_for_kids: bool
    upload_progress: int
    youtube_video_id: Optional[str] = None
    youtube_video_url: Optional[str] = None
    scheduled_for_utc: Optional[str] = None
    scheduled_for_ist: Optional[str] = None
    retry_count: int
    error_message: Optional[str] = None
    completed_at: Optional[str] = None
    created_at: str
    updated_at: str


class UploadHistoryItem(BaseModel):
    id: int
    job_id: Optional[int] = None
    clip_id: int
    title: str
    thumbnail_url: Optional[str] = None
    youtube_channel_id: Optional[str] = None
    youtube_video_id: Optional[str] = None
    youtube_video_url: Optional[str] = None
    privacy_status: str
    status: str
    scheduled_for_utc: Optional[str] = None
    scheduled_for_ist: Optional[str] = None
    error_details: Optional[str] = None
    retry_count: int
    completed_at: Optional[str] = None
    completed_at_ist: Optional[str] = None
    created_at: str


class UploadHistoryResponse(BaseModel):
    items: list[UploadHistoryItem]
    total: int


class GeneratedMetadataResponse(BaseModel):
    clip_id: int
    title: str
    description: str
    hashtags: list[str]
    tags: list[str]
    thumbnail_text: str
