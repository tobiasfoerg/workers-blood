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
    -- '*.sh' '*.blood' '*.json' '*.html' '*.toml' 'checks/*' ':!tests/bindings/guard.sh'; then
  echo 'Possible embedded JavaScript host code; review AGENTS.md' >&2
  exit 1
else
  code=$?
  [ "$code" = 1 ] || exit "$code"
fi

# Blood defaults to public. Require explicit visibility and separate attribute
# lines. Emit violations into the diff so a pipeline cannot mask a refusal.
find workers -name '*.blood' -exec awk '
  {
    sub(/\/\/.*/, "")
    if ($0 ~ /^[[:space:]]*$/) next
    if (FNR == 1 || $0 == "}") service = ""
    if (/^pub service (Kv|R2) \{$/) service = $3
    if (service != "" && /^    fn [a-z_]+\([^;]+;$/) {
      name = $2
      sub(/\(.*/, "", name)
      if (index($0, "(binding: " service "Binding,") == 0)
        print "unsealed layer operation at " FILENAME ":" FNR
      print "method " service "." name
      next
    }
    decl = "(^|[[:space:];})])(fn|struct|enum|service|layer|bundle|trait|type|const)([[:space:]]|$)"
    if ($0 ~ /^(pub|priv) [a-z]+ [A-Za-z_][A-Za-z0-9_.]*/) {
      name = $3
      sub(/[^A-Za-z0-9_.].*/, "", name)
      if ($1 == "pub") print $2, name
      sub(/^(pub|priv) [a-z]+ /, "")
    }
    if ($0 ~ decl || $0 ~ /(^|[[:space:]])(pub|priv)[[:space:]]*$/)
      print "noncanonical SDK declaration at " FILENAME ":" FNR
  }
' {} + |
  LC_ALL=C sort | diff -u checks/public-sdk.txt -
