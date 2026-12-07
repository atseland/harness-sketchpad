# Claude Code: documented extension surface (verified)

Docs fetched 2026-12-06 from https://code.claude.com/docs/en/<page>.md. Closed source: only documented interfaces appear here. Tag legend: `[docs: <url>#<section>]` = found in a fetched page; `[unverified]` = not found in any fetched page (kept only where useful as a lead). Base URL for short cites: `B = https://code.claude.com/docs/en/`.

Pages fetched into this folder: 83 files (about 80 distinct pages; plugins-reference.md and plugins/manifest-reference.md are identical). Pages I actually read in part or in full (by section, not end to end for the big ones): hooks, settings, settings-reference (index + permissions/sandbox/memory keys), managed-settings, server-managed-settings (head), cli-reference, headless, permissions, permission-modes, tools-reference, skills, sub-agents, mcp, memory, sandboxing, output-styles, statusline, keybindings, devcontainer, gitlab-ci-cd, github-actions (inputs table), network-config, env-vars (greps), plugins/manifest-reference, plugins/marketplace-reference, plugins/cli-reference, plugins/loading, plugins/components (headings), plugins/mods/overview, plugins/mods/reference (files), monitoring-usage, llm-gateway, llm-gateway-connect, llm-gateway-protocol, agent-sdk/overview, agent-sdk/typescript (Options, plugin_errors), agent-sdk/python (options list, greps), agent-sdk/hooks, agent-sdk/plugins, agent-sdk/permissions, agent-sdk/subagents, agent-sdk/sessions (head), agent-sdk/custom-tools (head + approval section), workflows (head), agent-teams (head), llms.txt. That is about 48 pages read; the other fetched files were only grepped or not opened (agent-sdk/{mcp,skills,configuration,claude-code-features,observability,cost-tracking,agent-loop}, plugins/{overview,install,create,dependencies,publish,host-marketplace,org,security}, plugins/mods/{events,api,interface,admin,test,troubleshoot,gallery,create}, managed-mcp, features-overview, commands, hooks-guide, mcp-quickstart, worktrees, claude-directory, model-config, agents, gateways, llm-gateway.md beyond the head).

## Corrections vs reference.md

