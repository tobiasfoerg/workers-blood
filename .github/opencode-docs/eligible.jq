# Require complete, successful reported checks on both the head and test merge.
def ready($parents):
  (.parents.totalCount == ($parents | length)) and ([.parents.nodes[].oid] == $parents)
  and has("statusCheckRollup") and (.statusCheckRollup |
    . == null or (.state == "SUCCESS" and (.contexts |
      .totalCount == (.nodes | length) and all(.nodes[];
        (.__typename == "CheckRun" and .status == "COMPLETED" and .conclusion == "SUCCESS")
        or (.__typename == "StatusContext" and .state == "SUCCESS")))));

def held:
  ascii_downcase | gsub("[^a-z0-9]+"; " ")
  | test("\\b(hold|block(ed)?|wip|dnm|draft|paused?|stop|work in progress|(do not|don t|dont|no|skip|never) (auto ?)?merge)\\b");

select(has("errors") | not) | .data.repository
| select(.databaseId == 1516394008 and .defaultBranchRef.name == "main" and .defaultBranchRef.target.oid == $base)
| .pullRequest
| select(.number == $pr and .author.databaseId == 33451332 and .state == "OPEN" and .isDraft == false and .locked == false
    and .isInMergeQueue == false and has("autoMergeRequest") and .autoMergeRequest == null
    and .baseRefName == "main" and .baseRefOid == $base and .headRepository.databaseId == 1516394008
    and .headRefOid == $head and .headRef.target.oid == $head
    and (.headRefName | ascii_downcase | startswith("perf/10wh-") | not)
    and (any(.title, .body, .headRefName; held) | not)
    and .mergeable == "MERGEABLE" and .mergeStateStatus == "CLEAN"
    and has("reviewDecision") and .reviewDecision == null
    and (($mode == "inspect" and .labels == {totalCount:0,nodes:[]}) or
      (.labels == {totalCount:1,nodes:[{name:"risk: low",id:"LA_kwDOWmJWGM8AAAADMBQE5g"}]}
       and .timelineItems.nodes[0].actor.databaseId == 33451332
       and .timelineItems.nodes[0].label.id == .labels.nodes[0].id
       and (.timelineItems.nodes[0].id | type == "string" and length > 0)))
    and (.updatedAt | type == "string" and length > 0)
    and all(.comments, .reviews, .reviewRequests, .reviewThreads; .totalCount == 0)
    and (.headRef.target | ready([$base])) and (.potentialMergeCommit | ready([$base,$head]))
    and (.headRef.target.tree.oid | test("\\A[0-9a-f]{40}\\z"))
    and .headRef.target.tree.oid == .potentialMergeCommit.tree.oid)
| select(.changedFiles >= 1 and .changedFiles <= 3 and .changedFiles == .files.totalCount
    and .changedFiles == ([.files.nodes[].path] | unique | length)
    and .changedFiles == (.files.nodes | length)
    and .additions == .deletions and .additions <= 25 and .additions == ([.files.nodes[].additions] | add)
    and all(.files.nodes[]; .changeType == "MODIFIED" and .additions == .deletions and .additions > 0
      and (.path | test("\\A((examples/(basic|d1|kv|proxy|r2)|pkg/(tracing|web_sys)|worker|worker_build)/)?README\\.md\\z"))))
| {updatedAt, labeling: .timelineItems.nodes[0].id, labels: .labels.nodes, tree: .headRef.target.tree.oid, files: .files.nodes}
