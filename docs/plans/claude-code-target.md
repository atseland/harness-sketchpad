# Plan: Claude Code as a second implementation target

Status: proposal by Claude (2026-12-07), approved in principle by the user ("ja" to building the Claude Code target like Pi). Choices below are Claude's proposals unless marked **user**.

## Decided by the user

- **user:** Claude Code is closed source. We do not guess how it is built. It is a node we cannot drill into; we only build around it.
- **user:** Build it the same way as the Pi target (validate, build plan, scaffold, conform, app, example, docs).
- **user:** Sonnet for implementation, Haiku for triage and large reads; web research and fact-checks by Sonnet with findings checked, or Opus.

## Sources (committed)

- `docs/sources/claude-code/reference-verified.md`: documented extension surface with `[docs: url]` / `[unverified]` marks.
- `docs/sources/claude-code/claude-code-profile.json`: machine-readable profile (34 hook events, 180 settings keys, 53 built-in tools, plugin/marketplace/MCP/memory/sandbox/headless/SDK/gateway/telemetry).
- `docs/sources/claude-code/fetch.sh` + `pages.txt` fetch the doc pages into `.sources/claude-code/` (gitignored); `build_profile.py` rebuilds the JSON from them.
- Hook `canBlock` column checked by Claude against the exit-code table in hooks.md (2026-12-07). Only documented facts may be encoded. Leave unread surfaces (mods, agent teams, workflows, channels, remote control) out.

## Status (checked against the code 2026-12-07)

Marks: **[kode: built]** found in the code; **[kode: not built]** searched for and absent; **[docs]** only stated in a doc.

## Phase A: target adapter seam (own commit, no behaviour change)

1. **[kode: built]** (`packages/core/test/pi-snapshot.test.ts`, `test/fixtures/pi-snapshot`) Before touching code: save `harness plan --json`, `harness plan` (Markdown) and `harness scaffold` output for the Pi example as a test fixture snapshot. After the refactor the Pi output must be byte-identical.
2. **[kode: built]** (`targets/adapter.ts`, `targets/pi/`, `targets/claude-code/`) One adapter per runtime, dispatched on the project's `target.runtime` (`adapterFor(p.target)`). The adapter methods take the project `p`, not a target: the dispatchers read `p.target`, so the target is **not** passed explicitly to adapters. A per-agent runtime override would need an explicit target/runtime argument on the adapter methods and dispatchers; that is not built:
   `TargetAdapter = { runtime, profile, rules(p, mode), artifactKind(node), fieldOptions(type, key), plan(p, mode), planMarkdown(plan), scaffold(p), conform(p, fs) }`.
   Move Pi code into `packages/core/src/targets/pi/`. Shared envelope only: summary, agents, issues, build order, open questions, lock fingerprint. Do not stretch Pi's `PlanPackage` (handlers/tools/commands) to fit Claude Code.
3. **[kode: built]** (`constants.ts`) Widen format enums instead of adding parallel fields (no existing user files to stay compatible with, see memory note "ingen filer å være kompatibel med"; v6 stays):
   - `TARGET_RUNTIMES`: `pi`, `claude-code`.
   - `Package.source`: add `marketplace`; optional `Package.marketplace?: string` (marketplace source, e.g. `github:owner/repo` with ref).
   - `Package.scope`: add `user`, `local`, `managed` (Pi keeps `global`/`project`; target rules flag scopes that don't apply).
   - `ControlMode`: add `headless` (`claude -p` with json/stream-json). Target rules flag modes that don't apply (`rpc` on Claude Code, `headless` on Pi).

## Phase B: Claude Code adapter

- **[kode: built]** Profile data in `packages/core/src/catalog/data/targets/claude-code.json` (copied from the committed source JSON; a test asserts they are equal).
- **[kode: built]** **Opaque block** `claude_code` (role agent): ports for the documented surfaces (task in; instructions, skills, subagents, MCP tools, permissions, hooks, settings in; result, hook events, telemetry out). Catalog flag `opaque: true`; no subgraph, no Drill in, inspector says it is closed source and lists the documented extension points. Blueprint "Claude Code" = this single node with its interface, no internals. The example contains no agent-loop/compaction/context-assembly nodes placed inside it. E2E asserts there is no Drill in, for the example and for inserting the blueprint (the blueprint is placed as the bare node, never inside a subharness: `insertOpaqueBlueprint`, used by the app and by the `insert_blueprint` proposal op).
- **[kode: built]** Mapping (documented only; `mapping` and `fileKinds` in `targets/claude-code.json`, `targets/claude-code/plan.ts`):
  - hook → settings `hooks.<Event>[]` entry: matcher + handler (`command`, `http`, `mcp_tool`, `prompt`, `agent`); command stubs read stdin JSON and use exit 2 / JSON output per event.
  - skill and command → `.claude/skills/<name>/SKILL.md` (commands are merged into skills).
  - worker / subagent → `.claude/agents/<name>.md`.
  - instructions → `CLAUDE.md` / `.claude/rules/` (AGENTS.md only read when no CLAUDE.md exists: warn).
  - mcp → `.mcp.json`; tool with runsIn agent → must come from an MCP server or the SDK (no register API): rule.
  - policy / guardrail → permission rules (`allow`/`ask`/`deny`, `Tool(specifier)` syntax) in settings.
  - sandbox → built-in `sandbox` settings (off by default); egress_proxy → sandbox network / proxy env; model_gateway → `ANTHROPIC_BASE_URL` etc.; trace/metrics → OTel env.
  - controller → Agent SDK `query()` or `claude -p --output-format stream-json`.
  - own package → plugin (`.claude-plugin/plugin.json`, component dirs) in a local marketplace; third-party → `claude plugin install <plugin>@<marketplace> -s <scope>` + `enabledPlugins` / `extraKnownMarketplaces`.
- **[kode: built]** Rules `cc_*` (Sketch/Implementation severities like Pi): unknown hook event; block/modify output wired on an event that can't; matcher on an event without matcher; handler type missing; unpinned third-party plugin; skill name characters; subagent without description; permission rule syntax; shell tools without `sandbox.enabled`; agent tool not built in and not from MCP; built-in tool the docs mark absent by default (`cc_tool_absent_by_default`, Glob and Grep, flagged only when Bash is also listed, because tools-reference.md says a subagent without Bash gets them back); AGENTS.md hidden by CLAUDE.md; unsupported scope/control mode.
- **[kode: built]** Build plan, scaffold, conform as for Pi, with Claude Code sections. Conform is static.
- **[kode: built]** (`pnpm --filter @harness/core verify:claude-code`, skips when `claude` is absent) Offline check: if the local `claude` CLI has a plugin/marketplace validate command, run it on the scaffold output in tests or a script, offline only. Never run `claude -p` against the user's account in tests.
- **[kode: built]** App: Target dialog gets Claude Code; field options from the profile (hook events, handler types); package dialog shows marketplace fields for Claude Code; example "Claude Code project" under Templates.
- **[kode: built]** Docs: `docs/claude-code-target.md`, CHANGELOG. README mentions the target in the CLI section.

## Ferdig når / stopp når (Claude's proposal)

- Ferdig når: Claude Code target works end to end (validate, plan, scaffold, conform, app, example, docs), Pi output is byte-identical to the snapshot, `pnpm check` and `pnpm e2e` are green, and the scaffold passes the local validate command if one exists.
- Stopp når: keeping Pi byte-identical needs a format or design change, or a mapping would need undocumented Claude Code behaviour.
