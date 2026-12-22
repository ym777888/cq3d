#!/usr/bin/env sh
# 构建server并将产物生成到仓库 ftp/server/；失败时保留旧产物。
set -eu
RELEASE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$RELEASE_ROOT/scripts/release.mjs" server
