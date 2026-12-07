# Harness Sketchpad

A visual editor for drawing the architecture of AI agent harnesses: blocks, typed ports, relations, layers and scopes, sub-harnesses and reference blueprints (OpenCode, Pi, Codex and T3 Code). It exports a machine-readable spec, Markdown and Mermaid, and can turn a design into a build plan, a project skeleton and a static conformance check for Pi, Claude Code or Codex.

Current version: **6.0.0** (see [CHANGELOG.md](CHANGELOG.md)). The full documentation is in Norwegian: [README.nb.md](README.nb.md).

## Structure

```
packages/
  core/   Plain TypeScript, no React. Catalog, Zod schema and file format, validation, export, auto-layout.
  app/    The React Flow editor (Vite, Zustand, Tailwind, Radix).
  cli/    `harness`: reads .harness.json and validates it or writes spec, Markdown or Mermaid, for CI and agents.
```

TypeScript (strict), React 19, React Flow, Zod 4 (validation and JSON Schema), elkjs for layout, Dexie/IndexedDB and the File System Access API for storage, Vitest and Playwright for tests, Biome for lint and format.

## Getting started

```sh
pnpm install
pnpm dev            # the editor on http://localhost:5173
pnpm check          # biome + typecheck + unit tests
pnpm e2e            # Playwright
pnpm build          # static build in packages/app/dist
pnpm build:single   # one self-contained HTML file in packages/app/dist-single
```

## CLI

```sh
pnpm harness validate design.harness.json --mode implementation --fail-on warning
pnpm harness spec design.harness.json -o spec.json
pnpm harness markdown design.harness.json -o design.md
pnpm harness mermaid design.harness.json
pnpm harness card design.harness.json       # which of the eight harness components the design describes
pnpm harness plan design.harness.json       # build plan for the target (Pi, Claude Code or Codex)
pnpm harness scaffold design.harness.json --out my-project
pnpm harness conform design.harness.json --dir my-project   # static check of a project against the design
```

Exit code 0 is OK, 1 is a failed validation, 2 is a usage or input error. `--json` gives machine-readable output. `scaffold` never overwrites files without `--force`, and `conform` only reads files.

## Targets

- **Pi:** packages, agents, and where each block runs (in the agent, in a controller around Pi, or in infrastructure).
- **Claude Code:** an opaque block with its documented extension points as ports (instructions, skills, subagents, MCP, permissions, hooks, settings). `verify:claude-code` runs the local `claude plugin validate` on the skeleton, offline and without model calls.
- **Codex:** `.codex/config.toml`, hooks, rules, skills, subagents, `AGENTS.md`, plugins and MCP. `verify:codex` runs the real `codex` binary against the skeleton, offline, without model calls and without touching `~/.codex`.

The facts each target relies on are pinned to a specific version of the tool, and marked by whether they were seen in code or only in documentation. See `docs/sources/`.

## How it was built

Designed and directed by the author, and implemented with Claude Code agents.

## License

MIT, see [LICENSE](LICENSE). One test fixture comes from OpenAI Codex under Apache 2.0, see [NOTICE](NOTICE).
