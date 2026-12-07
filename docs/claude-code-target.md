# Design around Claude Code, then build and check it

Set Claude Code as the implementation target and the sketchpad turns a design into a build plan, a scaffold and a check, the same way it does for Pi (see [pi-target.md](pi-target.md)). Everything runs on the open `.harness.json`. No Claude Code process is started, no model is called and nothing is installed for you.

## Build around a closed node

Claude Code is closed source. The sketchpad therefore models it as one **opaque** block, **Claude Code** (group Runtimes), and never models how it works inside.

- On the canvas it is a normal node with a lock row ("closed source") and a slightly sealed border. It has no subgraph, no **Drill in** and no expand affordance.
- Its ports are the documented extension points. Inputs: `task`, `instructions`, `skills`, `subagents`, `mcp tools`, `permissions`, `hooks`, `settings`. Outputs: `result`, `hook events`, `telemetry`.
- You design everything on the other side of those ports: hooks, skills, subagents, an MCP server, permission rules, the built-in sandbox, a model gateway, OpenTelemetry, and a controller that drives it.
- The inspector says "Closed source: build around it" and lists the extension points. It never offers **Wrap in subharness**, **Make subharness** or the group version of it for a selection that contains the block. The core refuses the same extraction (`planExtraction` returns nothing), and the file schema rejects a `subgraphId` on an opaque block.
- The Claude Code blueprint is this single node and its interface. Open **Templates → Example: Claude Code project** for a complete design around it.

## The workflow

1. **Start.** Insert the **Claude Code** blueprint from the library, or open **Templates → Example: Claude Code project**. Or start blank and set a target.
2. **Target.** **Target**: runtime Claude Code, **Version** (the Claude Code version the design is for) and a control mode. Claude Code offers `interactive`, `sdk` and `headless`. Package sources are `marketplace` and `local`; scopes are `user`, `project`, `local` and `managed`. The dialog offers only what the target's profile lists.
3. **Packages.** A package is a Claude Code plugin.
   - _Third-party_: source `marketplace`, spec `<plugin>@<marketplace>` (for example `formatter@acme-tools`) and a **Marketplace** such as `github:owner/repo@v1.2.0`. The package is pinned when the marketplace ref is a tag or commit; `main`, `master`, `HEAD` and `latest` count as moving.
   - _Own_: built from the package name into a plugin in a local marketplace.
   - The Resources filter is a Pi concept and is not shown for Claude Code.
4. **Assign blocks.** **Runs in** says where a block lives: `agent` (inside the Claude Code process: hooks, skills, subagents, memory files), `controller` (code around it through the Agent SDK or `claude -p`), `infrastructure` (outside both). The inspector shows the **Claude Code artifact** a block becomes. Hook phases suggest the Claude Code hook events and hook handlers suggest the handler types (`command`, `http`, `mcp_tool`, `prompt`, `agent`); the fields stay free text.
5. **Validate**, **Export → Build plan (Markdown or JSON)** or `harness plan`, then `harness scaffold` and `harness conform`, as for Pi.

## What a block becomes

