#!/bin/sh
set -eu
pin=$(awk '/^[[:space:]]*toolchain:/ {gsub(/"/, "", $2); print $2}' workspace.blood)
actual=$(blood --version | awk '{print $2}')
if [ -z "$pin" ] || [ "$actual" != "$pin" ]; then
  echo "Expected Blood $pin, found ${actual:-no compiler}" >&2
  exit 1
fi
export BLOOD_TOOLCHAIN=local
blood check --offline
blood lint
