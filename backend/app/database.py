"""SQLite database setup, idempotent Phase 2 & 3 migrations, and connection helpers."""

from contextlib import contextmanager
from pathlib import Path
import sqlite3
from typing import Iterator

from app.config import get_settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS source_videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    youtube_video_id TEXT UNIQUE NOT NULL,
    youtube_url TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    thumbnail_url TEXT,
    channel_name TEXT,
    channel_id TEXT,
    published_at TEXT,
    duration_iso TEXT,
    duration_seconds INTEGER,
    privacy_status TEXT,
    local_media_path TEXT,
    original_filename TEXT,
    file_format TEXT,
    file_size_bytes INTEGER,
    match_status TEXT NOT NULL DEFAULT 'source_media_required',
    processing_status TEXT NOT NULL DEFAULT 'source_media_required',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_video_id INTEGER NOT NULL,
    requested_language TEXT NOT NULL DEFAULT 'auto',
    detected_language TEXT,
    language_probability REAL,
    model_name TEXT NOT NULL,
    full_text TEXT NOT NULL,
    segments_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (source_video_id) REFERENCES source_videos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clip_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_video_id INTEGER NOT NULL,
    youtube_video_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting',
    progress_percent INTEGER NOT NULL DEFAULT 0,
    stage_message TEXT NOT NULL DEFAULT 'Waiting to start',
    error_message TEXT,
    num_clips INTEGER NOT NULL DEFAULT 3,
    clip_duration INTEGER NOT NULL DEFAULT 30,
    language TEXT NOT NULL DEFAULT 'auto',
    enable_subtitles INTEGER NOT NULL DEFAULT 1,
    enable_progress_bar INTEGER NOT NULL DEFAULT 1,
    enable_background_music INTEGER NOT NULL DEFAULT 0,
    composition_mode TEXT NOT NULL DEFAULT 'center_crop',
    transcript_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT,
    FOREIGN KEY (source_video_id) REFERENCES source_videos(id) ON DELETE CASCADE,
    FOREIGN KEY (transcript_id) REFERENCES transcripts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS generated_clips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_video_id INTEGER NOT NULL,
    job_id INTEGER,
    transcript_id INTEGER,
    title TEXT NOT NULL,
    description TEXT,
    hashtags TEXT,
    start_seconds REAL NOT NULL DEFAULT 0,
    end_seconds REAL NOT NULL DEFAULT 0,
    duration_seconds REAL NOT NULL DEFAULT 0,
    output_path TEXT,
    clip_filename TEXT,
    subtitle_path TEXT,
    explanation TEXT,
    engagement_score REAL,
    recommended_duration INTEGER,
    resolution TEXT NOT NULL DEFAULT '1080x1920',
    status TEXT NOT NULL DEFAULT 'completed',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (source_video_id) REFERENCES source_videos(id) ON DELETE CASCADE,
    FOREIGN KEY (job_id) REFERENCES clip_jobs(id) ON DELETE SET NULL,
    FOREIGN KEY (transcript_id) REFERENCES transcripts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS clip_metadata (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clip_id INTEGER UNIQUE NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    hashtags_json TEXT NOT NULL DEFAULT '[]',
    explanation TEXT,
    engagement_score REAL,
    language TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (clip_id) REFERENCES generated_clips(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS upload_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clip_id INTEGER NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'local_workspace_owner',
    youtube_channel_id TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    scheduled_for TEXT,
    scheduled_for_utc TEXT,
    youtube_short_id TEXT,
    youtube_video_id TEXT,
    youtube_video_url TEXT,
    title TEXT,
    description TEXT,
    hashtags_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    category_id TEXT NOT NULL DEFAULT '22',
    privacy_status TEXT NOT NULL DEFAULT 'private',
    made_for_kids INTEGER NOT NULL DEFAULT 0,
    upload_progress INTEGER NOT NULL DEFAULT 0,
    encrypted_resumable_uri TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    next_retry_at TEXT,
    locked_by TEXT,
    locked_at TEXT,
    error_message TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (clip_id) REFERENCES generated_clips(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS upload_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER,
    user_id TEXT NOT NULL DEFAULT 'local_workspace_owner',
    clip_id INTEGER NOT NULL,
    youtube_channel_id TEXT,
    title TEXT NOT NULL,
    thumbnail_url TEXT,
    youtube_video_id TEXT,
    youtube_video_url TEXT,
    privacy_status TEXT NOT NULL DEFAULT 'private',
    status TEXT NOT NULL,
    scheduled_for_utc TEXT,
    error_details TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (clip_id) REFERENCES generated_clips(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS publishing_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT UNIQUE NOT NULL,
    auto_publish_enabled INTEGER NOT NULL DEFAULT 0,
    manual_approval_required INTEGER NOT NULL DEFAULT 1,
    default_privacy_status TEXT NOT NULL DEFAULT 'private',
    allow_public_publishing INTEGER NOT NULL DEFAULT 0,
    max_uploads_per_day INTEGER NOT NULL DEFAULT 2,
    daily_publish_time TEXT NOT NULL DEFAULT '18:00',
    timezone_name TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    queue_paused INTEGER NOT NULL DEFAULT 0,
    default_category_id TEXT NOT NULL DEFAULT '22',
    default_made_for_kids INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scheduled_uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER UNIQUE NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'local_workspace_owner',
    clip_id INTEGER NOT NULL,
    youtube_channel_id TEXT,
    youtube_video_id TEXT,
    publish_at_utc TEXT NOT NULL,
    display_timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    status TEXT NOT NULL DEFAULT 'pending',
    last_verified_at TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (job_id) REFERENCES upload_jobs(id) ON DELETE CASCADE,
    FOREIGN KEY (clip_id) REFERENCES generated_clips(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS url_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    youtube_video_id TEXT UNIQUE NOT NULL,
    youtube_url TEXT NOT NULL,
    title TEXT NOT NULL,
    thumbnail_url TEXT,
    channel_name TEXT,
    duration_seconds INTEGER,
    lookup_count INTEGER NOT NULL DEFAULT 1,
    last_looked_up_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS remix_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_youtube_video_id TEXT NOT NULL,
    source_title TEXT,
    source_thumbnail_url TEXT,
    source_youtube_url TEXT,
    remix_short_url TEXT NOT NULL,
    remix_type TEXT NOT NULL DEFAULT 'cut',
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS youtube_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT UNIQUE NOT NULL,
    channel_title TEXT NOT NULL,
    thumbnail_url TEXT,
    subscriber_count INTEGER,
    connected_at TEXT NOT NULL DEFAULT (datetime('now')),
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS app_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_token_hash TEXT UNIQUE NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS oauth_states (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    state_hash TEXT UNIQUE NOT NULL,
    user_id TEXT NOT NULL,
    encrypted_code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    used_at TEXT
);

CREATE TABLE IF NOT EXISTS connected_youtube_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT UNIQUE NOT NULL,
    youtube_channel_id TEXT NOT NULL,
    channel_name TEXT NOT NULL,
    channel_thumbnail_url TEXT,
    subscriber_count INTEGER,
    video_count INTEGER,
    encrypted_refresh_token TEXT NOT NULL,
    oauth_scopes TEXT NOT NULL,
    connected_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    is_active INTEGER NOT NULL DEFAULT 1
);
"""

# Safe additive columns for existing SQLite databases.
SOURCE_VIDEO_MIGRATIONS: list[tuple[str, str]] = [
    ("description", "TEXT"),
    ("channel_name", "TEXT"),
    ("channel_id", "TEXT"),
    ("published_at", "TEXT"),
    ("duration_iso", "TEXT"),
    ("privacy_status", "TEXT"),
    ("original_filename", "TEXT"),
    ("file_format", "TEXT"),
    ("file_size_bytes", "INTEGER"),
    ("processing_status", "TEXT NOT NULL DEFAULT 'source_media_required'"),
]

GENERATED_CLIPS_MIGRATIONS: list[tuple[str, str]] = [
    ("job_id", "INTEGER"),
    ("transcript_id", "INTEGER"),
    ("duration_seconds", "REAL NOT NULL DEFAULT 0"),
    ("clip_filename", "TEXT"),
    ("subtitle_path", "TEXT"),
    ("explanation", "TEXT"),
    ("engagement_score", "REAL"),
    ("recommended_duration", "INTEGER"),
    ("resolution", "TEXT NOT NULL DEFAULT '1080x1920'"),
    ("updated_at", "TEXT"),
]

CLIP_METADATA_MIGRATIONS: list[tuple[str, str]] = [
    ("tags_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("thumbnail_text", "TEXT"),
    ("category_id", "TEXT NOT NULL DEFAULT '22'"),
    ("privacy_status", "TEXT NOT NULL DEFAULT 'private'"),
    ("made_for_kids", "INTEGER NOT NULL DEFAULT 0"),
    ("approved", "INTEGER NOT NULL DEFAULT 0"),
    ("approved_at", "TEXT"),
]

UPLOAD_JOBS_MIGRATIONS: list[tuple[str, str]] = [
    ("user_id", "TEXT NOT NULL DEFAULT 'local_workspace_owner'"),
    ("youtube_channel_id", "TEXT"),
    ("scheduled_for_utc", "TEXT"),
    ("youtube_video_id", "TEXT"),
    ("youtube_video_url", "TEXT"),
    ("title", "TEXT"),
    ("description", "TEXT"),
    ("hashtags_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("tags_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("category_id", "TEXT NOT NULL DEFAULT '22'"),
    ("privacy_status", "TEXT NOT NULL DEFAULT 'private'"),
    ("made_for_kids", "INTEGER NOT NULL DEFAULT 0"),
    ("upload_progress", "INTEGER NOT NULL DEFAULT 0"),
    ("encrypted_resumable_uri", "TEXT"),
    ("retry_count", "INTEGER NOT NULL DEFAULT 0"),
    ("max_retries", "INTEGER NOT NULL DEFAULT 3"),
    ("next_retry_at", "TEXT"),
    ("locked_by", "TEXT"),
    ("locked_at", "TEXT"),
    ("completed_at", "TEXT"),
]


def ensure_storage_dirs() -> tuple[Path, Path]:
    """Ensure SQLite parent directory and media/clip working directories exist."""
    settings = get_settings()
    db_path = settings.resolved_database_path
    media_dir = settings.resolved_media_library_dir
    db_path.parent.mkdir(parents=True, exist_ok=True)
    media_dir.mkdir(parents=True, exist_ok=True)
    settings.audio_cache_dir.mkdir(parents=True, exist_ok=True)
    settings.subtitles_dir.mkdir(parents=True, exist_ok=True)
    settings.clips_dir.mkdir(parents=True, exist_ok=True)
    settings.music_dir.mkdir(parents=True, exist_ok=True)
    return db_path, media_dir


def _apply_migrations(conn: sqlite3.Connection) -> None:
    sv_cols = {
        row[1] for row in conn.execute("PRAGMA table_info(source_videos)").fetchall()
    }
    for col_name, col_type in SOURCE_VIDEO_MIGRATIONS:
        if col_name not in sv_cols:
            conn.execute(f"ALTER TABLE source_videos ADD COLUMN {col_name} {col_type}")

    gc_cols = {
        row[1] for row in conn.execute("PRAGMA table_info(generated_clips)").fetchall()
    }
    for col_name, col_type in GENERATED_CLIPS_MIGRATIONS:
        if col_name not in gc_cols:
            conn.execute(f"ALTER TABLE generated_clips ADD COLUMN {col_name} {col_type}")

    cm_cols = {
        row[1] for row in conn.execute("PRAGMA table_info(clip_metadata)").fetchall()
    }
    for col_name, col_type in CLIP_METADATA_MIGRATIONS:
        if col_name not in cm_cols:
            conn.execute(f"ALTER TABLE clip_metadata ADD COLUMN {col_name} {col_type}")

    uj_cols = {
        row[1] for row in conn.execute("PRAGMA table_info(upload_jobs)").fetchall()
    }
    for col_name, col_type in UPLOAD_JOBS_MIGRATIONS:
        if col_name not in uj_cols:
            conn.execute(f"ALTER TABLE upload_jobs ADD COLUMN {col_name} {col_type}")

    conn.execute(
        """
        UPDATE source_videos
        SET match_status = 'source_media_required'
        WHERE match_status = 'awaiting_source'
        """
    )

    # Backfill URL history from existing source_videos without losing or duplicating records
    conn.execute(
        """
        INSERT OR IGNORE INTO url_history (
            youtube_video_id, youtube_url, title, thumbnail_url, channel_name, duration_seconds, last_looked_up_at, created_at
        )
        SELECT youtube_video_id, youtube_url, title, thumbnail_url, channel_name, duration_seconds, updated_at, created_at
        FROM source_videos
        """
    )


def init_db() -> None:
    """Initialize SQLite schema and apply safe additive migrations idempotently."""
    db_path, _ = ensure_storage_dirs()
    conn = sqlite3.connect(str(db_path), timeout=10)
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.executescript(SCHEMA_SQL)
        _apply_migrations(conn)
        conn.commit()
    finally:
        conn.close()


@contextmanager
def get_db() -> Iterator[sqlite3.Connection]:
    """Yield a short-lived SQLite connection with row dictionary access."""
    settings = get_settings()
    db_path = settings.resolved_database_path
    conn = sqlite3.connect(str(db_path), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
    finally:
        conn.close()


def check_db_health() -> bool:
    """Verify the SQLite database responds to a simple query."""
    try:
        with get_db() as conn:
            conn.execute("SELECT 1").fetchone()
        return True
    except sqlite3.Error:
        return False
