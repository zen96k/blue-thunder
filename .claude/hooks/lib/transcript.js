// 会話の記録（transcript）を読み取る
const fs = require('fs')
const path = require('path')

// 長いセッションでは Node の文字列の上限（約5.4億文字）を超過し、全体を1つの文字列では読み込めなくなるため、末尾から分割して読み込む
const CHUNK_BYTES = 8 * 1024 * 1024
// 全体を読み込むとメモリが不足し、何も出力せずに異常終了して黙って通過するため、探索を中止する量
const MAX_SCAN_BYTES = 256 * 1024 * 1024

// 大きすぎて別のファイルに保存された結果。
// Codex の結論は出力の最後にあり、記録には先頭しか保持されないため、保存先を読み込む
const PERSISTED_OUTPUT = /^<persisted-output>\n[^\n]*Full output saved to: (\S+)/
const PERSISTED_MAX_BYTES = 64 * 1024 * 1024

// 解析できない行と、サブエージェントの記録は null
const parseEntry = (line) => {
  if (line.length === 0) return null
  try {
    const entry = JSON.parse(line.toString('utf8'))
    return entry && !entry.isSidechain ? entry : null
  } catch {
    return null
  }
}

// 記録を末尾から1件ずつ onEntry に渡し、true が返ったら停止する。
// maxBytes まで読み込んでも停止しなければ中止し、中止したかを返す
const scanEntriesBackward = ({ transcriptPath, onEntry, shouldParse = () => true, maxBytes = Infinity }) => {
  const visit = (line) => {
    const entry = shouldParse(line) ? parseEntry(line) : null
    return entry !== null && onEntry(entry) === true
  }
  const fd = fs.openSync(transcriptPath, 'r')
  try {
    const size = fs.fstatSync(fd).size
    let position = size
    let carry = Buffer.alloc(0)
    while (position > 0) {
      if (size - position >= maxBytes) return { isAborted: true }
      const length = Math.min(CHUNK_BYTES, position)
      position -= length
      const chunk = Buffer.alloc(length)
      fs.readSync(fd, chunk, 0, length, position)
      const data = Buffer.concat([chunk, carry])
      let end = data.length
      // 多バイト文字を途中で切断しないよう、改行のバイトで分割してから行ごとに文字列に変換する
      for (let i = data.lastIndexOf(0x0a); i >= 0; i = i === 0 ? -1 : data.lastIndexOf(0x0a, i - 1)) {
        if (visit(data.subarray(i + 1, end))) return { isAborted: false }
        end = i
      }
      carry = data.subarray(0, end)
    }
    // ファイルの先頭の行には、前に改行がない
    visit(carry)
    return { isAborted: false }
  } finally {
    fs.closeSync(fd)
  }
}

const contentItems = (entry) => Array.isArray(entry.message?.content) ? entry.message.content : []

// 人が入力した発言か（ツール結果・システムが挿入したメッセージ・コンパクションの要約・通知は除外する）
// origin がないのは古い版の記録
const isHumanPrompt = (entry) => {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary) return false
  if (entry.origin && entry.origin.kind !== 'human') return false
  if (typeof entry.message?.content === 'string') return true
  const items = contentItems(entry)
  return items.some(item => item.type === 'text') && !items.some(item => item.type === 'tool_result')
}

const joinTexts = (items) => items.map(item => item.text || '').join('\n')

const promptText = (entry) => {
  if (typeof entry?.message?.content === 'string') return entry.message.content
  return entry ? joinTexts(contentItems(entry).filter(item => item.type === 'text')) : ''
}

// ツールの結果の文。
// 別のファイルに保存された結果は、このセッションの tool-results にあるもののみを読み込む（シンボリックリンクは参照先で比較する）
const resultText = ({ result, transcriptPath }) => {
  if (!result) return ''
  let text = ''
  if (typeof result.content === 'string') text = result.content
  else if (Array.isArray(result.content)) text = joinTexts(result.content)
  const persisted = text.match(PERSISTED_OUTPUT)
  if (!persisted) return text
  try {
    const resultsDir = path.join(path.resolve(transcriptPath).replace(/\.jsonl$/, ''), 'tool-results')
    const file = fs.realpathSync(persisted[1])
    if (!file.startsWith(fs.realpathSync(resultsDir) + path.sep)) return text
    if (fs.statSync(file).size > PERSISTED_MAX_BYTES) return text
    return fs.readFileSync(file, 'utf8')
  } catch {
    return text
  }
}

module.exports = { MAX_SCAN_BYTES, scanEntriesBackward, contentItems, isHumanPrompt, promptText, resultText }
