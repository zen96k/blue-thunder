// Stop フックで、調査した内容を Codex で検証せずに返答を終えようとしたら阻止する
// 判定：最後のユーザー発言より後に調査に使用するツールの呼び出しがあり、最後の調査の結果が届いた後に Codex の検証を完了していないとき、最後の検証で Codex がまだ指摘している（Claude と Codex の意見が一致していない）とき、または送信しようとした返答が、最後の検証で依頼文に記載した返答と異なるとき（検証の後に追加した文は検証されていないため）
// 何も調査せず検証もしていないときは、返答に SKIP_NOTE（未検証の印）があること
// 命燃モード（Codex の Astra を使用した検証）では、並行して起動した Claude の検証役も、同じ返答を「指摘なし」と判定していること
// 未コミットのファイルやメモリをこのターンで変更していれば、その内容も Codex が「指摘なし」と判定していること（コミットの前の判定は require-verified-write.js）
// 例外：直前のユーザー発言（システムが挿入した部分を除く）に「検証不要」があるとき（ユーザーに通知する）
const fs = require('fs')
const path = require('path')
const { isSkipRequested, readApprovals } = require('./lib/approvals')
const { CHANGES_START, CHANGES_END, changedLines } = require('./lib/change-list')
const { REPLY_START, REPLY_END, MUST_FIX_RULE, SAFE_PATH, codexCallOf, parseConclusion, splitReply, verificationConclusion } = require('./lib/codex-call')
const { MAX_SCAN_BYTES, contentItems, isHumanPrompt, promptText, resultText, scanEntriesBackward } = require('./lib/transcript')

// 何も調査しないツール。
// 調査するツールは増加していき列挙すると漏れるため、これ以外は全て調査に数える
// ファイルの編集も、変更した成果物を検証するため調査と同様に数える
// Workflow は起動時にタスク ID のみを返し、結果は完了通知として届く（通知は調査として扱う）ため、起動のみでは調査として扱わない
const NON_RESEARCH_TOOL = /^(TodoWrite|AskUserQuestion|EnterPlanMode|ScheduleWakeup|PushNotification|Cron(Create|Delete)|Workflow)$/

// ブランチ名に使用できる文字。
// シェルの構文を挿入できず、オプションと混同しないよう - で始まらないもののみ
const SAFE_BRANCH = '[^\\s;&|\\x60$<>()\'"\\\\-][^\\s;&|\\x60$<>()\'"\\\\]*'
// 二重引用符で囲んだブランチ名も、囲まない場合と同じ文字に限って許容する
const BRANCH_ARGUMENT = `(?:${SAFE_BRANCH}|"${SAFE_BRANCH}")`

// 阻止するときに検証した文を添付する区間の外枠の印。
// 返答の区間の印（REPLY_START・REPLY_END）と同一にすると、このメッセージを依頼文に貼り付けたときに外枠を返答の区間と混同するため、別の語にする
const VERIFIED_REPLY_START = '〔検証した返答ここから〕'
const VERIFIED_REPLY_END = '〔検証した返答ここまで〕'
// 提案（言い回し・補足）を反映した程度の差異は、再検証せずに許容する。
// 返答のうち検証した文にない文字（空白を除く）の上限
const UNVERIFIED_CHARS_MIN = 30
const UNVERIFIED_CHARS_RATIO = 0.1
// 差異を数える計算の上限（空白を除いた2つの文の文字数の積）。
// 超過したら、同じ行を出現した回数ずつ除外した残りの行同士で数える（それでも超過したら残りの行の文字を全て数える）
const DIFF_MAX_CELLS = 30_000_000

// サブエージェントを起動した結果に含まれる ID の行
const AGENT_ID_LINE = /^agentId: (\w+)/m
// Claude の検証役の完了を待機するために、ターンを終了するときの返答。
// 完了通知はターンの終了後にも届くため、この文だけの返答は検証せずに許容する
const WAITING_REPLY = 'Claude の検証の完了を待機しています。'

// 何も調査せず検証もしていない返答に記載する印。
// 行頭に配置し、理由を続けたもののみを数える
const SKIP_NOTE = 'Codex相互検証未実施'
const SKIP_NOTE_LINE = new RegExp(`^${SKIP_NOTE}: ?\\S`, 'm')

