// 返答と外部に出力する文章に、話し言葉や和語の動詞（漢語の熟語に置換する決め事のもの）が残っていたら阻止する
// 対象：
//   Stop       … ユーザーへの返答（last_assistant_message）
//   PreToolUse … Codex の検証に提出する返答（【返答ここから】〜【返答ここまで】）、git commit のメッセージとステージ済みの変更（Bash で編集したファイルも検査するため）、GitHub の Issue・PR への書き込み（GitHub の MCP のタイトル・本文・コメント）、ファイルの編集（Edit・Write で追加するコードのコメントとドキュメントの文）
// 検証の後に返答を修正すると Codex の検証を再実行することになるため、Codex に提出する時点でも検査する
// 画面の文言などの引用は「」『』で囲めば対象外（コード・URL・> の引用行も除外する）
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { git } = require('./changed-files')
const { isGitCommit } = require('./git-commit-command')
const { extractProse } = require('./extract-prose')
const { RULES } = require('./written-style-rules')

// 検査の対象から除外する部分（引用・コード・URL・HTML のタグ）
const EXCLUDED = [
  /```[\s\S]*?```/g,
  /`[^`\n]*`/g,
  /「[^」]*」/g,
  /『[^』]*』/g,
  /\]\([^)]*\)/g,
  /https?:\/\/\S+/g,
  /<[^>\n]+>/g,
  /^\s*>.*$/gm,
]

// GitHub の MCP で、文章として書き込む項目の名前（ID・ブランチ名などは検査しない）
const TEXT_KEYS = new Set(['title', 'body'])
// Issue・PR・コメントを書き込むツールのみを検査する。
// 読み取り以外の全ツールを対象にすると、create_or_update_file・push_files のファイルの中身（コード）まで検査してしまうため
const GITHUB_WRITE_TOOL = /^mcp__github__(issue_write|create_pull_request|update_pull_request|add_issue_comment|update_issue_comment|add_reply_to_pull_request_comment|add_comment_to_pending_review|pull_request_review_write)$/

const REPLY_START = '【返答ここから】'
const REPLY_END = '【返答ここまで】'
const CODEX_TASK = /codex-companion\.mjs task/

// 除外した部分の前後の行が連結されないよう、改行は維持する
function mask(text) {
  return EXCLUDED.reduce((t, re) => t.replace(re, part => ` ${part.replace(/[^\n]/g, '')}`), text)
}

// 違反を「行の抜粋 → 置換の案」の形で返す
function findViolations(text) {
  const lines = mask(text).split('\n')
  const found = []
  for (const [re, suggestion] of RULES) {
    for (const line of lines) {
      const m = line.match(re)
      if (!m) continue
      const start = Math.max(0, m.index - 12)
      found.push(`・「${m[0]}」（…${line.slice(start, m.index + m[0].length + 12).trim()}…）→ ${suggestion}`)
      break
    }
  }
  return found
}

function collectText(value, key, out) {
  if (typeof value === 'string') {
    if (TEXT_KEYS.has(key)) out.push(value)
  } else if (Array.isArray(value)) {
    value.forEach(v => collectText(v, key, out))
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) collectText(v, k, out)
  }
  return out
}

// git の管理外のファイル（メモリ・作業用の一時ファイルなど）と、リポジトリの外のファイルは検査しない
const isIgnoredFile = (filePath) => {
  const root = path.resolve(__dirname, '../..')
  if (path.relative(root, filePath).startsWith('..')) return true
  try {
    execFileSync('git', ['check-ignore', '-q', filePath], { cwd: root, stdio: 'ignore' })
    return true
  } catch (error) {
    // 終了コード 1 は、管理外ではないことを示す
    if (error.status === 1) return false
    throw error
  }
}

// Edit・Write の適用後の内容（適用できない編集なら null）
const editedContent = ({ before, toolName, toolInput }) => {
  if (toolName === 'Write') return toolInput.content ?? ''
  const { old_string: oldString = '', new_string: newString = '', replace_all: replaceAll } = toolInput
  if (!before.includes(oldString)) return null
  return replaceAll ? before.replaceAll(oldString, () => newString) : before.replace(oldString, () => newString)
}

// ファイルに追加する文章。
// 編集の断片だけではコメントの途中かを判定できないため、適用前と適用後の全文から抽出して比較する。
// 既存の文は、編集と無関係な理由で阻止しないよう除外する
const addedProse = ({ filePath, before, after }) => {
  const proseAfter = extractProse({ filePath, text: after })
  if (proseAfter === null) return null
  // 複数行のコードブロックや引用を除外するため、行に分割する前に mask を適用する
  // 既存の行と同じ文を別の箇所に追加したときも検査するため、行は出現した回数ずつ対応付ける
  const existingCounts = new Map()
  mask(extractProse({ filePath, text: before })).split('\n').forEach(line => existingCounts.set(line, (existingCounts.get(line) ?? 0) + 1))
  return mask(proseAfter).split('\n').filter((line) => {
    const count = existingCounts.get(line) ?? 0
    if (count > 0) existingCounts.set(line, count - 1)
    return count === 0
  }).join('\n')
}

const editedProse = ({ toolName, toolInput }) => {
  const filePath = toolInput.file_path
  if (!filePath || isIgnoredFile(filePath)) return null
  const before = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : ''
  const after = editedContent({ before, toolName, toolInput })
  return after === null ? null : addedProse({ filePath, before, after })
}

// ステージ済みの変更で追加する文章
const stagedProse = () => {
  const files = git(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AM', '-z']).split('\0').filter(Boolean)
  const added = new Set(git(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=A', '-z']).split('\0'))
  return files.map((filePath) => {
    if (extractProse({ filePath, text: '' }) === null) return null
    return addedProse({ filePath, before: added.has(filePath) ? '' : git(['show', `HEAD:${filePath}`]), after: git(['show', `:${filePath}`]) })
  }).filter(Boolean).join('\n')
}

// PreToolUse で検査する文章（対象外のツールなら null）
function toolText(input) {
  const name = input.tool_name || ''
  const toolInput = input.tool_input || {}
  if (name === 'Bash') {
    const command = toolInput.command || ''
    if (CODEX_TASK.test(command)) {
      const start = command.indexOf(REPLY_START)
      const end = command.indexOf(REPLY_END)
      return start !== -1 && end > start ? command.slice(start + REPLY_START.length, end) : null
    }
    if (isGitCommit(command)) return `${command.replace(/^Co-Authored-By:.*$/gm, '')}\n${stagedProse()}`
    return null
  }
  if (name === 'Edit' || name === 'Write') return editedProse({ toolName: name, toolInput })
  if (GITHUB_WRITE_TOOL.test(name)) return collectText(toolInput, '', []).join('\n') || null
  return null
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (input.hook_event_name === 'Stop') {
    const reply = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : ''
    const violations = findViolations(reply)
    if (violations.length === 0) return
    // 2回続けて阻止すると、誤検出の際に終了できなくなるため、2回目は通知のみにする
    if (input.stop_hook_active) {
      process.stdout.write(JSON.stringify({ systemMessage: `文語表現の検査で次の語が残ったまま終えました。\n${violations.join('\n')}` }))
      return
    }
    process.stdout.write(JSON.stringify({
      decision: 'block',
      reason: `返答に話し言葉・和語の動詞が残っています。文語（漢語の熟語）に直して送り直してください。画面の文言の引用なら「」で囲んでください。\n${violations.join('\n')}`,
    }))
    return
  }
  if (input.hook_event_name === 'PreToolUse') {
    const text = toolText(input)
    if (!text) return
    const violations = findViolations(text)
    if (violations.length === 0) return
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `文章に話し言葉・和語の動詞が残っています。文語（漢語の熟語）に直してから実行してください。画面の文言の引用なら「」で囲んでください。\n${violations.join('\n')}`,
      },
    }))
  }
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    // 読み取れない入力を黙って通過させず、理由を通知する（阻止はしない）
    process.stdout.write(JSON.stringify({ systemMessage: `文語表現の検査フックでエラー: ${error.message}` }))
  }
}

module.exports = { findViolations, toolText }
