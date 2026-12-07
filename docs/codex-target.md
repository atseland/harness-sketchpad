# Design around Codex, then build and check it

Set Codex as the implementation target and the sketchpad turns a design into a build plan, a scaffold and a check, the same way it does for Pi and Claude Code (see [pi-target.md](pi-target.md) and [claude-code-target.md](claude-code-target.md)). Everything runs on the open `.harness.json`. Nothing here starts a model turn, calls a model or installs anything for you.

Facts about Codex come from the profile pinned to `rust-v0.174.0` (`docs/sources/codex/codex-profile.json`, copied to `packages/core/src/catalog/data/targets/codex.json`; a test keeps the copy equal to the source). The docs pages behind the profile are live "latest" pages, not pinned to the tag.

## The workflow

1. **Start.** Open **Templates → Example: Codex project**, or start blank and set a target.
2. **Target.** **Target**: runtime Codex, **Version** and a control mode. Codex offers `interactive`, `headless` (`codex exec --json`), `sdk` (`@openai/codex-sdk`) and `rpc` (`codex app-server`). Package sources are `marketplace` and `local`; scopes are `user`, `project` and `managed`.
3. **Packages.** A package is a Codex plugin.
   - _Third-party_: source `marketplace`, spec `<plugin>@<marketplace>` and a **Marketplace** written as `github:owner/repo@v1.2.0` or `<git url>#ref`. `codex plugin add` takes no version, so the pin lives in the marketplace: the plan runs `codex plugin marketplace add <source> --ref <ref>` first. `main`, `master`, `HEAD` and `latest` count as moving.
   - _Own_: built from the package name into a plugin in a local marketplace (`.agents/plugins/marketplace.json`).
4. **Assign blocks.** **Runs in** says where a block lives: `agent` (hooks, skills, subagents, instructions), `controller` (code around Codex) or `infrastructure` (outside both). The inspector shows the **Codex artifact** a block becomes. Hook phases suggest the 14 hook events and handlers suggest `command` and `mcp_tool`.
5. **Validate**, **Export → Build plan** or `harness plan`, then `harness scaffold` and `harness conform`, as for the other targets.

## What a block becomes

| Block                              | Codex artifact                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `agent`                            | The runtime itself; not built, only wired                                                                            |
| `hook`                             | An entry in `.codex/hooks.json` (`hooks.<Event>[]`: matcher plus handler). A command handler gets a script stub      |
| `skill`, `command`                 | `.agents/skills/<name>/SKILL.md`; a command also gets `agents/openai.yaml` with `allow_implicit_invocation: false`   |
| `worker`                           | `.codex/agents/<name>.toml` (`name`, `description`, `developer_instructions`)                                        |
| `instructions`, `prompt`           | `AGENTS.md`                                                                                                          |
| `mcp`                              | `[mcp_servers.<id>]` in `.codex/config.toml`                                                                         |
| `policy`, `guardrail`              | `prefix_rule(...)` in `.codex/rules/default.rules`, plus `sandbox_mode` and `approval_policy` lines                  |
| `sandbox`                          | `sandbox_mode` and `sandbox_workspace_write.network_access` in `.codex/config.toml`                                  |
| `model_gateway`                    | `model_provider` and `model_providers` in the **user** config (user-only keys)                                       |
| `trace`, `metrics`                 | `[otel]` in the **user** config (user-only key)                                                                      |
| `egress_proxy`, `mcp_gateway`      | Infrastructure notes in the plan; not generated (a domain allowlist has no project-config key)                       |
| Anything with `runsIn: controller` | The controller: `codex exec --json`, `@openai/codex-sdk` or `codex app-server`                                       |
| Own package                        | A plugin (`.codex-plugin/plugin.json`, `skills/`, `hooks/hooks.json`) in a local marketplace                         |
| Third-party package                | `codex plugin marketplace add <source> --ref <ref>`, `codex plugin add <plugin>@<marketplace>` and `[plugins."p@m"]` |

Other blocks are design-only: they stay in the plan's summary and are not turned into files.

### Text conventions (proposal by Claude, not Codex syntax)

