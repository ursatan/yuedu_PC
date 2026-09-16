@echo off
rem YueDu 后端服务（仅服务，不启动桌面窗口）· 浏览器访问 http://127.0.0.1:3000
cd /d F:\yuedu_PC
set "NODE=C:\Users\SATAN\.workbuddy\binaries\node\versions\22.22.2-2\node.exe"
set PORT=3000
set YUEDU_SERVER_DIR=F:\yuedu_PC\apps\desktop
set YUEDU_BOOK_DIR=F:\yuedu_PC\data\sources\book-482
set YUEDU_CMS_DIR=F:\yuedu_PC\apps\server\sources\cms
set YUEDU_WEB_DIST=F:\yuedu_PC\apps\web\dist
set YUEDU_COOKIES_FILE=F:\yuedu_PC\data\cookies.json
if not exist "%NODE%" set NODE=node
"%NODE%" apps\desktop\server-bundle.mjs
pause
