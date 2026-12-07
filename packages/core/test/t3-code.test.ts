import { describe, expect, it } from "vitest";
import {
  BLOCKS,
  BLUEPRINTS,
  createBlock,
  explainSelection,
  fullMarkdown,
  graphDiff,
  insertInstance,
  instantiateBlueprint,
  loadProjectText,
  newProject,
  serializeProject,
  specification,
  validateArchitecture,
} from "../src";

// Cross-check with the pinned upstream orchestrator, project, thread, workflow and worktree toolkits.
// Project CRUD, presentation, integrations and environment/MCP configuration are outside this scope.
const orchestrationTools = [
  "orchestrator_capabilities",
  "delegate_task",
  "task_status",
  "task_cancel",
  "t3_thread_launch",
  "create_threads",
  "t3_thread_list",
  "t3_thread_search",
  "t3_thread_read",
  "t3_thread_send",
  "t3_thread_wait",
  "t3_thread_interrupt",
  "t3_thread_configure",
  "t3_thread_update",
  "t3_thread_organize",
  "t3_queue",
  "t3_submit_output",
  "t3_thread_transfer",
  "schedule_task",
  "list_scheduled_tasks",
  "run_scheduled_task_now",
  "delete_scheduled_task",
  "t3_workflow",
  "t3_workflow_stop",
  "t3_environment_links",
  "t3_environment_link",
  "t3_environment_unlink",
  "t3_thread_handoff",
  "t3_thread_import",
  "t3_worktree_status",
  "t3_worktree_list",
  "t3_worktree_handoff",
  "t3_background_wait",
  "t3_pending_request",
  "request_secret",
];

describe("T3 Code orchestration", () => {
  it("maps each in-scope MCP method to exactly one library block and exposes the mapping in the guide and exports", () => {
    const blocks = BLOCKS.filter((b) => b.group === "T3 Code");
    expect(blocks.flatMap((b) => b.mcpTools ?? []).sort()).toEqual([...orchestrationTools].sort());
    const p = newProject();
    const delegate = createBlock("t3_delegate", 0, 0);
    p.root.nodes.push(delegate);
    expect(explainSelection(p, p.root, delegate.id)?.mcpTools).toEqual(["delegate_task"]);
    expect(specification(p).explanationCatalog.entries.t3_delegate?.mcpTools).toEqual(["delegate_task"]);
    expect(fullMarkdown(p)).toContain("MCP tools: `delegate_task`");
  });

  it("instantiates one conditional delegation path, with task identity and settlement separated", () => {
    const p = newProject();
    const g = instantiateBlueprint(p, "t3-code");
    expect(insertInstance(p, p.root, g, { x: 0, y: 0 })).not.toBeNull();
    const instance = p.root.nodes[0];
    if (!instance?.inputs[0]) throw new Error("Missing delegation request input");
    const request = createBlock("trigger", -320, 0);
    const event = request.outputs[0];
    if (!event) throw new Error("Missing request source");
    p.root.nodes.push(request);
    event.type = "json";
    p.root.edges.push({
      id: "request",
      from: { node: request.id, port: event.id },
      to: { node: instance.id, port: instance.inputs[0].id },
      kind: "flow",
      label: "",
    });
    instance.notes = "Delegate one bounded task and deliver the settled result.";
    request.notes = "Supply a bounded task and selection criteria.";
    expect(validateArchitecture(p, "Implementation")).toEqual([]);
    expect(g.reference?.revision).toBe(BLUEPRINTS["t3-code"]?.revision);
    expect(graphDiff(g)).toMatchObject({ status: "tracked", added: [], removed: [], modified: [] });

    const byKey = (key: string) => {
      const node = g.nodes.find((n) => n.reference?.upstreamKey === key);
      if (!node) throw new Error(`Missing ${key}`);
      return node;
    };
    const delegate = byKey("delegate");
    const followup = byKey("followup");
    const assignment = delegate.outputs.find((x) => x.name === "assignment");
    const selected = g.edges.filter((e) => e.from.node === delegate.id && e.from.port === assignment?.id);
    expect(selected.map((e) => e.to.node)).toEqual([byKey("pi").id, byKey("opencode").id, byKey("codex").id]);
    expect(selected.every((e) => e.label.startsWith("if "))).toBe(true);
    expect(byKey("opencode").config.provider).toMatch(/only if enabled and eligible/);
    const incoming = g.edges.filter((e) => e.to.node === followup.id);
    expect(incoming.find((e) => e.from.node === delegate.id)?.label).toBe("retain task ID");
    expect(incoming.filter((e) => e.label === "completion notice")).toHaveLength(3);
    expect(loadProjectText(serializeProject(p)).subgraphs[0]?.reference?.key).toBe("t3-code");
  });
});
