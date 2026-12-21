@echo off
setlocal
cd /d "%~dp0"
docker compose version >nul || goto fail
docker load -i yarnpilot.tar || goto fail
docker compose up -d --wait || goto fail
for /f "tokens=2 delims=:" %%p in ('docker compose port yarnpilot 8080') do start "" "http://127.0.0.1:%%p/"
exit /b 0
:fail
echo Check Docker, Compose, and the host port. Try docker compose logs.
pause
exit /b 1
