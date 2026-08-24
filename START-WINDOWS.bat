@echo off
title Uni-Sphere Backend
color 0D
echo.
echo  ===================================
echo    UNI-SPHERE — Starting Backend
echo    Powered by Google Gemini (FREE)
echo  ===================================
echo.

node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo  ERROR: Node.js not installed!
    echo  Download from: https://nodejs.org
    pause
    exit /b 1
)
echo  Node.js: OK

if not exist ".env" (
    copy .env.example .env >nul
    echo.
    echo  ============================================
    echo   GET YOUR FREE GEMINI API KEY:
    echo   1. Go to: https://aistudio.google.com/app/apikey
    echo   2. Sign in with Gmail
    echo   3. Click Create API Key
    echo   4. Paste it into the .env file below
    echo  ============================================
    echo.
    notepad .env
    echo  Press any key once your key is saved...
    pause >nul
)

if not exist "node_modules" (
    echo  Installing (one time only)...
    npm install
)

echo.
echo  Starting Uni-Sphere on http://localhost:3000
echo  Keep this window open while using the extension!
echo.
node server.js
pause