// 何も調査しない git の操作（status・diff・log は変更状況を調査するため数える）。
// 不明なものは調査に数えるため、許可する形を固定で列挙する
// 別のコマンドや、ファイルを読み込む・外部コマンドを起動するオプションを挿入できないようにする
const GIT_PREFIX = `^git( -C ${SAFE_PATH})? `
const GIT_OPERATION_ONE_LINE = new RegExp(`${GIT_PREFIX}(${[
  `add( --)?( ${SAFE_PATH})+`,
  `push( -u)? origin ${BRANCH_ARGUMENT}`,
  `branch -[dD]( ${BRANCH_ARGUMENT})+`,
  `branch -m ${BRANCH_ARGUMENT}( ${BRANCH_ARGUMENT})?`,
  `(checkout|switch)( -q)? ${BRANCH_ARGUMENT}`,
  `(checkout -b|switch -c) ${BRANCH_ARGUMENT}( ${BRANCH_ARGUMENT})?`,
  `fetch( -q)?( --prune)?( origin( ${BRANCH_ARGUMENT})*)?`,
  `pull( --ff-only)?( origin ${BRANCH_ARGUMENT})?`,
  `stash( push)?( -u)?( -m '[^'\\n]*')?( --( ${SAFE_PATH})+)?`,
  'stash (pop|apply|drop)( stash@\\{\\d+\\})?',
].join('|')})\\s*$`)
// コミットメッセージは、ヒアドキュメントで標準入力から渡す形か、-m で引用符で囲んで渡す形のみを許容する
// （二重引用符の中は、シェルが展開する $・`・\ と、引用を閉じる " がないもののみ）
const GIT_COMMIT_FIRST_LINE = new RegExp(`${GIT_PREFIX}commit( -q)? -F - <<'(\\w+)'\\s*$`)
const GIT_COMMIT_MESSAGE = new RegExp(`${GIT_PREFIX}commit( -q)?( -m ('[^']*'|"[^"$\\x60\\\\]*"))+\\s*$`)
// 返答の下書きの文体の事前検査（check-reply-style.js）。
// ヒアドキュメントで単独で実行する形のみを許容する
const STYLE_CHECK_FIRST_LINE = new RegExp(`^(?:cd ${SAFE_PATH} && )?node (?:${SAFE_PATH}/)?\\.claude/hooks/check-reply-style\\.js <<'(\\w+)'\\s*$`)

// transcript は非同期に書き込まれ、最新の記録がまだ存在しないことがあるため、送信しようとした返答が記録に出現するまで待機する
// （返答が最後に書き込まれるため、出現していればそれより前の呼び出しと結果も書き込まれている）
const TRANSCRIPT_POLL_MS = 250
const TRANSCRIPT_WAIT_MAX_MS = 5000

// 判定に使用するのは最後の人の発言とそれより後のみのため、最後の発言まで読み込む
const HUMAN_PROMPTS_TO_READ = 1

// 読み取れない入力を {} にすると transcript_path がないまま黙って通過するため、例外にして末尾の処理で阻止する
function readStdin() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (!input || typeof input !== 'object') throw new Error('Stop フックの入力がオブジェクトではありません')
  return input
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// 末尾から、人の発言を HUMAN_PROMPTS_TO_READ 個読み込み、かつ最後の発言より後に届いた結果の呼び出しを全て読み込んだところで停止する。
// 記録は古い順に並べ替え、呼び出しが見つからなかった結果の id と共に返す
// （発言より前に呼び出して後に結果が届いた呼び出しは、何ターン前でも調査に数えるため）
const readTranscript = ({ transcriptPath }) => {
  const entries = []
  let prompts = 0
  // 最後の発言より後に届いた結果のうち、呼び出しをまだ読み込んでいないもの
  const pendingResultIds = new Set()
  const { isAborted } = scanEntriesBackward({
    transcriptPath,
    maxBytes: MAX_SCAN_BYTES,
    onEntry: (entry) => {
      entries.push(entry)
      for (const item of contentItems(entry)) {
        if (item.type === 'tool_result' && prompts === 0) pendingResultIds.add(item.tool_use_id)
        if (item.type === 'tool_use') pendingResultIds.delete(item.id)
      }
      if (isHumanPrompt(entry)) prompts++
      return prompts >= HUMAN_PROMPTS_TO_READ && pendingResultIds.size === 0
    },
  })
  // 最後の発言が見つからなければ判定できないため例外とし、呼び出しが見つからない結果は調査に数える
  if (isAborted && prompts < HUMAN_PROMPTS_TO_READ) throw new Error('transcript の末尾から最後の発言を見つけられませんでした')
  return { entries: entries.reverse(), orphanResultIds: pendingResultIds }
}

