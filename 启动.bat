@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "node_modules" call npm install
if not exist "server\node_modules" call npm --prefix server install
if not exist "client\node_modules" call npm --prefix client install

start "面见AI-后端" cmd /k "npm --prefix server run dev"
start "面见AI-前端" cmd /k "npm --prefix client run dev"
timeout /t 3 >nul
start http://127.0.0.1:5173
