#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PORT="${PORT:-8000}"
HOST="${HOST:-0.0.0.0}"

if [ ! -d ".venv" ]; then
  echo "未找到 .venv，请先初始化环境"
  exit 1
fi

echo "正在启动上海高考英语作文智能批改平台 (HOST=${HOST}, PORT=${PORT})..."
exec .venv/bin/uvicorn backend.main:app --host "${HOST}" --port "${PORT}"