// 送信しようとした返答が記録に出現するまで再読み込みする。
// 返答が不明なら、ファイルのサイズが変化しなくなるまで待機する。
// 待機が上限に達しても判定は行う（返答は入力の last_assistant_message で比較するため、不足するのは最後の返答の記録のみのことが多い）
function readSettledTranscript(transcriptPath, expectedReply) {
  const deadline = Date.now() + TRANSCRIPT_WAIT_MAX_MS
  let previousSize = -1
  for (;;) {
    const size = fs.statSync(transcriptPath).size
    const transcript = readTranscript({ transcriptPath })
    const settled = expectedReply
      ? normalize(lastAssistantText(transcript.entries)) === normalize(expectedReply)
      : size === previousSize
    if (settled || Date.now() >= deadline) return transcript
    previousSize = size
    sleep(TRANSCRIPT_POLL_MS)
  }
}

// バックグラウンドの作業の完了通知やサブエージェントの報告が届いた記録か。
// 調査の結果として、届いた位置を数える
function isNotification(entry) {
  return entry.type === 'user' && Boolean(entry.origin) && entry.origin.kind !== 'human'
}

// 最後の assistant の文（ツールの呼び出しを除く）
function lastAssistantText(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (isHumanPrompt(entry)) return ''
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue
    const texts = entry.message.content.filter(item => item.type === 'text').map(item => item.text || '')
    if (texts.length) return texts.join('\n')
  }
  return ''
}

// Claude の検証役の起動か。
// 調査役のサブエージェントと区別するため、返答を印で挟み、指摘を分類させる依頼文のみを検証役とみなす
function isClaudeVerifier(item) {
  if (item.name !== 'Agent') return false
  const { reply, instruction } = splitReply({ text: item.input?.prompt || '' })
  return reply !== null && instruction.includes(MUST_FIX_RULE)
}

// サブエージェントから届いた記録（報告・完了通知）の送信元の ID と本文。
// ターンの途中では attachment、ターンの終了後は user の記録として届く
function agentMessage(entry) {
  const origin = entry.attachment?.origin ?? entry.origin
  if (origin?.kind === 'peer') return { agentId: origin.from, report: origin.handbackReportText ?? null }
  if (origin?.kind !== 'task-notification') return null
  const text = typeof entry.attachment?.prompt === 'string' ? entry.attachment.prompt : promptText(entry)
  const agentId = text.match(/<task-id>([^<]+)<\/task-id>/)?.[1]
  return agentId ? { agentId, finished: true, report: text.match(/<result>([\s\S]*)<\/result>/)?.[1] ?? null } : null
}

// Claude の検証役の結論。
// 報告の最後の空でない行が結論の形のときのみ、成立とみなす
function claudeConclusion(report) {
  const lines = report.split('\n').filter(line => line.trim() !== '')
  return lines.length ? parseConclusion({ line: lines[lines.length - 1].trim() }) : null
}

// 検証役の状態（pending：未完了、failed：結論がないまま終了、agreed：指摘なし、disagreed：指摘あり）
function claudeVerifierStatus(agentId, entries) {
  if (!agentId) return 'failed'
  // 同じサブエージェントから複数回届くことがあるため、最後の結論を採用する
  const messages = entries.map(agentMessage).filter(message => message?.agentId === agentId)
  const conclusion = messages.map(({ report }) => report === null ? null : claudeConclusion(report)).findLast(Boolean)
  if (conclusion) return conclusion.isAgreed ? 'agreed' : 'disagreed'
  return messages.some(({ finished }) => finished) ? 'failed' : 'pending'
}

function normalize(text) {
  return (text || '').replace(/\s+/g, '')
}

// 共通部分列の長さ。
// 計算が重すぎるときは null
function commonLength(a, b) {
  if (a.length * b.length > DIFF_MAX_CELLS) return null
  let previous = new Uint32Array(b.length + 1)
  let current = new Uint32Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1])
    }
    ;[previous, current] = [current, previous]
  }
  return previous[b.length]
}

