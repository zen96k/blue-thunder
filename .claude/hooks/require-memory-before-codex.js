// PreToolUse フック（Bash）で、Codex の検証を呼び出す前に、検証の決め事のメモリを再読したか・呼び出し方が決め事どおりかを確認し、逸脱していれば阻止する
// 判定：コマンドが codex-companion.mjs を task で呼び出すときのみ検査する。
//   ・セッションで初めての呼び出しも含め、前回の Codex の呼び出しの後にメモリ（MEMORY_FILE）を全文 Read していないと阻止する（limit・offset 付きは数えない）
//   ・Stop フック（require-codex-verify.js）が検証と認める形（ヒアドキュメント・`)" 2>&1` で終わる・後ろに別のコマンドがない）でないと阻止する
//   ・--model に値がない、依頼文に「要修正」や返答の印がないと阻止する
//   ・返答の印の外の依頼文に、確認の範囲を返答に限定する語（SCOPE_PHRASES）がないと阻止する
//   ・変更の一覧（【変更ここから】）があり、現在のファイルの内容と一致しないと阻止する
//   ・同じターンの前回の Codex が「指摘件数: N」（1以上）で終了していたら、2回目の確認のさせ方の語（FOLLOW_UP_PHRASES）がないと阻止する
// メモリに「読み直す」と記載するだけでは読み飛ばし、呼び出し方を誤って検証が数えられずにループしたことがあるため。
// limit 付きで frontmatter のみを読み込んで本文の決め事を読まず、2回目以降も全文を再確認させて検証が収束しなかったこともある。
// 語の有無を検査するのみのため、決め事どおりの記述を強制する程度で、言い回しを工夫すれば通過する
const fs = require('fs')
const path = require('path')
const { CHANGES_START, listedLines, staleLines } = require('./changed-files')
const { TEXT_START, readResultText } = require('./require-codex-verify')

// 検証の決め事のメモリのファイル名。
// transcript と同じプロジェクトのフォルダの memory/ にあるもののみを数える（別のプロジェクトの同名のファイルと混同しないため）
const MEMORY_FILE_NAME = 'feedback-codex-verify.md'

// Codex を task で呼び出しているか。
// コマンドの最初の行（Stop フックと同じく前後の空白・空行は除外する）の先頭（前に `cd <パス> &&` や `timeout <秒>` があってもよい）で node から起動するもののみを抽出し、`node "$dir/codex-companion.mjs" task` のように引用符が挟まる形も含める。
// ファイル名はパスの区切りの後から、引用符は対にして、パスにシェルの演算子を含めず、task は空白か行末までで区切る
// （文字列を表示するだけのコマンドや、ヒアドキュメントの中の文、名前が似た別のファイルやサブコマンド、別のコマンドに分割されたものを、呼び出しと混同しないため）
const SCRIPT_DIR = '([^\\s\'"`;&|<>()]*\\/)?'
const CODEX_SCRIPT = `(?:"${SCRIPT_DIR}codex-companion\\.mjs"|'${SCRIPT_DIR}codex-companion\\.mjs'|${SCRIPT_DIR}codex-companion\\.mjs)`
const CODEX_TASK_START = new RegExp(`^(cd\\s+\\S+\\s*&&\\s*)?(timeout\\s+\\d+\\s+)?node\\s+${CODEX_SCRIPT}\\s+task(?=\\s|$)`)

// 以下の3つは require-codex-verify.js と同じ形に統一する（ここで通過しても Stop フックで検証と数えられない、を防止するため）
const SAFE_PATH = '[\\w./][\\w./-]*'
const CODEX_TASK_FIRST_LINE = new RegExp(`^(cd ${SAFE_PATH} && )?(timeout \\d+ )?node ${SAFE_PATH}/codex-companion\\.mjs task( --fresh)?( --model [\\w.-]+)?( --effort [\\w-]+)? "\\$\\(cat <<'(\\w+)'$`)
const CODEX_TASK_LAST_LINE = /^\)" 2>&1$/
const REPLY_START = '【返答ここから】'
const REPLY_END = '【返答ここまで】'
const MUST_FIX_RULE = '要修正'
const MODEL_OPTION = / --model [\w.-]+/
// メモリの「確認の範囲を『下の返答（報告）の文だけ。書いていないことは対象外』と限る」に準拠する
const SCOPE_PHRASES = ['返答の文だけ', '書いていないことは対象外']
// 作業の途中の成果物（変更したファイル・文面）を検証させる依頼文では、範囲に成果物を含める
const ARTIFACT_SCOPE_PHRASES = ['変更と文面', '書いていないことは対象外']
// メモリの「2回目からは…前回の要修正の指摘・直し方…『指摘が解消したか』と『変えた箇所に新しい誤りがないか』だけを見させる」に準拠する
const FOLLOW_UP_PHRASES = ['前回の要修正', '指摘が解消したか', '変えた箇所に新しい誤りがないか']
// Codex の出力の終わり。
// Stop フックと同じく、ターンの終わりの行より後の、最後の空でない行を結論とみなす
// 「Turn completed.」のほか「Turn completion inferred …」の行で終了することもある
const CODEX_TURN_FINISHED_LINE = /^\[codex\] Turn complet/
const MUST_FIX_COUNT = /^指摘件数: ?(\d+)\s*$/
// 結果の末尾にハーネスが追加する行（Codex の出力ではない）
const HARNESS_TRAILER_LINE = /^Shell cwd was reset to /

