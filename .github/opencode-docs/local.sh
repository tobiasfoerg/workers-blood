#!/bin/sh
# Run from the trusted SDK checkout, never from a candidate worktree.
set -eu
[ "$#" = 4 ] && [ -z "${GITHUB_ACTIONS:-}" ] || exit 1
mode=$1 pr=$2 head=$3 base=$4 run=local
case "$mode" in inspect|merge) ;; *) exit 1 ;; esac
jq -en --arg pr "$pr" --arg head "$head" --arg base "$base" '
  ($pr | test("\\A[1-9][0-9]{0,8}\\z")) and all($head,$base; test("\\A[0-9a-f]{40}\\z"))
' >/dev/null
export GH_HOST=github.com
[ "$(gh api user --jq .id)" = 33451332 ] && [ "$(git symbolic-ref HEAD)" = refs/heads/main ] || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

local_only() {
  gh api 'repos/tobiasfoerg/workers-blood/actions/variables?per_page=100' \
    --jq '{count:.total_count,seen:(.variables|length),modes:[.variables[]|select(.name=="OPENCODE_DOCS_MODE")|.value]}' \
    > "$work/modes"
  jq -e '(.count|type) == "number" and .count == .seen and (.modes == [] or .modes == ["local"])' "$work/modes" >/dev/null ||
    { echo "Hosted or unknown docs mode; local queue stopped" >&2; exit 1; }
}
local_only
# shellcheck source=.github/opencode-docs/common.sh
. .github/opencode-docs/common.sh
if [ "$mode" = inspect ]; then
  cat "$work/candidate"
  exit 0
fi

# The serialized OpenCode queue supplies the independent reviewer's exact answer.
approval=$(jq -Rse 'sub("\n$";"") | select(test("\\A[A-Za-z0-9_ /-]+\\z"))' -r)
stamp=${approval##* }
[ "$approval" = "APPROVE_LOW_RISK $repo $pr $head $base $stamp" ] || die 'missing approval'
printf '%s\n' "$title" | pnpm exec commitlint
message="Local OpenCode low-risk review at $stamp for $head on $base"
local_only
squash