| # | reference.md said | Docs say |
|---|---|---|
| 1 | PreToolUse add-context: "permissionDecisionReason only" | `hookSpecificOutput.additionalContext` is accepted and lands next to the tool result. `permissionDecisionReason` is the reason (shown to Claude on deny, to the user on ask, debug log only on allow/defer). [docs: B hooks.md#pretooluse-decision-control] |
| 2 | PostToolUse `updatedToolOutput` documented for SDK only, CLI UNVERIFIED | Documented in the CLI hooks reference: `hookSpecificOutput.updatedToolOutput` (must match the tool's output shape), plus `updatedMCPToolOutput` (MCP only, prefer the former) and `classifierContext` (auto-mode classifier note, v2.1.236+). Only changes what Claude sees; the tool already ran. [docs: B hooks.md#posttooluse-decision-control] |
| 3 | PostToolUseFailure `additionalContext` UNVERIFIED | Documented: `hookSpecificOutput.additionalContext`. [docs: B hooks.md#posttoolusefailure-decision-control] |
| 4 | PermissionRequest `updatedInput` UNVERIFIED | Documented: `hookSpecificOutput.decision` = `{behavior: allow\|deny, updatedInput (allow), updatedPermissions (allow), message (deny), interrupt (deny)}`. [docs: B hooks.md#permissionrequest-decision-control] |
| 5 | UserPromptSubmit `additionalContext` UNVERIFIED | Documented, plus `sessionTitle` and `suppressOriginalPrompt`. The prompt itself cannot be rewritten. UserPromptExpansion also takes `additionalContext`. [docs: B hooks.md#userpromptsubmit-decision-control] |
| 6 | SubagentStart: no add-context ("stderr to user") | Can add context: `hookSpecificOutput.additionalContext` goes into the subagent's context before its first prompt. It still cannot block (exit 2 only shows stderr). [docs: B hooks.md#subagentstart-input] |
| 7 | PostToolBatch context "via decision reason" | `hookSpecificOutput.additionalContext` is injected once before the next model call. `decision: "block"`, `continue: false` or exit 2 stop the loop. [docs: B hooks.md#posttoolbatch-decision-control] |
| 8 | PreModelSwitch: block only | Also accepts `hookSpecificOutput.permissionDecision` allow\|deny\|ask (`ask` only prompts in interactive `/model`, elsewhere it is a refusal); no defer/updatedInput/additionalContext. A hook that times out blocks the switch. [docs: B hooks.md#premodelswitch-decision-control] |
| 9 | Exit-2 table and matcher table omitted DirectoryAdded | DirectoryAdded: matcher `slash_command\|register_repo_root`; exit 2 cannot block (stderr to debug log). Matchers also exist for UserPromptExpansion (command name), PreSkillShellCommand (`Bash`/`PowerShell`), PermissionDenied (tool name), StopFailure (error type). [docs: B hooks.md#matcher-patterns] |
| 10 | `CLAUDE_ENV_FILE` UNVERIFIED | Documented and restricted: available to SessionStart, Setup, CwdChanged and FileChanged hooks only. [docs: B hooks.md#persist-environment-variables] |
| 11 | `defer` semantics UNVERIFIED on CLI | Honored only in `-p` mode and only when Claude makes a single tool call in the turn; turn ends with `stop_reason: "tool_deferred"`; caller reads `deferred_tool_use`, then `claude -p --resume <id>`. Ignored (warning) in interactive sessions. [docs: B hooks.md#defer-a-tool-call-for-later] |
| 12 | SDK hook event parity UNVERIFIED | Python SDK callbacks cover only PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit, Stop, SubagentStart, SubagentStop, PreCompact, PermissionRequest, Notification. All other events are TypeScript-only. [docs: B agent-sdk/hooks.md#available-hooks] |
| 13 | macOS path for managed-settings.json and `managed-settings.d/` UNVERIFIED | macOS `/Library/Application Support/ClaudeCode/managed-settings.json`; Linux/WSL `/etc/claude-code/managed-settings.json`; Windows `C:\Program Files\ClaudeCode\managed-settings.json`; optional `managed-settings.d/*.json` beside it. Also MDM (plist/HKLM) and server-managed. By default only the highest-ranked managed source applies (remote > MDM > files > HKCU), unless `managedSourcesBehavior: "merge"` (v2.1.242+). [docs: B managed-settings.md#how-claude-code-combines-managed-sources] |
| 14 | `claude plugin install` syntax UNVERIFIED | `claude plugin install <plugin>[@<marketplace>] [-s/--scope user\|project\|local] [--config k=v] [--marketplace <source>] [-y] [--accept-command <sha256>] [--json]`; `i` alias; default scope `user`. Refused without TTY unless `-y`/`--accept-command` when the marketplace entry runs an install command; `-y` is ignored when run through Claude's Bash tool. [docs: B plugins/cli-reference.md#plugin-install] |
| 15 | `sandbox.autoAllowBashIfSandboxed` type/default UNVERIFIED | Boolean, default `false` (was `true` before v2.1.324). `sandbox.enabled` default `false`. [docs: B settings-reference.md#sandbox-autoallowbashifsandboxed] |
| 16 | Status line `model`/`cost` fields UNVERIFIED | `model.id`, `model.display_name`, `cost.total_cost_usd` (client-side list-price estimate) are documented. [docs: B statusline.md] |
| 17 | Auto memory location key UNVERIFIED | `autoMemoryDirectory` (any settings scope). Default `~/.claude/projects/<project>/memory/`. [docs: B memory.md#storage-location] |
| 18 | "AGENTS.md can be read in place of or alongside CLAUDE.md" | Default: AGENTS.md is read only when there is no CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md in cwd or any ancestor (v2.1.277+). Change via `/config` "Project instructions" or `pluginConfigs["cc-plugin-agents-md@builtin"].options.instructionFiles` = `claude-md-or-agents-md` (default) \| `claude-md-and-agents-md` \| `claude-md` \| `managed-only`. A personal CLAUDE.local.md therefore hides AGENTS.md by default. [docs: B memory.md#agentsmd] |
| 19 | Imports: no depth stated | Max depth four hops; paths relative to the importing file. [docs: B memory.md#import-additional-files] |
| 20 | plugin.json `version` vs marketplace entry `version` unspecified | plugin.json wins over the entry (validate warns). With neither, version = 12-char commit SHA for github/url/git-subdir/relative-in-git, sha256 for archive, `unknown` for npm/non-git. [docs: B plugins/loading.md#how-claude-code-computes-the-version] |
| 21 | `--output-format stream-json` "requires --verbose" | headless.md says to use stream-json "with `--verbose` and `--include-partial-messages`" and every example passes `--verbose`; no sentence states it as a hard requirement. Only `--include-partial-messages` is stated to require `--print` plus stream-json. Downgrade to [unverified as a requirement]. [docs: B headless.md#stream-responses], [docs: B cli-reference.md#cli-flags] |
| 22 | `agent` hook: "same fields" as prompt | Same fields except no `continueOnBlock`. `prompt` hooks have `continueOnBlock`; `$ARGUMENTS` is appended if absent. Agent hooks are experimental. [docs: B hooks.md#agent-hook-configuration] |
| 23 | `settings.local.json` "auto-gitignored" | Claude Code adds it to the user's global git excludes the first time it writes the file; a hand-made file must be gitignored manually. [docs: B settings.md#keep-personal-settings-out-of-a-repository] |
| 24 | Reference had no mention of mods | A "mod" is a plugin whose hooks module (JS/TS, `register(on, options)`) runs inside Claude Code. See section 5b. [docs: B plugins/mods/overview.md] |
| 25 | Reference listed built-in tools only partially / not at all | Full table has about 53 tools (see JSON). `Glob` and `Grep` are absent by default on macOS/Linux/WSL; `TaskOutput` removed v2.1.277; `TodoWrite` disabled by default in favour of Task* tools. [docs: B tools-reference.md] |
| 26 | SDK hook `onFailure` "(TS)" | Section "Block the action when a callback fails" exists in agent-sdk/hooks.md; exact option name not re-verified. [unverified] |
| 27 | `bypassPermissions`: "skip prompts; protected paths still prompt" | Bypass disables prompts AND safety checks, "including writes to protected paths". What still prompts or denies in every mode, bypass included: explicit ask rules, deny rules, `AskUserQuestion` and MCP tools marked `requiresUserInteraction`, recognized `rm`/`rmdir` critical-path removals, connector tools the org set to `ask`, first file transfer to a connector, cross-session messaging safeguards, and reads/writes outside the working directories when `permissions.blockReadsOutsideWorkingDirectories`/`blockWritesOutsideWorkingDirectories` is on. In interactive terminal sessions where bypass is available, plan mode's edit blocks are not reliable. [docs: B permission-modes.md#actions-no-mode-auto-approves], [docs: B permission-modes.md#skip-all-checks-with-bypasspermissions-mode] |
| 28 | Sandbox protected write paths: `.claude/`, `.mcp.json`, shell startup files, `.gitconfig`, `.git/hooks`, `.git/config`, `~/.claude` | Close but not the same: in cwd and ancestors the `.claude` settings files plus `.claude/skills|agents|commands|hooks` and `.mcp.json`; in cwd only shell startup files, `.gitconfig`, `.vscode`, `.idea`, and `hooks`/`config` inside `.git`; bare-repo files `HEAD`/`objects`/`refs`; in `~/.claude` (or `CLAUDE_CONFIG_DIR`) most contents plus `~/.claude.json` and `.credentials.json`. `filesystem.disabled` turns the protection off; so does nothing else (an `allowWrite` entry does not). [docs: B sandboxing.md#protected-paths] |
| 29 | SDK permissions page not fetched | SDK evaluation order: 1 hooks, 2 deny rules, 3 ask rules (reach `canUseTool` even in bypass), 4 permission mode, 5 allow rules, 6 `canUseTool` (skipped in `dontAsk`). A hook `allow` does not skip deny/ask rules. Subagents inherit plan/acceptEdits/auto/bypassPermissions from the main session; Claude Code never applies a subagent-level `bypassPermissions`. [docs: B agent-sdk/permissions.md#how-permissions-are-evaluated] |
| 30 | SDK subagents page not fetched | `AgentDefinition` fields: description, prompt (required); tools, disallowedTools, model, skills (first 32 preloaded), memory, mcpServers, initialPrompt, maxTurns, autoCompactWindow, background, omitClaudeMd, effort, permissionMode. `tools` does not pre-approve. Subagents run in the background by default (`status: "async_launched"`). Caps: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` (default 3), `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (default at least 20, error `Concurrent subagent limit reached`), `maxBudgetUsd`/`max_budget_usd` (counts subagents, error `Budget limit reached`). TS `env` replaces the subprocess environment, Python `env` merges. [docs: B agent-sdk/subagents.md#agentdefinition-configuration], [docs: B agent-sdk/subagents.md#cap-subagent-depth-concurrency-and-spend] |
| 31 | `plugin_errors` / `mcp_server_errors` `type` enum open | `plugin_errors[]` = `{plugin, type, message, path?}`; `type` is an open set (examples `path-not-found`, `manifest-validation-error`). `mcp_server_errors[]` type examples `unknown_type`, `url_missing_type`, `invalid_config`, `reserved_name`. Unknown values should be treated as generic. [docs: B agent-sdk/typescript.md#sdksystemmessage], [docs: B headless.md#read-session-metadata] |
| 32 | Provider env vars "gitlab-ci-cd.md, env-vars.md (partial)" | `CLAUDE_CODE_USE_BEDROCK`, `AWS_BEARER_TOKEN_BEDROCK`, `ANTHROPIC_VERTEX_PROJECT_ID`, `ANTHROPIC_FOUNDRY_API_KEY`, `CLAUDE_CODE_USE_FOUNDRY`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_PROCESS_WRAPPER` appear in env-vars.md; `CLOUD_ML_REGION` appears only in gitlab-ci-cd.md (not env-vars.md). Provider setup pages (amazon-bedrock, google-vertex-ai, microsoft-foundry) were not fetched. [docs: B env-vars.md] |
| 33 | Piped stdin cap "10 MB" | Docs say "capped at 10MB"; over the cap Claude Code exits non-zero with an error. [docs: B headless.md#pipe-data-through-claude] |
| 34 | Skill name rule: "Open" | Refused characters: zero-width/control, private-use/unassigned, bidi, blanks other than one plain space, `<`, `>`. No length or case rule is stated. A refused directory/file name stops a skill or command loading; in a plugin the characters become hyphens. [docs: B skills.md#characters-a-skill-name-cant-hold] |
| 35 | Server-managed settings not fetched | Teams/Enterprise plans, Owner role, fetched at startup and refreshed hourly; endpoint-managed (MDM/file) is the stronger option; endpoint settings do not reach cloud sessions. [docs: B server-managed-settings.md#choose-between-server-managed-and-endpoint-managed-settings] |

Every other claim in reference.md is listed in Appendix A with a status. No claim was silently dropped.

## 0. Scopes and precedence

- Settings precedence, highest first: managed, `--settings` (CLI), `.claude/settings.local.json`, `.claude/settings.json`, `~/.claude/settings.json`. List keys such as `permissions.allow` merge across files; `fallbackModel`, `modelPicker`, `availableModels` (managed), `modelSettings` have their own non-merging rules. [docs: B settings.md#settings-precedence]
- Env vars are not a level; per-pair rules (e.g. `ANTHROPIC_MODEL` beats the `model` key). [docs: B settings.md#settings-precedence]
- Restrictive values honored from lower scopes despite managed settings: `disableClaudeAiConnectors`, `enableArtifact:false`, `isolatePeerMachines`, `permissions.blockReadsOutsideWorkingDirectories`, `permissions.blockWritesOutsideWorkingDirectories`, `permissions.denyInsteadOfPrompting` (user/--settings), `autoMode.classifyAllShell`, `remoteControlAtStartup:false`, `crossSessionInbound`, `useAutoModeDuringPlan:false`, `syncClaudeAiSkills:false`, `syncClaudeAiPlugins:false`, `maxEffortLevel` (lowest cap). [docs: B settings.md#exceptions-to-managed-settings-precedence]
- `permissions.defaultMode` `auto` and `bypassPermissions` do not take effect from project or local settings. [docs: B settings-reference.md#permissionsdefaultmode]
- Settings index has 255 rows; 50 are Managed-only (list in JSON `managedOnlyKeys`), 31 "User or managed", 12 live in `~/.claude.json` (Global config). [docs: B settings-reference.md#settings-index]
- Cloud sessions do not read local `~/.claude/settings.json`. [docs: B hooks.md#hook-locations]

## 1. Hooks (34 events)

Structure: event, matcher group, handler list. Locations: user/project/local settings, managed policy, plugin `hooks/hooks.json` (and `hooks` in plugin.json), skill frontmatter, subagent frontmatter. Hook entries merge across levels; identical handlers in several files run once; `disableAllHooks` outside managed cannot disable managed hooks; `allowManagedHooksOnly` limits to managed (plugins force-enabled in managed `enabledPlugins` exempt); `allowedHttpHookUrls`, `httpHookAllowedEnvVars` limit HTTP hooks; `strictPluginOnlyCustomization` can lock hooks to plugins/managed. [docs: B hooks.md#hook-locations]

Handlers (types: command, http, mcp_tool, prompt, agent): fields in JSON `hookHandlerTypes`. Defaults: timeout 600 s command/http/mcp_tool, 30 s prompt, 60 s agent; lowered to 30 s on UserPromptSubmit/PreModelSwitch/PostModelSwitch and 10 s on MessageDisplay; SessionEnd shares a 1.5 s budget (raised to per-hook timeout, max 60 s). Matching hooks run in parallel (max 12 prompt/agent at once). `async` is command-only and cannot block. `mcp_tool` hooks are skipped on launch-time SessionStart and on Setup. `onFailure: "block"` (v2.1.295+, mcp_tool v2.1.328+) turns hook failure/timeout into the event's exit-2 behavior; no effect on Stop, SubagentStop, TaskCompleted, TeammateIdle or async hooks. Without it a failed/timed-out PreToolUse hook does NOT block. [docs: B hooks.md#hook-handler-fields], [docs: B hooks.md#block-the-action-when-a-hook-fails]

Exit codes: 0 = success (JSON on stdout parsed; plain text becomes context on UserPromptSubmit, UserPromptExpansion, SessionStart, PostModelSwitch, and compaction instructions on PreCompact); 2 = blocking error where the event can block (stderr is the reason); other = non-blocking error. With exit 2, a PreToolUse call stays blocked even if JSON says allow. Missing-script heuristic: on Stop, SubagentStop, TaskCompleted, TeammateIdle and a plugin's UserPromptSubmit, blank stdout plus stderr containing "No such file"/"can't open" makes exit 2 non-blocking. [docs: B hooks.md#exit-code-output]

Universal JSON fields: `continue`, `stopReason`, `suppressOutput` (no effect), `systemMessage`, `terminalSequence` (OSC 0/1/2/9/99/777 and BEL only). `additionalContext`/`systemMessage`/`initialUserMessage`/plain stdout capped at 10,000 chars (overflow written to a file, 2,000-char preview). [docs: B hooks.md#json-output]

Can block vs feedback only (summary of JSON `hookEvents`):
- Real block (action prevented): PreToolUse, PermissionRequest (via `decision.behavior: deny`, not exit 2), UserPromptSubmit, UserPromptExpansion, PreSkillShellCommand, PostToolBatch (stops loop before next model call), Stop and SubagentStop (prevent stopping, i.e. force continuation), TeammateIdle, TaskCreated, TaskCompleted, ConfigChange (not policy_settings), PreCompact, PreModelSwitch, Elicitation, ElicitationResult (becomes decline), WorktreeCreate and WorktreeRemove (non-zero exit fails).
- Feedback only (action already happened): PostToolUse, PostToolUseFailure (exit 2 / `decision: block` only show reason to Claude), PermissionDenied (only `retry`), SubagentStart, SessionStart, SessionEnd, PostCompact, PostModelSwitch, CwdChanged, FileChanged, DirectoryAdded.
- No effect at all from exit code/JSON: Setup, Notification, InstructionsLoaded, StopFailure (except `terminalSequence`), MessageDisplay (display text only).
[docs: B hooks.md#exit-code-2-behavior-per-event]

Can modify: PreToolUse `updatedInput`; PermissionRequest `decision.updatedInput`/`updatedPermissions`; PostToolUse `updatedToolOutput`; MessageDisplay `displayContent` (display only); WorktreeCreate returns the path; Elicitation/ElicitationResult `action`+`content`. UserPromptSubmit cannot rewrite the prompt. PreSkillShellCommand cannot change a command. [docs: B hooks.md#decision-control]

Permission interplay: PreToolUse hook decisions do not bypass rules; deny and ask rules still apply after a hook returns allow. A blocking hook (exit 2) stops the call before permission rules are evaluated. [docs: B permissions.md#precedence-among-rules-hooks-and-mods]

Common input fields: `session_id`, `prompt_id`, `transcript_path`, `cwd`, `scratchpad_dir` (v2.1.257+), `permission_mode`, `effort.level`, `hook_event_name`, `agent_id`, `agent_type`; `model` on SessionStart only. Per-event fields: see JSON `inputFields` (taken from the documented examples). [docs: B hooks.md#common-input-fields]

Prompt/agent hook response: `{ok, reason, impossible}`; per-event meaning of `ok:false` in hooks.md "Response schema" (e.g. PreToolUse deny ends the turn unless `continueOnBlock: true`). [docs: B hooks.md#response-schema]

Env: `CLAUDE_PROJECT_DIR`, `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, `CLAUDE_PLUGIN_OPTION_<KEY>`, `CLAUDE_CODE_REMOTE`, `CLAUDE_CODE_BRIDGE_SESSION_ID`, `CLAUDE_ENV_FILE` (4 events). Hooks inherit env minus `OTEL_*` exporter vars. In worktrees `CLAUDE_PROJECT_DIR` stays at the original root; `cwd` follows. Command hooks have no controlling TTY. [docs: B hooks.md#reference-scripts-by-path]

SDK callbacks: see correction 12; callbacks do not run under `--bare`. [docs: B agent-sdk/hooks.md#available-hooks], [docs: B headless.md#start-faster-with-bare-mode]

## 2. Skills

Locations (enterprise, personal, project, nested, `--add-dir`, plugin, claude.ai synced) and name-collision order (enterprise over personal over project; plugin skills namespaced and never collide). Frontmatter: all optional, `description` recommended; keys in JSON `skill.frontmatter`. Unknown keys ignored silently. Substitutions `$ARGUMENTS`, `$N`, `$name`, `${CLAUDE_SESSION_ID}`, `${CLAUDE_SKILL_DIR}`, dynamic `` !`cmd` `` injection (gated by PreSkillShellCommand hook and `disableSkillShellExecution` setting). Outside Claude Code only name, description, license, compatibility, metadata, allowed-tools are accepted. [docs: B skills.md#frontmatter-reference], [docs: B skills.md#choose-where-skills-load]

Skill hooks: removed when the skill ends or on /clear; per-source limit 1,024 hooks / 16,384 matcher chars (v2.1.304+); locked out for non-plugin skills under `strictPluginOnlyCustomization`. [docs: B hooks.md#limits-on-skill-hooks]

## 3. Subagents

Locations/priority: managed (1), `--agents` (2), `.claude/agents/` (3), `~/.claude/agents/` (4), plugin `agents/` (5). Frontmatter in JSON `subagent.frontmatter` (only name and description required). Plugin subagents ignore `hooks`, `mcpServers`, `permissionMode`, `initialPrompt`. Model order: per-invocation `model` param (alias only), definition `model`, `CLAUDE_CODE_SUBAGENT_MODEL`, parent. Nesting default up to 3 layers (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`). Subagents run in the parent process and share its sandbox. Hooks from settings/managed/plugins also run inside subagents; hook input carries `agent_id`/`agent_type`. [docs: B sub-agents.md#choose-the-subagent-scope], [docs: B sub-agents.md#choose-a-model], [docs: B sub-agents.md#let-subagents-spawn-their-own-subagents]

Related documented orchestration features (not modelled in the JSON): agent teams (experimental, `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) [docs: B agent-teams.md], dynamic workflows (`Workflow` tool, `workflows/*.js` in plugins) [docs: B workflows.md], background sessions (`claude --bg`, `claude agents|attach|logs|stop|respawn|rm`) [docs: B cli-reference.md#cli-commands], forks [docs: B sub-agents.md#fork-the-current-conversation].

## 4. Slash commands

`.claude/commands/*.md` still work with the skill frontmatter (except `name`, `paths`); a skill beats a command of the same name; plugin `commands/` or manifest `commands`. Built-in commands: commands.md [unverified, page fetched but not read]. [docs: B skills.md#choose-where-skills-load]

## 5. Plugins and marketplaces

Layout, manifest fields, component directories, install/pin syntax: JSON `plugin` and `marketplace`. Key facts:
- Manifest optional; only `name` required; every component namespaced `plugin:component`; paths must start `./` and stay inside the root. `agents`, `commands`, `outputStyles`, `workflows`, `experimental.themes` replace the default scan; `skills`, `hooks`, `mcpServers`, `lspServers` add to it. [docs: B plugins/manifest-reference.md#fields]
- Plugin names beginning `claude-`, `anthropic-`, `cc-plugin-`, or equal to claude/anthropic/claude-code are rejected by `claude plugin validate`. [docs: B plugins/manifest-reference.md#name]
- `bin/` executables join the Bash tool PATH while enabled. CLAUDE.md at plugin root is not loaded. [docs: B plugins/manifest-reference.md#standard-layout]
- Plugin scopes: install `--scope user|project|local` (default user); managed `enabledPlugins`; session-only `--plugin-dir`/`--plugin-url` (shows as `<name>@inline`); admins can reject those flags with `disableSideloadFlags`. SDK equivalent: `plugins: [{type:"local", path}]`. [docs: B plugins/cli-reference.md#flags-that-load-a-plugin-for-one-session], [docs: B agent-sdk/plugins.md]
- Marketplace controls: `extraKnownMarketplaces`, `strictKnownMarketplaces`, `blockedMarketplaces`, `strictPluginOnlyCustomization`, `disableCommandPluginSources`. `command` plugin sources run a command on the user's machine. [docs: B plugins/marketplace-reference.md#marketplace-sources]
- No documented per-plugin `settings.json`; plugins contribute only through components and `userConfig` (values stored under `pluginConfigs` in user settings, secrets in the credential store). [docs: B plugins/manifest-reference.md#user-configuration] (absence found only by searching manifest-reference and components pages)

### 5b. Mods (new, not in reference.md)

A mod is a plugin with `hooks/hooks.json` containing `modules: ["./register.js"]` and an ES-module entry exporting `register(on, options)`. It runs inside Claude Code (not a subprocess), can draw panes/bands, add `/commands` and tools, guard or rewrite tool calls (event `tool.check` answers after PreToolUse hooks), and call models. Installed like any plugin. Hooks run in CLI, Desktop Code tab, VS Code, `claude -p` and the Agent SDK (but nothing is drawn there); not in WSL/SSH Desktop sessions. Mod code and processes it spawns are NOT sandboxed. Admin control via managed settings (plugins/mods/admin.md, not read). In a setup with no managed settings/managed-mcp/Team-Enterprise login, a mod can approve calls that a deny rule or PreToolUse block refused. [docs: B plugins/mods/overview.md#where-mods-run], [docs: B permissions.md#precedence-among-rules-hooks-and-mods], [docs: B plugins/mods/reference.md#files], [docs: B sandboxing.md#what-runs-outside-the-sandbox]

## 6. MCP

Scopes local (`~/.claude.json`), project (`.mcp.json`), user (`~/.claude.json`); managed `managed-mcp.json` or `managedMcpServers`; plugin servers; claude.ai connectors. Precedence managed > local > project > user > plugin > connectors (in `-p`/SDK/VS Code connectors rank above plugin servers); whole entry from highest source, no merging. Transports in JSON. An entry with `url` and no `type` is read as stdio and skipped. Per-server `timeout` (ms); `MCP_TOOL_TIMEOUT` global; `MAX_MCP_OUTPUT_TOKENS` raises output cap; large results spill to a file above 50,000 chars. Disable lists: `disabledMcpServers`, `enabledMcpServers` (built-ins), `enabledMcpjsonServers`/`disabledMcpjsonServers`, `enableAllProjectMcpServers`, `allowedMcpServers`/`deniedMcpServers`, `allowManagedMcpServersOnly`. `claude mcp serve` runs Claude Code itself as a stdio MCP server. [docs: B mcp.md#mcp-installation-scopes], [docs: B mcp.md#use-claude-code-as-an-mcp-server], [docs: B mcp.md#mcp-output-limits-and-warnings]

## 7. Settings, permissions, modes

Keys: JSON `settingsKeys` (192 top-level) and `managedOnlyKeys` (50). Modes: `default` (alias `manual`), `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`; `deny` rules apply in every mode including bypass; protected paths still prompt. In `-p` the mode comes from `--permission-mode`/settings; `--permission-prompts none` denies prompts nobody can answer. Rule syntax: JSON `permissionRuleSyntax`. [docs: B permission-modes.md#available-modes], [docs: B permissions.md#permission-rule-syntax], [docs: B settings-reference.md#permissionsdefaultmode]

## 8. Sandbox

JSON `sandbox`. Network: no direct route; host-side proxy with allowedDomains (starts empty); built-in proxy does not inspect TLS (domain fronting risk). `allowedDomains` does not limit WebFetch; `denyRead` does not stop the Read tool. [docs: B sandboxing.md#what-the-sandbox-restricts], [docs: B sandboxing.md#limitations]
Devcontainer: feature `ghcr.io/anthropics/devcontainer-features/claude-code:1.0`; persist `~/.claude` with a volume plus `CLAUDE_CONFIG_DIR`. [docs: B devcontainer.md]

## 9. Memory

JSON `memory`. Load order: managed, user, project (ancestors root-down, `CLAUDE.local.md` after `CLAUDE.md`), subdirectories on demand. `claudeMdExcludes` and managed `claudeMd` setting exist. Auto memory loads the first 200 lines or 25 KB of `MEMORY.md`; toggle with `/memory` or `autoMemoryEnabled`, or `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. [docs: B memory.md#claudemd-vs-auto-memory], [docs: B memory.md#enable-or-disable-auto-memory]

## 10. Output styles, status line, keybindings

- Output styles: `~/.claude/output-styles/`, `.claude/output-styles/`, plugin `output-styles/`; frontmatter `name`, `description`, `keep-coding-instructions`, `force-for-plugin`; built-ins Proactive, Concise, Explanatory, Learning (plus Default); setting `outputStyle`. [docs: B output-styles.md]
- Status line: `statusLine` setting `{type:"command", command, padding, refreshInterval}`; JSON on stdin includes `session_id`, `cwd`, `workspace.*`, `model.id/display_name`, `context_window.*`, `cost.total_cost_usd`, `rate_limits.*`. Runs outside the sandbox. [docs: B statusline.md]
- Keybindings: `~/.claude/keybindings.json`; 27 contexts (Global ... Scroll, incl. mod contexts Pane/PaneField/AbovePrompt*). [docs: B keybindings.md]

## 11. Headless CLI

JSON `headless`. `-p`; `--bare` skips auto-discovery (hooks, skills, commands, subagents, MCP, auto memory, CLAUDE.md); SIGTERM exits 143 with no result recorded (SIGINT/`interrupt()` ends the turn); background work keeps run alive up to a 10 min idle cap (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`). `claude auth status` exits 0 logged in, 1 not; `claude plugin install` exits 1 when refused/declined. Stream init event lists plugins/mcp_servers (as in reference.md, [unverified in this pass]). [docs: B headless.md#stop-a-run-with-sigterm], [docs: B plugins/cli-reference.md#plugin-install], [docs: B cli-reference.md#cli-commands]

## 12. Agent SDK

Packages `@anthropic-ai/claude-agent-sdk` (TS) and `claude-agent-sdk` (Python). The SDK runs the Claude Code binary; to drive the same loop from other languages run `claude -p --output-format json`. TS `Options` has 66 documented fields, Python `ClaudeAgentOptions` about 47 (snake_case). TS-only among the orchestration options: `agent`, `managedSettings`, `permissionPrompts`, `onElicitation`, `outputStyle`, `toolConfig`, `agentProgressSummaries`. Hook parity: correction 12. [docs: B agent-sdk/overview.md], [docs: B agent-sdk/typescript.md#options], [docs: B agent-sdk/python.md]

## 13. Gateways and network

Anthropic Messages (`ANTHROPIC_BASE_URL`, `/v1/messages`), Bedrock InvokeModel (`ANTHROPIC_BEDROCK_BASE_URL` + `CLAUDE_CODE_USE_BEDROCK=1`), Agent Platform rawPredict (`ANTHROPIC_VERTEX_BASE_URL` + `CLAUDE_CODE_USE_VERTEX=1`). Forward `anthropic-version`, `anthropic-beta` unchanged; Claude Code adds `x-claude-code-session-id`, `x-claude-code-agent-id`, `x-claude-code-parent-agent-id`. Anthropic also documents its own self-hosted "Claude apps gateway" (`claude gateway`, gateway.yaml). Proxy: `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY`, no SOCKS; `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_CERT_STORE` (bundled,system), mTLS vars. [docs: B llm-gateway-protocol.md#api-formats], [docs: B llm-gateway-protocol.md#request-headers], [docs: B network-config.md]

## 14. Telemetry

JSON `telemetry`: 8 metrics, 28 log events (names checked against `**Event Name**` lines). Traces are beta and need `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`; spans: interaction (root), llm_request, tool, hook. `TRACEPARENT`/`TRACESTATE` in the environment of `-p`/SDK runs parent Claude Code's spans under the caller's trace, and Bash/PowerShell subprocesses inherit `TRACEPARENT` when tracing is active. Prompt/tool content redacted unless `OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_TOOL_DETAILS`, `OTEL_LOG_TOOL_CONTENT` set. `claude_code.cost.usage` is a client-side estimate. [docs: B monitoring-usage.md#traces-beta], [docs: B monitoring-usage.md#metrics]

## 15. CI

GitHub Action `anthropics/claude-code-action@v1`: inputs prompt, claude_args, anthropic_api_key, claude_code_oauth_token, github_token, plugin_marketplaces, plugins, settings, trigger_phrase, use_bedrock/use_vertex/use_foundry (and others per reference.md, [unverified] for the rest). [docs: B github-actions.md]
GitLab: beta, maintained by GitLab; job runs `claude -p "$AI_FLOW_INPUT"` with `--permission-mode acceptEdits --allowedTools "Bash Read Edit Write mcp__gitlab"`; installer `curl -fsSL https://claude.ai/install.sh | bash`. [docs: B gitlab-ci-cd.md]

## Appendix A. Status of every other claim in reference.md

Status words: CONFIRMED = read in context in the cited page this pass. PRESENT = the exact identifier or value appears in the cited page (grep), the surrounding semantics were not re-read. NOT FOUND = searched, absent. Corrections above supersede any row here.

| reference.md section | Claim | Status |
|---|---|---|
| 0 | Settings precedence managed > CLI > local > project > user; lists merge | CONFIRMED [docs: B settings.md#settings-precedence] |
| 0 | project `.mcp.json` servers need approval interactively; `-p` loads without prompting | NOT FOUND in sections read; reference tag stands as [unverified] |
| 1 | Hook handler fields, defaults, `if` event list, matcher grammar, exit-2 table rows | CONFIRMED [docs: B hooks.md#hook-handler-fields], [docs: B hooks.md#matcher-patterns], [docs: B hooks.md#exit-code-2-behavior-per-event] |
| 1 | 12-at-a-time prompt/agent hooks; same handler in two files runs once; `OTEL_*` stripped from hook env | CONFIRMED [docs: B hooks.md#hook-handler-fields], [docs: B hooks.md#common-input-fields] |
| 2 | Skill substitutions `$ARGUMENTS`, `$ARGUMENTS[N]`, `${CLAUDE_SESSION_ID}`, `${CLAUDE_EFFORT}`, `${CLAUDE_SKILL_DIR}`; 1,536-char listing cap; 500-line guidance | PRESENT [docs: B skills.md] |
| 2 | Skill precedence enterprise > personal > project; command files lose to skills | CONFIRMED [docs: B skills.md#resolve-skills-that-share-a-name] |
| 3 | Subagent locations/priority, frontmatter, model order, nesting depth 3 | CONFIRMED [docs: B sub-agents.md] |
| 3 | `CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS`, `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, `@agent-<name>`, `claude --agent` | PRESENT [docs: B sub-agents.md] |
| 3 | Built-in subagent list "Explore, Plan, general-purpose, claude, statusline-setup, claude-code-guide, web-fetch" | PRESENT in part (Explore, web-fetch confirmed; the full list was not re-read) [docs: B sub-agents.md#built-in-subagents] |
| 4 | Command namespace colon form `frontend/component.md` to `/frontend:component` | CONFIRMED [docs: B skills.md#how-a-skill-gets-its-command-name] |
| 5 | plugin.json and marketplace.json field lists, plugin and marketplace source types, `${CLAUDE_PLUGIN_DATA}` at `~/.claude/plugins/data/`, `--keep-data`, `${user_config.KEY}` | CONFIRMED for fields and source types; PRESENT for data dir and `--keep-data` [docs: B plugins/manifest-reference.md], [docs: B plugins/marketplace-reference.md] |
| 5 | `engines` v2.1.323+, `network.hosts` v2.1.328+, marketplace `ref` SHA v2.1.324+ | CONFIRMED [docs: B plugins/manifest-reference.md#fields], [docs: B plugins/marketplace-reference.md#fields-by-type] |
| 6 | MCP scopes, precedence, transports, `type`-less url entry, `${VAR:-default}` expansion, `reset-project-choices`, `alwaysLoad`, reserved names, `MCP_TIMEOUT` | CONFIRMED for scopes/precedence/transports/type rule; PRESENT for the rest [docs: B mcp.md] |
| 6 | `managedMcpServers` v2.1.259+, `managed-mcp.json` exclusive when present | CONFIRMED (version) / PRESENT (exclusive) [docs: B mcp.md#scope-hierarchy-and-precedence], [docs: B managed-settings.md#keys-only-a-managed-source-can-set] |
| 7 | Rule evaluation deny, ask, allow; Bash wildcard/compound/wrapper rules (`timeout`,`time`,`nice`,`nohup`,`stdbuf`,`command`,`builtin`,`noglob`, bare `xargs`); `Read(.env)`; `WebFetch(domain:)`; `Agent(name)`; MCP rule forms | CONFIRMED [docs: B permissions.md#tool-specific-permission-rules] |
| 7 | `Agent(model:opus)` and `Agent(isolation:worktree)` parameter rules | PRESENT as the general `Tool(param:value)` mechanism for deny/ask rules only; allow rules do not use it [docs: B permissions.md#match-by-input-parameter] |
| 7 | Settings keys list (`allowedProviders` v2.1.285+, `requiredMinimumVersion`, `deniedModels`, `companyAnnouncements`, `cleanupPeriodDays`, `forceLoginMethod`, `skipWebFetchPreflight`, `includeCoAuthoredBy`, `blockReads/WritesOutsideWorkingDirectories`) | Key names CONFIRMED in the settings index; version tags not re-read [docs: B settings-reference.md#settings-index] |
| 8 | Sandbox platforms, not-sandboxed list, `docker` incompatibility, Go TLS failures under Seatbelt | CONFIRMED for platforms and not-sandboxed list; PRESENT for docker/Go [docs: B sandboxing.md#what-runs-outside-the-sandbox], [docs: B sandboxing.md#limitations] |
| 8 | Sandbox keys list | CONFIRMED against the settings index (31 sandbox.* keys in JSON) [docs: B settings-reference.md#sandbox-settings] |
| 9 | CLAUDE.md locations, ancestor loading, `claudeMdExcludes`, rules dir, `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` | CONFIRMED for locations/loading/rules; PRESENT for the rest [docs: B memory.md] |
| 10 | Output-style locations, frontmatter, built-ins Proactive/Concise/Explanatory/Learning | CONFIRMED [docs: B output-styles.md] |
| 10 | Status line fields `workspace.*`, `context_window.*`, `rate_limits.five_hour/seven_day`, debounce 300 ms, `refreshInterval` min 1 | PRESENT [docs: B statusline.md] |
| 10 | Keybinding contexts (27), reserved keys, chord 3 s timeout | Contexts CONFIRMED; reserved keys and timeout PRESENT in part (Ctrl+C, chords) [docs: B keybindings.md] |
| 11 | `--bare` behavior; stream init event `plugins`/`plugin_errors`/`mcp_servers`/`mcp_server_errors`; `api_retry`, `plugin_install` (`CLAUDE_CODE_SYNC_PLUGIN_INSTALL`), `hook_started`, `permission_denials`; SIGTERM 143; 10-min background cap | CONFIRMED for bare, init fields, SIGTERM, cap; PRESENT for the rest [docs: B headless.md] |
| 11 | CLI flag table (~86 rows) | Flag names CONFIRMED against the table (JSON `headless.flags` is a subset) [docs: B cli-reference.md#cli-flags] |
| 11 | `claude doctor`, `daemon`, `setup-token`, `ultrareview`, `auto-mode`, `gateway`, `self-hosted-runner` subcommands | CONFIRMED [docs: B cli-reference.md#cli-commands] |
| 12 | Python: `query()`, `ClaudeSDKClient` methods (`interrupt`, `set_permission_mode`, `set_model`, `rewind_files`, `get_mcp_status`, `toggle_mcp_server`, `stop_task`, `get_server_info`, `disconnect`, `receive_response`), `create_sdk_mcp_server`, `can_use_tool` types, 4,096-item cap, `ResultMessage` subtypes, `RateLimitEvent`, `ConversationResetMessage` | PRESENT [docs: B agent-sdk/python.md] |
| 12 | TS: `reloadPlugins`, `SDKHookStartedMessage`, `SDKCommandsChangedMessage`, Options names | PRESENT / CONFIRMED (Options table) [docs: B agent-sdk/typescript.md#options] |
| 12 | SDK plugins `{type:"local", path}` only | CONFIRMED [docs: B agent-sdk/plugins.md] |
| 13 | `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `allowedProviders: ["customEndpoint"]`, subscription traffic needs `Authorization` and OAuth beta forwarded | CONFIRMED [docs: B llm-gateway.md], [docs: B llm-gateway-protocol.md#request-headers] |
| 13 | Proxy rules (no SOCKS, `NO_PROXY`, lowercase variants), `CLAUDE_CODE_CERT_STORE` default bundled,system, mTLS vars incl. re-read on connection errors, `CLAUDE_CODE_DISABLE_MTLS_RELOAD_ON_STALE_CONNECTION`, `CLAUDE_CODE_GZIP_REQUEST_BODIES`, timeout vars | CONFIRMED (no SOCKS, cert store, mTLS re-read); PRESENT for the rest [docs: B network-config.md] |
| 13 | Required hosts `api.anthropic.com`, `claude.ai`, `claude.com`, `platform.claude.com`, `mcp-proxy.anthropic.com`, `downloads.claude.ai`, `registry.npmjs.org`, `github.com`, `api.github.com` | `api.anthropic.com`, `claude.com`, `platform.claude.com`, `mcp-proxy.anthropic.com`, `downloads.claude.ai`, `registry.npmjs.org`, `github.com` PRESENT (also `sso.claude.com`); `claude.ai`, `api.github.com` not re-checked [docs: B network-config.md] |
| 14 | OTel enable env, exporters, protocol, intervals, Prometheus `:9464`, privacy switches incl. `OTEL_LOG_RAW_API_BODIES`, `OTEL_LOG_MANAGED_SETTINGS`, cardinality `OTEL_METRICS_INCLUDE_*`, token types incl. `cacheRead` | PRESENT / CONFIRMED (enable env, exporters, intervals) [docs: B monitoring-usage.md] |
| 15 | GitHub Action inputs incl. `anthropic_federation_rule_id`, `allowed_bots`, `allowed_non_write_users`, `id-token: write`, `/install-github-app` | PRESENT [docs: B github-actions.md] |
| 15 | GitLab job shape and beta/GitLab-maintained note | CONFIRMED [docs: B gitlab-ci-cd.md] |
| 16 | Remote Control, IDE, Chrome, Desktop, cloud sessions, channels, self-hosted environments exist | Names appear in cli-reference.md and llms.txt; interfaces not read [unverified as orchestration APIs] |
| Hook summary table | Per-event block/modify/context | Superseded by the JSON `hookEvents` and corrections 1 to 10 |

## Open (unknown values, null or absent in JSON)

1. Plugin-scope settings file: no documented settings.json for plugins; `settingsFiles[plugin].path` and `.precedence` are null. (Searched manifest-reference and components pages only.)
2. `claude -p` exit codes other than 0, non-zero, 143: not stated in the pages read. `claude auth status` (0/1) and `claude plugin install` (1 on refusal) are documented.
3. `--input-format stream-json` message schema: agent-sdk/streaming-vs-single-mode.md was not fetched.
4. Whether `--verbose` is strictly required for stream-json (correction 21).
5. Full stream-json / `SDKMessage` union and result subtypes in CLI form: typescript.md was read for Options and `plugin_errors` only; Python `ResultMessage` subtype names are PRESENT in python.md but not re-read.
6. Per-tool `tool_input` fields for PreToolUse (hooks.md#pretooluse-input, per tool Bash, Write, Edit, Read, Glob, Grep, WebFetch, WebSearch, Agent, AskUserQuestion, ExitPlanMode): not extracted into the JSON.
7. MCP `oauth` object schema and `headersHelper` shape: mcp.md read by heading and grep only.
8. Mods: event names, `tool.check` contract, admin keys (plugins/mods/events.md, api.md, admin.md fetched, not read).
9. Built-in slash command list (commands.md fetched, not read); `claude plugin eval|test|tag|prune|details|configure` semantics.
10. Agent teams, dynamic workflows (`Workflow` tool), background sessions (`--bg`, `claude agents`), Remote Control, channels, self-hosted environments, Claude apps gateway, scheduled tasks: exist; interfaces not modelled.
11. SDK callback `onFailure` option name (correction 26).
12. Telemetry attribute schemas per event: only metric and event names verified.
13. Monitor-command matching for PreToolUse/PermissionRequest and Code Mode timeout behavior (hooks.md#match-monitor-commands, code-mode.md not fetched).
14. Provider setup pages (amazon-bedrock, google-vertex-ai, microsoft-foundry, claude-platform-on-aws) not fetched; provider env var names come from env-vars.md and gitlab-ci-cd.md only.
15. Network allowlist: `claude.ai` and `api.github.com` not re-checked.
16. `agent-sdk/{mcp,skills,configuration,claude-code-features,observability,cost-tracking,agent-loop}` fetched but unread: SDK-side MCP/skills/cost details are unmodelled.
17. Project `.mcp.json` approval behavior in `-p` (Appendix A row 2).
