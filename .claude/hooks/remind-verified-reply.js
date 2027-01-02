// PostToolUse フックで、Codex の検証が「指摘なし」で終了したら、検証した返答を「そのまま送る」指示と共に Claude に渡す
// 指摘なしの後に Claude が言い回しを整えて送信し、Stop フック（require-codex-verify.js）に阻止されることが続いたため。
// Stop フックで阻止しても、整えた文は既に画面に表示されているため、送信前に検証した文を提示して再調整を防止する
// 表示の前に阻止したり書き換えたりできるフックはない。
// MessageDisplay は表示を行のまとまりごとに置換するのみで、文全体を比較できない
const fs = require('fs')
const { REPLY_START, REPLY_END, codexCallOf, codexConclusion, splitReply } = require('./lib/codex-call')

// additionalContext の上限（1文字列あたり1万字）
const CONTEXT_MAX_CHARS = 10_000

function outputText(response) {
  if (typeof response === 'string') return response
  if (!response || typeof response !== 'object') return ''
  return [response.stdout, response.stderr].filter(Boolean).join('\n')
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  const codex = codexCallOf({ item: { name: input.tool_name, input: input.tool_input } })
  if (!codex || input.tool_input.run_in_background) return
  if (!codexConclusion({ text: outputText(input.tool_response) })?.isAgreed) return
  const { reply } = splitReply({ text: codex.prompt })
  if (reply === null) return

  // 命燃モードでは Claude の検証役の結論も必要なため、Codex の結論だけで送信させない
  if (codex.isBurnMode) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `Codex の検証は「指摘なし」でした。並行している Claude の検証役も同じ文を「指摘なし」と判定したら、Codex の依頼文の${REPLY_START}〜${REPLY_END}のあいだの文をそのまま送ってください。まだ完了していなければ、返答は「Claude の検証の完了を待機しています。」の1行だけにしてターンを終えてください。`
      }
    }))
    return
  }

  const rule = '言い回しを整えたり、箇条書きに直したり、前置きや「Codex で検証した」などを足したりしないでください（足した文は検証されておらず、Stop フックに止められても、その文はもう画面に出ています）。'
  const withBody = `Codex の検証は「指摘なし」でした。ユーザーへの返答は、下の印のあいだの文をそのまま送ってください。${rule}\n〔送る返答ここから〕\n${reply}\n〔送る返答ここまで〕`
  // 上限を超える場合は文を添付しない。
  // 途中で切断した文に「そのまま送る」を付けると、切断された文を送信させてしまうため
  const additionalContext = withBody.length <= CONTEXT_MAX_CHARS
    ? withBody
    : `Codex の検証は「指摘なし」でした。ユーザーへの返答は、いま呼んだ Codex の依頼文の${REPLY_START}〜${REPLY_END}のあいだの文をそのまま送ってください（長いのでここには添えていません）。${rule}`
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext }
  }))
}

// 判定できなくても検証そのものは Stop フックが検査するため、ここでは何もせずに通過させる
try {
  main()
} catch {
  // 何もしない
}
