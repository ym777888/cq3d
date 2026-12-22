#!/usr/bin/env sh
# 默认启动开发环境；传入 production 启动生产构建预览或服务器。
set -eu
START_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$START_ROOT/scripts/start.mjs" lottery "${1:-development}"
