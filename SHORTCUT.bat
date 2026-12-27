@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Clothing Store - Shortcut

rem ==== مسار البرنامج (مطلق، من غير شرطة في الآخر) ====
set "APPDIR=%~dp0"
if "%APPDIR:~-1%"=="\" set "APPDIR=%APPDIR:~0,-1%"

rem ==== لازم START.bat يكون جنب السكربت ده ====
if not exist "%APPDIR%\START.bat" goto nostart

echo.
echo   Making the desktop shortcut...
echo   بيعمل اختصار على الديسكتوب...
echo.

rem ==== بنبعت المسار كمتغير بيئة عشان المسافات والرموز العربية متلخبطش PowerShell ====
set "APPDIR=%APPDIR%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; try { $d=$env:APPDIR; if(-not $d){throw 'no path'}; $exe=Join-Path $d 'START.bat'; if(-not (Test-Path $exe)){throw 'START.bat not found'}; $desk=[Environment]::GetFolderPath('Desktop'); if(-not $desk){$desk=Join-Path $env:USERPROFILE 'Desktop'}; $lnk=Join-Path $desk 'Clothing Store.lnk'; $ws=New-Object -ComObject WScript.Shell; $s=$ws.CreateShortcut($lnk); $s.TargetPath=$exe; $s.WorkingDirectory=$d; $ico=Join-Path $d 'icon\app.ico'; if(Test-Path $ico){$s.IconLocation=$ico}; $s.Description='Clothing Store'; $s.Save(); if(-not (Test-Path $lnk)){throw 'lnk not created'}; Write-Host 'OK'; exit 0 } catch { Write-Host ('FAIL: ' + $_.Exception.Message); exit 1 }"
if errorlevel 1 goto lnkfail

echo   Done. The shortcut is on your Desktop.
echo   تم. الاختصار موجود على الديسكتوب باسم Clothing Store.
echo.
pause
exit /b 0

:lnkfail
echo.
echo   تعذّر عمل الاختصار. هنعمل بديل: ملف تشغيل على الديسكتوب.
echo   Could not create the shortcut. Creating a launcher file instead...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='SilentlyContinue'; $d=$env:APPDIR; $desk=[Environment]::GetFolderPath('Desktop'); if(-not $desk){$desk=Join-Path $env:USERPROFILE 'Desktop'}; $f=Join-Path $desk 'Clothing Store.bat'; $t='@echo off' + [Environment]::NewLine + 'call ' + [char]34 + (Join-Path $d 'START.bat') + [char]34 + [Environment]::NewLine; [IO.File]::WriteAllText($f,$t,[Text.Encoding]::Default); exit 0"
if exist "%USERPROFILE%\Desktop\Clothing Store.bat" goto fallbackok
if exist "%USERPROFILE%\OneDrive\Desktop\Clothing Store.bat" goto fallbackok
if exist "%USERPROFILE%\OneDrive\سطح المكتب\Clothing Store.bat" goto fallbackok
echo   البديل كمان فشل. شغّل START.bat من فولدر البرنامج مباشرة.
echo   The fallback also failed. Please run START.bat from the program folder.
echo.
pause
exit /b 1

:fallbackok
echo   اتعمل ملف «Clothing Store.bat» على الديسكتوب — دوس عليه.
echo   A launcher "Clothing Store.bat" was created on your Desktop. Double-click it.
echo.
pause
exit /b 0

:nostart
echo.
echo   حط الملف ده جوه فولدر البرنامج جنب START.bat وشغّله من هناك.
echo   Put this file inside the program folder, next to START.bat, then run it.
echo.
pause
exit /b 1
