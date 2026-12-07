#!/bin/sh
# Fetch OpenCode sources pinned to commit 65d023de (package version 2.4.5, dev branch; not the v2.4.5 tag commit) into .sources/opencode (gitignored). Never dev/main.
# Code files AND doc pages (MDX in the repo, services/site/src/docs/content) come from the pinned commit via
# raw.githubusercontent, so the docs are pinned too. The live schema https://opencode.ai/config.json is NOT versioned
# per commit: it is saved only to diff against the schema the pinned code generates (see reference-verified.md).
set -e
SHA=65d023de3aa8f407743901e12e521d0ea9bcccab
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../../.sources/opencode"
mkdir -p "$out/code" "$out/docs"
raw="https://raw.githubusercontent.com/anomalyco/opencode/$SHA"
gh api "repos/anomalyco/opencode/git/trees/$SHA?recursive=1" --jq '.tree[].path' > "$out/tree.txt"
# Code files read by build_profile.py
while read -r p; do
  mkdir -p "$out/code/$(dirname "$p")"
  curl -sfL "$raw/$p" -o "$out/code/$p" || echo "failed: $p" >&2
done < "$here/code-files.txt"
# Built-in tool plugins (tool names are read from `export const name`)
grep -E '^packages/core/src/tool/plugin/[^/]+\.ts$' "$out/tree.txt" | while read -r p; do
  mkdir -p "$out/code/$(dirname "$p")"
  curl -sfL "$raw/$p" -o "$out/code/$p" || echo "failed: $p" >&2
done
# Doc pages (pinned MDX)
while read -r p; do
  mkdir -p "$out/docs/$(dirname "$p")"
  curl -sfL "$raw/services/site/src/docs/content/$p.mdx" -o "$out/docs/$p.mdx" || echo "failed: $p" >&2
done < "$here/pages.txt"
# Live schema, for the live-vs-pinned diff only
curl -sfL "https://opencode.ai/config.json" -o "$out/live-config.schema.json" || echo "failed: live schema" >&2
echo "$SHA" > "$out/REVISION"