| Block                                 | Claude Code artifact                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `claude_code`                         | The runtime itself (`runtime`); not built, only wired                                              |
| `hook`                                | An entry in settings `hooks.<Event>[]`: matcher plus handler. A command handler gets a script stub |
| `skill`, `command`                    | `.claude/skills/<name>/SKILL.md` (commands are merged into skills)                                 |
| `worker`                              | `.claude/agents/<name>.md` (a subagent; needs a description)                                       |
| `instructions`, `prompt`              | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` or `.claude/rules/`, by the file field         |
| `mcp`                                 | An entry in `.mcp.json`                                                                            |
| `policy`, `guardrail`                 | Permission rules (`allow`, `ask`, `deny`, `Tool(specifier)` syntax) in settings                    |
| `sandbox`, `egress_proxy`             | The built-in `sandbox` settings (off by default) and `sandbox.network`                             |
| `model_gateway`                       | `ANTHROPIC_BASE_URL` and related environment variables                                             |
| `trace`, `metrics`                    | OpenTelemetry environment variables                                                                |
| `mcp_gateway`, other `infrastructure` | Infrastructure notes in the plan; not generated                                                    |
| Anything with `runsIn: controller`    | The controller: Agent SDK `query()` or `claude -p --output-format stream-json`                     |
| Own package                           | A plugin (`.claude-plugin/plugin.json`, component directories) in a local marketplace              |
| Third-party package                   | `claude plugin marketplace add` and `claude plugin install <plugin>@<marketplace> -s <scope>`      |

Other blocks are design-only: they stay in the plan's summary and are not turned into files.

## Validation codes

All `cc_*` codes only run when the target is Claude Code. Most are a warning in Sketch mode and an error in Implementation mode.

| Code                      | Meaning                                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `cc_unknown_event`        | A hook phase is not a Claude Code hook event, or is empty in Implementation mode.                                            |
| `cc_block_unsupported`    | A hook's `block` or `modify` output is connected on an event that cannot block or change anything.                           |
| `cc_matcher_unsupported`  | A matcher is set on an event that has none; Claude Code ignores it silently.                                                 |
| `cc_handler_missing`      | The handler type is missing or unknown, or its URL, `server:tool` or prompt is missing.                                      |
| `cc_unpinned_package`     | A third-party plugin's marketplace is not pinned to a tag or commit.                                                         |
| `cc_plugin_name`          | A plugin name or `<plugin>@<marketplace>` spec is invalid or reserved.                                                       |
| `cc_skill_name`           | The skill name breaks a documented refusal (error).                                                                          |
| `cc_skill_description`    | The skill description is missing, or description plus when-to-use is cut at 1,536 characters in the skill listing (warning). |
| `cc_subagent_description` | A subagent has no description (the role field).                                                                              |
| `cc_permission_syntax`    | A permission rule is not valid `Tool` or `Tool(specifier)` syntax.                                                           |
| `cc_unsandboxed_shell`    | An agent or rule allows a shell tool and no sandbox block enables the built-in sandbox.                                      |
| `cc_agent_unknown_tool`   | An agent allows a tool that is not a documented built-in (warning).                                                          |
| `cc_tool_registration`    | A `tool` block runs in the agent: Claude Code has no API to register a tool. Use MCP or the SDK.                             |
| `cc_agents_md_hidden`     | `AGENTS.md` is read only when no `CLAUDE.md` exists, and a `CLAUDE.md` block hides it (warning).                             |
| `cc_scope_unsupported`    | A package scope Claude Code does not have.                                                                                   |
| `cc_control_unsupported`  | A control mode Claude Code does not have (`rpc`, `json`), on the target or an agent.                                         |
| `cc_source_unsupported`   | A package source Claude Code does not have (`npm`, `git`, `builtin`).                                                        |

## What the scaffold writes

```
PLAN.md                              the build plan
harness.lock.json                    design fingerprint; conform compares against it
.claude/settings.json                hooks, permissions, sandbox, env, enabledPlugins and extraKnownMarketplaces for third-party plugins
.mcp.json                            project MCP servers
.claude/hooks/<name>.sh              hook script stubs (command handlers); plugins/<name>/hooks/ for own plugins
.claude/skills/<name>/SKILL.md       skills with frontmatter
.claude/agents/<name>.md             subagents with frontmatter
CLAUDE.md, .claude/rules/...         memory files from instruction and prompt blocks
plugins/<name>/                      own plugins: .claude-plugin/plugin.json, hooks/hooks.json, .mcp.json
.claude-plugin/marketplace.json      local marketplace that lists the own plugins
controller/README.md, sdk.ts, headless.sh   how to drive Claude Code per control mode
```

Output is deterministic. Conform reads these files and reports `conform_*` findings, including the Claude Code ones: `conform_hook_missing`, `conform_hook_script_missing`, `conform_permission_missing`, `conform_sandbox_missing`, `conform_env_missing`, `conform_agent_missing`, `conform_agent_invalid`, `conform_mcp_missing` and `conform_marketplace_invalid`.

## Offline check of the scaffold

```sh
pnpm --filter @harness/core verify:claude-code
```

The script scaffolds the example into a temporary directory and runs the local `claude plugin validate` on it. It is offline: it uses a throwaway config directory and a dead proxy, never calls a model and never touches your account. It skips cleanly when the `claude` CLI is not installed.

## Limits

- **Conform is static.** It reads files and matches text. It does not run Claude Code. A clean report means the planned pieces are there, not that the project works.
- **Own plugins are not in `enabledPlugins`.** A relative-directory marketplace is not documented in settings files. Own plugins load through `claude plugin marketplace add ./` followed by `claude plugin install`, through `--plugin-dir`, or through the SDK `plugins` option. Third-party plugins use `enabledPlugins` and `extraKnownMarketplaces`, which apply only in a trusted folder.
- **OpenTelemetry environment variables belong to the controller.** The plan puts them in the controller's environment, not in a settings file.
- **Not modelled.** Mods (plugins whose hooks module runs inside Claude Code), agent teams, dynamic workflows, background sessions and similar features were not read in enough detail. Their ports are not in the opaque block.
- **No zip export in the app.** Build plans download as Markdown or JSON; the scaffold is written by the CLI.
- **Example names are not real.** The plugin and marketplace names in the example project exist only to show the shape.
- **The profile is pinned to the Claude Code docs fetched 2026-12-06.** Event names, settings keys and tool names may have changed since. Rebuild it with `docs/sources/claude-code/fetch.sh` and `docs/sources/claude-code/build_profile.py`; the copy in `packages/core/src/catalog/data/targets/claude-code.json` must stay equal to the source profile (a test checks it).

For agent-assisted design, see [agent-access.md](agent-access.md): live proposals can set the target (`claude-code`) and edit packages and agents. A proposal cannot give the opaque block a subgraph.
