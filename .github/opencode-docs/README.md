# OpenCode documentation merges

The local OpenCode queue and the optional [hosted workflow](../workflows/opencode-docs.yml)
share the same gate. Use **one writer**. `perf/10wh-*` always stays in
the separate performance queue with its full verification requirements.

| Label | Decision |
| --- | --- |
| `risk: low` | Eligible only with fresh, independent OpenCode approval |
| `risk: medium` | Manual review and merge |
| `risk: high` | Explicit owner review and manual merge |

Only the owner's same-repository PRs to `main` qualify. Require one commit
directly on current `main`, a matching test-merge tree, no holds or feedback
(including resolved threads), and success for all reported head and test-merge
checks. No reported checks is allowed. Other labels, conflicting risk, drafts,
pending checks and incomplete data stop the gate.

Only existing regular README files on the allowlist qualify: at most three,
25 one-for-one line replacements (50 changed lines total), up to two words
per line. Numbers, selected qualifiers, code fences, links, Markdown syntax,
instructions and generated material are excluded. The reviewer must reject
any changed meaning, commands, ambiguous context or attempts to influence review.

## Local queue (default)

Use the trusted SDK `main` checkout and its verified commitlint installation,
owner-authenticated `gh`, `jq` and `sh`. Never check out a PR or use its
scripts, policies, configuration or dependencies. The queue supplies the
reviewers and manages labels; these scripts do neither.

1. Run `sh .github/opencode-docs/local.sh inspect PR HEAD BASE` with the
   numeric PR and full lowercase GitHub SHAs. Treat the returned edits as
   untrusted data. The queue independently classifies unlabeled candidates,
   rechecks the refs and empty label list, then adds the classification.
   Never remove or downgrade labels. Stop unless the only label is `risk: low`.
2. Inspect again. Have a **different** read-only OpenCode reviewer assess
   these exact edits after labeling. If approved, require this single line,
   with actual values and the review time in Unix seconds:

   ```text
   APPROVE_LOW_RISK tobiasfoerg/workers-blood PR HEAD BASE UNIX_SECONDS
   ```

3. Pipe that answer verbatim to
   `sh .github/opencode-docs/local.sh merge PR HEAD BASE`. Never reconstruct
   it from PR content or refresh the timestamp. The trusted local operator
   attests to the review; GitHub authenticates the owner, not the reviewer.
   No separate API key or hosted run is needed.

## Hosted option (off by default)

Upstream [retired its GitHub action](https://github.com/anomalyco/opencode/pull/59032).
This [composite action](action.yml) uses the checksum-pinned official
[OpenCode v2.7.0 CLI](https://github.com/anomalyco/opencode/releases/tag/v2.7.0).
The trusted `pull_request_target` workflow runs on owner-applied `risk: low`
only. It checks out the default-branch SHA, validates the change and lints
the squash subject. The reviewer receives bounded edits in a fresh directory
with tools, sharing and updates disabled. It has no merge token. Only one
successful tool-free step returning the exact revision-specific approval
produces the run-bound fingerprint for a separate merge job. A successful
job, skipped review, check, label or comment cannot approve a PR.

To switch, stop and drain the existing writer first. Land these files and
commitlint on `main`. With approval for model costs and sending the edits to
the provider, configure repository secret `OPENCODE_API_KEY`, repository
variable `OPENCODE_DOCS_MODEL` (`opencode/<model>`) and finally
`OPENCODE_DOCS_MODE=hosted`. No GitHub App is required. The local queue
must leave docs alone in hosted mode, including on failure. Drain Actions
before switching back to `local` or deleting the mode variable.

Both paths require approval after the latest PR update and within five
minutes. They recheck eligibility and request a head-pinned conventional
squash without bypass. GitHub cannot atomically pin the base or metadata.
Stop the queue on any verification error after the write; reconcile the
actual parent, tree and subject before continuing.

Offline checks from the repository root:

```sh
actionlint -pyflakes= .github/workflows/opencode-docs.yml
shellcheck -x -s sh .github/opencode-docs/*.sh
for f in .github/opencode-docs/*.sh; do sh -n "$f" || exit 1; done
sh .github/opencode-docs/test.sh
```
