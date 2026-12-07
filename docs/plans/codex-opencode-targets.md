# Plan: Codex and OpenCode as implementation targets

Status: proposal by Claude (2026-12-07). **user:** "ja" to building targets for both, Codex first (after the comparison in docs/sources/codex/reference.md and docs/sources/opencode/reference.md).

## Decided by the user

- **user:** Build Codex and OpenCode targets the same way as Pi and Claude Code (validate, build plan, scaffold, conform, app, example, docs).
- **user:** Sonnet for implementation, Haiku for triage and large reads; web research and fact-checks by Sonnet with findings checked, or Opus.

## Sources (pinned)

- Codex: `rust-v0.174.0` (installed locally, latest stable 2026-12-04). Config schema `codex-rs/core/config.schema.json` at that tag (106 top-level keys; `HooksToml` has 14 events) — checked by Claude.
- OpenCode: `anomalyco/opencode` (moved from `sst/opencode`) at `65d023de` (v2.4.5). Config schema `https://opencode.ai/config.json` (50 keys, no `hooks`, no `sandbox`) — checked by Claude. Plugin hooks in `packages/plugin/src/effect/*.ts`; only `tool` `execute.before` can fail a call — checked by Claude.
- Each target gets `docs/sources/<target>/`: a fetch script that downloads the pinned schema(s)/docs into `.sources/<target>/` (gitignored), a build script that produces `<target>-profile.json`, and the committed profile. Core copies the profile to `packages/core/src/catalog/data/targets/<target>.json`; a test asserts equality.

## Proposal by Claude: shared changes

- `TARGET_RUNTIMES` gains `codex`, `opencode`. Control modes reuse existing values: `interactive`; `headless` (`codex exec`, `opencode run`); `sdk`; `rpc` (Codex app-server JSON-RPC, OpenCode HTTP server API). Each profile lists the modes, package sources and scopes it supports; existing `*_unsupported` rules pattern.
- **Strong offline verification:** vendor the pinned config JSON schemas into `.sources` (fetched) and into test fixtures (committed copy), and validate every generated `config.toml` (parsed) / `opencode.json` against them with a JSON Schema validator (use an existing library, e.g. ajv; TOML via an existing library, e.g. smol-toml). If `codex execpolicy check` runs offline, check generated `.rules` with it in a verify script. Never run anything that calls a model or uses the user's accounts.
- Pi and Claude Code outputs must stay byte-identical (Pi snapshot test; add an equivalent Claude Code snapshot first).
- Existing internal blueprints for Codex and OpenCode stay (both are open source); the target profile is about what is configured around the harness.

## Codex target (proposal)

- Files: `config.toml` (user `~/.codex`, project `.codex/config.toml`, profiles, system), `requirements.toml` / managed config (managed scope), `hooks.json` or `[[hooks.<Event>]]`, `.codex/rules/*.rules` (Starlark `prefix_rule`), `.agents/skills/<name>/SKILL.md`, `.codex/agents/*.toml`, `AGENTS.md`, plugins (`plugin.json` + skills/`mcp.json`/hooks), `[mcp_servers.<id>]`, `[otel]`, model providers.
- Mapping: hook → hook entry (14 events, handler `command` or `mcp_tool`); policy/guardrail → approval policy + rules files; sandbox → `sandbox_mode` and permissions; skill, worker/subagent, instructions, mcp, model_gateway, trace as documented; own package → plugin; controller → `codex exec --json` / app-server / SDK.
- Rules `codex_*`: unknown event, block/modify on events that can't, handler type unsupported, unpinned plugin, skill frontmatter, agent TOML fields, rule syntax (basic), approval `never` without sandbox, unsupported scope/control/source.
- Note in plan and conform: hooks need hash trust approval before they run (cannot be pre-trusted by scaffold).

### Codex: built (2026-12-07)

Status of the Codex part. [kode] means checked in the repository's code or tests; [lokal] means run against the installed `codex` 0.174.0 with an empty `CODEX_HOME` and a dead proxy; [docs] means only in the live docs pages.

- [kode] `TARGET_RUNTIMES` has `codex`; profile copy `packages/core/src/catalog/data/targets/codex.json` equals `docs/sources/codex/codex-profile.json` plus this repository's keys (test). Adapter in `packages/core/src/targets/codex/` (profile, rules, plan, scaffold, conform), build plan union and `isCodexPlan`, 20 `codex_*` codes and 4 new `conform_*` codes.
- [kode] The scaffold writes `.codex/config.toml` (only project-honoured keys), `.codex/hooks.json` (never inline), `.codex/rules/default.rules`, `.codex/agents/*.toml`, `.agents/skills/`, `AGENTS.md`, own plugins plus `.agents/plugins/marketplace.json`, controller files, `PLAN.md` and `harness.lock.json`. User-only keys and trust entries are never written; the plan carries them as user-level instructions.
- [kode] Offline checks: every generated TOML and JSON file parses; `config.toml` validates against the vendored `config.schema.json` (ajv) and a misspelt key fails; `hooks.json` validates as `HooksToml`.
- [lokal] `pnpm --filter @harness/core verify:codex`: `codex execpolicy check` (forbidden, prompt, allow, and a rule with a non-matching `match` fails to load), `codex plugin marketplace add .` and `plugin add` for the own plugin, `codex debug prompt-input` shows skills, plugin skill, subagents and `AGENTS.md`, `codex app-server` `hooks/list` returns 4 of 4 hooks with no warnings or errors (all `untrusted`).
- [kode] App: Codex in the Target dialog, hook events and handlers from the profile, packages dialog texts through `packageUi`, "Example: Codex project" (0 errors and 0 warnings in both modes), build plan export; e2e `packages/app/e2e/codex-target.spec.ts`.
- Not verified or not written (open): `--ref` with a raw sha [uverifisert]; `sandbox_mode` and similar keys in an agent file [docs only]; the plugin `.mcp.json` shape (MCP goes to `config.toml`); the runtime effect of `PreToolUse` `updatedInput` (needs a model turn); managed-scope plugins; domain-level network allowlists (permission profiles); third-party plugin install (network). The text conventions for rules and settings (`allow:`, `prompt:`, `forbid:`, `sandbox_mode:`, `approval_policy:`) are a proposal by Claude, not Codex syntax.

## OpenCode target (proposal)

- Files: `opencode.json(c)` (global, project, managed/policies), `.opencode/plugins/*.ts` (`Plugin.define({ id, setup(ctx) })`, hooks via `ctx.<domain>.hook(name, cb)`), `.opencode/agents/*.md`, `.opencode/commands/*.md`, skills (`SKILL.md`), `AGENTS.md` / `instructions[]`, `mcp.servers`, `permissions[]`, `policies[]`.
- Mapping like Pi for code (hook → plugin hook subscription; tool → plugin tool registration or MCP), like Claude Code for files.
- Rules `opencode_*`: unknown hook, block on hooks that can't fail, unsandboxed shell (no built-in sandbox, like Pi), permission/policy syntax, agent/command frontmatter, unpinned package, unsupported scope/control/source.

## Ferdig når / stopp når (Claude's proposal)

- Ferdig når: both targets work end to end, generated configs validate against the pinned schemas, Pi and Claude Code outputs unchanged, `pnpm check` and `pnpm e2e` green, examples validate with 0 errors and 0 warnings.
- Stopp når: a mapping would need undocumented behaviour, or keeping Pi/Claude Code output unchanged needs a design change.
