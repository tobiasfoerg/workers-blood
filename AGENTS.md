# workers-blood

Keep binding APIs, calls, validation, routing and test definitions in Blood.
Do not add project-authored JavaScript or TypeScript, including generated
files, embedded snippets, registration code or generic host trampolines.
Do not replace a runtime binding with REST, HTTP, a CLI or a fixture and
report it as integration coverage. Wrangler remains a pinned development
dependency; its installed files are outside the source tree for this rule.

Run `sh tests/bindings/test.sh --offline` for native and build evidence.
The default command must report unavailable runtime coverage as a failure
until an approved direct Blood host interface exists. Keep historical
JavaScript-assisted observations separate from current results.