// 返答にあって検証した文にない文字の数。
// 長すぎて文字ごとに比較できないときは、同じ行を除外し、残りの行同士で比較する
function countUnverified(verified, reply) {
  const a = normalize(verified)
  const b = normalize(reply)
  const common = commonLength(a, b)
  if (common !== null) return b.length - common
  const verifiedLines = verified.split('\n').map(normalize).filter(Boolean)
  const replyLines = reply.split('\n').map(normalize).filter(Boolean)
  // 同じ行は出現した回数ずつ対応付ける（検証した行を何度も繰り返して追加したものを、検証したとみなさないため）
  const restOf = (lines, others) => {
    const counts = new Map()
    others.forEach(line => counts.set(line, (counts.get(line) ?? 0) + 1))
    return lines.filter(line => {
      const count = counts.get(line) ?? 0
      if (count > 0) counts.set(line, count - 1)
      return count === 0
    }).join('')
  }
  const restA = restOf(verifiedLines, replyLines)
  const restB = restOf(replyLines, verifiedLines)
  return restB.length - (commonLength(restA, restB) ?? 0)
}

// 返答が検証した文から逸脱していないか。
// 削除した文は検証しなくてよいため、返答にあって検証した文にない文字のみを数える
function compareReply(verified, reply) {
  const a = normalize(verified)
  const b = normalize(reply)
  if (a.includes(b)) return { ok: true }
  const unverified = countUnverified(verified, reply)
  const allowed = Math.max(UNVERIFIED_CHARS_MIN, Math.floor(b.length * UNVERIFIED_CHARS_RATIO))
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  return { ok: unverified <= allowed, unverified, allowed, firstDiff: b.slice(prefix, prefix + 40) }
}

function isGitOperation(item) {
  if (item.name !== 'Bash') return false
  const command = (item.input?.command || '').trim()
  if (GIT_COMMIT_MESSAGE.test(command)) return true
  const [first, ...rest] = command.split('\n')
  if (GIT_OPERATION_ONE_LINE.test(first)) return rest.length === 0
  const match = first.match(GIT_COMMIT_FIRST_LINE)
  if (!match) return false
  // ヒアドキュメントの終わりの行より後に、別のコマンドがないこと
  const end = rest.indexOf(match[match.length - 1])
  return end !== -1 && rest.slice(end + 1).every(line => line.trim() === '')
}

// 返答の下書きの文体の事前検査（check-reply-style.js をヒアドキュメントで単独で実行する形のみ）。
// 調査に数えると、Codex に提出しない返答でも事前検査の後に Codex の検証が必要になるため
function isStyleCheck(item) {
  if (item.name !== 'Bash') return false
  const [first, ...rest] = (item.input?.command || '').trim().split('\n')
  const match = first.match(STYLE_CHECK_FIRST_LINE)
  if (!match) return false
  const end = rest.indexOf(match[1])
  return end !== -1 && rest.slice(end + 1).every(line => line.trim() === '')
}

// Codex の呼び出しは、検証として成立しなかったもの（エラー・タイムアウト・バックグラウンド・結論の行がない）も調査に数えない。
// 成立しなかったときは「検証していない」ではなく「最後まで返ってこなかった」と通知するため。
// そうした呼び出しの出力を返答に使用しても、返答は検証した文と比較するため、検証されていない文は通過しない
function isResearch(item) {
  return !(NON_RESEARCH_TOOL.test(item.name) || codexCallOf({ item }) || isGitOperation(item) || isStyleCheck(item))
}

// このターンで変更し、まだ検証していないファイル
const unverifiedChanges = ({ transcriptPath, since }) => {
  const lines = changedLines({ since, memoryDir: path.join(path.dirname(path.resolve(transcriptPath)), 'memory') })
  if (lines.length === 0) return []
  const approvals = readApprovals({ transcriptPath })
  return lines.filter(line => !approvals.lines.has(line))
}

function block(input, reason) {
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason,
    ...input.stop_hook_active && { systemMessage: 'Codex の検証の条件を満たさないまま、もう一度終えようとしました。' },
  }))
}

const HOW_TO_CALL = `Codex（codex-companion.mjs task を Bash の前景で）の依頼文には、送る返答をそのまま「${REPLY_START}」と「${REPLY_END}」のあいだに入れ、指摘を「${MUST_FIX_RULE}」（事実の誤り・矛盾・危険・抜け）と「提案」（言い回し・補足）に分けさせ、結論は最後の行に「指摘なし」か「指摘件数: N」（${MUST_FIX_RULE}だけの件数）だけを書かせてください。2回目からは、前回の${MUST_FIX_RULE}の指摘・直し方（却下なら理由）・変えた箇所を渡し、「指摘が解消したか」と「変えた箇所に新しい誤りがないか」だけを見させてください。`

