#!/bin/sh
set -eu
# A single successful tool-free assistant step, with no retries, extra text or errors.
jq -es --arg decision "$1" '
  (map(.type) == ["step_start","text","step_finish"]) and
  (.[0].sessionID | strings | length > 0) and (.[0].part.messageID | strings | length > 0) and
  (.[0] as $start | all(.[];
    .sessionID == $start.sessionID and .part.sessionID == .sessionID and
    .part.messageID == $start.part.messageID)) and
  .[0].part.type == "step-start" and .[2].part.type == "step-finish" and
  .[1].part.type == "text" and .[1].part.text == $decision and .[2].part.reason == "stop"
' "$3" >/dev/null || { echo "No explicit low-risk approval" >&2; exit 1; }
hash=$(shasum -a 256 "$2")
stamp=$(date +%s)
printf 'approval=%s:%s\n' "${hash%% *}" "$stamp" >> "$GITHUB_OUTPUT"
