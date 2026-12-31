#! /usr/bin/env bash
# Stop フックで、Claude と Codex の利用制限と、直前のユーザーの発言から使用したモデルを表示する

# フックから起動した claude がこのフックを再度呼び出さないようにする
[ -n "${USAGE_HOOK_RUNNING:-}" ] && exit 0
export USAGE_HOOK_RUNNING=1

# 会話の記録のパスと、送信しようとした返答
hook_input=$(cat)
transcript=$(jq -r '.transcript_path // empty' <<<"$hook_input" 2>/dev/null)
reply=$(jq -r '.last_assistant_message // empty' <<<"$hook_input" 2>/dev/null)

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
turn_log=$(mktemp)
trap 'rm -f "$usage_json" "$turn_log"' EXIT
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

# 直前のユーザーの発言以降の記録を抽出する（1行目がユーザーの発言）
# 記録は数百 MB になることがあるため、末尾から読み込み、発言が見つかった時点で終了する
extract_turn_log() {
  tac "$transcript" | jq -nRc '
    def is_human_prompt:
      .type == "user" and (.isMeta or .isCompactSummary | not) and (.origin.kind // "human") == "human"
        and (.message.content | type == "string" or (type == "array" and any(.[]; .type == "text") and all(.[]; .type != "tool_result")));
    label $done
      | inputs | fromjson? | select(.isSidechain | not)
      | if is_human_prompt then ., break $done else select(.type == "assistant" or .type == "user") end' 2>/dev/null | tac >"$turn_log"
}

# 記録にある最後の応答の文が、送信しようとした返答と一致するか（返答が不明な場合は一致とみなす）
is_reply_recorded() {
  jq -se --arg reply "$reply" '
    def normalize: gsub("\\s+"; "");
    ([.[] | select(.type == "assistant") | [.message.content[]? | select(.type == "text") | .text] | join("") | normalize | select(. != "")] | last) as $recorded
      | ($reply | normalize) as $reply
      | $reply == "" or $recorded == $reply' "$turn_log" >/dev/null 2>&1
}

if [ -f "$transcript" ]; then
  # 最後の応答は遅れて書き込まれることがあるため、上限を設けて待機する
  extract_turn_log
  for _ in {1..20}; do
    is_reply_recorded && break
    sleep 0.25
    extract_turn_log
  done
  start=$(head -1 "$turn_log" | jq -r '.timestamp // empty')
  # サブエージェントの記録は別のファイルに保存される。
  # 前の発言で起動したものも含まれるため、時刻で限定する
  if [ -n "$start" ]; then
    find "${transcript%.jsonl}/subagents" -name 'agent-*.jsonl' -newermt "$start" -exec grep -h '' {} + 2>/dev/null \
      | jq -Rc --arg start "$start" 'fromjson? | select(.timestamp >= $start)' >>"$turn_log"
  fi
fi

# 1行に1つのモデルを、重複を除外して JSON の配列に変換する
unique_list() { awk '!seen[$0]++' | jq -Rnc '[inputs]'; }

# <synthetic> は、エラーの表示などモデルを使用していない応答
claude_models=$(jq -r 'select(.type == "assistant") | .message.model // empty | select(. != "<synthetic>")' "$turn_log" | unique_list)

# Codex のモデルは会話の記録に残らないため、呼び出しの出力にあるターンの ID で Codex のセッションログと照合する
# 時刻だけで照合すると、並行している別の会話の Codex が含まれるため
# 過去の呼び出しの出力を読み込んだ場合に備えて、時刻でも限定する
codex_turns=$(jq -sc '
  [.[] | select(.type == "assistant") | .message.content[]? | select(.type == "tool_use" and .name == "Bash" and (.input.command // "" | test("node \\S*codex-companion\\.mjs\\S* "))) | .id] as $calls
  | [.[] | select(.type == "user") | .message.content | arrays | .[] | select(.type == "tool_result" and IN(.tool_use_id; $calls[]))
      | .content | if type == "array" then map(.text // "") | join("\n") else . // "" end
      | scan("\\[codex\\] Turn started \\(([^)]+)\\)")[0]]' "$turn_log")
if [ "${codex_turns:-[]}" != '[]' ]; then
  codex_models=$(find "$codex_home/sessions" "$codex_home/archived_sessions" -name '*.jsonl' -newermt "$start" -exec grep -h '"turn_context"' {} + 2>/dev/null \
    | jq -Rr --argjson turns "$codex_turns" --arg start "$start" 'fromjson? | select(.type == "turn_context" and .timestamp >= $start and IN(.payload.turn_id; $turns[])) | .payload.model // empty' | unique_list)
fi

# Codex のモデルの ID と表示名の対応
codex_names=$(jq -c "[.models[] | {key: .slug, value: .display_name}] | from_entries" "$codex_home/models_cache.json" 2>/dev/null)

# 1ツール1行で、「5h 4% (→9/23 00:30) | モデル」の形式に統一する。
# 80% 以上は ⚠️、リセット済みは reset
jq -nr --argjson claude "${claude:-[]}" --argjson codex "${codex:-[]}" \
  --argjson claude_models "${claude_models:-[]}" --argjson codex_models "${codex_models:-[]}" --argjson codex_names "${codex_names:-null}" '
  def item:
    if .at != null and .at < now then "\(.label) reset"
    else (if .pct >= 80 then "⚠️ " else "" end) + "\(.label) \(.pct)%"
      + (if .at == null then "" else " (→\(.at | strflocaltime("%-m/%-d %H:%M")))" end)
    end;
  # claude-opus-5-6 は Opus 5.6 と表示し、想定外の形式の ID はそのまま表示する
  def claude_name:
    (capture("^claude-(?<name>[a-z]+)-(?<major>[0-9]+)(-(?<minor>[0-9]{1,2}))?(-[0-9]{8})?$")
      | "\(.name[:1] | ascii_upcase)\(.name[1:]) \(.major)" + (if .minor then ".\(.minor)" else "" end)) // .;
  def line($name; $items; $models): "\($name): " + (if ($items | length) == 0 then "-" else ($items | map(item) | join(" · ")) end)
    + (if ($models | length) == 0 then "" else " | " + ($models | join(", ")) end);
  {systemMessage: (line("Claude"; $claude; $claude_models | map(claude_name)) + "\n" + line("Codex"; $codex; $codex_models | map($codex_names[.]? // .)))}'
