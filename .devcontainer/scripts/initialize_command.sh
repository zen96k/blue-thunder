#! /usr/bin/env bash

# コンテナを作る前に、ホスト側で実行される

set -euxo pipefail

SCRIPT_DIRNAME=$(cd "$(dirname "${0}")" && pwd)
PROJECT_DIRNAME=$(cd "${SCRIPT_DIRNAME}/../.." && pwd)

# バインドマウントの元のフォルダがないとコンテナを作れないため、先に作っておく
mkdir -p "${PROJECT_DIRNAME}/.devcontainer/.vscode-server/extensions"

# runArgs の --env-file は、ファイルがないとコンテナを作れないため、なければサンプルをコピーしておく
# 中身（GitHub の MCP に渡す GITHUB_PERSONAL_ACCESS_TOKEN など）は .gitignore の .env に当たるため git に入らない
if [ ! -f "${PROJECT_DIRNAME}/.devcontainer/.env" ]; then
  cp "${PROJECT_DIRNAME}/.devcontainer/.env.example" "${PROJECT_DIRNAME}/.devcontainer/.env"
fi
