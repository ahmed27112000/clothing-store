@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Clothing Store

rem === first run: rebuild the runtime if it came split in two parts ===
if exist "node.exe" goto havenode
if not exist "node.part00" goto havenode
if not exist "node.part01" goto havenode
echo.
echo   Preparing the program for the first run... (one time only)
copy /b "node.part00"+"node.part01" "node.exe" >nul
if not exist "node.exe" goto nonode
echo   Done.
echo.
:havenode

if not exist "node.exe" goto nonode
rem === المشغّل لازم يكون كامل (حوالي 87 ميجا) — الملف الناقص بيبقى نص الحجم ===
for %%A in ("node.exe") do if %%~zA LSS 80000000 goto badnode
if not exist "app\launch.js" goto noapp
if not exist "app\server.js" goto noapp
if not exist "data" mkdir "data"

set NODE_NO_WARNINGS=1
node.exe app\launch.js
set "RC=%ERRORLEVEL%"

if "%RC%"=="0" exit /b 0
if "%RC%"=="10" exit /b 0

echo.
echo   The program did not start. Details: data\last-start.log
echo.
pause
exit /b %RC%

:badnode
echo.
echo   The runtime file node.exe looks incomplete (smaller than expected).
echo   Delete node.exe and the folder, then extract BOTH zip files again.
echo   Windows 64-bit is required.
echo.
pause
exit /b 1

:nonode
echo.
echo   The runtime is missing or incomplete.
echo   You must extract BOTH zip files into the SAME folder:
echo     Clothing-Store-1-Program.zip
echo     Clothing-Store-2-Runtime.zip
echo.
pause
exit /b 1

:noapp
echo.
echo   The "app" folder is missing or incomplete.
echo   Extract the ZIP again, all files together.
echo.
pause
exit /b 1
