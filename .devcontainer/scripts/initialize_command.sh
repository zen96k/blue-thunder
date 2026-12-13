#! /usr/bin/env bash

# コンテナを作る前に、ホスト側で実行される

set -euxo pipefail

SCRIPT_DIRNAME=$(cd "$(dirname "${0}")" && pwd)
PROJECT_DIRNAME=$(cd "${SCRIPT_DIRNAME}/../.." && pwd)

# バインドマウントの元のフォルダがないとコンテナを作れないため、先に作っておく
mkdir -p "${PROJECT_DIRNAME}/.devcontainer/.vscode-server"
