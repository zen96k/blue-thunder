#! /usr/bin/env bash

set -euxo pipefail

# package.json・package-lock.json・.npmrc・Node/npm のバージョンが前回のインストール成功時と同一で、
# npm ls --all でも依存の不足・不一致がない場合は npm ci を省略する
# ハッシュは入力のみを参照するため、node_modules からパッケージが削除されても、ハッシュのみでは検知できない
# 判定用のハッシュはインストール成功後に node_modules/.install-stamp へ書き込む

STAMP=node_modules/.install-stamp

HASH=$({ node --version; npm --version; cat package.json package-lock.json; cat .npmrc 2>/dev/null || true; } | sha256sum | cut -d ' ' -f 1)

if [ -f ${STAMP} ] && [ "$(cat ${STAMP})" = "${HASH}" ] && npm ls --all > /dev/null 2>&1; then
  echo "依存に変更がないため npm ci を省略しました: $(pwd)"
  exit 0
fi

npm clean-install
echo ${HASH} > ${STAMP}
