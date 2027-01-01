#!/bin/sh
set -eu

# Vite+ skips even an empty inherited hooks directory. Only shadow an
# unused global path, and respect explicit local settings and opt-outs.
if [ "${VP_GIT_HOOKS:-1}" != 0 ] && [ -d .git ] &&
   ! git config --local --get core.hooksPath >/dev/null &&
   ! git config --local --get vp.hooks.disabled >/dev/null; then
  inherited=$(git config --path --get core.hooksPath || :)
  if [ -n "$inherited" ] && [ -d "$inherited" ] &&
     [ -z "$(ls -A "$inherited")" ]; then
    git config --local core.hooksPath .vite-hooks/_
  fi
fi
exec vp config --no-agent
