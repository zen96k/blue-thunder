#! /usr/bin/env bash

set -euxo pipefail

export DEBIAN_FRONTEND=noninteractive

SCRIPT_DIRNAME=$(cd $(dirname ${0}) && pwd)
PROJECT_DIRNAME=$(cd ${SCRIPT_DIRNAME}/../.. && pwd)

pids=()

cd ${PROJECT_DIRNAME}/web
# 開発用の SQLite（file:.data/db.sqlite）は、フォルダがないと開けないため先に作る
mkdir -p .data
mise install
bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
pids+=($!)

for pid in "${pids[@]}"; do
  wait "${pid}"
done
