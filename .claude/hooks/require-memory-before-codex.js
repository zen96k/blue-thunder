// PreToolUse フック（Bash）で、Codex の検証を呼ぶ前に、検証の決め事のメモリを読み直したか・呼び方が決め事どおりかを確かめ、外れていれば止める
// 判定：コマンドが codex-companion.mjs を task で呼ぶときだけ見る。
//   ・セッションで初めての呼び出しも含め、前回の Codex の呼び出しのあとにメモリ（MEMORY_FILE）の Read が成功していないと止める
//   ・Stop フック（require-codex-verify.js）が検証と認める形（ヒアドキュメント・`)" 2>&1` で終わる・後ろに別のコマンドがない）でないと止める
//   ・--model に値がない、依頼文に「要修正」や返答の印がないと止める
// メモリに「読み直す」と書くだけでは読み飛ばし、呼び方を誤って検証が数えられずにループしたことがあるため
const fs = require('fs')
const path = require('path')

// 検証の決め事のメモリのファイル名。transcript と同じプロジェクトのフォルダの memory/ にあるものだけを数える（別のプロジェクトの同名のファイルと取り違えないため）
const MEMORY_FILE_NAME = 'feedback-codex-verify.md'

// Codex を task で呼んでいるか。コマンドの最初の行（Stop フックと同じく前後の空白・空行は除く）の頭（前に `cd <パス> &&` や `timeout <秒>` があってもよい）で
// node から起動するものだけを拾い、`node "$dir/codex-companion.mjs" task` のように引用符が挟まる形も含める。
// ファイル名はパスの区切りのあとから、引用符は対にして、パスにシェルの演算子を含めず、task は空白か行末までで区切る
// （文字列を表示するだけのコマンドや、ヒアドキュメントの中の文、名前が似た別のファイルやサブコマンド、別のコマンドに分かれたものを、呼び出しと取り違えないため）
const SCRIPT_DIR = '([^\\s\'"`;&|<>()]*\\/)?'
const CODEX_SCRIPT = `(?:"${SCRIPT_DIR}codex-companion\\.mjs"|'${SCRIPT_DIR}codex-companion\\.mjs'|${SCRIPT_DIR}codex-companion\\.mjs)`
const CODEX_TASK_START = new RegExp(`^(cd\\s+\\S+\\s*&&\\s*)?(timeout\\s+\\d+\\s+)?node\\s+${CODEX_SCRIPT}\\s+task(?=\\s|$)`)

// 以下の3つは require-codex-verify.js と同じ形にそろえる（ここで通っても Stop フックで検証と数えられない、を防ぐため）
const SAFE_PATH = '[\\w./][\\w./-]*'
const CODEX_TASK_FIRST_LINE = new RegExp(`^(cd ${SAFE_PATH} && )?(timeout \\d+ )?node ${SAFE_PATH}/codex-companion\\.mjs task( --fresh)?( --model [\\w.-]+)?( --effort [\\w-]+)? "\\$\\(cat <<'(\\w+)'$`)
const CODEX_TASK_LAST_LINE = /^\)" 2>&1$/
const REPLY_START = '【返答ここから】'
const REPLY_END = '【返答ここまで】'
const MUST_FIX_RULE = '要修正'
const MODEL_OPTION = / --model [\w.-]+/

// transcript は長いセッションで大きくなるので、末尾から区切って読み、判定がついたところで止める
const TRANSCRIPT_CHUNK_BYTES = 8 * 1024 * 1024

function readStdin() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (!input || typeof input !== 'object') throw new Error('フックの入力がオブジェクトではありません')
  return input
}

function isCodexTask(command) {
  return CODEX_TASK_START.test(command.trim().split('\n')[0])
}

function memoryFileOf(transcriptPath) {
  return path.join(path.dirname(path.resolve(transcriptPath)), 'memory', MEMORY_FILE_NAME)
}

function isMemoryRead(item, memoryFile) {
  return item.name === 'Read' && path.resolve(item.input?.file_path || '/') === memoryFile
}

