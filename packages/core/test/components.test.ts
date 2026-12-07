import { describe, expect, it } from "vitest";
import {
  addNeed,
  autoLayout,
  bindingCandidates,
  bindNeed,
  componentUsage,
  copyNodes,
  createBlock,
  createComponent,
  createDefinition,
  deleteComponent,
  fullMarkdown,
  type Graph,
  type HarnessNode,
  insertInstance,
  loadProject,
  loadProjectText,
  mermaid,
  newProject,
  type Project,
  pasteNodes,
  placeShared,
  removeNeed,
  removeNodes,
  serializeProject,
  shareNode,
  specification,
  validateArchitecture,
} from "../src";

const codes = (p: Project) => validateArchitecture(p).map((i) => i.code);

/**
 * root: orchestrator + Team instance + Reviewer instance, one model gateway and one trace sink.
 * Team (definition) needs a gateway and forwards it to the Agent instance inside it.
 * Agent (definition) needs a gateway and places that need next to its agent loop.
 */
function system() {
  const p = newProject("Multi-agent system");
  const gateway = createComponent(p, "model_gateway", "Main gateway");
  const trace = createComponent(p, "trace", "Trace sink");

  const agent = createDefinition(p, "Agent");
  const loop = createBlock("agent", 200, 0);
  agent.nodes.push(loop);
  const agentNeed = addNeed(agent, "LLM gateway", "model_gateway");
  const agentRef = placeShared(agent, "need", agentNeed.id, { x: 200, y: 260 });
  agent.relations.push({ id: "uses-gw", from: loop.id, to: agentRef.id, kind: "uses", label: "" });

  const team = createDefinition(p, "Team");
  const teamNeed = addNeed(team, "Team gateway", "model_gateway");
  const inner = insertInstance(p, team, agent, { x: 200, y: 0 }) as HarnessNode;
  bindNeed(inner, agentNeed.id, { kind: "need", ref: teamNeed.id });

  const orchestrator = createBlock("orchestrator", 0, 0);
  p.root.nodes.push(orchestrator);
  const teamInstance = insertInstance(p, p.root, team, { x: 300, y: 0 }) as HarnessNode;
  const reviewer = insertInstance(p, p.root, agent, { x: 300, y: 300 }) as HarnessNode;
  reviewer.label = "Reviewer";
  bindNeed(teamInstance, teamNeed.id, { kind: "component", ref: gateway.id });
  bindNeed(reviewer, agentNeed.id, { kind: "component", ref: gateway.id });

  const traceRef = placeShared(p.root, "component", trace.id, { x: 0, y: 400 });
  p.root.relations.push({ id: "observes-orch", from: traceRef.id, to: orchestrator.id, kind: "observes", label: "" });
  return { p, gateway, trace, agent, team, loop, agentNeed, teamNeed, inner, teamInstance, reviewer, orchestrator, traceRef, agentRef };
}

describe("shared components: file format", () => {
  it("round-trips components, needs, placements and bindings", () => {
    const { p } = system();
    expect(loadProjectText(serializeProject(p))).toEqual(p);
  });

  it("rejects dangling references and misplaced needs or bindings", () => {
    const { p, agent, reviewer, agentNeed } = system();
    const reject = (mutate: (q: Project) => void, message: RegExp) => {
      const q = structuredClone(p);
      mutate(q);
      expect(() => loadProject(q)).toThrow(message);
    };
    reject((q) => {
      q.root.shared[0] = { ...(q.root.shared[0] as Graph["shared"][number]), ref: "gone" };
    }, /missing component/);
    reject((q) => {
      q.root.needs.push({ id: "n", name: "x", type: "trace", required: true });
    }, /root graph has no needs/);
    reject((q) => {
      const r = q.root.nodes.find((n) => n.id === reviewer.id) as HarnessNode;
      r.bindings = { [agentNeed.id]: { kind: "component", ref: "gone" } };
    }, /missing component/);
    reject((q) => {
      const r = q.root.nodes.find((n) => n.id === reviewer.id) as HarnessNode;
      r.bindings = { unknown: { kind: "component", ref: q.components[0]?.id ?? "" } };
    }, /unknown need/);
    reject((q) => {
      q.subgraphs.find((g) => g.id === agent.id)?.needs.push({ id: "n2", name: "x", type: "subharness", required: true });
    }, /cannot be shared/);
    reject((q) => {
      q.root.relations.push({ id: "r", from: "nope", to: q.root.shared[0]?.id ?? "", kind: "uses", label: "" });
    }, /Relation endpoint/);
  });
});