// transcript は長いセッションで肥大化するため、末尾から分割して読み込み、判定がついたところで停止する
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

// 全文の Read のみを数える（limit・offset 付きだと frontmatter のみ読み込んで本文を読み飛ばせるため）
function isMemoryRead(item, memoryFile) {
  return item.name === 'Read' && path.resolve(item.input?.file_path || '/') === memoryFile &&
    item.input?.limit == null && item.input?.offset == null
}

// 人が入力した発言か（ツール結果・フックが挿入したメッセージ・通知・コンパクションの要約は除外する）。
// Stop フックの isHumanPrompt と同じ判定方法
function isHumanPrompt(entry) {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary) return false
  if (entry.origin && entry.origin.kind !== 'human') return false
  const content = entry.message?.content
  if (typeof content === 'string') return true
  return Array.isArray(content) && content.some(item => item.type === 'text') && !content.some(item => item.type === 'tool_result')
}

// Codex の出力から、要修正の件数（「指摘件数: N」）を読み取る。
// 結論の形でなければ null
function mustFixCount(text) {
  const lines = text.split('\n')
  let finished = -1
  lines.forEach((line, index) => { if (CODEX_TURN_FINISHED_LINE.test(line)) finished = index })
  if (finished === -1) return null
  const tail = lines.slice(finished + 1).filter(line => line.trim() !== '' && !HARNESS_TRAILER_LINE.test(line))
  const match = tail.length ? tail[tail.length - 1].match(MUST_FIX_COUNT) : null
  return match ? Number(match[1]) : null
}

// transcript を末尾から1件ずつ judgeEntry に渡し、judgeEntry が null 以外を返したらそれを返す。
// 先頭まで判定がつかなければ atStart を返す
function scanBackward(transcriptPath, judgeEntry, atStart) {
  const fd = fs.openSync(transcriptPath, 'r')
  const judgeLine = line => {
    if (line.length === 0) return null
    let entry
    try { entry = JSON.parse(line.toString('utf8')) } catch { return null }
    if (!entry || entry.isSidechain) return null
    return judgeEntry(entry)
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
      // 多バイト文字を途中で切断しないよう、改行のバイトで分割してから行ごとに判定する
      for (let i = buffer.length - 1; i >= 0; i--) {
        if (buffer[i] !== 0x0a) continue
        const judged = judgeLine(buffer.subarray(i + 1, end))
        if (judged !== null) return judged
        end = i
      }
      carry = buffer.subarray(0, end)
    }
    const judged = judgeLine(carry)
    return judged !== null ? judged : atStart
  } finally {
    fs.closeSync(fd)
  }
}

// 前回の Codex の呼び出しより後に、メモリの全文の Read が成功しているか。
// 末尾から読み込み、成功した Read の呼び出しに先に遭遇すれば true、Codex の呼び出しか記録の先頭に先に遭遇すれば false
// （結果は呼び出しより後方にあるため、末尾から読み込むと結果を先に参照する）
// 現在確認している呼び出しが記録に書き込まれていることがあるため、その id は数えない。
// 前回の呼び出しより前に開始した Read は、結果が後から届いても数えない（前回の呼び出しの後に再読する、という決め事のため）
function readMemorySinceLastCodex(transcriptPath, currentToolUseId) {
  const memoryFile = memoryFileOf(transcriptPath)
  const okResultIds = new Set()
  return scanBackward(transcriptPath, entry => {
    const content = Array.isArray(entry.message?.content) ? entry.message.content : []
    for (const item of [...content].reverse()) {
      if (item.type === 'tool_result' && !item.is_error) okResultIds.add(item.tool_use_id)
      if (item.type !== 'tool_use' || item.id === currentToolUseId) continue
      if (isMemoryRead(item, memoryFile) && okResultIds.has(item.id)) return true
      if (item.name === 'Bash' && isCodexTask(item.input?.command || '')) return false
    }
    return null
  }, false)
}

