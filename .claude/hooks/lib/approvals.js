// このセッションで Codex が「指摘なし」と判定した変更と文面を読み取る
const { listedLines } = require('./change-list')
const { MUST_FIX_RULE, codexCallOf, splitReply, textBlocks, verificationConclusion } = require('./codex-call')
const { MAX_SCAN_BYTES, contentItems, isHumanPrompt, promptText, scanEntriesBackward } = require('./transcript')

// 人の発言のうち、システムや IDE が挿入した部分（開いているファイル・選択範囲・貼り付け・リマインダーなど）
// ここに「検証不要」があっても、ユーザーが言ったことにはならない
const INJECTED_BLOCK = /<(system-reminder|ide_selection|ide_opened_file|ide_diagnostics|browser_instruction|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g
// 引用した「検証不要」（言葉としての言及）や、> で始まる引用の行も除外する
const QUOTED_SKIP_WORD = /[「『"“`']検証不要[」』"”`']/g
const QUOTE_LINE = /^>.*$/gm

// ユーザーが自分で「検証不要」と言ったか
const isSkipRequested = ({ userText }) =>
  userText.replace(INJECTED_BLOCK, '').replace(QUOTED_SKIP_WORD, '').replace(QUOTE_LINE, '').includes('検証不要')

// 行の途中までの一致（「承認しない」と「承認」など）を同じ文面とみなさないよう、行の区切りを維持する
const normalizeLines = (text) => `\n${text.split('\n').map(line => line.trim()).filter(Boolean).join('\n')}\n`

// 前のターンで検証した下書きを、承認の後に投稿することがあるため、ターンで限定しない
// 同じものを複数回検証していれば、最後の結論を採用する
const readApprovals = ({ transcriptPath }) => {
  const isLineApproved = new Map()
  const texts = []
  const resultsById = new Map()
  let skipRequested = null

  const addVerification = ({ item }) => {
    const codex = codexCallOf({ item })
    if (!codex || !splitReply({ text: codex.prompt }).instruction.includes(MUST_FIX_RULE)) return
    const conclusion = verificationConclusion({ item, result: resultsById.get(item.id), transcriptPath })
    if (!conclusion) return
    listedLines(codex.prompt).filter(line => !isLineApproved.has(line)).forEach(line => isLineApproved.set(line, conclusion.isAgreed))
    textBlocks({ text: codex.prompt }).forEach(block => texts.push({ text: normalizeLines(block), isAgreed: conclusion.isAgreed }))
  }

  scanEntriesBackward({
    transcriptPath,
    maxBytes: MAX_SCAN_BYTES,
    // 記録は数百 MB になるため、関係する行だけを解析する
    shouldParse: line => skipRequested === null || ['codex-companion.mjs', '[codex]', '<persisted-output>'].some(word => line.includes(word)),
    onEntry: (entry) => {
      if (skipRequested === null && isHumanPrompt(entry)) skipRequested = isSkipRequested({ userText: promptText(entry) })
      for (const item of contentItems(entry)) {
        if (item.type === 'tool_result') resultsById.set(item.tool_use_id, item)
        if (item.type === 'tool_use') addVerification({ item })
      }
    },
  })
  return {
    skipRequested: skipRequested === true,
    lines: new Set([...isLineApproved].filter(([, isAgreed]) => isAgreed).map(([line]) => line)),
    isTextApproved: text => texts.find(approved => approved.text.includes(normalizeLines(text)))?.isAgreed === true,
  }
}

module.exports = { isSkipRequested, readApprovals }