describe("shared components: resolution", () => {
  it("resolves needs per instance path, through forwarding", () => {
    const { p, gateway, trace, agent, teamInstance, inner, reviewer, agentRef, traceRef } = system();
    const usage = componentUsage(p);
    expect(usage.get(trace.id)).toEqual([{ path: [], startId: "root", graphId: "root", placementId: traceRef.id, via: "direct" }]);
    const gw = usage.get(gateway.id) ?? [];
    expect(gw.map((u) => u.path)).toEqual([[teamInstance.id, inner.id], [reviewer.id]]);
    expect(gw.every((u) => u.graphId === agent.id && u.placementId === agentRef.id && u.via === "binding")).toBe(true);
  });

  it("offers components and enclosing needs of the right type as binding candidates", () => {
    const { p, team, gateway, teamNeed } = system();
    createComponent(p, "queue", "Jobs");
    expect(bindingCandidates(p, p.root, { type: "model_gateway" }).map((c) => c.binding)).toEqual([{ kind: "component", ref: gateway.id }]);
    expect(bindingCandidates(p, team, { type: "model_gateway" }).map((c) => c.binding)).toEqual([
      { kind: "component", ref: gateway.id },
      { kind: "need", ref: teamNeed.id },
    ]);
  });
});

describe("shared components: validation", () => {
  it("is clean for a fully bound system", () => {
    const { p } = system();
    const shared = new Set(["UNBOUND_NEED", "BINDING_TYPE_MISMATCH", "UNUSED_COMPONENT", "UNUSED_NEED", "ISOLATED_SHARED"]);
    expect(codes(p).filter((c) => shared.has(c))).toEqual([]);
  });

  it("reports unbound needs, type mismatches and unused or isolated shared items", () => {
    const { p, reviewer, agentNeed, trace, team } = system();
    bindNeed(reviewer, agentNeed.id, null);
    expect(validateArchitecture(p).find((i) => i.code === "UNBOUND_NEED")).toMatchObject({ severity: "error", nodeId: reviewer.id });

    bindNeed(reviewer, agentNeed.id, { kind: "component", ref: trace.id });
    expect(codes(p)).toContain("BINDING_TYPE_MISMATCH");

    createComponent(p, "queue", "Unused queue");
    addNeed(team, "Spare", "trace", false);
    placeShared(p.root, "component", trace.id, { x: 0, y: 0 });
    expect(codes(p)).toEqual(expect.arrayContaining(["UNUSED_COMPONENT", "UNUSED_NEED", "ISOLATED_SHARED"]));
  });

  it("does not report an optional unbound need", () => {
    const { p, agent } = system();
    const need = addNeed(agent, "Cache", "cache", false);
    placeShared(agent, "need", need.id, { x: 0, y: 0 });
    expect(codes(p)).not.toContain("UNBOUND_NEED");
  });

  it("counts a shared policy component as enforcement for tools", () => {
    const p = newProject();
    const tool = createBlock("tool", 0, 0);
    p.root.nodes.push(tool);
    expect(codes(p)).toContain("POLICY_UNSPECIFIED");
    const policy = createComponent(p, "policy", "Org policy");
    const ref = placeShared(p.root, "component", policy.id, { x: 0, y: 200 });
    p.root.relations.push({ id: "c", from: ref.id, to: tool.id, kind: "constrains", label: "" });
    expect(codes(p)).not.toContain("POLICY_UNSPECIFIED");
  });
});

