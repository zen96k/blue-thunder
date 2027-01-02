// Codex の依頼文に記載する、変更したファイルの一覧を表示する：node .claude/hooks/changed-files.js
// --staged を付けると、ステージ済みの内容だけを対象とする
const { CHANGES_START, CHANGES_END, changedLines, stagedLines } = require('./lib/change-list')

const lines = process.argv.includes('--staged') ? stagedLines() : changedLines()
process.stdout.write(`${CHANGES_START}\n${lines.join('\n')}\n${CHANGES_END}\n`)