// 記録の中の位置を保持した、ツールの呼び出しと結果（調査の結果が届いた後に検証を開始したかを比較するため）。
// 発言の前に呼び出し、発言の後に結果が届くこともあるため、対応は記録全体から作成する
const collectToolUses = ({ entries }) => {
  const itemsOf = ({ type, itemType }) => entries.flatMap((entry, position) => entry.type === type
    ? contentItems(entry).filter(item => item.type === itemType).map(item => ({ item, position, messageId: entry.message.id }))
    : [])
  const results = itemsOf({ type: 'user', itemType: 'tool_result' })
  const resultsById = new Map(results.map(result => [result.item.tool_use_id, result]))
  const toolUses = itemsOf({ type: 'assistant', itemType: 'tool_use' }).map(toolUse => ({
    ...toolUse,
    result: resultsById.get(toolUse.item.id)?.item,
    // 結果が届いていなければ、呼び出した位置とする
    arrived: resultsById.get(toolUse.item.id)?.position ?? toolUse.position,
  }))
  return { results, toolUses }
}

// 直前の発言より後の Codex の検証を、開始した順に返す。
// 1つのメッセージで並行して呼び出した検証は、別々の記録に分割されることがあるため message.id で集約し、全てが検証として成立し指摘なしのときのみ一致とみなす
const collectVerifications = ({ toolUses, start, transcriptPath }) => {
  const calls = toolUses.filter(({ position }) => position > start).flatMap(({ item, position, messageId, result, arrived }) => {
    const codex = codexCallOf({ item })
    return codex ? [{ ...codex, position, arrived, key: messageId ?? `position:${position}`, conclusion: verificationConclusion({ item, result, transcriptPath }) }] : []
  })
  const groups = [...Map.groupBy(calls, ({ key }) => key).values()].flatMap((groupCalls) => {
    const completed = groupCalls.filter(({ conclusion }) => conclusion)
    if (completed.length === 0) return []
    const prompts = completed.map(({ prompt }) => splitReply({ text: prompt }))
    return [{
      position: Math.min(...completed.map(({ position }) => position)),
      arrived: Math.max(...completed.map(({ arrived }) => arrived)),
      isAgreed: groupCalls.every(({ conclusion }) => conclusion?.isAgreed),
      isBurnMode: completed.some(({ isBurnMode }) => isBurnMode),
      hasMustFixRule: prompts.every(({ instruction }) => instruction.includes(MUST_FIX_RULE)),
      verifiedReply: prompts.findLast(({ reply }) => reply !== null)?.reply ?? null,
    }]
  })
  return {
    groups: groups.sort((a, b) => a.position - b.position),
    isBurnMode: calls.some(({ isBurnMode }) => isBurnMode),
    // 最後まで返ってこなかった呼び出しの位置
    lastIncompleteCodex: Math.max(-1, ...calls.filter(({ conclusion }) => !conclusion).map(({ position }) => position)),
  }
}

// 検証の回数は、前の回の結果が届いた後に開始したもののみを数える
// （結果を受け取らずに続けて呼び出したものを、別の回に数えないため）
const countRounds = ({ groups }) => {
  let rounds = 0
  let previousArrived = -1
  groups.forEach((group) => {
    if (group.position <= previousArrived) return
    rounds++
    previousArrived = group.arrived
  })
  return rounds
}

