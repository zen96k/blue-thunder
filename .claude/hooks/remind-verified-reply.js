// PostToolUse フックで、Codex の検証が「指摘なし」で終了したら、検証した返答を「そのまま送る」指示と共に Claude に渡す
// 指摘なしの後に Claude が言い回しを整えて送信し、Stop フック（require-codex-verify.js）に阻止されることが続いたため。
// Stop フックで阻止しても、整えた文は既に画面に表示されているため、送信前に検証した文を提示して再調整を防止する
// 表示の前に阻止したり書き換えたりできるフックはない。
// MessageDisplay は表示を行のまとまりごとに置換するのみで、文全体を比較できない
const fs = require('fs')

// Codex を task で起動したコマンドの形。
// require-codex-verify.js と同じ形のみを許容する
// （どこかに codex-companion.mjs を含むだけのコマンドを、検証と混同しないため）
const SAFE_PATH = '[\\w./][\\w./-]*'
const CODEX_TASK_FIRST_LINE = new RegExp(`^(cd ${SAFE_PATH} && )?(timeout \\d+ )?node ${SAFE_PATH}/codex-companion\\.mjs task( --fresh)?( --model [\\w.-]+)?( --effort [\\w-]+)? "\\$\\(cat <<'(\\w+)'$`)
const CODEX_TASK_LAST_LINE = /^\)" 2>&1$/
// 結論は、ターンの終わりの行より後の最後の空でない行のみで判断する（Codex が引用した結論の形の行と混同しないため）
const CODEX_TURN_FINISHED_LINE = /^\[codex\] Turn complet/
const CODEX_CONCLUSION = /^(?:指摘件数: ?(\d+)|指摘なし)\s*$/
// 結果の末尾にハーネスが追加する行（Codex の出力ではない）。
// require-codex-verify.js と同じく除外して結論を読み取る
const HARNESS_TRAILER_LINE = /^Shell cwd was reset to /
const REPLY_START = '【返答ここから】'
const REPLY_END = '【返答ここまで】'
// 命燃モードの Codex のモデル（require-codex-verify.js と統一する。--model を省略すると Astra が使用される）
const BURN_MODE_MODEL = /^astra$|-astra$/
const DEFAULT_MODEL = 'astra'
// additionalContext の上限（1文字列あたり1万字）
const CONTEXT_MAX_CHARS = 10_000

// Codex を起動した形のコマンドなら依頼文を返す
function codexPrompt(command) {
  const [first, ...rest] = (command || '').trim().split('\n')
  const match = first.match(CODEX_TASK_FIRST_LINE)
  if (!match) return null
  const end = rest.indexOf(match[match.length - 1])
  if (end === -1 || end !== rest.length - 2 || !CODEX_TASK_LAST_LINE.test(rest[end + 1])) return null
  return rest.slice(0, end).join('\n')
}

function outputText(response) {
  if (typeof response === 'string') return response
  if (!response || typeof response !== 'object') return ''
  return [response.stdout, response.stderr].filter(Boolean).join('\n')
}

function agreed(text) {
  const lines = text.split('\n')
  let finished = -1
  lines.forEach((line, index) => { if (CODEX_TURN_FINISHED_LINE.test(line)) finished = index })
  if (finished === -1) return false
  const tail = lines.slice(finished + 1).filter(line => line.trim() !== '' && !HARNESS_TRAILER_LINE.test(line))
  const match = tail.length ? tail[tail.length - 1].match(CODEX_CONCLUSION) : null
  return Boolean(match) && (match[1] === undefined || Number(match[1]) === 0)
}

// 印だけの行のあいだ（最初の開始の行から最後の終わりの行まで）。
// Stop フックが比較する範囲と統一する
function verifiedReplyOf(prompt) {
  const lines = prompt.split('\n')
  const start = lines.findIndex(line => line.trim() === REPLY_START)
  const end = lines.findLastIndex(line => line.trim() === REPLY_END)
  if (start === -1 || end <= start) return null
  return lines.slice(start + 1, end).join('\n')
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (input.tool_name !== 'Bash' || input.tool_input?.run_in_background) return
  const prompt = codexPrompt(input.tool_input?.command)
  if (!prompt) return
  if (!agreed(outputText(input.tool_response))) return
  const reply = verifiedReplyOf(prompt)
  if (reply === null) return

  // 命燃モードでは Claude の検証役の結論も必要なため、Codex の結論だけで送信させない
  if (BURN_MODE_MODEL.test(input.tool_input.command.trim().split('\n')[0].match(/ --model (\S+)/)?.[1] ?? DEFAULT_MODEL)) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `Codex の検証は「指摘なし」でした。並行している Claude の検証役も同じ文を「指摘なし」と判定したら、Codex の依頼文の${REPLY_START}〜${REPLY_END}のあいだの文をそのまま送ってください。まだ完了していなければ、返答は「Claude の検証の完了を待機しています。」の1行だけにしてターンを終えてください。`
      }
    }))
    return
  }

  const rule = '言い回しを整えたり、箇条書きに直したり、前置きや「Codex で検証した」などを足したりしないでください（足した文は検証されておらず、Stop フックに止められても、その文はもう画面に出ています）。'
  const withBody = `Codex の検証は「指摘なし」でした。ユーザーへの返答は、下の印のあいだの文をそのまま送ってください。${rule}\n〔送る返答ここから〕\n${reply}\n〔送る返答ここまで〕`
  // 上限を超える場合は文を添付しない。
  // 途中で切断した文に「そのまま送る」を付けると、切断された文を送信させてしまうため
  const additionalContext = withBody.length <= CONTEXT_MAX_CHARS
    ? withBody
    : `Codex の検証は「指摘なし」でした。ユーザーへの返答は、いま呼んだ Codex の依頼文の${REPLY_START}〜${REPLY_END}のあいだの文をそのまま送ってください（長いのでここには添えていません）。${rule}`
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext }
  }))
}

// 判定できなくても検証そのものは Stop フックが検査するため、ここでは何もせずに通過させる
try {
  main()
} catch {
  // 何もしない
}
