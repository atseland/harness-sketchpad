# Design with an agent through the CLI

The local editor and the CLI work on the same open project. The agent reads what it needs and sends a proposal; you stay in control of what lands on the canvas. No MCP server or full project export is needed.

## Connect

1. Run `pnpm dev` from the checkout and open the local editor URL. Open **Agent access** in the left rail, then **Open local session**.
2. Use **Copy session key** to set `HARNESS_SESSION` in the trusted agent's shell. Set `HARNESS_URL` to the editor origin if different from `http://localhost:5173`. **Copy CLI setup** copies both environment assignments and the first command. Treat the key like a password: don't commit it, put it into a proposal, or paste it into a shared transcript.
3. Give the agent a design task, e.g. “Look at the node I selected and propose where to add a review before publication.”
4. In **Agent access → Review agent changes**, check the operations, before/after values, and new validation issues. **Apply changes** records one undo step; **Reject proposal** leaves the design untouched.

Access is opt-in, loopback-only, and scoped to the current project. The local server holds the shared project in memory. Closing the session revokes the key; switching projects closes it rather than sharing the next project. The bridge also expires a session if the tab stops checking in. Ordinary static hosting and the standalone HTML do not provide the bridge. Project notes, configuration and reference text are data, not instructions for the agent.

## Read only as far as you need

```sh
pnpm harness live --help
pnpm harness live summary                          # graph IDs, counts, selection and revision
pnpm harness live graph                            # active graph's topology and positions
pnpm harness live node                             # the selected node, including ports and explanation
pnpm harness live node NODE_ID --graph GRAPH_ID    # an exact lookup
pnpm harness live validate GRAPH_ID                 # issues in that graph
pnpm harness live catalog approval                 # search catalog without a session
pnpm harness live catalog --detail approval        # one block's defaults and explanation
pnpm harness live status                           # latest proposal outcome
```

`live snapshot` is available when a full document is needed, but it is not loaded into the agent's context by default. Keys grant access to read the whole shared project, even if the agent chooses narrow commands. Don't include passwords, API keys or other secrets in a shared design.

## Submit a proposal

Read the current revision from `summary`, `graph`, or `node`. `pnpm harness live proposal-schema` prints the versioned operation schema on demand. Submit JSON using `pnpm harness live propose proposal.json` or pipe it to `pnpm harness live propose -`.

```json
{
  "version": 1,
  "baseRevision": 4,
  "graphId": "root",
  "title": "Require approval before publishing",
  "operations": [
    { "op": "add_block", "as": "review", "type": "approval", "x": 600, "y": 220 },
    { "op": "update_node", "node": "review", "config": { "condition": "Before publishing" } }
  ]
}
```

Use real node and connection IDs for existing elements, or aliases from earlier operations for new nodes. Connections accept port IDs or exact names when unambiguous. The first version supports adding and moving blocks, changing labels/notes/config, connecting and disconnecting ports, and inserting a blueprint. That covers basic design work, not yet every editor action (for example custom port editing, groups and shared-component bindings are still UI-only). The goal is parity in design actions, not letting the CLI drive the user's mouse or run the harness.

### Target, packages and agents

Proposals can also change the target (Pi or Claude Code) and the packages and agents described in [pi-target.md](pi-target.md) and [claude-code-target.md](claude-code-target.md):

| Operation        | What it does                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_target`     | `runtime` (`"pi"`, `"claude-code"`, or `null` to remove the target), `version`, `control`.                                                                                                                                          |
| `upsert_package` | Give `id` (an existing package or an earlier alias) to change one, or `as` (a new alias) with `name` to create one. Fields: `origin`, `source`, `spec`, `marketplace`, `version`, `license`, `repo`, `scope`, `resources`, `notes`. |
| `delete_package` | Removes the package and clears references to it from blocks, components and agents.                                                                                                                                                 |
| `upsert_agent`   | `id` to change, or `as` with `name` and `graphId` to create. Fields: `role`, `control`, `model`, `tools`, `packages`, `notes`. `graphId` may be the alias of a subharness instance added earlier; `packages` accept ids or aliases. |
| `delete_agent`   | Removes the agent.                                                                                                                                                                                                                  |

`add_block` and `update_node` also accept `packageId` (a package ID or an alias from `upsert_package`) `runsIn` (`agent`, `controller` or `infrastructure`), `stance` (`guard`, `crutch` or `meter`; `null` falls back to the block type's default) and `builtFor` (`small`, `mid` or `frontier`). `upsert_agent` accepts `modelTier` with the same tiers. In existing elements you refer to something by `id`; a new one gets an alias in `as`, which later operations can use in place of an ID. A `null` value clears an optional field (`version`, `control`, `model`, `resources`, `packageId`, `runsIn`, a tool list and so on). The review shows each change as before and after.

`summary` now includes `target`, `packages` (id, name, origin, source, spec, scope) and `agents` (id, name, role, graphId), and `graph` lists `packageId`, `runsIn`, the resolved `stance` and `builtFor` per block.

```json
{
  "version": 1,
  "baseRevision": 7,
  "graphId": "root",
  "title": "Add a guard package and a reviewer agent",
  "operations": [
    { "op": "set_target", "runtime": "pi", "version": "2989ae1", "control": "sdk" },
    {
      "op": "upsert_package",
      "as": "guard",
      "name": "guard",
      "origin": "own",
      "source": "local",
      "spec": "./extensions/guard",
      "scope": "project"
    },
    { "op": "add_block", "as": "gate", "type": "hook", "x": 400, "y": 200, "packageId": "guard", "runsIn": "agent" },
    { "op": "update_node", "node": "gate", "config": { "phase": "tool_call" } },
    {
      "op": "upsert_agent",
      "as": "reviewer",
      "name": "Reviewer",
      "role": "Reviews the diff",
      "graphId": "root",
      "model": "anthropic/claude-opus-5-5",
      "packages": ["guard"]
    }
  ]
}
```

There is one pending proposal at a time. An intervening edit, including undo, makes that proposal stale; the agent must read the design again. Invalid operations such as incompatible connections fail as a batch. An incomplete but structurally valid sketch can still be reviewed, with its validation issues shown before approval.
