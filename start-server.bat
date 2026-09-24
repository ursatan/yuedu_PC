@echo off
rem ============================================================
rem  YueDu EngineHub - backend server only (no desktop window)
rem  Open http://127.0.0.1:3000 in a browser when it is up.
rem
rem  IMPORTANT: closing this window STOPS the server.
rem  Keep it open (minimize is fine) while you use the web UI.
rem  The web UI (apps/web/dist) is served by this same process.
rem ============================================================
rem  NOTE: keep this file pure ASCII. cmd.exe reads .bat as ANSI(GBK);
rem  non-ASCII bytes here break line parsing and the script fails.
cd /d F:\yuedu_PC

rem ---- pick a node interpreter (no hardcoded version) ----------------
rem  1) WorkBuddy managed pointer file: versions\current (holds version dir name)
rem  2) first usable version dir under versions\ , name descending
rem  3) plain "node" from PATH
set "NV="
set /p NV=<"C:\Users\SATAN\.workbuddy\binaries\node\versions\current" 2>nul
set "NODE="
if defined NV if exist "C:\Users\SATAN\.workbuddy\binaries\node\versions\%NV%\node.exe" set "NODE=C:\Users\SATAN\.workbuddy\binaries\node\versions\%NV%\node.exe"
for /f "delims=" %%D in ('dir /b /o-n "C:\Users\SATAN\.workbuddy\binaries\node\versions" 2^>nul') do (
  if not defined NODE if exist "C:\Users\SATAN\.workbuddy\binaries\node\versions\%%D\node.exe" set "NODE=C:\Users\SATAN\.workbuddy\binaries\node\versions\%%D\node.exe"
)
if not defined NODE set "NODE=node"

rem ---- refuse to start twice (port already taken) --------------------
set "BUSY="
for /f "delims=" %%L in ('netstat -ano ^| findstr /r /c:":3000 .*LISTENING" 2^>nul') do set "BUSY=1"
if defined BUSY (
  echo [YueDu] Port 3000 is ALREADY in use.
  echo [YueDu] The server is probably already running - just open http://127.0.0.1:3000
  echo [YueDu] To restart it: close the old server window first, then run this again.
  echo.
  pause
  exit /b 1
)

set PORT=3000
set YUEDU_SERVER_DIR=F:\yuedu_PC\apps\desktop
set YUEDU_BOOK_DIR=F:\yuedu_PC\data\sources\book-482
set YUEDU_CMS_DIR=F:\yuedu_PC\apps\server\sources\cms
set YUEDU_COOKIES_FILE=F:\yuedu_PC\data\cookies.json
rem NOTE: the web dist dir (apps/web/dist) is auto-detected by the server
rem (source layout / bundle layout / electron web-dist), so YUEDU_WEB_DIST
rem is no longer needed here. Only set it if the dist lives elsewhere.

echo.
echo [YueDu] node    = %NODE%
echo [YueDu] serving = http://127.0.0.1:%PORT%
echo [YueDu] (closing this window stops the server)
echo.
"%NODE%" --max-old-space-size=4096 apps\desktop\server-bundle.mjs
pause
