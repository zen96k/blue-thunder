// PreToolUse フックで、コミットと GitHub への書き込みの前に、対象を Codex が検証したかを判定し、未検証なら阻止する
// Stop フックの検証は最後の返答が対象で、その時点ではコミットや PR の作成が完了しているため
// 判定：Codex が「指摘なし」と結論した依頼文に、次のものが記載されていること
//   ・コミット … ステージ済みの全ファイルのハッシュ（【変更ここから】〜【変更ここまで】）と、コミットメッセージ（【文面ここから】〜【文面ここまで】）
//   ・Issue・PR・コメント … タイトルと本文（【文面ここから】〜【文面ここまで】）
//   ・マージ … PR の全ファイルのハッシュ。手元で作成していない PR は「<先頭のコミットのハッシュ> merge」の行
// 例外：直前のユーザー発言に「検証不要」があるとき（require-codex-verify.js と同じ）
const fs = require('fs')
const path = require('path')
const { ROOT, CHANGES_START, CHANGES_END, MERGE_TARGET, git, stagedLines, branchLines } = require('./changed-files')
const { isGitCommit } = require('./git-commit-command')
const { TEXT_START, TEXT_END, normalize, readApprovals } = require('./require-codex-verify')

const TEXT_KEYS = new Set(['title', 'body', 'commit_title', 'commit_message', 'message', 'content'])
const GITHUB_WRITE_TOOL = /^mcp__github__(issue_write|create_pull_request|update_pull_request|add_issue_comment|update_issue_comment|add_reply_to_pull_request_comment|add_comment_to_pending_review|pull_request_review_write|create_or_update_file|push_files)$/
const MERGE_TOOL = 'mcp__github__merge_pull_request'

// メッセージを読み取れる形のみを許容する。
// 別のコマンドを連結すると、判定の後にステージの内容を変更できるため
const COMMIT_PREFIX = '^(?:cd (?<cd>[^\\s;&|]+) && )?git(?: -C (?<dir>[^\\s;&|]+))? commit(?: -q| --amend)*'
const COMMIT_HEREDOC = new RegExp(`${COMMIT_PREFIX} -F - <<'(?<mark>\\w+)'\\n(?<body>[\\s\\S]*)\\n\\k<mark>$`)
const COMMIT_MESSAGE = new RegExp(`${COMMIT_PREFIX}(?<messages>(?: -m (?:'[^']*'|"[^"$\\x60\\\\]*"))+)$`)
const COMMIT_NO_EDIT = new RegExp(`${COMMIT_PREFIX} --no-edit$`)

// コミットメッセージ（読み取れない形なら null）
const commitMessage = (command) => {
  const heredoc = command.match(COMMIT_HEREDOC)
  // 本文の途中に終わりの行があると、その後ろは別のコマンドとして実行される
  if (heredoc) return heredoc.groups.body.split('\n').includes(heredoc.groups.mark) ? null : heredoc.groups.body
  const messages = command.match(COMMIT_MESSAGE)
  if (messages) return [...messages.groups.messages.matchAll(/ -m (?:'([^']*)'|"([^"]*)")/g)].map(match => match[1] ?? match[2]).join('\n')
  return COMMIT_NO_EDIT.test(command) ? '' : null
}

// 別のリポジトリでコミットすると、このリポジトリの変更と照合してしまう
const isInsideRepository = ({ command, cwd }) => {
  const { cd = '.', dir = '.' } = command.match(new RegExp(COMMIT_PREFIX)).groups
  try {
    return git(['rev-parse', '--show-toplevel'], { cwd: path.resolve(cwd, cd, dir) }).trim() === ROOT
  } catch {
    // フォルダがないか、リポジトリではない
    return false
  }
}

const collectTexts = (value, key = '') => {
  if (typeof value === 'string') return TEXT_KEYS.has(key) && value.trim() ? [value] : []
  if (Array.isArray(value)) return value.flatMap(item => collectTexts(item, key))
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([childKey, child]) => collectTexts(child, childKey))
  return []
}

