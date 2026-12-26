#! /usr/bin/env bash

set -euxo pipefail

export DEBIAN_FRONTEND=noninteractive

SCRIPT_DIRNAME=$(cd $(dirname ${0}) && pwd)
PROJECT_DIRNAME=$(cd ${SCRIPT_DIRNAME}/../.. && pwd)

pids=()

cd ${PROJECT_DIRNAME}/web
# 開発用の SQLite（file:.data/db.sqlite）は、フォルダが存在しないと開けないため、事前に作成する
mkdir -p .data
# 接続先の DB の設定がないと drizzle-kit がエラーで停止するため、存在しない場合は開発用のサンプルをコピーする（存在する場合は上書きしない）
if [ ! -f .env ]; then
  cp .env.example .env
fi
mise install
bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
pids+=($!)

for pid in "${pids[@]}"; do
  wait "${pid}"
done

# e2e テストで使用する Chromium と、その実行に必要なシステムのライブラリをインストールする
if ! npx playwright-core install --with-deps chromium; then
  echo "警告: Playwright の Chromium のインストールに失敗しました。e2e テストを実行する前に、web で npx playwright-core install --with-deps chromium を再実行してください" >&2
fi
