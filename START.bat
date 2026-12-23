@echo off
setlocal EnableExtensions

set "ROOT_DIR=%~dp0"
set "BACKEND_DIR=%ROOT_DIR%backend"
set "FRONTEND_DIR=%ROOT_DIR%frontend"
set "VENV_PYTHON=%BACKEND_DIR%\.venv\Scripts\python.exe"

echo ========================================================
echo   ClipPulse AI - Starting Development Servers (Phase 1)
echo ========================================================
echo.

if not exist "%VENV_PYTHON%" (
    echo [ERROR] Python virtual environment not found at:
    echo         %VENV_PYTHON%
    echo         Run setup instructions in README.md first.
    exit /b 1
)

if not exist "%FRONTEND_DIR%\node_modules" (
    echo [ERROR] Frontend dependencies not found at:
    echo         %FRONTEND_DIR%\node_modules
    echo         Run "npm install" inside the frontend folder first.
    exit /b 1
)

echo [1/2] Starting FastAPI backend on http://127.0.0.1:8000 ...
start "ClipPulse AI - Backend" /D "%BACKEND_DIR%" cmd /k ""%VENV_PYTHON%" -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload"

echo [2/2] Starting Vite frontend on http://127.0.0.1:5173 ...
start "ClipPulse AI - Frontend" /D "%FRONTEND_DIR%" cmd /k "npm run dev -- --host 127.0.0.1 --port 5173"

echo.
echo Servers launched in separate windows:
echo   Dashboard : http://127.0.0.1:5173
echo   API Health: http://127.0.0.1:8000/api/health
echo   API Docs  : http://127.0.0.1:8000/docs
echo.
echo Use STOP.bat to shut down both servers cleanly.
timeout /t 2 /nobreak >nul
endlocal
