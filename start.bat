@echo off
chcp 65001 >nul 2>&1
title Claude Code API Proxy

cd /d "%~dp0"

:: 检查 Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [错误] 未检测到 Node.js，请先安装: https://nodejs.org/
    pause
    exit /b 1
)

:: 检查依赖
if not exist "node_modules" (
    echo [安装] 首次运行，安装依赖...
    npm install
    if %errorlevel% neq 0 (
        echo [错误] 依赖安装失败
        pause
        exit /b 1
    )
)

:: 检查 .env
if not exist ".env" (
    echo [警告] 未检测到 .env 文件，API Key 将为空
    echo [提示] 请复制 .env.example 并填入你的 API Key
    echo.
)

echo.
echo ========================================
echo   Claude Code API 代理网关
echo ========================================
echo.
echo   管理面板: http://localhost:8080
echo.
echo   启动 Claude Code:
echo     set ANTHROPIC_BASE_URL=http://localhost:8080
echo     set ANTHROPIC_API_KEY=any
echo     claude
echo.
echo ========================================
echo.

node proxy.mjs

if %errorlevel% neq 0 (
    echo.
    echo [错误] 代理异常退出
    pause
)
