#!/bin/sh
# Sourced by the two trusted entry points. Both evaluate the same immutable blobs.
set -eu
: "${pr:?}" "${head:?}" "${base:?}" "${mode:?}" "${run:?}" "${work:?}"
export GH_HOST=github.com
dir=.github/opencode-docs
repo=tobiasfoerg/workers-blood
title="docs: clarify project documentation (#$pr)"
die() { echo "Docs gate stopped: $1" >&2; exit 1; }

snapshot() {
  gh api graphql -F number="$pr" -F query=@"$dir/pr.graphql" > "$work/pr"
  jq -ceS --argjson pr "$pr" --arg head "$head" --arg base "$base" --arg mode "$mode" \
    -f "$dir/eligible.jq" "$work/pr" > "$1" || die 'ineligible PR'
  [ -s "$1" ] || die 'missing PR'
}

snapshot "$work/start"
jq -er '.files[].path' "$work/start" > "$work/paths"
while IFS= read -r path; do
  count=$(jq -er --arg path "$path" '.files[] | select(.path == $path).additions' "$work/start")
  gh api graphql -f base="$base" -f head="$head" -f path="$path" -F query=@"$dir/blobs.graphql" > "$work/blobs"
  jq -ce --arg path "$path" --argjson count "$count" -f "$dir/edits.jq" "$work/blobs" >> "$work/edits" ||
    die 'not a trivial prose change'
done < "$work/paths"

jq -ceS -s --arg repo "$repo" --argjson pr "$pr" --arg head "$head" --arg base "$base" \
  --arg run "$run" --slurpfile start "$work/start" '
    select(length == ($start[0].files | length))
    | {repo:$repo, pr:$pr, head:$head, base:$base, run:$run, updated:$start[0].updatedAt,
       labeling:$start[0].labeling, labels:$start[0].labels, changes:.}
  ' "$work/edits" > "$work/candidate"
[ -s "$work/candidate" ] || die 'missing changes'

squash() {
  : "${stamp:?}" "${message:?}"
  snapshot "$work/final"
  cmp -s "$work/start" "$work/final" || die 'PR changed'
  jq -e --arg stamp "$stamp" '
    ($stamp | test("\\A[0-9]{10}\\z") and (now - tonumber | . >= 0 and . < 300))
    and (.updatedAt | fromdateiso8601) < ($stamp | tonumber)
  ' "$work/final" >/dev/null || die 'expired approval or updated PR'
  gh api --method PUT "repos/$repo/pulls/$pr/merge" -f sha="$head" -f merge_method=squash \
    -f commit_title="$title" -f commit_message="$message" > "$work/result"
  sha=$(jq -er 'select(.merged == true) | .sha | select(test("\\A[0-9a-f]{40}\\z"))' "$work/result")
  gh api "repos/$repo/git/commits/$sha" > "$work/merged"
  jq -er --arg base "$base" --arg title "$title" --arg sha "$sha" --slurpfile final "$work/final" '
    select(.sha == $sha and [.parents[].sha] == [$base] and .tree.sha == $final[0].tree
      and (.message | split("\n")[0]) == $title) | .sha
  ' "$work/merged" || die 'merge returned unexpected revision; stop the queue'
}
