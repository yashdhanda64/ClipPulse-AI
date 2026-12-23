# Google OAuth 2.0 Setup Guide — ClipPulse AI (Phase 4)

This guide explains how to configure secure Google OAuth 2.0 so you can connect your own YouTube channel to **ClipPulse AI**.

> **Never share or commit `backend/.env` or OAuth client secrets.** All secrets remain strictly on the FastAPI backend.

---

## Exact Local URLs Required

| Setting | Exact Value |
| --- | --- |
| **Authorized JavaScript origin (Frontend)** | `http://127.0.0.1:5173` |
| **Authorized redirect URI (OAuth Callback)** | `http://127.0.0.1:8000/api/auth/youtube/callback` |

Always open the dashboard at **`http://127.0.0.1:5173`** (not `localhost:5173`) so your HttpOnly session cookie matches the `127.0.0.1` callback host.

---

## Required OAuth Scopes

- `https://www.googleapis.com/auth/youtube.upload` *(reserved for Phase 5 approved Shorts uploads)*
- `https://www.googleapis.com/auth/youtube.readonly` *(reads your channel name, ID, profile image, and stats)*

---

## Step 1: Configure Google Cloud Console

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select the project where **YouTube Data API v3** is enabled.
2. Go to **APIs & Services → Library** and confirm **YouTube Data API v3** is **Enabled**.
3. Go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding / Audience**):
   - Choose **External** (for personal Google accounts).
   - Fill in App name (`ClipPulse AI`), User support email, and Developer contact email.
   - Under **Scopes**, add:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
   - Under **Test users** (while publishing status is *Testing*), add your own Google account email that owns the YouTube channel.
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Name: `ClipPulse AI Local`
   - **Authorized JavaScript origins:**
     ```text
     http://127.0.0.1:5173
     ```
   - **Authorized redirect URIs:**
     ```text
     http://127.0.0.1:8000/api/auth/youtube/callback
     ```
   - Click **Create** and copy the **Client ID** and **Client Secret**.

---

## Step 2: Generate a Fernet `TOKEN_ENCRYPTION_KEY`

Run this in PowerShell inside `d:\CLIPPING`:

```powershell
.\backend\.venv\Scripts\python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Copy the printed key — it is used to encrypt your YouTube refresh token and temporary PKCE verifier in SQLite.

---

## Step 3: Fill `backend/.env`

Open **`d:\CLIPPING\backend\.env`** and fill in:

```env
GOOGLE_CLIENT_ID=your_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your_client_secret
GOOGLE_REDIRECT_URI=http://127.0.0.1:8000/api/auth/youtube/callback
FRONTEND_URL=http://127.0.0.1:5173
TOKEN_ENCRYPTION_KEY=your_generated_fernet_key
```

---

## Step 4: Restart & Connect

1. Restart the backend (`STOP.bat`, then `START.bat`, or restart Uvicorn).
2. Open **`http://127.0.0.1:5173`** → click **YouTube Channel** in the sidebar.
3. Confirm both `GOOGLE_CLIENT_ID & SECRET` and `TOKEN_ENCRYPTION_KEY` show **Configured**.
4. Click **Connect YouTube**, sign in with your test-user Google account, approve the requested permissions, and you will be redirected back with your live channel name, avatar, ID, and **Connected** badge.
