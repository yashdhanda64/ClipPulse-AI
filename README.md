# ClipPulse AI

AI-powered video clipping studio built with **React + TypeScript + Tailwind CSS + Vite** on the frontend and **Python + FastAPI + SQLite** on the backend.

> **Current Status: Phase 1 (Foundation & Dashboard)**
>
> Phase 1 delivers the project skeleton, SQLite schema, FastAPI health & dashboard endpoints, responsive dark-navy SaaS dashboard, security helpers (URL validation + SSRF guard), and Windows startup scripts. No AI video processing or automated YouTube publishing is mocked or enabled yet.

---

## Authorized Media Source Policy

**YouTube Data API v3 provides metadata only — not downloadable video files.**

ClipPulse AI will never scrape YouTube or bypass access restrictions. In upcoming phases, pasted YouTube URLs will fetch metadata (title, thumbnail, duration) and match the video ID against an **authorized original media file** stored in `backend/data/media_library/`.

---

## Project Structure

```text
CLIPPING/
├── .env.example                 # Environment variable template (never commit .env)
├── .gitignore                   # Ignores secrets, venv, DB, media, node_modules
├── README.md                    # Setup and startup guide
├── START.bat                    # Windows launcher (backend + frontend)
├── STOP.bat                     # Windows shutdown script
├── backend/
│   ├── requirements.txt         # Minimal Phase 1 Python dependencies
│   ├── data/
│   │   ├── clippulse.db         # Created automatically at startup (gitignored)
│   │   └── media_library/       # Authorized local source videos (gitignored)
│   └── app/
│       ├── main.py              # FastAPI app, CORS, lifespan DB init
│       ├── config.py            # Typed settings loader (server-side secrets only)
│       ├── database.py          # SQLite schema & connection management
│       ├── models.py            # Pydantic response schemas
│       ├── security.py          # YouTube URL validation & SSRF guard helpers
│       └── routers/
│           ├── health.py        # GET /api/health
│           └── dashboard.py     # GET /api/dashboard/summary, /api/settings/status
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.ts           # Proxies /api to http://127.0.0.1:8000
    ├── tailwind.config.js
    └── src/
        ├── App.tsx
        ├── index.css
        ├── lib/api.ts
        ├── types/api.ts
        ├── components/          # Layout, Sidebar, TopBar, StatCard, EmptyState, etc.
        └── pages/               # Dashboard, New Video, Shorts Studio, Channel, etc.
```

---

## Prerequisites

- **Python** 3.11+ (tested with Python 3.13)
- **Node.js** 18+ and npm (tested with Node 20)
- **FFmpeg** on `PATH` (detected by `/api/health`; required in Phase 3)

---

## First-Time Setup

### 1. Environment Variables (Optional for Phase 1)

Copy `.env.example` to `backend\.env`:

```powershell
Copy-Item .env.example backend\.env
```

All API keys and OAuth secrets stay strictly in `backend\.env` and are **never** exposed to the frontend.

### 2. Backend Setup

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\pip.exe install -r requirements.txt
cd ..
```

### 3. Frontend Setup

```powershell
cd frontend
npm install
cd ..
```

---

## Running on Windows

### Quick Start

Double-click **`START.bat`** or run it from PowerShell/CMD:

```powershell
.\START.bat
```

- **Dashboard:** http://127.0.0.1:5173
- **Backend Health:** http://127.0.0.1:8000/api/health
- **Interactive API Docs:** http://127.0.0.1:8000/docs

### Quick Stop

Double-click **`STOP.bat`** or run:

```powershell
.\STOP.bat
```

---

## Security Baseline (Phase 1)

- No hardcoded API keys or OAuth secrets.
- Safe `/api/settings/status` endpoint exposes boolean `configured` flags only.
- `backend/app/security.py` provides:
  - `extract_youtube_video_id()` for strict YouTube URL & host validation.
  - `assert_safe_external_url()` blocking private, loopback, link-local, multicast, and reserved IPs to mitigate SSRF.
- CORS restricted to configured local dev origins.

---

## Roadmap (Pending Integrations)

- **Phase 2:** YouTube Data API v3 metadata lookup & authorized media library matching
- **Phase 3:** Whisper transcription, Google Gemini highlight/metadata generation & FFmpeg 9:16 Shorts rendering
- **Phase 4:** Google OAuth 2.0 channel connection & secure authentication
- **Phase 5:** Approval workflow, automated YouTube Shorts uploads & scheduling
