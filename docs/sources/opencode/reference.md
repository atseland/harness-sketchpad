# OpenCode: configuration and extension surface around the harness

Researched 2026-12-07. Not committed. OpenCode is NOT installed on this machine (`~/.config/opencode` absent).

Tag legend: `[docs: <url>]` = official docs page (live at opencode.ai/docs, also present as MDX in the repo at `services/site/src/docs/content/`). `[kode: <path>@65d023de]` = read in the source tree. `[uverifisert]` = not confirmed in either. Where docs and code differ, both are stated.

Pin: repo clone `anomalyco/opencode`, branch `dev`, commit `65d023de3aa8f407743901e12e521d0ea9bcccab` (2026-12-07), package version **2.4.5** (latest release `v2.4.5`, 2026-12-04). Short base `D = https://opencode.ai/docs/`, repo docs path `S = services/site/src/docs/content/`.

## Kort svar

- **Settings.json-lignende mekanisme: ja, men uten hooks.** OpenCode har én deklarativ konfigfil, `opencode.json` / `opencode.jsonc` (JSON med kommentarer), med JSON Schema på `https://opencode.ai/config.json` (30 nøkler i V2-form pluss `$schema`, og 19 eldre V1-nøkler som fortsatt leses). Den dekker permissions (ordnet regelliste allow/ask/deny), policies (hard-deny, kan ikke overstyres av prosjekt), agents, commands, MCP, skills, instructions, providers/modeller, formatter, plugins, compaction m.m. Det finnes **ingen** `hooks`-nøkkel for shell-kommandoer og **ingen** OS-sandkasse (kun permissions/policies). [kode: schema `properties` har ingen hooks/sandbox; docs permissions.mdx kaller shell "host user's authority"]
- **Pi-lignende utvidelsesmekanisme: ja, og den er hovedveien for atferd.** Plugins er kode (TypeScript/JS) i `.opencode/plugins/` eller npm/git-pakker, med `Plugin.define({ id, setup(ctx) })`. De abonnerer på 21 livssykluskroker (19 dokumenterte + 2 kun i kode), kan registrere tools, agents, commands, providers/modeller, auth-integrasjoner, MCP-servere, skills, websearch-leverandører, worktree-strategier, RPC, og kan lytte på 101 offentlige event-typer. Bare `tool execute.before` (kaster feil) og `permission evaluate` (setter effect=deny) kan blokkere; resten endrer eller observerer.
- **Verdt å modellere som byggemål (forslag, ikke vedtatt):** (1) config-filen som ett mål: permissions-regelliste, policies, agents, commands, mcp.servers, instructions, skills, plugins; (2) fil-baserte deler: `.opencode/agents/*.md`, `commands/*.md`, `skills/*/SKILL.md`, `AGENTS.md`; (3) plugin som ugjennomsiktig kodenode med deklarerte hook-abonnementer (tool.execute.before som guard, permission.evaluate, session.context som kontekstinjeksjon). Ikke verdt: TUI/GUI-plugins, `experimental.*`, V1-aliaser, push/ws-hooks, `cli.json`.
- **Versjon:** docs-siden opencode.ai/docs er nå **V2**; V1 ligger under en "V1"-lenke. Repoet eies nå av `anomalyco/opencode` (`sst/opencode` videresendes dit). Blueprintens "V2 dev branch" stemmer med koden (dev = 2.4.5). V1-plugins kjører ikke i V2.

## 0. Ownership and versions

