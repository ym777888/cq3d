#!/usr/bin/env sh
# 开奖服务与业务 API 共用 ftp/server/ 发布包。
set -eu
RELEASE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$RELEASE_ROOT/scripts/release.mjs" lottery
