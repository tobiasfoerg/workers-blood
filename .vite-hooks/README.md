# Local checks

`pnpm install --frozen-lockfile` installs the Vite+ dispatcher in this clone.
Check `pnpm exec vp hooks status` if a custom Git hooks path is already active.
The installer preserves existing hooks and explicit opt-outs.

Pre-commit runs `pnpm exec vp staged` with partially staged edits hidden.
Fix formatting with `pnpm exec vp fmt path/to/file`, then stage the intended
hunks again. Use `pnpm fmt` for the tooling files, `pnpm lint` for supported
sources and `pnpm test:js` for Vitest unit tests. CI also checks changed files
against the merge commit's first parent. Existing Node integration tests run
separately.

Blood source and template changes run `sh .vite-hooks/check-blood.sh` from
the workspace root. Use the compiler version in `workspace.blood`. CI runs
the native debug and release suites as well.

Use Conventional Commits, for example `fix(router): preserve path parameters`.
PR correctness checks the title (including edits) and the base-to-head commit
range using the base branch's `package.json` commitlint configuration. The
synthetic GitHub merge commit is outside that range.
