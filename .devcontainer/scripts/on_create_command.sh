#! /usr/bin/env bash

set -euxo pipefail

export DEBIAN_FRONTEND=noninteractive

SCRIPT_DIRNAME=$(cd $(dirname ${0}) && pwd)
PROJECT_DIRNAME=$(cd ${SCRIPT_DIRNAME}/../.. && pwd)

cd ${PROJECT_DIRNAME}

# Claude Code / Codex CLI の設定ディレクトリから、認証情報・会話履歴以外を削除する
[ -d ${CLAUDE_CONFIG_DIR} ] && find ${CLAUDE_CONFIG_DIR} -mindepth 1 -maxdepth 1 ! -name 'projects' ! -name '.credentials.json' -exec rm -rf {} +
[ -d ${CODEX_HOME} ] && find ${CODEX_HOME} -mindepth 1 -maxdepth 1 ! -name 'auth.json' ! -name '.credentials.json' -exec rm -rf {} +

cp -rfv .devcontainer/.zshrc ${HOME}/.zshrc

sudo -E apt update
sudo -E apt full-upgrade -y

mise use -g node
npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code
npm install -g @openai/codex

# 13行目で削除したプラグインを再インストールする（Claude Code から Codex を使用するため）
mise exec -- claude plugin marketplace add openai/codex-plugin-cc
mise exec -- claude plugin install codex@openai-codex

# 13行目で削除した .claude.json を再作成し、Claude in Chrome を既定で有効にする設定と、このプロジェクトを信頼済みとする設定を書き込む（信頼の記録も .claude.json に格納されるため、書き込まないとリビルドのたびに信頼のダイアログが表示される）
mise exec -- node -e '
const fs = require("fs")
const [file, projectDir] = process.argv.slice(1)
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}
config.claudeInChromeDefaultEnabled = true
config.projects = config.projects || {}
config.projects[projectDir] = { ...config.projects[projectDir], hasTrustDialogAccepted: true }
fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n")
' "${CLAUDE_CONFIG_DIR}/.claude.json" "${PROJECT_DIRNAME}"

# 14行目で削除した Codex のユーザー設定に、このプロジェクトを信頼済みとして書き込む（信頼済みでないと .codex/config.toml の MCP サーバーが読み込まれない）
mkdir -p ${CODEX_HOME}
grep -qF "[projects.\"${PROJECT_DIRNAME}\"]" ${CODEX_HOME}/config.toml 2>/dev/null || cat >> ${CODEX_HOME}/config.toml <<EOF
[projects."${PROJECT_DIRNAME}"]
trust_level = "trusted"
EOF