// 記録から、調査と検証の状況を集計する。
// 調査は結果が届いた位置、検証は開始した位置で比較し、どちらも直前の発言より後のもののみを数える
const summarize = ({ entries, orphanResultIds, start, transcriptPath }) => {
  const { results, toolUses } = collectToolUses({ entries })
  const { groups, isBurnMode, lastIncompleteCodex } = collectVerifications({ toolUses, start, transcriptPath })
  const lastGroup = groups.at(-1) ?? null

  // 通常モードの判定を変更しないよう、Claude の検証役は命燃モードのときのみ区別する
  const claudeVerifiers = toolUses.filter(({ item, position }) => isBurnMode && position > start && isClaudeVerifier(item)).map(({ item, position, result }) => ({
    id: item.id,
    position,
    agentId: resultText({ result, transcriptPath }).match(AGENT_ID_LINE)?.[1] ?? null,
    verifiedReply: splitReply({ text: item.input.prompt }).reply,
  }))
  const claudeVerifierIds = new Set(claudeVerifiers.flatMap(({ id, agentId }) => [id, agentId]))

  const researchPositions = [
    ...toolUses.filter(({ item }) => isResearch(item) && !claudeVerifierIds.has(item.id)).map(({ arrived }) => arrived),
    ...entries.flatMap((entry, position) => isNotification(entry) && !claudeVerifierIds.has(agentMessage(entry)?.agentId) ? [position] : []),
    // 呼び出しを読み取れなかった結果は、何を呼び出したか不明なため調査に数える
    ...results.filter(({ item }) => orphanResultIds.has(item.tool_use_id)).map(({ position }) => position),
  ]
  const lastResearch = researchPositions.filter(position => position > start).reduce((last, position) => Math.max(last, position), -1)

  // 最後の Codex と同じ返答を渡した検証役のうち、最後のもの。
  // 前の回の結論を再利用しないよう、最後の調査と前の回の Codex の結果より後に起動したもののみを対象とする
  const previousRoundArrived = groups.at(-2)?.arrived ?? -1
  const claudeVerifier = lastGroup && claudeVerifiers.findLast(({ position, verifiedReply }) => position > Math.max(lastResearch, previousRoundArrived) && normalize(verifiedReply) === normalize(lastGroup.verifiedReply))
  return {
    lastResearch,
    lastIncompleteCodex,
    lastGroup,
    rounds: countRounds({ groups }),
    claudeStatus: claudeVerifier ? claudeVerifierStatus(claudeVerifier.agentId, entries) : 'missing',
  }
}

