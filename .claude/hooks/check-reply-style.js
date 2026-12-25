// Codex に提出しない返答の下書きを、送る前に文語表現の検査（require-written-style.js と同じ語の一覧）にかける
// Stop フックで止められると、止められた返答と送り直した返答の両方が画面に表示されるため、送る前に検査する
// 使い方（この形の単独の Bash だけを require-codex-verify.js が調査に数えない）：
//   node .claude/hooks/check-reply-style.js <<'EOF'
//   （返答の下書き）
//   EOF
// 文体の確認だけで、Codex の検証や「Codex相互検証未実施」の表記の決め事は変わらない
const fs = require('fs')
const { findViolations } = require('./require-written-style')

const draft = fs.readFileSync(0, 'utf8')
const violations = findViolations(draft)
if (violations.length === 0) {
  process.stdout.write('文語表現の検査：指摘なし\n')
} else {
  process.stdout.write(`文語表現の検査：次の語を修正してください。\n${violations.join('\n')}\n`)
  process.exitCode = 1
}
