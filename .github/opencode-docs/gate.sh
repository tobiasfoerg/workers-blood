#!/bin/sh
set -eu
repo=tobiasfoerg/workers-blood
dir=.github/opencode-docs
event=$GITHUB_EVENT_PATH
base=$GITHUB_SHA
work=$RUNNER_TEMP/docs
die() { echo "Docs gate stopped: $1" >&2; exit 1; }

[ "$GITHUB_REPOSITORY" = "$repo" ] && [ "$GITHUB_REF" = refs/heads/main ] &&
  [ "$GITHUB_EVENT_NAME" = pull_request_target ] && [ "$GITHUB_RUN_ATTEMPT" = 1 ] &&
  [ "$GITHUB_ACTOR_ID" = 33451332 ] && [ "$(git rev-parse HEAD)" = "$base" ] ||
  die 'wrong run or checkout'
jq -e --arg base "$base" '
  .repository.id == 1516394008 and .repository.default_branch == "main" and .sender.id == 33451332
  and .action == "labeled" and .label.name == "risk: low" and .label.id == 13691520230
  and .pull_request.base.ref == "main" and .pull_request.base.sha == $base
  and .pull_request.head.repo.id == 1516394008 and .pull_request.number == .number
  and (.number | type == "number" and (tostring | test("\\A[1-9][0-9]{0,8}\\z")))
  and all($base, .pull_request.head.sha; test("\\A[0-9a-f]{40}\\z"))
' "$event" >/dev/null || die 'invalid event'
pr=$(jq -er .number "$event")
head=$(jq -er .pull_request.head.sha "$event")
title="docs: clarify project documentation (#$pr)"

case $1 in
  lint)
    pnpm install --frozen-lockfile --ignore-scripts
    printf '%s\n' "$title" | pnpm exec commitlint
    exit 0 ;;
  prepare|merge) mkdir "$work" ;;
  *) die 'unknown mode' ;;
esac

mode=$1
run=$GITHUB_RUN_ID
message="OpenCode low-risk review: https://github.com/$repo/actions/runs/$run"
# shellcheck source=.github/opencode-docs/common.sh
. "$dir/common.sh"
[ "$mode" = merge ] || exit 0

# No mutable PR text or model output is ever executed or used as a URL or subject.
hash=$(shasum -a 256 "$work/candidate")
stamp=${APPROVAL#*:}
[ "$APPROVAL" = "${hash%% *}:$stamp" ] || die 'approval does not match'
squash
