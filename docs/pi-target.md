# Design for Pi, then build and check it

Set Pi as the implementation target and the sketchpad turns a design into a build plan an agent can follow, a scaffold to start from, and a check that the finished project still matches the design. Everything runs on the open `.harness.json`; no Pi process is started and nothing is installed for you.

## Who it's for

You design a system of Pi extensions, skills, hooks and a controller around Pi, for the agents in one project, and want a coding agent to implement it from a spec. The Pi facts used here are pinned to Pi `main` at commit `2989ae1` (2026-12-06). Pi changes; check the version you target.

## The workflow

1. **Start.** Insert the **Pi Agent** blueprint from the library, or open **Templates → Example: Pi project** (a complete design; it opens as its own project). Or start blank and set a target.
2. **Target.** In the left rail, **Target**: runtime Pi, the Pi version or commit the design is for, and a control mode (`interactive`, `sdk`, `rpc` or `json`: how the agents are driven).
3. **Packages.** **Target → Packages** lists the packages that contribute blocks.
   - _Third-party_ packages come from `npm` or `git`. Pin a version in the spec (`npm:@scope/pkg@1.2.3`, `git:github.com/user/repo@v1`); an unpinned spec is flagged.
   - _Own_ packages are code you write, usually `local` (`./extensions/guard`).
   - _Scope_ is `project` (installed with `pi install -l`) or `global`.
   - _Resources_ is an optional filter (extensions, skills, prompts, themes). It only narrows what the package declares.
4. **Assign blocks.** Select a node or shared component. In the inspector, **Package** says which package contributes it. **Runs in** says where it lives:
   - `agent`: inside the Pi process (event handler, tool, command, skill, context file).
   - `controller`: deterministic code around Pi through the SDK or RPC (workflows, gates, approvals, schedulers).
   - `infrastructure`: outside both (container sandbox, egress proxy, MCP gateway, credential broker).
     Hook phases suggest the Pi event names; the field stays free text. A new **Slash Command** block maps to a Pi command.
5. **Agents.** **Target → Agents**: each agent has a role, the graph that is its harness, a control mode, a model (`provider/model`, for example `anthropic/claude-sonnet-5-5`), a tool allowlist and the packages enabled for it (none selected means all project packages).
6. **Validate.** **Validate** now includes Pi checks. They only run when the target is Pi.
7. **Plan.** **Export → Build plan (Markdown or JSON)**, or `harness plan`. The plan lists agents, install commands, what each own package must contribute (events, tools, commands, acceptance criteria from gates and notes), skills, context files, the controller, infrastructure, a build order and open questions.
8. **Scaffold.** `harness scaffold design.harness.json --out my-project`. It never overwrites existing files unless you pass `--force`.
9. **Implement.** Hand `PLAN.md` and the scaffold to a coding agent. Every stub carries its design text as a TODO.
10. **Conform.** `harness conform design.harness.json --dir my-project`. Fix the findings, or change the design and scaffold again. Repeat.

## Validation codes

| Code                     | Meaning                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `pi_unpinned_package`    | A third-party npm or git package has no pinned version. Warning; error in implementation mode.                                 |
| `pi_package_unused`      | A package has no blocks and lists no resources.                                                                                |
| `pi_runs_in_missing`     | A block that maps to Pi has no **Runs in**. Implementation mode.                                                               |
| `pi_unknown_event`       | A hook phase is not a Pi extension event, or is empty in implementation mode.                                                  |
| `pi_block_on_observe`    | A hook's `block` or `modify` output is connected, but its event is observe-only.                                               |
| `pi_skill_name`          | The skill name breaks Pi's rules (lowercase `a-z0-9-`, at most 64, no leading, trailing or double hyphen).                     |
| `pi_skill_description`   | The skill description is missing (Pi does not load it) or longer than 1024 characters.                                         |
| `pi_tool_name_missing`   | A tool block has no name.                                                                                                      |
| `pi_unsandboxed_bash`    | A tool or agent allowlist permits shell commands, and nothing runs in infrastructure as a sandbox. Pi has no built-in sandbox. |
| `pi_agent_unknown_tool`  | An agent allows a tool that is neither a Pi built-in nor defined by a tool block.                                              |
| `pi_scope_unsupported`   | A package scope Pi does not have (`user`, `local`, `managed`). Error in Implementation, warning in Sketch.                     |
| `pi_control_unsupported` | A control mode Pi does not have (`headless`), on the target or an agent. Error in Implementation, warning in Sketch.           |
| `pi_source_unsupported`  | A package source Pi does not have (`marketplace`). Error in Implementation, warning in Sketch.                                 |

## What the scaffold writes

```
PLAN.md                           the build plan
harness.lock.json                 design fingerprint; conform compares against it
.pi/settings.json                 packages, defaultProvider/defaultModel, defaultTools
.pi/extensions/<name>/index.ts    own packages without a manifest: handlers, tools, commands as stubs
.pi/packages/<name>/              own packages with a manifest: package.json (pi keys), index.ts, skills/, prompts/
.pi/extensions/project/index.ts   the implicit "project" extension: blocks that belong to no package
.pi/skills/<name>/SKILL.md        skills with valid frontmatter
AGENTS.md, .pi/APPEND_SYSTEM.md   context files from instruction and prompt blocks
controller/README.md              how to drive Pi per control mode, stages in order, agents
controller/sdk.ts, rpc.ts         skeletons for the control modes in use
```

A `provider/model` value on an agent is split into `defaultProvider` and `defaultModel` when all agents share it; with different models per agent nothing is set as default. Output is deterministic: no timestamps, stable order.

## Conform codes

`conform_design_invalid`, `conform_lock_missing`, `conform_lock_invalid`: the design or lock file cannot be used. `conform_fingerprint_mismatch`: the design changed since the scaffold. `conform_settings_missing`, `conform_settings_invalid`: `.pi/settings.json` is absent, not an object, or has unknown keys. `conform_package_missing`, `conform_package_drift`, `conform_package_filter`, `conform_package_extra`: package list, pin or resource filter differs from the design. `conform_extension_missing`, `conform_manifest_invalid`: an own package directory or its `package.json` is missing or wrong. `conform_handler_missing`, `conform_tool_missing`, `conform_command_missing`: a planned `pi.on(...)`, `registerTool` or `registerCommand` is not found in the source. `conform_skill_missing`, `conform_skill_invalid`: a skill file is absent or its frontmatter is wrong. `conform_context_missing`, `conform_context_empty`: a context file is absent or empty. `conform_controller_missing`: the controller skeleton is absent.

## Limits

- **Conform is static.** It reads files and matches text. It does not run Pi or load extensions, so handlers registered indirectly are missed and behavior is not tested. A clean report means the planned pieces are there, not that the project works.
- **No zip export in the app.** Build plans download as Markdown or JSON; the scaffold is written by the CLI.
- **Providers and MCP servers** from the design appear in the plan and as TODO comments only. No code is generated for them.
- **Example packages are not real.** Names under `@example` in the example project exist only to show the shape.
- **Pi facts are pinned** to Pi `main` @ `2989ae1` (2026-12-06). Event names, settings keys and tool names may have changed since.
- **Pi has no built-in sandbox.** A design that lets an agent run shell commands needs one outside Pi; `pi_unsandboxed_bash` exists to remind you. The sketchpad describes it and does not provide it.

For agent-assisted design, see [agent-access.md](agent-access.md): live proposals can set the target and edit packages and agents.
