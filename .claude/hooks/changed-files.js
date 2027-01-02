// 変更したファイルを「<内容のハッシュ> <リポジトリ直下からのパス>」の行で表す
// Codex に検証させた内容と、コミットやターンの終了時点の内容が同一かを、ハッシュで照合するため
// 直接実行すると、Codex の依頼文に記載する一覧を表示する：node .claude/hooks/changed-files.js（--staged を付けると、ステージ済みの内容だけを対象とする）
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '../..')
const CHANGES_START = '【変更ここから】'
const CHANGES_END = '【変更ここまで】'
// 削除したファイルには内容がないため、ハッシュの代わりに記載する
const DELETED = 'deleted'
const CHANGE_LINE = /^([0-9a-f]{40}|deleted) (.+)$/
// 手元で作成していない PR は、ファイルごとではなく先頭のコミットで照合する
const MERGE_TARGET = 'merge'
const NO_BLOB = /^0+$/

const git = (args, options = {}) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'], ...options })

const hashFile = (file) => {
  const fullPath = path.join(ROOT, file)
  // シンボリックリンクは、参照先のファイルではなくリンクの文字列を git が保存する
  if (fs.lstatSync(fullPath).isSymbolicLink()) return git(['hash-object', '--stdin'], { input: fs.readlinkSync(fullPath) }).trim()
  return git(['hash-object', '--', file]).trim()
}

const lineOf = (file) => `${fs.lstatSync(path.join(ROOT, file), { throwIfNoEntry: false }) ? hashFile(file) : DELETED} ${file}`

// メモリは git の管理外のため、git の変更の一覧には含まれない
const memoryFiles = ({ memoryDir }) => {
  if (!memoryDir || !fs.existsSync(memoryDir)) return []
  return fs.readdirSync(memoryDir).filter(name => name.endsWith('.md')).map(name => path.relative(ROOT, path.join(memoryDir, name)))
}

const uncommittedFiles = () => {
  const tracked = git(['diff', 'HEAD', '--name-only', '--no-renames', '-z'])
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'])
  return `${tracked}${untracked}`.split('\0').filter(Boolean)
}

const isModifiedSince = ({ file, since }) => {
  const stat = fs.lstatSync(path.join(ROOT, file), { throwIfNoEntry: false })
  // 削除した時刻は取得できないため、常に対象とする
  return !stat || stat.mtimeMs >= since
}

// 指定した時刻以降に変更した、未コミットのファイルとメモリ
const changedLines = ({ since = 0, memoryDir = null } = {}) =>
  [...new Set([...uncommittedFiles(), ...memoryFiles({ memoryDir })])].filter(file => isModifiedSince({ file, since })).map(lineOf)

// `git diff --raw -z` の出力は「:<旧モード> <新モード> <旧ハッシュ> <新ハッシュ> <種別>」とパスが交互に並ぶ
const rawDiffLines = (args) => {
  const parts = git(['diff', '--raw', '--no-renames', '--abbrev=40', '-z', ...args]).split('\0').filter(Boolean)
  return parts.flatMap((part, index) => {
    if (index % 2 === 1) return []
    const hash = part.split(' ')[3]
    return [`${NO_BLOB.test(hash) ? DELETED : hash} ${parts[index + 1]}`]
  })
}

const stagedLines = () => rawDiffLines(['--cached'])

const branchLines = ({ head }) => rawDiffLines([`origin/main...${head}`])

// 印だけの行のあいだにある、変更の一覧
const listedLines = (text) => {
  const lines = text.split('\n').map(line => line.trim())
  const start = lines.indexOf(CHANGES_START)
  const end = lines.indexOf(CHANGES_END, start + 1)
  if (start === -1 || end === -1) return []
  return lines.slice(start + 1, end).filter(line => CHANGE_LINE.test(line))
}

// 一覧のうち、現在の内容と一致しない行。
// Codex は現在の内容を読むため、一致しない行を検証済みとみなすと、別の内容を検証したことになる
// ファイルの一部だけをステージした場合は、作業ツリーと異なるため、ステージ済みの内容との一致も認める
const staleLines = (lines) => {
  const staged = lines.length > 0 ? new Set(stagedLines()) : null
  return lines.filter((line) => {
    const file = line.match(CHANGE_LINE)[2]
    return file !== MERGE_TARGET && lineOf(file) !== line && !staged.has(line)
  })
}

module.exports = { ROOT, CHANGES_START, CHANGES_END, MERGE_TARGET, git, changedLines, stagedLines, branchLines, listedLines, staleLines }

if (require.main === module) {
  process.stdout.write(`${CHANGES_START}\n${(process.argv.includes('--staged') ? stagedLines() : changedLines()).join('\n')}\n${CHANGES_END}\n`)
}
