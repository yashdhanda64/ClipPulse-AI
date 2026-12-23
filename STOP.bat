@echo off
setlocal EnableExtensions

echo ========================================================
echo   ClipPulse AI - Stopping Development Servers
echo ========================================================
echo.

echo [1/2] Closing server windows (if open)...
taskkill /FI "WINDOWTITLE eq ClipPulse AI - Backend*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq ClipPulse AI - Frontend*" /T /F >nul 2>&1

echo [2/2] Cleaning up any remaining listeners on ports 8000 and 5173...
powershell -NoProfile -Command ^
  "foreach ($port in 8000, 5173) { " ^
  "  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue; " ^
  "  foreach ($c in $conns) { " ^
  "    try { Stop-Process -Id $c.OwningProcess -Force -ErrorAction Stop; Write-Host ('  Stopped PID ' + $c.OwningProcess + ' on port ' + $port) } catch {} " ^
  "  } " ^
  "}"

echo.
echo Done. ClipPulse AI servers have been stopped.
endlocal