// 署名の行は定型文のため、検証の対象から除外する
const withoutSignature = (text) => text.replace(/^(?:Co-Authored-By:|🤖 Generated with).*$/gm, '')

// 検査の対象（対象外のツールなら null）
const writeTarget = ({ toolName, toolInput, cwd = ROOT }) => {
  if (toolName === 'Bash') {
    const command = (toolInput.command || '').trim()
    if (!isGitCommit(command)) return null
    const message = commitMessage(command)
    if (message === null) return { problem: 'コミットは単独のコマンドとし、次の形か `git commit -m \'メッセージ\'` で実行してください（内容を照合できないため）。\ngit commit -F - <<\'EOF\'\nメッセージ\nEOF' }
    if (!isInsideRepository({ command, cwd })) return { problem: 'このリポジトリの外でのコミットは、検証した内容と照合できません。ユーザーに実行を依頼してください。' }
    return { lines: stagedLines(), texts: [message] }
  }
  if (toolName === MERGE_TOOL) {
    const head = toolInput.expectedHeadSha
    if (!head) return { problem: 'マージには expectedHeadSha を指定してください（検証した内容と照合するため）。' }
    return { lines: mergeLines(head), mergeLine: `${head} ${MERGE_TARGET}`, texts: collectTexts(toolInput) }
  }
  return GITHUB_WRITE_TOOL.test(toolName) ? { lines: [], texts: collectTexts(toolInput) } : null
}

// 差分を取得できないコミットなら null
const mergeLines = (head) => {
  try {
    const lines = branchLines({ head })
    // 差分が空のときは比較先が異なる可能性があるため、コミットのハッシュで照合する
    return lines.length > 0 ? lines : null
  } catch {
    return null
  }
}

// 検証されていないもの
const findUnverified = ({ target, approvals }) => {
  const isMergeApproved = Boolean(target.mergeLine) && approvals.lines.has(target.mergeLine)
  const lines = isMergeApproved ? [] : (target.lines ?? [target.mergeLine]).filter(line => !approvals.lines.has(line))
  const texts = target.texts.map(withoutSignature).filter(text => normalize(text) && !approvals.isTextApproved(text))
  return { lines, texts }
}

const deny = (reason) => {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }))
}

const main = (input) => {
  const target = writeTarget({ toolName: input.tool_name || '', toolInput: input.tool_input || {}, cwd: input.cwd })
  if (!target) return
  if (!target.problem && target.texts.length === 0 && target.lines?.length === 0) return
  if (!input.transcript_path) throw new Error('入力に transcript_path がありません')
  const approvals = readApprovals(input.transcript_path)
  if (approvals.skipRequested) return
  if (target.problem) return deny(target.problem)
  const { lines, texts } = findUnverified({ target, approvals })
  if (lines.length === 0 && texts.length === 0) return
  deny([
    'Codex が「指摘なし」と結論していない内容が含まれています。書き込みの前に Codex で検証してください。',
    lines.length > 0 && `未検証の変更（依頼文の「${CHANGES_START}」と「${CHANGES_END}」の行のあいだに記載し、差分を確認させる。コミットの対象は「node .claude/hooks/changed-files.js --staged」で一覧を作成できる）：\n${lines.join('\n')}`,
    texts.length > 0 && `未検証の文面（依頼文の「${TEXT_START}」と「${TEXT_END}」の行のあいだに、そのまま記載する）：\n${texts.map(text => `・${text.trim().slice(0, 80)}`).join('\n')}`,
  ].filter(Boolean).join('\n'))
}

module.exports = { writeTarget, findUnverified }

if (require.main === module) {
  // 判定できないときに通過させると、未検証のまま公開されるため阻止する
  try {
    main(JSON.parse(fs.readFileSync(0, 'utf8')))
  } catch (error) {
    deny(`書き込み前の検証のフックが判定できませんでした（${error.code || error.message}）。.claude/hooks/require-verified-write.js を確認してください。`)
  }
}
