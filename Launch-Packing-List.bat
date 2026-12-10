@echo off
title Light Forms - Packing List Creator
cd /d "%~dp0"

echo ========================================================
echo        LIGHT FORMS - PACKING LIST CREATOR
echo                 Offline Desktop
echo ========================================================
echo.

if exist "Light Forms Packing List.exe" (
    echo Starting portable application...
    start "" "Light Forms Packing List.exe"
    exit /b
)

if exist "C:\Users\shiva\.pack-release\Light Forms Packing List 0.0.0.exe" (
    echo Starting portable application...
    start "" "C:\Users\shiva\.pack-release\Light Forms Packing List 0.0.0.exe"
    exit /b
)

if exist "C:\Users\shiva\.pack-release\win-unpacked\Light Forms Packing List.exe" (
    echo Starting desktop application...
    start "" "C:\Users\shiva\.pack-release\win-unpacked\Light Forms Packing List.exe"
    exit /b
)

echo Starting via Electron...
start "" npx electron electron-main.cjs
