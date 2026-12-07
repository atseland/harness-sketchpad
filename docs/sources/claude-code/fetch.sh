#!/bin/sh
# Fetch the Claude Code doc pages listed in pages.txt into .sources/claude-code (gitignored).
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../../.sources/claude-code"
mkdir -p "$out"
while read -r p; do
  mkdir -p "$out/$(dirname "$p")"
  curl -sfL "https://code.claude.com/docs/en/$p.md" -o "$out/$p.md" || echo "failed: $p" >&2
done < "$here/pages.txt"
