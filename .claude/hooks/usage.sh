#! /usr/bin/env bash
# Stop フックで、Claude と Codex の利用制限を表示する

# フックから起動した claude がこのフックを再度呼び出さないようにする
[ -n "${USAGE_HOOK_RUNNING:-}" ] && exit 0
export USAGE_HOOK_RUNNING=1

# リポジトリの直下で実行する
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" || exit 0

# claude の実行ファイル。
# PATH になければ、VS Code 拡張機能の同梱版を使用する
claude_bin=$(command -v claude || ls -d "$HOME"/.vscode-server/extensions/anthropic.claude-code-*/resources/native-binary/claude 2>/dev/null | sort -V | tail -1)

# Claude: /usage の「Current session: 4% used · resets Sep 23, 12:30am (Asia/Tokyo)」を1行ずつ JSON に変換する
# 応答が停止しても表示を過度に待たせないよう、タイムアウトを設定する（終了しなければ2秒後に強制終了）
# 出力はファイルに書き込ませる。
# パイプの場合、残存した子プロセスがパイプを閉じるまで待機させられるため
usage_json=$(mktemp)
trap 'rm -f "$usage_json"' EXIT
timeout -k 2 15 "$claude_bin" -p /usage --no-session-persistence --output-format json </dev/null >"$usage_json" 2>/dev/null
claude=$(jq -r '.result // empty' "$usage_json" 2>/dev/null \
  | sed -nE 's/^Current ([^:]+): ([0-9]+)% used( · [^·]+)* · resets (.+) \((.+)\)$/\1|\2|\4|\5/p' \
  | while IFS='|' read -r name pct reset tz; do
      # 「Sep 29, 1am」や「Jan 5, 2027, 1am」を date が読み取れる「Sep 29 1:00 am」「Jan 5 2027 1:00 am」に変換し、表示されたタイムゾーンで解釈する
      reset=$(echo "$reset" | sed -E 's/,//g; s/([0-9])(am|pm)$/\1 \2/; s/ ([0-9]+) (am|pm)$/ \1:00 \2/')
      at=$(TZ=$tz date -d "$reset" +%s 2>/dev/null) || at=null
      # 年が記載されない場合があるため、現在から半年以上ずれていれば年をまたいだとみなす（リセットは最長でも7日後）
      if [ "$at" != null ]; then
        if [ "$at" -lt $(($(date +%s) - 15552000)) ]; then
          at=$(TZ=$tz date -d "$reset +1 year" +%s)
        elif [ "$at" -gt $(($(date +%s) + 15552000)) ]; then
          at=$(TZ=$tz date -d "$reset -1 year" +%s)
        fi
      fi
      case "$name" in
        session) label=5h ;;
        "week (all models)") label=7d ;;
        "week ("*) label="7d ${name#week (}"; label=${label%)} ;;
        *) label=$name ;;
      esac
      jq -nc --arg label "$label" --argjson pct "$pct" --argjson at "$at" '{label: $label, pct: $pct, at: $at}'
    done | jq -sc .)

# Codex: 直近8日（週の枠 + 1日）に更新されたセッションログ（アーカイブ済みも含む）から、制限の種類（limit_id）ごとに最新のスナップショットを使用する
# ファイルの更新時刻ではなく各行の timestamp で比較し、書きかけの行は読み飛ばす
codex_home=${CODEX_HOME:-$HOME/.codex}
codex=$(find "$codex_home/sessions" "$codex_home/archived_sessions" -name '*.jsonl' -mtime -8 -exec grep -h '"token_count"' {} + 2>/dev/null \
  | jq -Rc 'fromjson? | select(.payload.rate_limits) | {timestamp, snapshot: .payload.rate_limits}' \
  | jq -sc 'group_by(.snapshot.limit_id // "codex") | map(max_by(.timestamp).snapshot)
     | map(. as $s | (.primary, .secondary) | select(.)
       | {label: ((if ($s.limit_id // "codex") == "codex" then "" else "\($s.limit_name // $s.limit_id) " end)
            + (.window_minutes | if . == 300 then "5h" elif . == 10080 then "7d" elif . then "\(.)m" else "?" end)),
          pct: (.used_percent | round), at: .resets_at})')

# 1ツール1行で、「5h 4% (→9/23 00:30)」の形式に統一する。
# 80% 以上は ⚠️、リセット済みは reset
jq -nr --argjson claude "${claude:-[]}" --argjson codex "${codex:-[]}" '
  def item:
    if .at != null and .at < now then "\(.label) reset"
    else (if .pct >= 80 then "⚠️ " else "" end) + "\(.label) \(.pct)%"
      + (if .at == null then "" else " (→\(.at | strflocaltime("%-m/%-d %H:%M")))" end)
    end;
  def line($name; $items): "\($name): " + (if ($items | length) == 0 then "-" else ($items | map(item) | join(" · ")) end);
  {systemMessage: (line("Claude"; $claude) + "\n" + line("Codex"; $codex))}'
