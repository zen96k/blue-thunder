// git commit を実行するコマンドかを判定する（cd … && git commit のように、他のコマンドと連結したものも含む）
const GIT_COMMIT = /(?:^|&&|\|\||[;|\n(])\s*git(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+commit(?=\s|$)/

// ヒアドキュメントの中の文を、コマンドと混同しないよう除外する
const withoutHeredocs = (command) => command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|\)|$)/g, '$3')

const isGitCommit = (command) => GIT_COMMIT.test(withoutHeredocs(command))

module.exports = { isGitCommit }
