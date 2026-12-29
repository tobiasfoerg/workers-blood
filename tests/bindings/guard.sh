#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

# Include untracked source when reviewing a change; exclude installed dependencies.
files=$(find . \( -name .git -o -name node_modules -o -name .blood -o -name .wrangler \) -prune -o \
  \( -iname '*.js' -o -iname '*.mjs' -o -iname '*.cjs' -o -iname '*.jsx' -o \
     -iname '*.ts' -o -iname '*.mts' -o -iname '*.cts' -o -iname '*.tsx' \) -print)
if [ -n "$files" ]; then
  printf 'Project JavaScript/TypeScript is prohibited:\n%s\n' "$files" >&2
  exit 1
fi
if git grep -nEI --untracked '(node|bun|deno)[[:space:]]+(-[ep]|--eval|--print|eval)|<script[^>]*>|WebAssembly[.](instantiate|Instance)|env[.][A-Z_]+[.][a-zA-Z]+\(' \
    -- '*.sh' '*.blood' '*.json' '*.html' '*.toml' ':!tests/bindings/guard.sh'; then
  echo 'Possible embedded JavaScript host code; review AGENTS.md' >&2
  exit 1
else
  code=$?
  [ "$code" = 1 ] || exit "$code"
fi
