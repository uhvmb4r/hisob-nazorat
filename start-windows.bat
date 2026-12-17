@echo off
setlocal
title Hisob Nazorat - start
cd /d "%~dp0"

echo.
echo   Hisob Nazorat (demo) - web app + Telegram bot
echo   ----------------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 goto :nonode
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 goto :oldnode

if exist node_modules\next goto :deps_ok
echo Installing packages (first run only, takes a few minutes)...
call npm install
if errorlevel 1 goto :fail
:deps_ok

if exist .next\BUILD_ID goto :build_ok
echo Building the web app (first run only)...
call npm run build
if errorlevel 1 goto :fail
:build_ok

if not exist data mkdir data
if exist data\telegram-token.txt goto :token_ok
echo.
echo In Telegram open @BotFather, send /newbot, choose a name,
echo and copy the token it gives you (looks like 123456789:AA...).
echo.
set "TOKEN_INPUT="
set /p TOKEN_INPUT=Paste the bot token here and press Enter: 
if not defined TOKEN_INPUT goto :notoken
>data\telegram-token.txt echo %TOKEN_INPUT%
echo Token saved in data\telegram-token.txt (delete that file to enter a new one).
:token_ok
set /p TELEGRAM_BOT_TOKEN=<data\telegram-token.txt

echo.
echo Starting two windows: the web app and the Telegram bot. Keep both open.
start "Hisob Nazorat - Telegram bot (keep open)" cmd /k npm run bot
timeout /t 4 /nobreak >nul
start "Hisob Nazorat - web app (keep open)" cmd /k npm start
timeout /t 8 /nobreak >nul
start "" http://localhost:3000

echo.
echo Done. Next steps:
echo   1. In the browser: sign in (for example as Aziz Rakhimov).
echo   2. Click "Telegram" under your name, then the green button to get a code.
echo   3. In Telegram, send that "/start CODE" message to your bot, then try /today.
echo.
echo To stop: close the two windows. To start again later: double-click this file.
echo If Windows asks about the firewall for Node.js, you can allow it for private networks.
echo.
pause
exit /b 0

:nonode
echo Node.js is not installed.
echo Install "Node.js 22 LTS" from https://nodejs.org (the big green button), then run this file again.
start "" https://nodejs.org
pause
exit /b 1

:oldnode
echo Your Node.js is too old. Install "Node.js 22 LTS" or newer from https://nodejs.org, then run this file again.
start "" https://nodejs.org
pause
exit /b 1

:notoken
echo No token entered. Run this file again when you have the token from @BotFather.
pause
exit /b 1

:fail
echo.
echo Something went wrong - see the messages above. Copy them and send them to Claude.
pause
exit /b 1
