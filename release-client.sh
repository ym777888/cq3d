#!/usr/bin/env sh
# 构建client并将产物生成到仓库 ftp/client/；失败时保留旧产物。
set -eu
RELEASE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$RELEASE_ROOT/scripts/release.mjs" client