A line in a `policy`, `guardrail` or `sandbox` block is read as a setting when it starts with a keyword. Everything else is prose and is never written.

- `allow: <command prefix>`, `prompt: <command prefix>`, `forbid: <command prefix>`, optionally `# justification`. `a|b` inside a word position is an alternative. The strictest matching decision wins.
- `sandbox_mode: workspace-write`, `approval_policy: on-request` (or `never`), `network_access: false`.

## User-level settings

Codex strips twelve keys from a project's `.codex/config.toml` (`model_provider`, `model_providers`, `otel`, `notify`, `profile`, `profiles`, `openai_base_url`, `chatgpt_base_url`, `responses_api_metadata`, `apps_mcp_product_sku` and two `experimental_realtime_*_base_url` keys), and honours the project layer only for a trusted project. The scaffold never writes these keys or a trust entry to the project. The plan prints them as user-level instructions (section 5 and 6) with the TOML to add to `$CODEX_HOME/config.toml`. Credentials are never written: a gateway reads its key from the environment variable named in `env_key`.

## Hooks need a person

Non-managed hooks (project and plugin) are skipped until a person reviews and trusts the exact hook hash in `/hooks`, and again after any change. A scaffold cannot pre-trust them; `hooks/list` shows them as `untrusted`. The binary also drops a misspelt event name silently, so `codex_unknown_event` and `conform_event_unknown` check names exactly (case included). Hooks are written to `hooks.json` only; a layer with both `hooks.json` and inline `[hooks]` loads both and warns.

## Validation codes

All `codex_*` codes only run when the target is Codex. Most are a warning in Sketch mode and an error in Implementation mode.

| Code                         | Meaning                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `codex_unknown_event`        | A hook phase is not a Codex hook event (case included), or is empty. Codex drops it silently.                          |
| `codex_block_unsupported`    | A hook's `block` or `modify` output is connected on an event that cannot do it (error).                                |
| `codex_matcher_unsupported`  | A matcher on an event that has none, or one that is not a valid pattern.                                               |
| `codex_handler_missing`      | The handler type is missing or unknown, or an `mcp_tool` handler has no `server:tool` target.                          |
| `codex_handler_skipped`      | A `prompt` or `agent` handler (skipped at load), or `mcp_tool` on `SessionEnd`.                                        |
| `codex_unpinned_package`     | A third-party plugin's marketplace is not pinned to a tag or commit, or is not written as a git source and ref.        |
| `codex_plugin_name`          | A plugin name or `<plugin>@<marketplace>` spec is invalid.                                                             |
| `codex_skill_name`           | The skill name is not one line (error).                                                                                |
| `codex_skill_description`    | The skill has no description (warning); `SKILL.md` requires name and description.                                      |
| `codex_agent_description`    | A subagent has no description (the role field); the agent file requires it.                                            |
| `codex_rule_syntax`          | A rule line has no command, an empty alternative, quotes, or uses `deny:` or `ask:` instead of `forbid:` or `prompt:`. |
| `codex_approval_unsupported` | An `approval_policy` Codex rejects at startup (`untrusted`, `on-failure`) or does not know.                            |
| `codex_sandbox_unsupported`  | A `sandbox_mode` other than `read-only`, `workspace-write` or `danger-full-access`.                                    |
| `codex_unsandboxed_shell`    | `approval_policy: never` with no `sandbox_mode`, or with `danger-full-access`.                                         |
| `codex_user_only_key`        | A gateway or telemetry block that does not run in infrastructure: its keys would be stripped from a project config.    |
| `codex_tool_registration`    | A `tool` block runs in the agent: Codex has no API to register a tool. Use an MCP server or a skill with scripts.      |
| `codex_context_file`         | An instructions block names a file other than `AGENTS.md`; Codex does not read it (warning).                           |
| `codex_scope_unsupported`    | A package scope Codex does not have (`local`).                                                                         |
| `codex_control_unsupported`  | A control mode Codex does not have (`json`), on the target or an agent.                                                |
| `codex_source_unsupported`   | A package source Codex does not have (`npm`, `git`, `builtin`).                                                        |

