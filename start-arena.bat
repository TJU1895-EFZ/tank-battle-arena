@echo off
title Tank Battle Arena - Launcher
cd /d "%~dp0"

REM Usage: start-arena.bat                 -> FFA 1v1 (RuleBot vs tju-llm)
REM        start-arena.bat [rules] [llm]   -> Team Battle (rules vs llm teams), e.g. start-arena.bat 3 5
set RULES=%1
set LLM=%2
if "%RULES%"=="" set RULES=1
if "%LLM%"=="" set LLM=1

if "%~1"=="" (set MODE=ffa) else (set MODE=team)

echo ============================================
echo   Tank Battle Arena - %MODE% mode
echo   RULES side: %RULES% tank(s)
echo   LLM side:   %LLM% tank(s)
echo ============================================
echo.

REM 1. Start Next.js server
echo [1/4] Starting arena server...
start "Arena Server" cmd /k "npm run dev"

REM 2. Wait for server to be ready
echo [2/4] Waiting for server...
:wait_loop
timeout /t 2 /nobreak >nul
curl -s -o nul -w "%%{http_code}" http://localhost:3000/api/health 2>nul | find "200" >nul
if errorlevel 1 goto wait_loop
echo       Server ready!

REM 3. Set the full expected lineup for this mode (agents reconnect by name)
echo [3/4] Setting full roster...
REM Read the admin secret from .env.local so it is never hardcoded here
set "ADMIN_SECRET="
for /f "usebackq tokens=2 delims==" %%A in (`findstr /b "ADMIN_SECRET=" "%~dp0.env.local"`) do set "ADMIN_SECRET=%%A"
if "%MODE%"=="ffa" (
    curl -s -X POST "http://localhost:3000/api/admin/reset?mode=ffa" -H "x-admin-secret: %ADMIN_SECRET%" >nul
) else (
    curl -s -X POST "http://localhost:3000/api/admin/reset?mode=team&rules=%RULES%&llm=%LLM%" -H "x-admin-secret: %ADMIN_SECRET%" >nul
)
echo       Roster ready!

REM 4. Start the agent supervisor (keeps agents matched to the arena roster,
REM     including mode/team-size changes made later in the admin panel)
echo [4/4] Starting agent supervisor...
start "Agent Supervisor" cmd /k "cd agent-template && python supervisor.py --url http://localhost:3000"

echo.
echo ============================================
echo   All systems go!
echo ============================================
echo   Spectator:  http://localhost:3000
echo   Admin:      http://localhost:3000/admin
echo   Password:   %ADMIN_SECRET%
echo   Agent logs: agent-template\logs\
echo.
echo   The supervisor syncs agents with the arena lineup automatically.
echo   If you change mode or team sizes in the admin panel, the correct
echo   RuleBot-N / tju-llm-N agents are started and stale ones are stopped.
echo.
if "%MODE%"=="team" (
    echo   In the admin panel:
    echo     1. Pick "Team Battle" mode
    echo     2. Set team sizes to %RULES% and %LLM%
    echo     3. Click Start
) else (
    echo   To start the game, click Start in the admin panel.
)
echo.
echo   Open browser in 3 seconds...
timeout /t 3 /nobreak >nul
start http://localhost:3000
start http://localhost:3000/admin

echo.
echo   Close the agent/server windows to stop everything.
pause