describe("shared components: editing", () => {
  it("turns a node into a component, keeping relations and layers and dropping typed edges", () => {
    const p = newProject();
    const agent = createBlock("agent", 0, 0);
    const gw = createBlock("model_gateway", 300, 0);
    p.root.nodes.push(agent, gw);
    p.root.edges.push({
      id: "e",
      from: { node: agent.id, port: agent.outputs[0]?.id ?? "" },
      to: { node: gw.id, port: gw.inputs[0]?.id ?? "" },
      kind: "flow",
      label: "",
    });
    p.root.relations.push({ id: "r", from: agent.id, to: gw.id, kind: "uses", label: "" });
    p.root.layers.push({ id: "l", name: "Infra", color: "#fff", members: [gw.id] });
    const result = shareNode(p, p.root, gw.id);
    expect(result).toMatchObject({ droppedEdges: 1, component: { type: "model_gateway", label: gw.label } });
    expect(p.root.nodes.map((n) => n.id)).toEqual([agent.id]);
    expect(p.root.relations[0]?.to).toBe(result?.placement.id);
    expect(p.root.layers[0]?.members).toEqual([result?.placement.id]);
    expect(() => loadProject(p)).not.toThrow();
  });

  it("deleting a component removes its placements, relations and bindings everywhere", () => {
    const { p, gateway, reviewer, teamInstance, trace } = system();
    deleteComponent(p, gateway.id);
    expect(reviewer.bindings).toBeUndefined();
    expect(teamInstance.bindings).toBeUndefined();
    deleteComponent(p, trace.id);
    expect(p.root.shared).toEqual([]);
    expect(p.root.relations).toEqual([]);
    expect(() => loadProject(p)).not.toThrow();
  });

  it("removing a need cleans placements, instance bindings and forwards", () => {
    const { p, agent, agentNeed, reviewer, inner, team, teamNeed } = system();
    removeNeed(p, agent, agentNeed.id);
    expect(agent.shared).toEqual([]);
    expect(agent.relations).toEqual([]);
    expect(reviewer.bindings).toBeUndefined();
    expect(inner.bindings).toBeUndefined();
    removeNeed(p, team, teamNeed.id);
    expect(() => loadProject(p)).not.toThrow();
  });

  it("removing a placement keeps the component", () => {
    const { p, trace, traceRef } = system();
    removeNodes(p.root, new Set([traceRef.id]));
    expect(p.root.shared).toEqual([]);
    expect(p.root.relations).toEqual([]);
    expect(p.components.map((c) => c.id)).toContain(trace.id);
  });

  it("copies placements; need placements only paste where the need exists", () => {
    const { p, agent, loop, agentRef, traceRef, orchestrator } = system();
    const clip = copyNodes(agent, new Set([loop.id, agentRef.id]));
    const ids = pasteNodes(p, p.root, clip ?? { nodes: [], edges: [], relations: [] });
    expect(ids).toHaveLength(1);
    expect(p.root.relations.filter((r) => ids?.includes(r.from))).toEqual([]);

    const again = copyNodes(p.root, new Set([orchestrator.id, traceRef.id]));
    const pasted = pasteNodes(p, p.root, again ?? { nodes: [], edges: [], relations: [] }) ?? [];
    expect(pasted).toHaveLength(2);
    expect(p.root.shared).toHaveLength(2);
    expect(p.root.relations.some((r) => r.from === pasted[1] && r.to === pasted[0])).toBe(true);
    expect(() => loadProject(p)).not.toThrow();
  });
});

describe("shared components: exports", () => {
  it("lists every component once in the spec, with who uses it along which path", () => {
    const { p, gateway, reviewer, teamInstance, inner, agentNeed, loop } = system();
    const spec = specification(p);
    expect(spec.schemaVersion).toBe(6);
    const gw = spec.components.find((c) => c.id === gateway.id);
    expect(gw?.usedBy.map((u) => u.path.map((x) => x.label))).toEqual([[teamInstance.label, inner.label], [reviewer.label]]);
    expect(gw?.usedBy[0]?.relations).toEqual([{ id: "uses-gw", kind: "uses", direction: "incoming", nodeId: loop.id, label: loop.label }]);
    const root = spec.graphs.find((g) => g.id === "root");
    expect(root?.nodes.find((n) => n.id === reviewer.id)?.bindings).toEqual({ [agentNeed.id]: { kind: "component", ref: gateway.id } });
    expect(root?.sharedRefs.map((r) => [r.label, r.type])).toEqual([["Trace sink", "trace"]]);
  });

  it("adds shared sections to Markdown and placements to Mermaid", () => {
    const { p, agent } = system();
    const md = fullMarkdown(p);
    expect(md).toContain("## Shared components\n### Main gateway (model_gateway)");
    expect(md).toContain("- Used by: Team › Agent (Agent Loop uses); Reviewer (Agent Loop uses)");
    expect(md).toContain("- Binds LLM gateway (model_gateway) → Main gateway");
    expect(md).toContain("- Binds LLM gateway (model_gateway) → Team gateway (forwarded)");
    expect(md).toContain("### Needs\n- LLM gateway: model_gateway (required)");
    expect(mermaid(agent, p)).toContain('S1(["LLM gateway (need)"])');
    expect(mermaid(agent, p)).toContain("N3 -. uses .-> S1");
    expect(mermaid(p.root, p)).toContain('S1[("Trace sink")]');
  });
});

describe("shared components: layout", () => {
  it("puts placements in a lane under the laid-out graph", async () => {
    const { p } = system();
    const positions = await autoLayout(p.root);
    const lane = p.root.shared.map((r) => positions.get(r.id));
    const lowest = Math.max(...p.root.nodes.map((n) => positions.get(n.id)?.y ?? 0));
    expect(lane.every((pos) => pos && pos.y > lowest)).toBe(true);
  });
});