## What the scaffold writes

```
PLAN.md                              the build plan
harness.lock.json                    design fingerprint; conform compares against it
.codex/config.toml                   sandbox_mode, approval_policy, network_access, [plugins."p@m"], [mcp_servers.<id>]
.codex/hooks.json                    hooks (never inline in config.toml)
.codex/hooks/<name>.sh               hook script stubs (command handlers); plugins/<name>/hooks/ for own plugins
.codex/rules/default.rules           prefix_rule entries, each with a match example
.codex/agents/<name>.toml            subagents
.agents/skills/<name>/SKILL.md       skills (+ agents/openai.yaml for commands)
AGENTS.md                            from instruction and prompt blocks
plugins/<name>/                      own plugins: .codex-plugin/plugin.json, hooks/hooks.json, skills/
.agents/plugins/marketplace.json     local marketplace that lists the own plugins
controller/README.md, headless.sh, sdk.ts, rpc.ts   how to drive Codex per control mode
```

Output is deterministic. Conform reads these files and reports `conform_*` findings, including `conform_rules_missing`, `conform_rules_invalid`, `conform_event_unknown` and `conform_user_only_key`, next to the shared ones (`conform_settings_*`, `conform_hook_*`, `conform_agent_*`, `conform_mcp_missing`, `conform_package_*`, `conform_marketplace_invalid` and others).

## Offline checks

The unit tests parse every generated TOML and JSON file, validate `.codex/config.toml` against a vendored copy of the pinned `config.schema.json` (`packages/core/test/fixtures/codex/`, with ajv), validate `hooks.json` against its `HooksToml` definition, and include a negative test: a misspelt key fails.

```sh
pnpm --filter @harness/core verify:codex
```

The script scaffolds the example into a temporary directory and runs the real `codex` binary against it, with `CODEX_HOME` and `HOME` set to empty temporary directories and a dead proxy. It never calls a model and never touches `~/.codex`. It skips cleanly when `codex` is not installed.

1. `codex execpolicy check` on the generated rules, for the cases the plan derives (forbidden, prompt, allow), and a rules file whose `match` example matches nothing, which must fail to load.
2. `codex plugin marketplace add .` and `codex plugin add` for the own plugins (local source, no network).
3. `codex debug prompt-input`: the skills (project and plugin), the subagents and `AGENTS.md` are loaded.
4. `codex app-server` over stdio: `hooks/list` returns every hook of the plan, with no warnings or errors.

## Limits

- **Conform is static.** It reads files and matches text. A clean report means the planned pieces are there, not that the project works.
- **Hooks cannot be pre-trusted and project layers need trust.** Both are a person's action, in `/hooks` and in the user config.
- **Not verified without a model turn.** That `updatedInput` from a `PreToolUse` hook rewrites a tool call at runtime (the profile only says it needs `permissionDecision: allow`), and what `codex exec` does with the generated hooks.
- **Undocumented, so not written.** Whether `codex plugin marketplace add --ref` accepts a raw commit sha (a tag is documented); the plugin `.mcp.json` shape (MCP servers go to `config.toml`); `sandbox_mode`, `approval_policy`, `model_provider` and `mcp_servers` in an agent file (documented as not overriding the parent session, not checked in the pinned code); a managed-scope plugin (reported as an open question).
- **No tool allowlist.** Codex agent files and `config.toml` have no per-agent tool list; restrict with `sandbox_mode`, rules and `approval_policy`. Agent `tools` in the design are reported, not written.
- **Domain allowlists.** `sandbox_workspace_write.network_access` is a boolean. A domain allowlist needs a permission profile, which this scaffold does not write.
- **Third-party plugins are not installed by the offline check.** They need the network.
- **Example names are not real.** The plugin, marketplace and gateway names in the example project exist only to show the shape.
- **The pinned profile can age.** Rebuild it with `docs/sources/codex/fetch.sh` (sources at the tag); the copy in `packages/core/src/catalog/data/targets/codex.json` must stay equal to the source profile (a test checks it).