// 同じターン（最後の人の発言より後）の前回の Codex の呼び出しが、要修正の指摘（「指摘件数: N」の N が1以上）で終了したか。
// 人の発言か記録の先頭に先に遭遇すれば false（新しい依頼の1回目のため、全文を確認させてよい）
function lastCodexHadMustFix(transcriptPath, currentToolUseId) {
  const results = new Map()
  return scanBackward(transcriptPath, entry => {
    if (isHumanPrompt(entry)) return false
    const content = Array.isArray(entry.message?.content) ? entry.message.content : []
    for (const item of [...content].reverse()) {
      if (item.type === 'tool_result') results.set(item.tool_use_id, item)
      if (item.type !== 'tool_use' || item.id === currentToolUseId) continue
      if (item.name !== 'Bash' || !isCodexTask(item.input?.command || '')) continue
      const result = results.get(item.id)
      if (!result || result.is_error) return false
      return (mustFixCount(readResultText({ result, transcriptPath })) || 0) > 0
    }
    return null
  }, false)
}

// 返答の印の外にある依頼文（印がなければ全体）
function instructionOf(command) {
  const rest = command.trim().split('\n').slice(1)
  const start = rest.findIndex(line => line.trim() === REPLY_START)
  const end = rest.findLastIndex(line => line.trim() === REPLY_END)
  if (start === -1 || end <= start) return rest.join('\n')
  return [...rest.slice(0, start), ...rest.slice(end + 1)].join('\n')
}

function missingPhrases(text, phrases) {
  return phrases.filter(phrase => !text.includes(phrase))
}

// 作業の途中の成果物を検証させる依頼文か（返答を含まなくてもよい）
const hasArtifacts = (command) => command.split('\n').some(line => [CHANGES_START, TEXT_START].includes(line.trim()))

// 呼び出し方の決め事から逸脱している点を列挙する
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
  // 印と「要修正」は Stop フックと同じ判定方法をとる（印は単独の行で開始・終了の順、「要修正」は印で挟んだ返答の外）
  const start = rest.findIndex(line => line.trim() === REPLY_START)
  const end = rest.findLastIndex(line => line.trim() === REPLY_END)
  const marked = start !== -1 && end > start
  if (!marked && !hasArtifacts(command)) problems.push(`依頼文に「${REPLY_START}」「${REPLY_END}」の印が、それぞれ単独の行でこの順にありません（送る返答をそのまま挟む）`)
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
    reasons.push('前回の Codex の呼び出しのあと（初めての呼び出しなら、セッションの初めから）に、検証の決め事のメモリ（memory/feedback-codex-verify.md）を全文 Read していません。limit・offset を付けずに Read ツールで読み直し、決め事に沿って依頼文を見直してから呼び直してください。')
  }
  const problems = formProblems(command)
  if (problems.length > 0) {
    reasons.push(`Codex の呼び方が決め事から外れています：${problems.join('／')}。このままだと Stop フックが検証と数えません。`)
  }
  const instruction = instructionOf(command)
  const missingScope = missingPhrases(instruction, hasArtifacts(command) ? ARTIFACT_SCOPE_PHRASES : SCOPE_PHRASES)
  if (missingScope.length > 0) {
    reasons.push(`返答の印の外の依頼文に「${missingScope.join('」「')}」がありません。確認の範囲を「下の返答の文だけ。書いていないことは対象外」（変更や文面があれば「下の変更と文面、返答だけ。書いていないことは対象外」）と限ってください（範囲を限らないと、返答に無いことまで指摘されて収束しない）。`)
  }
  const stale = staleLines(listedLines(command))
  if (stale.length > 0) {
    reasons.push(`変更の一覧が、現在のファイルの内容と一致しません。\`node .claude/hooks/changed-files.js\` で再作成してください：\n${stale.join('\n')}`)
  }
  if (lastCodexHadMustFix(input.transcript_path, input.tool_use_id)) {
    const missingFollowUp = missingPhrases(instruction, FOLLOW_UP_PHRASES)
    if (missingFollowUp.length > 0) {
      reasons.push(`前回の Codex が要修正の指摘で終わっているので、これは2回目以降の検証です。返答の印の外の依頼文に「${missingFollowUp.join('」「')}」がありません。全文を見直させず、前回の要修正の指摘・直し方（却下なら理由）・変えた箇所を渡し、「指摘が解消したか」と「変えた箇所に新しい誤りがないか」だけを見させてください。直すときは書き足さず、削ってください。`)
    }
  }
  if (reasons.length > 0) deny(reasons.join('\n'))
}

// 判定できなかったときに黙って通過させると、再読の強制が気付かれないまま解除されるため、Codex の呼び出しのみ阻止して通知する
let input = {}
try {
  input = readStdin()
  main(input)
} catch (error) {
  if (isCodexTask(input.tool_input?.command || '')) {
    deny(`メモリの読み直しを確かめるフックが判定できませんでした（${error.code || error.message}）。.claude/hooks/require-memory-before-codex.js を確認してください。`)
  }
}
