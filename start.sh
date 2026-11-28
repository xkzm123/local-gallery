#!/usr/bin/env bash
# Local Gallery · 本地图库 启动脚本 (Linux / macOS / Android Termux)
set -e
cd "$(dirname "$0")"

PORT="${PORT:-8710}"

echo ""
echo "  =============================================="
echo "     Local Gallery · 本地图库 (Standby Node)"
echo "  =============================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
    echo "  [!] 未检测到 Node.js 环境"
    if command -v pkg >/dev/null 2>&1; then
        echo "  [*] 检测到 Android Termux，正在自动安装 nodejs..."
        pkg update -y && pkg install -y nodejs
    elif command -v apt-get >/dev/null 2>&1; then
        echo "  [*] 检测到 apt，正在尝试安装 nodejs..."
        sudo apt-get update && sudo apt-get install -y nodejs
    else
        echo "  [x] 请先手动安装 Node.js (https://nodejs.org)"
        exit 1
    fi
fi

NODE_VER="$(node -v)"
echo "  [1/2] Node.js $NODE_VER OK"
echo "  [2/2] 正在启动图库服务 (端口: $PORT)..."
echo ""

# --watch: server.js / lib/*.js 改完保存就自动重启，手机刷新即可看到效果
exec node --watch server.js --port="$PORT" "$@"