// 返答を阻止する理由（阻止しなければ null）
const findBlockReason = ({ summary, reply, transcriptPath, since }) => {
  const { lastResearch, lastIncompleteCodex, lastGroup, rounds, claudeStatus } = summary
  if (lastGroup?.isBurnMode && reply.trim() === WAITING_REPLY) {
    if (claudeStatus === 'pending' && lastGroup.position > lastResearch) return null
    // 待機しても完了通知が届かず、再開されないため
    return '待機できる状態ではありません（Claude の検証役が未完了でないか、Codex の検証の後に調査しています）。検証の結果を確認して続けてください。'
  }

  const incompleteGuide = `最後の Codex の呼び出しが、検証として最後まで返ってきませんでした（エラー・タイムアウト・バックグラウンドで実行・結論の行がない、のどれか）。出力を見て原因を直し、もう一度呼んでください。${HOW_TO_CALL}`
  // 回数の上限は設けない。
  // 要修正の指摘が残ったまま打ち切ると、検証していない判断が返答に残るため
  const unresolvedGuide = 'Codex が「指摘なし」と言うまで繰り返してください（回数の上限はありません）。検証を省けるのは、ユーザーが「検証不要」と言ったときだけです。'

  // 何も調査せず、検証もしていない
  if (lastResearch === -1 && !lastGroup) {
    if (lastIncompleteCodex !== -1) return incompleteGuide
    if (SKIP_NOTE_LINE.test(reply)) return null
    return `このターンでは何も調べておらず、Codex の検証もしていません。前のターンまでに調べた事実や判断が返答に入っていれば Codex で検証してください（${HOW_TO_CALL}）。入っていなければ、返答の最後に「${SKIP_NOTE}: <理由>」を1行入れてください。`
  }

  const verifiedAfterResearch = Boolean(lastGroup) && lastGroup.position > lastResearch
  if (!verifiedAfterResearch) {
    if (lastIncompleteCodex > lastResearch) return incompleteGuide
    return `このターンでコード・DB などを調べたり、ファイルを変えたりしたのに、そのあとで Codex の検証をしていません。返答に入れた事実や判断を Codex で検証し、指摘を自分で確認して反映してください。${HOW_TO_CALL}${unresolvedGuide}`
  }

  if (!lastGroup.hasMustFixRule) {
    return `最後の Codex の検証の依頼文に、指摘を「${MUST_FIX_RULE}」と「提案」に分けて${MUST_FIX_RULE}だけを数える指示がありません。言い回しの提案まで数えると検証が終わらなくなるため、指示を入れて検証し直してください。${HOW_TO_CALL}`
  }

  if (lastGroup.verifiedReply === null) {
    return `最後の Codex の検証の依頼文に、送る返答が入っていません。検証のあとに足した文が検証されないまま送られないよう、返答と比べています。${HOW_TO_CALL}`
  }

  if (lastGroup.isAgreed && lastGroup.isBurnMode) {
    const guide = {
      missing: `命燃モードですが、最後の Codex の検証と同じ返答を、Claude の検証役（Agent）に検証させていません。同じ返答を「${REPLY_START}」と「${REPLY_END}」のあいだに入れ、指摘を「${MUST_FIX_RULE}」と「提案」に分けさせて起動してください。`,
      pending: `Claude の検証役がまだ完了していません。返答は「${WAITING_REPLY}」の1行だけにしてターンを終え、完了の通知を待ってください。`,
      failed: 'Claude の検証役が、結論の行（「指摘なし」か「指摘件数: N」）を返さずに終わりました。同じ返答でもう一度起動してください。',
      disagreed: 'Claude の検証役の指摘が残っています。指摘を自分で確認し、妥当なものは反映し、却下するものは理由を添えて、もう一度 Claude と Codex の両方で検証してください。',
    }[claudeStatus]
    if (guide) return guide
  }

  if (lastGroup.isAgreed) {
    const check = compareReply(lastGroup.verifiedReply, reply)
    if (check.ok) {
      const unverified = unverifiedChanges({ transcriptPath, since })
      if (unverified.length === 0) return null
      return `このターンで変更したファイルに、Codex が「指摘なし」と判定していない内容があります。次の行を依頼文の「${CHANGES_START}」と「${CHANGES_END}」のあいだに記載し、差分も確認させてください（返答も同じ依頼文に含めてください）。\n${unverified.join('\n')}`
    }
    // 検証した文の全文を添付する。
    // 添付しないと、会話の要約の後などに検証した文を取得するため記録を再読することになり、その読み取りが調査に数えられて再検証になるため
    return `送ろうとした返答が、最後に Codex で検証した返答と違います（検証した文にない文字が ${check.unverified} 字、最初に違う箇所：「${check.firstDiff}」）。検証のあとに足した文は検証されていません。足した文も入れて検証し直すか、検証した文に戻してください。提案を反映した程度の違い（${check.allowed} 字まで）は認めます。${HOW_TO_CALL}\n\n検証した文に戻すときは、次の「${VERIFIED_REPLY_START}」と「${VERIFIED_REPLY_END}」のあいだを、言い回しや箇条書きを変えずにそのまま送ってください（記録を読み直す必要はありません）。\n${VERIFIED_REPLY_START}\n${lastGroup.verifiedReply}\n${VERIFIED_REPLY_END}`
  }

  return `最後の Codex の検証にまだ指摘があります（このターンの検証は ${rounds} 回）。指摘を自分で確認し、妥当なものは反映し、却下するものは理由を添えて、もう一度 Codex で検証してください。${HOW_TO_CALL}${unresolvedGuide}`
}

function main(input) {
  const transcriptPath = input.transcript_path
  if (!transcriptPath) throw new Error('Stop フックの入力に transcript_path がありません')

  const { entries, orphanResultIds } = readSettledTranscript(transcriptPath, input.last_assistant_message)
  const start = entries.findLastIndex(isHumanPrompt)
  if (isSkipRequested({ userText: promptText(entries[start]) })) {
    process.stdout.write(JSON.stringify({ systemMessage: 'Codex の検証を省きました（ユーザーの「検証不要」）。' }))
    return
  }

  const reason = findBlockReason({
    summary: summarize({ entries, orphanResultIds, start, transcriptPath }),
    reply: typeof input.last_assistant_message === 'string' ? input.last_assistant_message : lastAssistantText(entries),
    transcriptPath,
    since: Date.parse(entries[start]?.timestamp) || 0,
  })
  if (reason) block(input, reason)
}

// 判定できなかったときに黙って通過させると、検証の強制が気付かれないまま解除されるため阻止する。
// ただし続けて阻止すると、フック自体の不具合で返答を終了できなくなるため、2回目は通知のみにする
let input = {}
try {
  input = readStdin()
  main(input)
} catch (error) {
  const message = `Codex の検証のフックが判定できませんでした（${error.code || error.message}）。`
  process.stdout.write(JSON.stringify(input.stop_hook_active
    ? { systemMessage: `${message}検証の強制が働いていません。` }
    : { decision: 'block', reason: `${message}返答に入れた事実や判断を Codex で検証してから終えてください。` }))
}