- Repo: `github.com/anomalyco/opencode`, default branch `dev`, MIT. `gh api repos/sst/opencode` resolves to `anomalyco/opencode` (redirect). Footer of the docs site: "(c) 2026 Anomaly". [kode: `gh api`; docs: https://opencode.ai/docs/]
- Releases: `v1.19.6` is the last V1 release seen (2026-11-17); `v2.0.0` tag commit dated 2026-09-11; V2 changelog starts at `CHANGELOG.md` ("Release notes for OpenCode V2"). Current `v2.4.5`. [kode: `gh api` releases/tags, `CHANGELOG.md@65d023de`]
- Live docs = V2: the live `/docs/plugins/` and `/docs/build/plugins/server/` pages contain the V2 text (`execute.before`, `Plugin.define`). V1 docs are kept in the repo at `services/site/src/docs/v1/content/` and linked as "V1" in the docs nav. [docs: https://opencode.ai/docs/plugins/; kode: `services/site/src/docs/v1`]
- V1 -> V2 breaking changes are exactly three: plugin API, server API/clients, terminal client config (`tui.json` -> global `cli.json`). V1 config is still read and normalized in memory. [docs: D migrate-v1, S migrate-v1.mdx]
- V1 vs V2 key differences (config): `permission{bash,edit,task..}` (object per tool) -> `permissions[]` (ordered `{action,resource,effect}`; `bash`->`shell`, `task`->`subagent`, `write`/`patch`->`edit`); `agent`/`mode` -> `agents` (`prompt`->`system`, `disable`->`disabled`, `permission`->`permissions`, `maxSteps`->`steps`, `variant` joins `model#variant`); `command`->`commands` (`subtask`->`subagent`); `mcp.<name>`->`mcp.servers.<name>` (`enabled`->`disabled`, timeout split, OAuth snake_case); `provider`->`providers` (`npm`->`package` with `aisdk:` prefix, `api`->`settings.baseURL`, `options`->`settings/headers/body`); `plugin`->`plugins` (tuple -> `{package,options}`); `snapshot`->`snapshots`; `attachment`->`media`; `skills{paths,urls}`-> flat array; `reference`->`references`; `enabled_providers`/`disabled_providers`/`small_model`/`autoupdate` become policies / `agents.title.model` / `update`. [docs: S migrate-v1.mdx]
- V1 behaviors dropped or changed in V2: `external_directory` is allowed by default in V2 (V1 asked); todos off by default (`experimental.todo`); `lsp` config accepted but **no language servers run, no LSP tools**; agent `request.body` kept but not sent; `logLevel`/`server`/`tail_turns`/`prune` ignored with warning; no built-in `scout` agent; V2 server password var `OPENCODE_PASSWORD` (username always `opencode`). [docs: S migrate-v1.mdx, S agents.mdx, S permissions.mdx]

## 1. Config files

### 1.1 Format and schema
- JSON or JSONC, file names `opencode.json` / `opencode.jsonc`. [docs: D config#format]
- JSON Schema served at `https://opencode.ai/config.json` (`$id` same, `additionalProperties: false`, `allowComments`, `allowTrailingCommas`). Live schema checked 2026-12-07: **50 top-level properties** = 1 `$schema` + 30 native V2 keys + 19 legacy V1 keys/aliases. [kode: downloaded schema; docs: D config#schema]
- Variable substitution inside JSON strings: `{env:NAME}` (empty string if unset) and `{file:path}` (relative to the config file, absolute, or `~/`; empty if missing). [docs: D config#variables]

### 1.2 Locations, precedence and merging (lowest -> highest)
Docs table [docs: D config#locations, D policies#precedence]:
1. Global `~/.config/opencode/opencode.json(c)` (global dir also holds `agents/ commands/ skills/ plugins/ AGENTS.md`).
2. Project: direct `opencode.json(c)` found walking from cwd up to filesystem root, farthest first, closest wins; then `.opencode/opencode.json(c)` files in the same order. Every `.opencode` config beats every direct config.
3. System/managed directory (same file names plus `agents/ commands/ skills/ plugins/`): macOS `/Library/Application Support/opencode`, Linux `/etc/opencode`, Windows `%ProgramData%\opencode`.
4. macOS MDM managed preferences, domain `ai.opencode.managed`: `/Library/Managed Preferences/<user>/ai.opencode.managed.plist` then `/Library/Managed Preferences/ai.opencode.managed.plist`. Highest precedence; overrides system dir.

Code adds sources the docs page does not list [kode: `packages/core/src/config.ts` (`load`), `config/discovery.ts`, `packages/cli/src/server-process.ts@65d023de`]:
- Load order in code: managed policies -> integration documents (e.g. connected OpenCode Console workspace) -> well-known remote config documents -> global dir -> `OPENCODE_CONFIG` file (explicit) -> direct project files -> `.opencode` project dirs -> `OPENCODE_CONFIG_CONTENT` (inline JSON) -> managed settings (system dir, then MDM plist). Managed settings load last so they win.
- Env vars: `OPENCODE_CONFIG` (extra config file), `OPENCODE_CONFIG_DIR` (replaces global config dir), `OPENCODE_CONFIG_CONTENT` (inline JSON), `OPENCODE_DISABLE_PROJECT_CONFIG` / `OPENCODE_CONFIG_PROJECT_DISABLE` (skip project config). Only `OPENCODE_DISABLE_PROJECT_CONFIG` is in the docs (instructions.mdx).
- Remote config: `wellknown.ts` defines a manifest `{ auth?, config?, remote_config?{url,headers} }` fetched from a "well-known config origin" (e.g. `https://ai.acme.com`) and also from a connected Console workspace. Docs only mention it in passing (policies.mdx). [kode: `packages/core/src/wellknown.ts`; docs: D policies#integrations]
- Compatibility: `.claude/` and `.agents/` directories (global and project) are also discovered (skills; `CLAUDE.md` fallback for instructions). `OPENCODE_DISABLE_CLAUDE_CODE*` switches off. [kode: `ConfigDiscovery.discover`; docs: S skills.mdx, S instructions.mdx]
- Optional per-project personal overlay under `<global>/project/<projectID>` behind the experimental flag `project_overlay`. [kode: `config/discovery.ts` `overlay`]

Merge semantics [docs]: scalars: closest/highest wins; `plugins`, `skills`, `instructions` arrays combine; `permissions` rules append in order (last matching rule wins); agent definitions merge (scalars replace, request maps merge by key, permission rules append); a higher-precedence MCP server entry **replaces the whole server object**; **policies reverse the order**: broader (managed > Console > global > project outer > project inner) wins. Settings alone cannot stop users adding providers/MCP/agents/plugins; use `policies`. [docs: D config, D mcp-servers#config, D policies#precedence]

### 1.3 Top-level keys
Native V2 keys (30, from live schema; meaning from schema description / docs):

| Key | Meaning |
|---|---|
| `$schema` | schema URL for editors |
| `shell` | default shell for terminal and shell tool |
| `model` | default `provider/model` (variant not retained at root) |
| `default_agent` | default primary agent (fallback `build`) |
| `update` | `disable` / `notify` / `auto`; global config only |
| `share` | `manual` / `auto` / `disabled` session sharing |
| `enterprise` | `{url}` enterprise sharing service |
| `username` | accepted, not displayed (docs); schema says telemetry identity |
| `timezone` | IANA zone for schedules |
| `automations` | bool; timers, cron, MCP push triggers running prompts/shell/Code Mode |
| `permissions` | ordered `{action,resource,effect}` rules |
| `policies` | ordered hard allow/deny statements (10 actions, see 3.3) |
| `agents` | named agent overrides/definitions |
| `snapshots` | file snapshots for undo/revert |
| `watcher` | `{ignore:[]}` filesystem watcher |
| `formatter` | `true` or per-formatter `{disabled,command,environment,extensions}` |
| `lsp` | accepted/preserved; V2 runs no language servers |
| `media` | image processing limits (`auto_resize`, `max_width/height`, `max_base64_bytes`) |
| `tool_output` | `{max_lines,max_bytes}` truncation |
| `mcp` | `{timeout{startup,catalog,execution}, servers{}}` |
| `compaction` | `auto`, `background`, `keep.tokens`, `buffer` (number or "15%") |
| `skills` | extra skill dirs/URLs (array) |
| `commands` | named slash commands |
| `instructions` | extra instruction files/globs/URLs |
| `references` | named local dirs/git repos as external context |
| `websearch` | `false` or `{provider}` |
| `plugins` | plugin list and enable/disable directives |
| `worktree` | `{directory}` default worktree location |
| `warming` | bool or `{prompt,interval,duration}` cache warming |
| `providers` | provider/model definitions and overrides |
| `experimental` | feature flags (see below) |

Legacy V1 keys still accepted (19): `logLevel`, `server`, `command`, `reference`, `snapshot`, `plugin`, `autoshare`, `autoupdate`, `disabled_providers`, `enabled_providers`, `small_model`, `subagent_depth`, `mode`, `agent`, `provider`, `layout`, `permission`, `tools`, `attachment`. Several are warn-and-ignore (see section 0). [kode: schema; docs: S migrate-v1.mdx]

`experimental` sub-keys in schema (33): `portable_shell_scanner, codemode_vm, all_flags, todo, media_blob, artifacts, console_watches, full_codemode, codemode_repl, codemode_agents, machines, home_memory, project_overlay, opencode_api, mcp_skills, compaction_jobs, sqlite_fts, google_ai_plan, browser_stream_tunnel, rich_media, video_generate, part_rows, image_generate, subagent_depth, location_idle_timeout, machine_relays, policies (deprecated alias), disable_paste_summary` + V1-ignored `batch_tool, openTelemetry, primary_tools, continue_loop_on_deny, mcp_timeout`. Also settable with env `OPENCODE_FLAGS=a,-b`. [kode: schema; `packages/core/src/flag/resolve.ts`]

Terminal client config is separate: `~/.config/opencode/cli.json` (global only; TUI-only plugins listed here). [docs: D cli/config, S migrate-v1.mdx]

## 2. Plugins (extension code)

### 2.1 Loading
- A plugin is one package with up to four parts: server (`.`/`./server`), TUI (`./tui`), GUI (`./gui-experimental`), RPC (`./rpc`). Dependency `@opencode/plugin`. [docs: D build/plugins]
- Sources: `plugins` array entries: npm name (`name`, `name@1.2.0`, `@scope/name`), local **directory** path (`./plugins/local`, `file://`, absolute), git specs (`github:acme/plugin#main`, `git+ssh://...`), or `{package, options}` object. A single-file path is skipped. [docs: D plugins#configure]
- Auto-discovery: direct `.ts`/`.js` files and package directories under every `.opencode/plugins/` and `~/.config/opencode/plugins/` (also system dir). Legacy `.opencode/plugin/` is also read. [docs: D plugins#discover, S migrate-v1.mdx]
- Control list: `"*"`, `"-id"`, `"id.*"` wildcards, processed in order. `opencode.config.policy` and `opencode.provider.opencode` cannot be removed. Policy `plugin.use` can deny by package name or absolute path. [docs: D plugins#control, D policies]
- CLI: `opencode plugin add|list|check|update|remove` (`list --builtin`). Packages with floating specs update themselves (startup + every 24h). [docs: D plugins#manage; kode: `packages/cli/src/commands/handlers/plugin`]
- Reload on config-dir change; `opencode reload` / `opencode service restart`. [docs: D plugins#reload, D cli/commands#reload]
- Embedded use: `OpenCode.create({ plugins: [plugin] })` in `@opencode/sdk`. [docs: D build/sdk]
- Plugins are not sandboxed ("They also do not sandbox plugin code"). [docs: D policies]

### 2.2 API shape
```ts
import { Plugin } from "@opencode/plugin"
export default Plugin.define({ id: "x", async setup(ctx) { /* register */ return () => cleanup() } })
```
`ctx` = OpenCode server client plus plugin-only methods: `ctx.app`, `ctx.location`, `ctx.options` (from `{package,options}`), `ctx.storage` (plugin-scoped KV), and domains: `agent, aisdk, command, credential, event, experimental{terminal,generate,artifact,automation,push}, integration, mcp, model, permission, plugin, provider, reference, rpc, session, shell, skill, storage, tool, vcs, websearch, worktree` (+ deprecated `generate`). Effect-based variant at `@opencode/plugin/effect`. [kode: `packages/plugin/src/promise/plugin.ts@65d023de`; docs: D build/plugins/server]

### 2.3 Hooks (callbacks on live operations): 21 in code, 19 documented
Registered with `ctx.<domain>.hook(name, cb, {providerID?})`. Callbacks receive one mutable event; multiple plugins run in registration order and see earlier edits. [docs: D build/plugins/server#hooks; kode: `packages/plugin/src/effect/{session,permission,push,shell,tool,aisdk}.ts`, `packages/core/src/plugin/hooks.ts`]

| Domain | Hook | What it can do |
|---|---|---|
| session | `fork` | notified after history copy (`sessionID`) |
| session | `prompt` | mutate user prompt before admission: text, files, skills, agent mentions, metadata, `delivery` steer/queue. No typed reject. |
| session | `context` | edit system, messages, tools (e.g. `delete event.tools.write`), options before each agent-loop model call |
| session | `compaction` | same, for checkpoint summaries; set `result` to skip the model call |
| session | `generate` | same, for transient `ctx.session.generate` |
| session | `title` | edit request or set `result` (title) |
| session | `experimental.model.resolve` | swap model within the same provider |
| session | `model.request` | edit request headers/settings |
| session | `http.request` / `http.response` | native provider HTTP request/response (body one-shot streams) |
| session | `experimental.ws.handshake` / `.send` / `.receive` | WebSocket url/headers/frames |
| session | `retry` | override retry decision/delay |
| permission | `evaluate` | after configured rules, before prompt/run: set `effect` allow/ask/deny and `message`. Runs for allow/ask; an explicit configured deny is final and skips the hook. |
| tool | `execute.before` | read/replace `input`; **throw `Tool.Error` to reject the call** (only hook with a failure channel) |
| tool | `execute.after` | edit `result` (completed) or observe `error` |
| shell | `create.before` | edit command, cwd, timeout, shell, env before spawn |
| push (experimental) | `send` | edit/skip phone notification |
| aisdk | `sdk`, `language` | supply/replace the AI SDK provider or language model (in code and `ctx.aisdk`; **not in the docs page**) |

Count: session 14 + permission 1 + tool 2 + shell 1 + push 1 + aisdk 2 = **21**; docs list 19 (no aisdk). The runtime comment states "Only tool execute.before may fail". [kode: `packages/core/src/plugin/hooks.ts`]

Can block: `tool execute.before` (throw), `permission evaluate` (effect=deny), `push send` (skip, notification only). Can modify: prompt, context/messages/system/tools/options, requests, responses, shell env, tool input/output, retry, model. Observe-only: `fork`, `ws.receive` (frame is editable, formally), `execute.after` error branch.

### 2.4 Transforms (registrations): synchronous editors that add/update/remove domain state
`ctx.<domain>.transform(editor => ...)` with `reload()`: `provider`, `model`, `tool` (add with JSON-Schema or Effect schema input, `execute`, namespaces, `codemode`, freeform input), `command`, `agent`, `integration` (auth methods incl. API key, OAuth, command-based), `mcp`, `skill`, `reference`, `websearch`, `worktree` (strategies), `vcs`, `artifact` (experimental). 13 transform domains. [kode: `packages/plugin/src/promise/*.ts`; docs: D build/plugins/server#api]

Other plugin capabilities: `ctx.event.subscribe({types})` (V1 `event` hook equivalent), `ctx.storage`, `ctx.rpc` typed RPC between server/TUI/GUI parts and clients, `ctx.experimental.automation/push/generate`, `ctx.session.*` and `ctx.permission.assert` (ask the user), `ctx.credential.activate`. [docs: D build/plugins/server, D build/plugins/rpc]

### 2.5 Events (subscribe, read-only)
Public event stream `GET /api/event?types=` has **101 event types** in the live OpenAPI (e.g. `session.created`, `session.tool.called/success/failed`, `session.step.*`, `session.text.delta`, `session.compaction.*`, `permission.asked/replied`, `config.updated`, `mcp.status.changed`, `filesystem.changed`, `vcs.branch.updated`, `tui.*`, `installation.*`). Plugins never get `server.connected`. [kode: downloaded `https://opencode.ai/openapi.json` 2026-12-07; docs: D build/plugins/server#events]

### 2.6 TUI and GUI parts
TUI part: commands, routes, slots, Markdown renderers; configured in `cli.json` if TUI-only. GUI part (`./gui-experimental`): panels, commands, settings pages; setup in every desktop window and `main` in the main process. API surfaces not enumerated here. [docs: D build/plugins (cards), D plugins#desktop, D plugins#terminal] [uverifisert: full TUI/GUI hook list]

### 2.7 V1 plugin API (not run by V2)
V1 plugin = function returning a hooks object, package `@opencode-ai/plugin`. V1 hooks per the V2 migration table: `event`, `dispose`, `config`, `tool` (map), `auth`, `provider`, `chat.message`, `chat.params`, `chat.headers`, `permission.ask`, `command.execute.before`, `tool.execute.before`, `tool.execute.after`, `shell.env`, `tool.definition`, `experimental.chat.system.transform`, `experimental.chat.messages.transform`, `experimental.session.compacting` (18) plus `experimental.compaction.autocontinue`, `experimental.provider.small_model`, `experimental.text.complete` (no V2 equivalent) = 21 named in docs. [docs: S build/plugins/migrate-v1.mdx] A package can export both V1 `server()` and V2 `setup()` (`Support V1`, V1 >= 1.18.29). [docs: S build/plugins/server.mdx#support-v1]
V1 custom tools: `.opencode/tools/*.ts` (V1 docs `custom-tools.mdx`). **V2 has no tools directory**: custom tools only through `ctx.tool.transform` in a plugin, or MCP. [docs: S v1/content/custom-tools.mdx; kode: grep of core config/tool discovery found no tools dir; docs: S build/plugins/migrate-v1.mdx "Migrate custom tools"]

## 3. Permissions, policies, sandboxing

### 3.1 Permissions (V2) [docs: D permissions; kode: schema `Permission.Rule`]
- `permissions`: array of `{action, resource, effect}`; effect `allow|ask|deny`; **last matching rule wins**; no match = `ask`; wildcards `*` (incl. `/`) and `?`; a pattern ending ` *` also matches the bare command. Multi-resource operations: any deny denies, else any ask asks.
- Actions in built-in tools: `read, edit` (edit/write/patch), `glob, grep, shell, subagent, skill, question, webfetch, websearch, generate_image, external_directory, execute` (Code Mode), MCP `<server>_<tool>`, `opencode_list_mcp_resources`, `opencode_read_mcp_resource`. Plugins may define more actions (they are strings). Not present in V2: `doom_loop`, `lsp`.
- Shell checked by a built-in scanner (bash, zsh, sh, PowerShell); unanalyzable commands (e.g. `eval`) fail if any shell deny applies, else need whole-command approval.
- Base policy for every agent: `*/*` allow; `.env` reads ask except `*.env.example`. Agent-specific: `build` allows questions; `plan` denies edits except plan files; `general` denies questions and subagents; `explore` read-only set; `title/summary` deny all. `external_directory` allowed by default.
- Per-agent: `agents.<id>.permissions` appended after global rules; a subagent uses its own rules, not a subset of the parent's.
- Approvals: `once`, `always` (saves project-scoped allow patterns, never overrides a deny), `reject` (rejects all pending in the session). Non-interactive: `opencode run --auto` approves everything not denied. [docs: D permissions#approvals, D cli/commands#run]
- V1 shape (still read): `permission: { bash: {"git push *":"ask"}, edit:"allow" }`, `tools: {name:false}`.

### 3.2 Hooks into permissions
Plugin `permission.evaluate` (see 2.3) can override allow/ask to allow/ask/deny; cannot override a configured deny.

### 3.3 Policies (managed hard limits) [docs: D policies, D enterprise; kode: schema]
- `policies`: ordered `{action, resource, effect}`, effect `allow|deny` only, last match wins, no match = allowed, never prompts, only tightens. Invalid statements are dropped with a log warning.
- 10 actions in schema: `provider.use, tool.use, integration.connect, integration.use, mcp.use, skill.use, plugin.use, websearch.use` (documented) + `experimental.tool.auto`, `experimental.permission.save` (schema; documented in enterprise.mdx; need 2.4.4). `tool.use` resource = `<action>:<value>` (e.g. `shell:git push *`, `edit:*.env`); a tool.use `allow` only lifts an earlier deny.
- Evaluated in reverse config precedence so managed/system and Console win. Denials read "Blocked by configuration policy" (or "Blocked by <workspace>'s policy"). `opencode debug config` prints loaded sources with policies.
- Console workspace policies (Providers/Tools) compile into the same `policies` array, fetched about every 5 min; last statements stay if Console is unreachable. [docs: D policies#console] The Console service itself is a hosted product; whether it is open source is [uverifisert].

### 3.4 Sandboxing
No OS or container sandbox in the agent: docs state shell "runs with the host user's filesystem, process, and network authority"; policies "do not sandbox plugin code". Grep of `packages/core/src` finds "sandbox" only for remote workspace environments (`environments.ts`), not process isolation. Isolation is by permissions/policies, git worktrees, or running the whole server in Docker/remote machine. [docs: D permissions, D policies#console note; kode: grep; docs: D cli/web#docker]
Remote exposure: service binds `127.0.0.1` with generated password; `opencode pair --remote` / `service set remote true` tunnels via OpenTunnel; no policy turns it off. [docs: D enterprise#remote-access]

## 4. Agents, commands, tools, skills, instructions

### 4.1 Agents [docs: D agents; kode: schema `Config.AgentEncoded`]
- Formats: Markdown with YAML frontmatter + body = system prompt, or JSONC under `agents`. Locations: `~/.config/opencode/agents/<name>.md`, `.opencode/agents/<name>.md` (searched up to root; nested path = id `team/reviewer`; frontmatter `name` overrides id). V1 dirs `agent/ mode/ modes/` still read (`mode/` files are primary agents).
- Fields (10, schema): `model` (`provider/model#variant` or `{providerID,model,variant}`), `request{headers,body}` (stored, not yet sent), `system`, `description`, `mode` (`primary|subagent|all`, default primary), `hidden`, `color` (`#rrggbb`), `steps`, `disabled`, `permissions`.
- Built-ins: visible `build` (primary), `plan` (primary), `general` (subagent), `explore` (subagent); hidden `compaction`, `title`, `summary`. Override by same id; `disabled: true` removes.
- Subagents: child sessions, always run in background; parent gets a report; launched via `subagent` tool, gated by `subagent` permission. Depth `experimental.subagent_depth` (default 1, so no nested subagents).
- Modes: V1 `mode` map -> primary agents. No separate mode concept in V2.

### 4.2 Commands [docs: D commands]
`.opencode/commands/**/*.md` (nested = `/team/review`) or `commands` in config. Fields: `template` (body in Markdown), `description`, `agent`, `model`, `subagent` (alias `subtask`). Placeholders `$ARGUMENTS`, `$1..$n`; `` !`cmd` `` shell injection runs outside the permission flow. Built-in commands can be replaced; plugins can add via `ctx.command.transform`.

### 4.3 Tools and custom tools [docs: D tools]
Built-ins: `read, glob, grep, edit, write, patch` (GPT models only), `shell`, `webfetch`, `websearch`, `generate_image` (experimental), `question`, `skill`, `subagent`, `execute` (Code Mode JS runtime that calls other tools, no fs access), session/worktree helpers, desktop `browser` namespace. Custom tools: via plugin `ctx.tool.transform` (see 2.4) or MCP; no file-based custom tools in V2. Tool toggling is by `permissions` deny (V1 `tools:{x:false}` is converted).

### 4.4 Skills [docs: D skills]
`SKILL.md` (or flat `<id>.md`) with frontmatter `name`, `description`, `metadata.opencode/autoinvoke` / `disable-model-invocation`. Search: global `~/.config/opencode/skills`, `~/.claude/skills`, `~/.agents/skills`; project `.opencode/skills`, `.claude/skills`, `.agents/skills`; plus `skills` config entries (paths, URLs; HTTP catalogs with `index.json`). Later source wins by id. Loaded via the `skill` tool; permission `skill`; policy `skill.use`.

### 4.5 AGENTS.md / instructions [docs: D instructions]
Global `~/.config/opencode/AGENTS.md` plus `AGENTS.md` from workspace dir up to home (up to project root outside home), per directory fallback to `CLAUDE.md` (`~/.claude/CLAUDE.md` for global); nested files load lazily when files in that area are read; live update on change. `instructions` array: files, globs, `~/`, absolute, `http(s)` URLs (5 s timeout) added after AGENTS.md. Order: agent/provider system prompt, Code Mode guidance, MCP/reference/skill guidance, AGENTS.md + instructions, date/environment, session entries.

### 4.6 Other config-driven pieces
`references` (named dirs/git repos), `formatter` (built-ins gofmt, prettier, biome, ruff, uv, ktlint, etc.; off by default), `compaction`, `snapshots`, `warming`, `automations`. [docs: D references, D formatters, D compaction, D snapshots, D warming]

## 5. MCP [docs: D mcp-servers; kode: schema `Mcp.*ConfigEncoded`]
`mcp: { timeout: {startup,catalog,execution}, servers: { <name>: ... } }` (V1 flat `mcp.<name>` still read).
- Local: `type:"local"`, `command[]`, `cwd`, `environment{}`, `disabled`, `codemode` (default true: tools via Code Mode), `timeout{}`, `protocol` (`auto|legacy|2026-07-28`), `pool`.
- Remote (Streamable HTTP): `type:"remote"`, `url`, `headers{}`, `oauth` (`false` or object), plus the same `disabled/codemode/timeout/protocol/pool`.
- OAuth object (6 fields): `client_id, client_secret, scope, callback_port, redirect_uri, auth_server_metadata_url`. Registration order: pre-registered client, CIMD, then dynamic client registration; PKCE; tokens stored outside config. CLI: `opencode mcp add|list|auth|logout`.
- Permission action `<server>_<tool>`; policy `mcp.use`. SSE-only legacy transport is not documented [uverifisert].

## 6. Programmatic control
- `opencode run "msg"`: non-interactive; flags documented: `--model/-m`, `--continue`, `--session`, `--agent`, `--file`, `--format json` (NDJSON), `--auto` (approve non-denied permissions), `--archived`, `--standalone` (private server instead of the background service), global `--server <url>`. Other commands: `mini, session, auth, models, mcp, plugin, stats, serve, pair, service, reload, api, acp, debug, upgrade, uninstall`. [docs: D cli/commands; kode: `packages/cli/src/commands/commands.ts` (`--auto`, hidden `--yolo`, `--dangerously-skip-permissions`)]
- Server: `opencode serve --hostname --port --cors`; background service (`opencode service start|stop|restart|status|get|set|unset`); HTTP Basic auth, user `opencode`, password `OPENCODE_PASSWORD` (or generated). Docker image `ghcr.io/anomalyco/opencode`. [docs: D cli/web]
- HTTP API: HttpApi built with Effect; spec served at `/openapi.json` on the server (`openapiPath` in `packages/server/src/routes.ts`) and mirrored at `https://opencode.ai/openapi.json`: **166 paths, 205 operations** in 33 tags (session 44, experimental 47, integration 12, persistentPty 11, mcp 8, permission 8, ...). Titled "Experimental HttpApi surface", version 0.0.1. API reference page at `/docs/build/api`. `opencode api <METHOD> <path>|<operationId> --param --data -H` calls it. [kode: downloaded spec; `packages/server/src/routes.ts`; docs: D cli/commands#api]
- SDKs: `@opencode/client` (network TypeScript client generated from the contract; Promise and Effect variants), `@opencode/sdk` (embedded host, in-memory router, no listener; accepts plugins; Cloudflare Durable Object guide). V1 SDK was `@opencode-ai/sdk` (V1 API incompatible). [docs: D build/client, D build/sdk]
- Editors: `opencode acp` (Agent Client Protocol over stdio). [docs: D cli/commands#acp]
- No hooks-over-stdio or JSON control protocol like Claude Code's `-p --output-format stream-json` is documented beyond `--format json` [uverifisert].

## 7. Providers, models, gateways, env, telemetry, sharing

- `providers.<id>`: `name, env[] (credential env names), package (e.g. @opencode/ai/providers/openai-compatible or aisdk:<npm>), canonical (inherit built-in catalog), compatibility{...10 quirk flags}, settings{timeout, headerTimeout, chunkTimeout, compaction, cache{ttl,warming}, transport http|websocket, encoding, tls{cert,key,passphrase}, baseURL, apiKey...}, headers, body, models{}`. Model keys: `modelID, type, family, name, releaseDate, compatibility, package, settings, headers, body, capabilities, variants[], cost, disabled, limit`. [docs: D providers, D models; kode: schema]
- Gateway pattern: override `providers.<id>.settings.baseURL` and `headers`, or define a custom OpenAI-compatible provider; OpenRouter is a native provider. Policy `provider.use` allow-lists providers regardless of how they were discovered. [docs: D providers#gateways, D policies#providers]
- Credentials: `/connect`, `opencode auth`, env vars, or `{env:}` / `{file:}` in config. Built-in "Claude Agent" provider runs the local Claude Code. [docs: D providers]
- Env vars found in code (selection, not exhaustive): `OPENCODE_CONFIG, OPENCODE_CONFIG_DIR, OPENCODE_CONFIG_CONTENT, OPENCODE_DISABLE_PROJECT_CONFIG, OPENCODE_FLAGS, OPENCODE_PASSWORD, OPENCODE_SERVER_PASSWORD, OPENCODE_DISABLE_FREE_MODELS, OPENCODE_DISABLE_MODELS_FETCH, OPENCODE_MODELS_URL, OPENCODE_MODELS_PATH, OPENCODE_DISABLE_CLAUDE_CODE, OPENCODE_DISABLE_CLAUDE_CODE_PROMPT, OPENCODE_DISABLE_CLAUDE_CODE_SKILLS, OPENCODE_DISABLE_AUTOUPDATE, OPENCODE_LOG_LEVEL, OPENCODE_DB, OPENCODE_API_KEY`. Docs cover `OPENCODE_PASSWORD, OPENCODE_DISABLE_FREE_MODELS, OPENCODE_DISABLE_PROJECT_CONFIG, OPENCODE_DISABLE_CLAUDE_CODE*, OPENCODE_LOG_LEVEL`. Service env: `opencode service set env NAME VALUE` (background service does not inherit the shell). Proxy: `HTTP(S)_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS`. [kode: grep `packages/core/src packages/cli/src`; docs: D network, D enterprise]
- Telemetry: OTLP/HTTP export of logs and traces enabled only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (also `_HEADERS`, `OTEL_RESOURCE_ATTRIBUTES`). The V1 `experimental.openTelemetry` key is ignored. Any vendor analytics: none documented; grep of `core/cli src` for analytics/posthog returned hits only in unrelated files [uverifisert: exact content of those hits]. [docs: D troubleshooting#export-telemetry]
- Sharing: `share: manual|auto|disabled` (V1 `autoshare`), `enterprise.url` for a self-hosted share service. Updates: `update: disable|notify|auto` (V1 `autoupdate`). Logs: `~/.local/share/opencode/log/opencode.log`; data in `~/.local/share/opencode/` (sessions DB). [docs: D config, D troubleshooting, D cli/web#docker]

## 8. Mapping to Claude Code mechanisms (for build-target decisions)

| Claude Code | OpenCode V2 equivalent |
|---|---|
| settings.json | `opencode.json(c)` (+ `cli.json` for TUI) |
| settings scopes (user/project/local/managed) | global / project (`.opencode/` and direct) / **no local-gitignored scope** [uverifisert] / system dir + MDM plist; extra `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`, remote well-known |
| hooks (shell/http/prompt/agent on events) | none in config; code-only plugin hooks (21) |
| permissions allow/ask/deny + modes | `permissions[]` ordered rules; no permission modes; `--auto` flag |
| managed policy | `policies[]` + system dir/MDM + Console workspace policies |
| sandbox (OS) | none |
| env | `{env:}` substitution; `service set env`; no `env` map in config [uverifisert] |
| plugins (bundles) | npm/git/local plugins (code), no declarative skills+agents bundle format; marketplace [uverifisert] |
| MCP | `mcp.servers` (local/remote, OAuth) |
| skills | `SKILL.md`, also reads `.claude/skills` |
| subagents | `agents` with `mode: subagent`, `.opencode/agents/*.md` |
| slash commands | `commands` / `.opencode/commands/*.md` |
| CLAUDE.md | `AGENTS.md` (+ `CLAUDE.md` fallback) + `instructions` array |
| headless `-p` | `opencode run` / server + `@opencode/client` |
| Agent SDK | `@opencode/sdk` (embedded) |
| Pi extensions | server plugin `Plugin.define({id,setup})` |

## Gaps and uncertainties
See the [uverifisert] marks above and the list in the final reply. Notable: live-site build commit vs repo HEAD not diffed; TUI/GUI plugin API not enumerated; Console product internals; no "local" settings scope found.
