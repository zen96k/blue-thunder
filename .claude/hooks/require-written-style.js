// 返答と外に出す文章に、話し言葉や和語の動詞（漢語の熟語に置き換える決め事のもの）が残っていたら止める
// 対象：
//   Stop       … ユーザーへの返答（last_assistant_message）
//   PreToolUse … Codex の検証に出す返答（【返答ここから】〜【返答ここまで】）、git commit のメッセージ、
//                GitHub の Issue・PR への書き込み（GitHub の MCP のタイトル・本文・コメント）
// 検証のあとに返答を直すと Codex の検証をやり直すことになるので、Codex に出す時点でも見る
// 画面の文言などの引用は「」『』で囲めば対象外（コード・URL・> の引用行も除く）
const fs = require('fs')

const HAN = '\\p{Script=Han}'
// 和語の動詞の活用語尾（下一段：〜える・〜せる・〜げる など）
const ICHIDAN = '(?:る|た|て|ず|な|ま|よ|れ|ら|、)'
// 和語の動詞の活用語尾（五段のさ行：〜す）
const GODAN_SU = '[さしすせそ]'

// [検出する形, 置き換えの案]
const RULES = [
  // 話し言葉
  [/けど/u, '「が」「ただし」'],
  [/(?:^|[。！？\n])\s*なので/mu, '「そのため」'],
  [/って(?:いう|言う|こと|何)|ってる/u, '「という」「とは」'],
  [/ちゃんと/u, '「正しく」「適切に」'],
  [/(?:ちゃ|じゃ)(?:う|った|って)/u, '「〜てしまう」'],
  [/じゃ(?:ない|なく|あ)/u, '「ではない」'],
  [/かな(?:[。？?]|$)/mu, '断定するか「〜か」'],
  [/やっぱ/u, '「やはり」'],
  [/とりあえず|取り敢えず/u, '「まず」「暫定的に」'],
  [/確かめ/u, '「確認」'],
  // 和語の動詞 → 漢語の熟語
  [new RegExp(`(?<!${HAN})調べ${ICHIDAN}`, 'u'), '「調査」'],
  [new RegExp(`(?<!${HAN})直${GODAN_SU}`, 'u'), '「修正」'],
  [new RegExp(`(?<!${HAN})見せ${ICHIDAN}`, 'u'), '「提示」'],
  [new RegExp(`(?<!${HAN})変え${ICHIDAN}`, 'u'), '「変更」'],
  [new RegExp(`(?<!${HAN})足${GODAN_SU}`, 'u'), '「追加」'],
  // 「取り消し」は画面・業務の用語なので除く
  [new RegExp(`(?<![${HAN}り])消${GODAN_SU}`, 'u'), '「削除」'],
  // 「呼び出し」は技術用語なので除く
  [new RegExp(`(?<!${HAN}|呼び)出${GODAN_SU}`, 'u'), '「表示」「作成」「提出」'],
  [new RegExp(`(?:そろ|揃)え${ICHIDAN}`, 'u'), '「統一」'],
  [new RegExp(`(?<!${HAN})決め${ICHIDAN}`, 'u'), '「決定」'],
  // 「申し上げ」「差し上げ」は敬語なので除く
  [new RegExp(`(?<![${HAN}し])上げ${ICHIDAN}`, 'u'), '「アップロード」「掲載」'],
  [/使い回/u, '「再利用」'],
]

// 検査の対象から外す部分（引用・コード・URL・HTML のタグ）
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

// GitHub の MCP で、文章として書き込む項目の名前（ID・ブランチ名などは見ない）
const TEXT_KEYS = new Set(['title', 'body'])
// Issue・PR・コメントを書き込むツールだけを見る。読み取りを除いた全部にすると、create_or_update_file・push_files のファイルの中身（コード）まで検査してしまうため
const GITHUB_WRITE_TOOL = /^mcp__github__(issue_write|create_pull_request|update_pull_request|add_issue_comment|update_issue_comment|add_reply_to_pull_request_comment|add_comment_to_pending_review|pull_request_review_write)$/

const REPLY_START = '【返答ここから】'
const REPLY_END = '【返答ここまで】'
const CODEX_TASK = /codex-companion\.mjs task/
// cd … && git commit のように、ほかのコマンドの後につないだものも対象にする
const GIT_COMMIT = /(?:^|&&|;|\|\||\n)\s*git( -C \S+)? commit\b/

function mask(text) {
  return EXCLUDED.reduce((t, re) => t.replace(re, ' '), text)
}

// 違反を「行の抜粋 → 置き換えの案」の形で返す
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
    if (GIT_COMMIT.test(command)) return command.replace(/^Co-Authored-By:.*$/gm, '')
    return null
  }
  if (GITHUB_WRITE_TOOL.test(name)) return collectText(toolInput, '', []).join('\n') || null
  return null
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (input.hook_event_name === 'Stop') {
    const reply = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : ''
    const violations = findViolations(reply)
    if (violations.length === 0) return
    // 2回続けて止めると、誤検出のときに終われなくなるので、2回目は知らせるだけにする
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
    // 読めない入力で黙って通さず、理由を知らせる（止めはしない）
    process.stdout.write(JSON.stringify({ systemMessage: `文語表現の検査フックでエラー: ${error.message}` }))
  }
}

module.exports = { findViolations, toolText }