// 前回の Codex の呼び出しより後に、メモリの Read が成功しているか。
// 末尾から読み、成功した Read の呼び出しに先に出会えば true、Codex の呼び出しか記録の先頭に先に出会えば false
// （結果は呼び出しより後ろにあるので、末尾から読むと結果を先に見る）
// 今まさに確かめている呼び出しが記録に書かれていることがあるので、その id は数えない。
// 前回の呼び出しより前に始めた Read は、結果が後から届いても数えない（前回の呼び出しのあとに読み直す、という決め事のため）
function readMemorySinceLastCodex(transcriptPath, currentToolUseId) {
  const memoryFile = memoryFileOf(transcriptPath)
  const fd = fs.openSync(transcriptPath, 'r')
  const okResultIds = new Set()
  // 1行を見て、判定がついたら true / false、まだなら null
  const judgeLine = line => {
    if (line.length === 0) return null
    let entry
    try { entry = JSON.parse(line.toString('utf8')) } catch { return null }
    if (!entry || entry.isSidechain) return null
    const content = Array.isArray(entry.message?.content) ? entry.message.content : []
    for (const item of [...content].reverse()) {
      if (item.type === 'tool_result' && !item.is_error) okResultIds.add(item.tool_use_id)
      if (item.type !== 'tool_use' || item.id === currentToolUseId) continue
      if (isMemoryRead(item, memoryFile) && okResultIds.has(item.id)) return true
      if (item.name === 'Bash' && isCodexTask(item.input?.command || '')) return false
    }
    return null
  }
  try {
    let position = fs.fstatSync(fd).size
    let carry = Buffer.alloc(0)
    while (position > 0) {
      const length = Math.min(TRANSCRIPT_CHUNK_BYTES, position)
      position -= length
      const chunk = Buffer.alloc(length)
      fs.readSync(fd, chunk, 0, length, position)
      const buffer = Buffer.concat([chunk, carry])
      let end = buffer.length
      // 多バイト文字を途中で切らないよう、改行のバイトで区切ってから行ごとに見る
      for (let i = buffer.length - 1; i >= 0; i--) {
        if (buffer[i] !== 0x0a) continue
        const judged = judgeLine(buffer.subarray(i + 1, end))
        if (judged !== null) return judged
        end = i
      }
      carry = buffer.subarray(0, end)
    }
    return judgeLine(carry) === true
  } finally {
    fs.closeSync(fd)
  }
}

// 呼び方の決め事から外れている点を並べる
function formProblems(command) {
  const problems = []
  const [first, ...rest] = command.trim().split('\n')
  const match = first.match(CODEX_TASK_FIRST_LINE)
  if (!match) {
    problems.push(`1行目が決め事の形ではありません（リポジトリ直下で \`node <パス>/codex-companion.mjs task --model <モデル> "$(cat <<'EOF'\` と書き、他のコマンドを前につながない）`)
  } else {
    const end = rest.indexOf(match[match.length - 1])
    if (end === -1 || end !== rest.length - 2 || !CODEX_TASK_LAST_LINE.test(rest[end + 1])) {
      problems.push('ヒアドキュメントの終わりの次の行が `)" 2>&1` だけで終わっていません（`2>&1` がない、または後ろに別のコマンドをつないでいる）')
    }
  }
  if (!MODEL_OPTION.test(first)) problems.push('--model に値が指定されていません')
  // 印と「要修正」は Stop フックと同じ見方をする（印は単独の行で開始・終わりの順、「要修正」は印で挟んだ返答の外）
  const start = rest.findIndex(line => line.trim() === REPLY_START)
  const end = rest.findLastIndex(line => line.trim() === REPLY_END)
  const marked = start !== -1 && end > start
  if (!marked) problems.push(`依頼文に「${REPLY_START}」「${REPLY_END}」の印が、それぞれ単独の行でこの順にありません（送る返答をそのまま挟む）`)
  const instruction = marked ? [...rest.slice(0, start), ...rest.slice(end + 1)].join('\n') : rest.join('\n')
  if (!instruction.includes(MUST_FIX_RULE)) problems.push(`返答の外の依頼文に「${MUST_FIX_RULE}」がありません（指摘を「${MUST_FIX_RULE}」と「提案」に分けさせ、件数は${MUST_FIX_RULE}だけにする）`)
  return problems
}

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }
  }))
}

function main(input) {
  if (input.tool_name !== 'Bash') return
  const command = input.tool_input?.command || ''
  if (!isCodexTask(command)) return
  if (!input.transcript_path) throw new Error('入力に transcript_path がありません')

  const reasons = []
  if (!readMemorySinceLastCodex(input.transcript_path, input.tool_use_id)) {
    reasons.push('前回の Codex の呼び出しのあと（初めての呼び出しなら、セッションの初めから）に、検証の決め事のメモリ（memory/feedback-codex-verify.md）を Read していません。Read ツールで読み直し、決め事に沿って依頼文を見直してから呼び直してください。')
  }
  const problems = formProblems(command)
  if (problems.length > 0) {
    reasons.push(`Codex の呼び方が決め事から外れています：${problems.join('／')}。このままだと Stop フックが検証と数えません。`)
  }
  if (reasons.length > 0) deny(reasons.join('\n'))
}

// 判定できなかったときに黙って通すと、読み直しの強制が気づかれないまま外れるので、Codex の呼び出しだけ止めて知らせる
let input = {}
try {
  input = readStdin()
  main(input)
} catch (error) {
  if (isCodexTask(input.tool_input?.command || '')) {
    deny(`メモリの読み直しを確かめるフックが判定できませんでした（${error.code || error.message}）。.claude/hooks/require-memory-before-codex.js を確認してください。`)
  }
}
