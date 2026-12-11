#! /usr/bin/env bash

set -euxo pipefail

export DEBIAN_FRONTEND=noninteractive

SCRIPT_DIRNAME=$(cd $(dirname ${0}) && pwd)
PROJECT_DIRNAME=$(cd ${SCRIPT_DIRNAME}/../.. && pwd)

# pids=()

# cd ${PROJECT_DIRNAME}/admin
# mise install
# bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
# pids+=($!)

# cd ${PROJECT_DIRNAME}/agent
# mise install
# bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
# pids+=($!)

# cd ${PROJECT_DIRNAME}/web
# mise install
# bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
# pids+=($!)

# cd ${PROJECT_DIRNAME}/queue
# mise install
# bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
# pids+=($!)

# cd ${PROJECT_DIRNAME}/sync
# mise install
# bash ${SCRIPT_DIRNAME}/npm_ci_if_changed.sh &
# pids+=($!)

# for pid in "${pids[@]}"; do
#   wait "${pid}"
# done
