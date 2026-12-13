#! /usr/bin/env bash

set -euxo pipefail

export DEBIAN_FRONTEND=noninteractive

SCRIPT_DIRNAME=$(cd $(dirname ${0}) && pwd)
PROJECT_DIRNAME=$(cd ${SCRIPT_DIRNAME}/../.. && pwd)

pids=()

cd ${PROJECT_DIRNAME}/web
# 開発用の SQLite（file:.data/db.sqlite）は、フォルダがないと開けないため先に作る
mkdir -p .data
# 接続先の DB の設定がないと drizzle-kit がエラーで止まるため、なければ開発用のサンプルをコピーする（あれば書き換えない）
if [ ! -f .env ]; then
  cp .env.example .env
fi
mise install
bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
pids+=($!)

for pid in "${pids[@]}"; do
  wait "${pid}"
done
