#!/bin/sh
# Offline: run real gate and decision scripts with fixture responses and a recording gh stub.
set -eu
dir=.github/opencode-docs
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH" RUNNER_TEMP="$tmp" GITHUB_EVENT_PATH="$tmp/event" GITHUB_OUTPUT="$tmp/output"
export GITHUB_REPOSITORY=tobiasfoerg/workers-blood GITHUB_REF=refs/heads/main GITHUB_RUN_ATTEMPT=1
export GITHUB_EVENT_NAME=pull_request_target GITHUB_ACTOR_ID=33451332 GITHUB_RUN_ID=123
export GITHUB_SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
head=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cat > "$tmp/git" <<'EOF'
#!/bin/sh
case "$*" in
  'rev-parse HEAD') echo "$GITHUB_SHA" ;;
  'symbolic-ref HEAD') echo refs/heads/main ;;
  *) exit 1 ;;
esac
EOF
cat > "$tmp/pnpm" <<'EOF'
#!/bin/sh
[ "$*" = "exec commitlint" ] && [ "$(cat)" = "docs: clarify project documentation (#35)" ]
EOF
cat > "$tmp/gh" <<'EOF'
#!/bin/sh
set -eu
case "$*" in
  'api user --jq .id') echo 33451332 ;;
  *actions/variables*) echo "${VARIABLES:-}" ;;
  *pr.graphql)
    if [ -f "$RUNNER_TEMP/docs/start" ] && [ -f "$RUNNER_TEMP/changed" ]; then
      cat "$RUNNER_TEMP/changed"
    else
      cat "$RUNNER_TEMP/pr"
    fi ;;
  *blobs.graphql) cat "$RUNNER_TEMP/blobs" ;;
  *git/commits/*) echo '{"sha":"cccccccccccccccccccccccccccccccccccccccc","tree":{"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"parents":[{"sha":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}],"message":"docs: clarify project documentation (#35)"}' ;;
  *PUT*) echo "$*" >> "$RUNNER_TEMP/writes"
    echo '{"merged":true,"sha":"cccccccccccccccccccccccccccccccccccccccc"}' ;;
  *) exit 1 ;;
esac
EOF
chmod +x "$tmp/gh" "$tmp/git" "$tmp/pnpm"
jq -n --arg head "$head" --arg base "$GITHUB_SHA" '{
  repository:{id:1516394008,default_branch:"main"},sender:{id:33451332},action:"labeled",
  label:{name:"risk: low",id:13691520230},number:35,
  pull_request:{number:35,base:{ref:"main",sha:$base},head:{sha:$head,repo:{id:1516394008}}}
}' > "$tmp/event"
jq -n --arg head "$head" --arg base "$GITHUB_SHA" '
  def revision($oid; $parents): {oid:$oid,tree:{oid:$head},parents:{totalCount:($parents|length),nodes:($parents|map({oid:.}))},
    statusCheckRollup:{state:"SUCCESS",contexts:{totalCount:1,nodes:[{__typename:"CheckRun",status:"COMPLETED",conclusion:"SUCCESS"}]}}};
  {data:{repository:{databaseId:1516394008,defaultBranchRef:{name:"main",target:{oid:$base}},pullRequest:{
    number:35,author:{databaseId:33451332},state:"OPEN",title:"Fix typo",body:"",updatedAt:"2020-01-01T01:00:00Z",
    isDraft:false,locked:false,isInMergeQueue:false,autoMergeRequest:null,
    baseRefName:"main",baseRefOid:$base,headRepository:{databaseId:1516394008},headRefName:"docs/typo",headRefOid:$head,
    headRef:{target:revision($head;[$base])},potentialMergeCommit:revision("test";[$base,$head]),
    mergeable:"MERGEABLE",mergeStateStatus:"CLEAN",reviewDecision:null,
    labels:{totalCount:1,nodes:[{name:"risk: low",id:"LA_kwDOWmJWGM8AAAADMBQE5g"}]},
    timelineItems:{nodes:[{id:"event",actor:{databaseId:33451332},label:{id:"LA_kwDOWmJWGM8AAAADMBQE5g"}}]},
    reviews:{totalCount:0},comments:{totalCount:0},reviewThreads:{totalCount:0},reviewRequests:{totalCount:0},
    additions:1,deletions:1,changedFiles:1,files:{totalCount:1,nodes:[{path:"README.md",changeType:"MODIFIED",additions:1,deletions:1}]}
  }}}}' > "$tmp/original"
cp "$tmp/original" "$tmp/pr"
jq -n 'def doc($s): {file:{mode:33188,object:{text:$s,byteSize:($s|length),isBinary:false,isTruncated:false}}};
  {data:{repository:{before:doc("Read the exampel.\n"),after:doc("Read the example.\n")}}}' > "$tmp/blobs"
sh "$dir/gate.sh" prepare
mv "$tmp/docs" "$tmp/review"
decision="APPROVE_LOW_RISK $GITHUB_REPOSITORY 35 $head $GITHUB_SHA"
jq -cn --arg d "$decision" '
  ["step_start","text","step_finish"][] | {type:.,sessionID:"s",part:{sessionID:"s",messageID:"m",type:sub("_";"-"),text:$d,reason:"stop"}}
' > "$tmp/events"
decide() { sh "$dir/decision.sh" "$decision" "$tmp/review/candidate" "$1"; }
decide "$tmp/events"
export APPROVAL
APPROVAL=$(sed 's/^approval=//' "$tmp/output")
sh "$dir/gate.sh" merge > /dev/null
grep -Fq "PUT repos/$GITHUB_REPOSITORY/pulls/35/merge -f sha=$head -f merge_method=squash -f commit_title=docs: clarify project documentation (#35)" "$tmp/writes"
rm "$tmp/writes" "$tmp/output"

reject() {
  rm -rf "$tmp/docs"
  if sh "$dir/gate.sh" "${2:-merge}" > /dev/null 2>&1 || [ -f "$tmp/writes" ]; then
    echo "Unexpected acceptance: $1" >&2
    exit 1
  fi
}
(GITHUB_ACTOR_ID=0 reject unauthorized)
(GITHUB_RUN_ATTEMPT=2 reject rerun)
(GITHUB_RUN_ID=124 reject replay)
(APPROVAL="${APPROVAL%:*}:1000000000" reject expired)
(APPROVAL="" reject absent)
jq '.data.repository.pullRequest.labels.totalCount=0' "$tmp/original" > "$tmp/changed"
reject 'late label change'
rm "$tmp/changed"
printf '' > "$tmp/skipped"
if decide "$tmp/skipped" 2>/dev/null || [ -f "$tmp/output" ]; then exit 1; fi
for change in \
  '.labels.nodes=[] | .labels.totalCount=0' '.labels.nodes[0].name="risk: high"' \
  '.labels.nodes[0].name="risk: medium"' '.labels.nodes[0].name="risk: unknown"' \
  '.labels.nodes += [{name:"risk: high"}] | .labels.totalCount=2' '.labels.nodes[0].id="other"' \
  '.labels.nodes += [{name:"hold"}] | .labels.totalCount=2' '.body="do not auto-merge"' \
  '.timelineItems.nodes[0].actor.databaseId=1' '.timelineItems.nodes=[]' \
  '.headRefName="perf/10wh-test"' '.headRefOid="other"' '.baseRefOid="other"' '.isDraft=true' \
  '.headRepository.databaseId=1' '.reviewDecision="CHANGES_REQUESTED"' '.reviewThreads.totalCount=1' \
  '.comments.totalCount=1' '.mergeable="CONFLICTING"' '.headRef.target.statusCheckRollup.state="PENDING"' \
  '.potentialMergeCommit.statusCheckRollup.contexts.nodes[0].conclusion="FAILURE"' \
  '.files.nodes[0].path="AGENTS.md"' '.files.nodes[0].changeType="RENAMED"' '.changedFiles=4' \
  '.additions=26 | .deletions=26 | .files.nodes[0].additions=26 | .files.nodes[0].deletions=26'
do
  jq ".data.repository.pullRequest |= ($change)" "$tmp/original" > "$tmp/pr"
  reject "$change" prepare
done
jq '.data.repository.pullRequest.timelineItems.nodes[0].id="replacement"' "$tmp/original" > "$tmp/pr"
reject 'reapplied label'
cp "$tmp/original" "$tmp/pr"
unset GITHUB_ACTIONS
export VARIABLES='{"count":0,"seen":0,"modes":[]}'
local_gate() { sh "$dir/local.sh" "$1" 35 "$head" "$GITHUB_SHA"; }
printf '%s %s\n' "$decision" "$(date +%s)" > "$tmp/approval"
local_gate inspect > /dev/null
local_gate merge < "$tmp/approval" > /dev/null
test -s "$tmp/writes"
rm "$tmp/writes"
for line in "$decision 1000000000" "$decision 9999999999" "APPROVE_LOW_RISK" "HOLD" ""; do
  if printf '%s\n' "$line" | local_gate merge >/dev/null 2>&1; then exit 1; fi
done
if (VARIABLES='{"count":1,"seen":1,"modes":["hosted"]}' local_gate merge < "$tmp/approval" >/dev/null 2>&1); then exit 1; fi
jq '.data.repository.pullRequest.labels={totalCount:0,nodes:[]}' "$tmp/original" > "$tmp/pr"
local_gate inspect >/dev/null
if local_gate merge < "$tmp/approval" >/dev/null 2>&1 || [ -f "$tmp/writes" ]; then exit 1; fi
cp "$tmp/original" "$tmp/pr"
cp "$tmp/blobs" "$tmp/good"
for change in '.mode=40960' '.object.isBinary=true' '.object.isTruncated=true' \
  '.object.text="[Run](x.exe)\n" | .object.byteSize=(.object.text|length)'
do
  jq ".data.repository.after.file |= ($change)" "$tmp/good" > "$tmp/blobs"
  reject "$change" prepare
done
for pair in 'Use 64 bytes.|Use 32 bytes.' 'Use the file.|Drop all content.' "\`\`\`sh|\`\`\`sh" '~~~~|~~~~'; do
  jq -n --arg a "${pair%|*}" --arg b "${pair#*|}" '
    def doc($s): {file:{mode:33188,object:{text:$s,byteSize:($s|length),isBinary:false,isTruncated:false}}};
    {data:{repository:{before:doc(if $a==$b then $a+"\nRead the old file.\n```\n" else $a+"\n" end),
                       after:doc(if $a==$b then $b+"\nRead the new file.\n```\n" else $b+"\n" end)}}}
  ' > "$tmp/blobs"
  reject "$pair" prepare
done
for change in '.[1].part.text="HOLD"' '.[1].part.text+=" extra"' '.[1].part.text="APPROVE_LOW_RISK"' \
  '.[1].type="tool_use"' '.[2].part.reason="error"' '.[2].part.type="other"' '.[1].sessionID="other"' '.+=.[1:2]' '.[0:2]'
do
  jq -cs "($change)[]" "$tmp/events" > "$tmp/bad"
  if decide "$tmp/bad" 2>/dev/null || [ -f "$tmp/output" ]; then exit 1; fi
done
echo "Offline OpenCode approval and merge gate tests passed"
