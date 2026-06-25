#!/bin/bash
# Claude Code API 代理网关启动脚本

cd "$(dirname "$0")"

# 检查 Node.js
if ! command -v node &> /dev/null; then
    echo "[错误] 未检测到 Node.js，请先安装: https://nodejs.org/"
    exit 1
fi

# 检查依赖
if [ ! -d "node_modules" ]; then
    echo "[安装] 首次运行，安装依赖..."
    npm install
    if [ $? -ne 0 ]; then
        echo "[错误] 依赖安装失败"
        exit 1
    fi
fi

# 检查 .env
if [ ! -f ".env" ]; then
    echo "[警告] 未检测到 .env 文件，API Key 将为空"
    echo "[提示] 请复制 .env.example 并填入你的 API Key"
    echo ""
fi

echo ""
echo "========================================"
echo "  Claude Code API 代理网关"
echo "========================================"
echo ""
echo "  管理面板: http://localhost:8080"
echo ""
echo "  启动 Claude Code:"
echo "    export ANTHROPIC_BASE_URL=http://localhost:8080"
echo "    export ANTHROPIC_API_KEY=any"
echo "    claude"
echo ""
echo "========================================"
echo ""

node proxy.mjs
