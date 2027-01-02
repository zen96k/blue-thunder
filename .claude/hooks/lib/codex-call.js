// Codex の検証の呼び出し（コマンドの形・依頼文の区間・結論）を読み取る
const { resultText } = require('./transcript')

// 依頼文の中で、送信する返答をそのまま記載する区間の印
const REPLY_START = '【返答ここから】'
const REPLY_END = '【返答ここまで】'
// コミットメッセージや PR・Issue の文面を、そのまま記載する区間の印
const TEXT_START = '【文面ここから】'
const TEXT_END = '【文面ここまで】'
// 指摘を「要修正」と「提案」に分類させ、件数を要修正のみにさせる語。
// 言い回しの提案まで数えて検証が終了しなくなるのを防止するため
const MUST_FIX_RULE = '要修正'

// シェルの構文を挿入できず、オプションと混同しないよう - で始まらないパスのみ
const SAFE_PATH = '[\\w./][\\w./-]*'
// 通常の呼び出し方（依頼文をヒアドキュメントで渡す）のみを、コマンド全体の形で許容する。
// codex-companion.mjs を含むだけのコマンドや、後ろに別のコマンドを連結したものを、検証と混同しないため
const FIRST_LINE = new RegExp(`^(?:cd ${SAFE_PATH} && )?(?:timeout \\d+ )?node ${SAFE_PATH}/codex-companion\\.mjs task(?: --fresh)?(?: --model (?<model>[\\w.-]+))?(?: --effort [\\w-]+)? "\\$\\(cat <<'(?<mark>\\w+)'$`)
const LAST_LINE = /^\)" 2>&1$/
// 命燃モードの Codex のモデル。
// 通常モードは Sol を使用するため、モデル名で区別する（--model を省略すると Astra が使用される）
const BURN_MODE_MODEL = /^astra$|-astra$/
const DEFAULT_MODEL = 'astra'

// Codex のターンの終わりを companion が出力した行（「Turn completed.」のほか「Turn completion inferred …」もある）
const TURN_FINISHED_LINE = /^\[codex\] Turn complet/
const CONCLUSION = /^(?:指摘件数: ?(\d+)|指摘なし)\s*$/
// 結果の末尾にハーネスが追加する行（Codex の出力ではない）
const HARNESS_TRAILER_LINE = /^Shell cwd was reset to /

// コマンドのうち、決め事の形に一致する部分。
// prompt は全体が一致したときのみ返す
const parseCodexCommand = ({ command }) => {
  const [first, ...rest] = (command || '').trim().split('\n')
  const match = first.match(FIRST_LINE)
  if (!match) return { isFirstLineValid: false, isEndValid: false, prompt: null, isBurnMode: false }
  // ヒアドキュメントの終わりの行の次が閉じかっこの行で、その後ろに別のコマンドがないこと
  const end = rest.indexOf(match.groups.mark)
  const isEndValid = end !== -1 && end === rest.length - 2 && LAST_LINE.test(rest[end + 1])
  return {
    isFirstLineValid: true,
    isEndValid,
    prompt: isEndValid ? rest.slice(0, end).join('\n') : null,
    isBurnMode: BURN_MODE_MODEL.test(match.groups.model ?? DEFAULT_MODEL),
  }
}

// ツールの呼び出しのうち、Codex の検証（前景かどうかは問わない）。それ以外は null
const codexCallOf = ({ item }) => {
  if (item.name !== 'Bash') return null
  const { prompt, isBurnMode } = parseCodexCommand({ command: item.input?.command })
  return prompt === null ? null : { prompt, isBurnMode }
}

// 結論の行でなければ null
const parseConclusion = ({ line }) => {
  const match = line.match(CONCLUSION)
  return match ? { isAgreed: match[1] === undefined || Number(match[1]) === 0 } : null
}

// Codex の結論。
// 途中の出力や引用した文と混同しないよう、ターンの終わりの行より後の、最後の空でない行のみで判断する
const codexConclusion = ({ text }) => {
  const lines = text.split('\n')
  const finished = lines.findLastIndex(line => TURN_FINISHED_LINE.test(line))
  if (finished === -1) return null
  const last = lines.slice(finished + 1).findLast(line => line.trim() !== '' && !HARNESS_TRAILER_LINE.test(line))
  return last === undefined ? null : parseConclusion({ line: last })
}

// 検証として成立した呼び出しの結論。
// 前景で呼び出し、エラーにならず、最後まで結果が返ってきたもののみ
// サブエージェント経由の Codex は、起動しただけで結果を待機しないことがあるため、検証として認めない（Bash で呼び出す）
const verificationConclusion = ({ item, result, transcriptPath }) => {
  if (item.input?.run_in_background || !result || result.is_error) return null
  return codexConclusion({ text: resultText({ result, transcriptPath }) })
}

// 依頼文を、送信する返答（最初の開始の行から、最後の終わりの行まで）と、それ以外の指示に分割する。
// 返答や依頼文の中で印に言及した文と混同しないよう、印は行に単独で配置したもののみを数える
const splitReply = ({ text }) => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => line.trim() === REPLY_START)
  const end = lines.findLastIndex(line => line.trim() === REPLY_END)
  if (start === -1 || end <= start) return { reply: null, instruction: text }
  return {
    reply: lines.slice(start + 1, end).join('\n'),
    instruction: [...lines.slice(0, start), ...lines.slice(end + 1)].join('\n'),
  }
}

// 文面の区間（複数あれば全て）
const textBlocks = ({ text }) => {
  const blocks = []
  let current = null
  for (const line of text.split('\n')) {
    if (line.trim() === TEXT_START) current = []
    else if (line.trim() === TEXT_END && current) {
      blocks.push(current.join('\n'))
      current = null
    } else if (current) current.push(line)
  }
  return blocks
}

module.exports = {
  REPLY_START, REPLY_END, TEXT_START, TEXT_END, MUST_FIX_RULE, SAFE_PATH,
  parseCodexCommand, codexCallOf, parseConclusion, codexConclusion, verificationConclusion, splitReply, textBlocks,
}
