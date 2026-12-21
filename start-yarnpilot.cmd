@echo off
setlocal
cd /d "%~dp0"
if not exist "server\target\yarnpilot.jar" (
    echo YarnPilot JAR not found. Check the extracted files or build the service. See README.md.
    pause
    exit /b 1
)
set "JDK=%YARNPILOT_JAVA_HOME%"
if not defined JDK if exist "%LOCALAPPDATA%\YarnPilot\build\java-home.txt" set /p "JDK="<"%LOCALAPPDATA%\YarnPilot\build\java-home.txt"
if not defined JDK set "JDK=%JAVA_HOME%"
set "RUNTIME=java"
if defined JDK if exist "%JDK%\bin\java.exe" set "RUNTIME=%JDK%\bin\java.exe"
if not defined YARNPILOT_PORT set "YARNPILOT_PORT=8080"
echo YarnPilot http://127.0.0.1:%YARNPILOT_PORT%/#settings
echo Press Ctrl+C to stop YarnPilot.
"%RUNTIME%" -jar "server\target\yarnpilot.jar"
if errorlevel 1 (
    echo Check Java 21 and the local port. See README.md.
    pause
    exit /b 1
)
