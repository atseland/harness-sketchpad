#!/bin/sh
# Fetch Codex sources pinned to tag rust-v0.174.0 into .sources/codex (gitignored). Never main.
# Code files come from the tag. Doc pages (pages.txt) are the LIVE learn.chatgpt.com pages: they are not
# versioned per tag, so treat them as [docs] and check against the code.
set -e
TAG=rust-v0.174.0
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../../.sources/codex"
mkdir -p "$out/code" "$out/docs"
raw="https://raw.githubusercontent.com/openai/codex/$TAG"
curl -sfL "$raw/codex-rs/core/config.schema.json" -o "$out/code/config.schema.json"
mkdir -p "$out/code/hooks-generated"
gh api "repos/openai/codex/git/trees/$TAG?recursive=1" --jq '.tree[].path' > "$out/tree.txt"
grep '^codex-rs/hooks/schema/generated/' "$out/tree.txt" | while read -r p; do
  curl -sfL "$raw/$p" -o "$out/code/hooks-generated/$(basename "$p")" || echo "failed: $p" >&2
done
# Code files read by build_profile.py for claims the schemas do not carry
while read -r p; do
  mkdir -p "$out/code/src/$(dirname "$p")"
  curl -sfL "$raw/$p" -o "$out/code/src/$p" || echo "failed: $p" >&2
done < "$here/code-files.txt"
while read -r p; do
  mkdir -p "$out/docs/$(dirname "$p")"
  curl -sfL "https://learn.chatgpt.com/docs/$p.md" -o "$out/docs/$p.md" || echo "failed: $p" >&2
done < "$here/pages.txt"
# Plugin packaging docs live on developers.openai.com (not on learn.chatgpt.com)
mkdir -p "$out/docs/dev"
curl -sfL "https://developers.openai.com/plugins/build/plugins.md" -o "$out/docs/dev/plugins-build.md" || echo "failed: plugins-build" >&2
echo "$TAG" > "$out/REVISION"
