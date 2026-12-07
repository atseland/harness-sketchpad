# Codex: verified claims, pinned to rust-v0.174.0

Marks: [kode: path@rust-v0.174.0] read in the pinned tag; [docs: url] a live doc page (NOT tag-pinned); [lokal: command] run on codex-cli 0.174.0 with an empty throwaway CODEX_HOME; [uverifisert].
Inputs: `fetch.sh` (into `.sources/codex`), `build_profile.py` -> `codex-profile.json`. `reference.md` (read on main@474d0572) is a lead only.
Doc pages: https://learn.chatgpt.com/docs/<page>.md (list in `pages.txt`) and https://developers.openai.com/plugins/build/plugins.md (plugin packaging).

## Corrections to reference.md

- C1. Project-local denylist is 12 keys in code, not the 10 in the docs: the docs list lacks `responses_api_metadata` and `experimental_realtime_webrtc_call_base_url` [kode: codex-rs/config/src/loader/mod.rs@rust-v0.174.0 PROJECT_LOCAL_CONFIG_DENYLIST]. Code also strips sub-keys (features.*, shell_environment_policy.*, tui.keymap.chat.*) [kode: same file, sanitize_project_config]. reference.md repeats the docs list.
- C2. No schema file exists at the tag for hooks.json, requirements.toml, the agent TOML or plugin.json. The only config schema is config.schema.json; hooks.json content validates as `{hooks: ...}` against its `HooksToml` definition [lokal: ajv spike].
- C3. The schema does not catch a misspelt hook event, and the binary drops it silently (no warning) [lokal: app-server hooks/list, Spike S6]. reference.md did not say this.
- C4. Hook events in the pinned schema are 14: Interrupt, PermissionRequest, PostCompact, PostModelRequest, PostToolUse, PreCompact, PreModelRequest, PreToolUse, SessionEnd, SessionStart, Stop, SubagentStart, SubagentStop, UserPromptSubmit [kode: core/config.schema.json#HooksToml]. Same names as reference.md; confirmed on the tag.
- C5. PostToolUse is feedback-only: `decision:block` replaces the result with the feedback after the tool ran; `updatedMCPToolOutput` is in the output schema but the parser rejects it [kode: hooks/src/engine/output_parser.rs]. So canModify=false for PostToolUse. PreToolUse `updatedInput` only works together with `permissionDecision:"allow"`.
- C6. `PreModelRequest`, `PostModelRequest` and `SessionEnd` have no output schema at all (observation only) [kode: hooks/schema/generated listing].
- C7. Docs pages are live "latest", not the tag. Where code and docs differ, the profile uses the code.
- C8. A local agent file (`~/.codex/agents/*.toml`) has key names name, description, model, model_reasoning_effort, sandbox_mode, developer_instructions [lokal: key names only]. The docs say `sandbox_mode` in an agent file does not override the parent; the loader is not pinned, so this stays [uverifisert in code].
- C9. `codex --strict-config` is rejected by `features` and `mcp` subcommands ("not supported for codex features/mcp") [lokal]; there is no offline unknown-key check in the binary. The JSON schema is the only offline strict check.

## Hooks

| Claim | Mark |
|---|---|
| 14 events; matcher groups; handler `command`, `mcp_tool`, `prompt`, `agent` in schema | [kode: core/config.schema.json#HooksToml, #MatcherGroup, #HookHandlerConfig] |
| `prompt` and `agent` handlers are skipped at load ("not supported yet") | [kode: hooks/src/engine/discovery.rs] + [lokal: S6 warning] |
| `mcp_tool` not run for SessionEnd (skipped with warning) | [kode: discovery.rs] + [lokal: S6] |
| additionalContext only on PreToolUse, PostToolUse, SessionStart, UserPromptSubmit, SubagentStart | [kode: discovery.rs additionalContextLimit guard] + output schemas |
| PreToolUse: deny / legacy block / exit 2 blocks; allow+updatedInput rewrites; ask, approve, continue:false unsupported (hook run fails, tool continues) | [kode: output_parser.rs; pre-tool-use.command.output.schema.json] |
| PermissionRequest: decision.behavior allow|deny; updatedInput/updatedPermissions/interrupt fail closed | [kode: output_parser.rs; permission-request.command.output.schema.json] |
| Stop and SubagentStop: `decision:block` = continue the turn, not reject it | [docs: hooks.md#stop] ; schema has decision enum ["block"] |
| PreCompact `continue:false` stops compaction | [docs: hooks.md#precompact] |
| Matcher: empty/`*` = all; only [A-Za-z0-9_|] = exact list; else regex; bad regex skips group with warning | [kode: hooks/src/engine/matcher.rs] + [lokal: S6] |
| Per-event matcher targets (tool name, trigger, source, agent_type, reason; none for UserPromptSubmit, Stop, Interrupt, model requests) | [docs: hooks.md#matcher-patterns] (code per event not pinned) |
| Non-managed hooks need hash trust before running; new hooks list `trustStatus: untrusted` | [docs: hooks.md#review-and-trust-hooks] + [lokal: S6 trustStatus] |
| hooks.json plus inline [hooks] in one layer: both load, startup warning | [docs] + [lokal: S6 warning] |
| Locations: /etc/codex/hooks.json, $CODEX_HOME/hooks.json, .codex/hooks.json (trusted project), [hooks] tables, requirements.toml [hooks], plugin hooks/hooks.json | [docs: hooks.md#where-codex-looks-for-hooks] |
| Timeout default 600 s; SessionEnd/Interrupt default 1 s, max 3 s | [kode: discovery.rs timeout normalisation] + [docs] |
| Input fields per event | [kode: hooks/schema/generated/*.command.input.schema.json] (in profile) |

## Config, trust, strictness

| Claim | Mark |
|---|---|
| 106 top-level keys; top-level and most nested tables closed (`additionalProperties:false`) | [kode: core/config.schema.json] + [lokal: S3] |
| Hook event names and handler objects are not closed in the schema | [lokal: S3] |
| Project `.codex/` layers load only for trusted projects (trust_level in user config) | [docs: config-advanced.md] + [lokal: S5 a/b] |
| Project config can set everything except the 12 denylisted keys (and listed sub-keys); `approval_policy`, `sandbox_mode`, `hooks`, `mcp_servers`, `features` (minus filtered) are honoured | [kode: loader/mod.rs] + [lokal: S5 sandbox_mode from project config reached the prompt] |
| `approval_policy`: on-request, never, granular{mcp_elicitations, request_permissions, rules, sandbox_approval, skill_approval}; `untrusted`/`on-failure` rejected | [kode: #AskForApproval] + [lokal: S4 'no longer supported'] |
| sandbox_mode: read-only, workspace-write, danger-full-access; built-in profiles :read-only, :workspace, :danger-full-access | [kode: #SandboxMode] ; [docs: permissions.md] |
| Precedence: CLI/-c > project > profile > user > cloud > system > defaults | [docs: config-basic.md#configuration-precedence] |

## Rules, skills, agents

- Rules: `prefix_rule(pattern, decision allow|prompt|forbidden, justification, match, not_match)`; strictest wins; `match` examples are verified at load [docs: agent-configuration/rules.md] + [lokal: S2, S2d]. Locations: `rules/` next to any active config layer, project only if trusted [docs].
- Skills: REPO `.agents/skills` (cwd up to repo root), USER `$HOME/.agents/skills`, ADMIN `/etc/codex/skills`, SYSTEM bundled; SKILL.md frontmatter name + description required; `agents/openai.yaml` optional [docs: build-skills.md]. Skill loader code is not pinned [uverifisert in code].
- Agents: `~/.codex/agents/*.toml`, `.codex/agents/*.toml`; required name, description, developer_instructions; optional model, model_reasoning_effort, model_reasoning_summary, model_verbosity, features.*, skills.* [docs: subagents.md#custom-agents]. `[agents.<name>]` in config.toml takes `config_file`, `description`, `nickname_candidates` [kode: #AgentRoleToml]. Local key-name comparison: C8.

## Plugins

- CLI: `codex plugin add <PLUGIN@MARKETPLACE>` (or `PLUGIN --marketplace M`), `list [--available] [--json]`, `remove`, `marketplace add|list|upgrade|remove`. No `install` subcommand [lokal: S7 help output].
- `marketplace add <SOURCE> [--ref REF] [--sparse PATH]...`; SOURCE is a local path, `owner/repo[@ref]`, HTTPS or SSH git URL [lokal: help; kode: core-plugins/src/marketplace_add/source.rs].
- Pinning: marketplace `--ref` (stored as `marketplaces.<name>.ref`); marketplace.json git entries take `ref` or `sha`; npm entries take `version` [docs: developers.openai.com/plugins/build/plugins.md#marketplace-metadata; kode: #MarketplaceConfig]. `plugin add` has no version/sha argument. Whether `--ref` accepts a raw sha: [uverifisert].
- Manifest: portable root `plugin.json` ($schema agent-plugins.org 1.0.0, `extensions.com.openai`) or legacy `.codex-plugin/plugin.json` [docs: dev plugins.md#plugin-structure; kode: core-plugins/src/manifest.rs RawPluginManifest fields name, version, description, keywords, skills, mcpServers, apps, hooks, interface, extensions]. Local install of a portable `plugin.json` plugin with a skill worked [lokal: S7].
- Plugin hooks need trust review like other non-managed hooks [docs].

## Managed, MCP, control, telemetry

- requirements.toml keys: list in profile `managed.requirementsKeys` (parsed from the docs reference) [docs: config-reference.md#requirementstoml]; locations and precedence (system < cloud < legacy managed_config.toml < macOS MDM) [docs: managed-configuration.md#locations-and-precedence]. The requirements loader code is large and was not read beyond the loader comment [kode: loader/mod.rs].
- MCP: `[mcp_servers.<id>]`, closed schema; stdio (command, args, env, cwd) and streamable HTTP (url, bearer_token_env_var, http_headers) [kode: #RawMcpServerConfig]. `codex mcp-server` removed [docs: mcp-server.md].
- Control: `codex exec` flags [lokal: codex exec --help]; `--json` JSONL events thread.started, turn.*, item.*, error [docs: non-interactive-mode.md]; `codex app-server --listen stdio://|ws://|unix://|off` JSON-RPC [docs: app-server.md] and used in S6 [lokal]; SDKs `@openai/codex-sdk`, `openai-codex` [docs: codex-sdk.md].
- Telemetry: `[otel]` keys and exporter kinds from [kode: #OtelConfigToml]; otel is project-denylisted [kode: loader/mod.rs].

## Spike (offline)

Setup: scratch dir with `proj/.codex/config.toml` (model, approval_policy="on-request", sandbox_mode="workspace-write", [features] hooks, [mcp_servers.docs], one `[[hooks.PreToolUse]]` command hook), `.codex/hooks.json` (one Stop hook), `.codex/rules/default.rules` (two prefix_rule), `AGENTS.md`. Every codex command ran with `CODEX_HOME` set to an empty throwaway dir (plus a `[projects."<proj>"] trust_level="trusted"` entry where noted) and a dead proxy (`HTTPS_PROXY=http://127.0.0.1:9`). No `codex exec`, interactive codex, login or model call.

- S1. Libraries: `ajv@8.20.0`, `smol-toml@1.9.1` added as devDependencies of @harness/core (not previously in the repo). Ajv: `new Ajv({allErrors:true, strict:false})` plus `addFormat(f,true)` for the 8 numeric formats in the schema (uint, int32, uint16, int64, uint8, uint64, double, uint32); unknown formats otherwise throw at compile time [docs: ajv strict-mode.md via Context7].
- S2. `codex execpolicy check --pretty --rules .codex/rules/default.rules -- git push origin main` -> decision forbidden with justification; `-- gh issue view 5` -> prompt (union pattern); `-- ls -la` -> `{"matchedRules":[]}`. All exit 0.
- S2d. Bad files: `pattern=[]` -> exit 1 "pattern cannot be empty"; `decision="nope"` -> exit 1 "invalid decision"; a `match` example that no rule matches -> exit 1 "expected every example to match at least one rule".
- S3. smol-toml `parse` of config.toml, then ajv against `config.schema.json`: config.toml VALID; hooks.json as `{hooks: ...}` VALID. Negative cases: unknown top-level key INVALID (additionalProperties); unknown key in [features], [sandbox_workspace_write], [mcp_servers.x] INVALID; `approval_policy="untrusted"` and `"on-failure"` INVALID; command hook without `command` INVALID. NOT caught: misspelt hook event (`PreToolUze`), unknown key inside a hook handler, `type="prompt"` with extra fields.
- S4. `codex mcp list` in a trusted project listed server `docs` from project config (config loads, exit 0). With `approval_policy = "untrusted"`: `Error: failed to load configuration ... approval_policy = "untrusted" is no longer supported`. Broken TOML: `Error parsing project config file ... TOML parse error`. Unknown top-level key and denylisted keys (`model_provider`, `otel`): no error and no warning printed by this command.
- S5. `codex debug prompt-input hi` (offline, exit 0, JSON array of model-visible messages). (a) trusted project with sandbox_mode="workspace-write": developer message says `sandbox_mode is workspace-write`, and AGENTS.md text is present. (b) same project, untrusted CODEX_HOME: project layer ignored (sandbox read-only, different prompt). (c) project sandbox_mode="read-only"/approval "never" changed the message accordingly. Rules and hooks do not appear in this output.
- S6. `codex app-server` over stdio: send `initialize`, `initialized`, then `hooks/list {cwds:[proj]}` (driver: ~25 lines of python3 using subprocess and json). Result for a project with the good hooks plus bad ones: two hooks listed (config.toml PreToolUse, hooks.json Stop), both `source: project`, `trustStatus: "untrusted"`, with sha256 `currentHash`; warnings: both hooks.json and config.toml in one layer; `invalid matcher "("`; `skipping prompt hook ... not supported yet`; `skipping MCP tool hook ... SessionEnd MCP hooks are not supported`; `errors: []`. The misspelt `[[hooks.PreToolUze]]` produced no hook and no warning.
- S7. Plugins in a throwaway CODEX_HOME: `codex plugin marketplace add <dir> --json` -> marketplaceName spike-mkt; `codex plugin add demo@spike-mkt --json` -> installed at `$CODEX_HOME/plugins/cache/spike-mkt/demo/1.0.0`; `codex plugin list --json` -> installed, enabled; config.toml gained `[marketplaces.spike-mkt]` (source_type, source) and `[plugins."demo@spike-mkt"] enabled = true`. Plugin was a portable `plugin.json` with one skill, marketplace file `.agents/plugins/marketplace.json` with `source: {source: local, path: ./plugins/demo}`.
- S8. Not run: `codex doctor` was run once with the dead proxy (config.load ok, mcp.config ok, network checks fail as expected); it lists no hooks, so it adds nothing. `codex debug app-server` subcommands were not run (may start a turn).

Not verifiable offline: that a trusted hook actually executes and that `updatedInput` is honoured at runtime (needs a model turn); hook trust approval flow (interactive).
