#! /usr/bin/env bash

# コンテナを作成する前に、ホスト側で実行される

set -euxo pipefail

SCRIPT_DIRNAME=$(cd "$(dirname "${0}")" && pwd)
PROJECT_DIRNAME=$(cd "${SCRIPT_DIRNAME}/../.." && pwd)

# バインドマウントの元のファイルが存在しないとコンテナを作成できないため、事前に作成する
touch "${HOME}/.zsh_history"

# バインドマウントの元のフォルダが存在しないとコンテナを作成できないため、事前に作成する
mkdir -p "${PROJECT_DIRNAME}/.devcontainer/.vscode-server/extensions"

# runArgs の --env-file は、ファイルが存在しないとコンテナを作成できないため、存在しない場合はサンプルをコピーする
# 内容（GitHub の MCP に受け渡す GITHUB_PERSONAL_ACCESS_TOKEN など）は .gitignore の .env に該当するため、git の管理対象とならない
if [ ! -f "${PROJECT_DIRNAME}/.devcontainer/.env" ]; then
  cp "${PROJECT_DIRNAME}/.devcontainer/.env.example" "${PROJECT_DIRNAME}/.devcontainer/.env"
fi
