@echo off
rem YueDu EngineHub desktop launcher (double-click to run)
rem Clears ELECTRON_RUN_AS_NODE so electron runs as a GUI app (required when
rem launched from hosts that export it, e.g. VS Code / WorkBuddy terminals).
set ELECTRON_RUN_AS_NODE=
cd /d %~dp0apps\desktop
start "" "node_modules\electron\dist\electron.exe" .
