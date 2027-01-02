// 文体を検査するため、ファイルの内容から文章（コードのコメント、ドキュメントの本文）を抽出する
const path = require('path')

// 全文を文章として扱う拡張子
const DOCUMENT_EXTENSIONS = new Set(['md', 'txt'])

const SLASH = { line: /(?:^|\s)\/\/(.*)$/, blocks: [['/*', '*/']] }
const CSS = { line: null, blocks: [['/*', '*/']] }
const HASH = { line: /(?:^|\s)#(.*)$/, blocks: [] }
const SQL = { line: /(?:^|\s)--(.*)$/, blocks: [['/*', '*/']] }
const HTML = { line: null, blocks: [['<!--', '-->']] }
const VUE = { line: SLASH.line, blocks: [...SLASH.blocks, ...HTML.blocks] }

// 拡張子がないファイルは、先頭の . を除いたファイル名で判定する（.gitignore・.zshrc など）
const COMMENT_SYNTAXES = {
  ts: SLASH, mts: SLASH, cts: SLASH, js: SLASH, mjs: SLASH, cjs: SLASH,
  json: SLASH, jsonc: SLASH, css: CSS, scss: SLASH,
  vue: VUE, html: HTML, svg: HTML, sql: SQL,
  yml: HASH, yaml: HASH, toml: HASH, sh: HASH, bash: HASH, zsh: HASH, zshrc: HASH,
  gitignore: HASH, example: HASH, Dockerfile: HASH,
}

// 文字列の中の記号（URL の // や、パスの /* など）を除外するため、行頭か空白の直後の記号のみをコメントの開始とする
const findBlockStart = (line, blocks) => {
  for (const [open, close] of blocks) {
    const index = line.indexOf(open)
    if (index !== -1 && (index === 0 || /\s/.test(line[index - 1]))) return { index: index + open.length, close }
  }
  return null
}

const extractComments = ({ text, syntax }) => {
  const comments = []
  let close = null
  for (const line of text.split('\n')) {
    let rest = line
    if (!close) {
      const start = findBlockStart(line, syntax.blocks)
      const lineComment = syntax.line && line.match(syntax.line)
      if (lineComment && (!start || lineComment.index < start.index)) {
        comments.push(lineComment[1].trim())
        continue
      }
      if (!start) continue
      close = start.close
      rest = line.slice(start.index)
    }
    const end = rest.indexOf(close)
    if (end !== -1) {
      rest = rest.slice(0, end)
      close = null
    }
    // JSDoc の行頭の * は文章に含めない
    comments.push(rest.replace(/^\s*\*+\s?/, '').trim())
  }
  return comments.join('\n')
}

// 対象外の種類のファイルなら null を返す
const extractProse = ({ filePath, text }) => {
  const extension = path.basename(filePath).split('.').pop()
  if (DOCUMENT_EXTENSIONS.has(extension)) return text
  if (!Object.hasOwn(COMMENT_SYNTAXES, extension)) return null
  return extractComments({ text, syntax: COMMENT_SYNTAXES[extension] })
}

module.exports = { extractProse }
