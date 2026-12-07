import { describe, expect, it } from "vitest";
import {
  addNeed,
  componentUsage,
  connect,
  createBlock,
  createComponent,
  createDefinition,
  extractSubharness,
  forkDefinition,
  type Graph,
  type HarnessNode,
  inlineInstance,
  insertInstance,
  loadProject,
  newProject,
  type Project,
  placeShared,
  planExtraction,
  validateArchitecture,
} from "../src";

const port = (n: HarnessNode, side: "inputs" | "outputs", name: string) => {
  const p = n[side].find((x) => x.name === name);
  if (!p) throw new Error(`${n.label} has no ${side} ${name}`);
  return p.id;
};
const link = (g: Graph, a: HarnessNode, out: string, b: HarnessNode, inp: string, kind: "flow" | "feedback" = "flow") => {
  const r = connect(g, { node: a.id, port: port(a, "outputs", out) }, { node: b.id, port: port(b, "inputs", inp) }, kind);
  if (!r.ok) throw new Error(r.message);
};

/** Architecture as labels, independent of ids and of which graph holds what. */
function describeGraph(p: Project, g: Graph) {
  const label = (id: string) => {
    const n = g.nodes.find((x) => x.id === id);
    if (n) return n.label;
    const r = g.shared.find((x) => x.id === id);
    if (!r) return id;
    return r.kind === "component"
      ? `shared:${p.components.find((c) => c.id === r.ref)?.label}`
      : `need:${g.needs.find((x) => x.id === r.ref)?.name}`;
  };
  const portName = (nodeId: string, side: "inputs" | "outputs", id: string) =>
    g.nodes.find((n) => n.id === nodeId)?.[side].find((x) => x.id === id)?.name;
  return {
    nodes: g.nodes.map((n) => n.label).sort(),
    edges: g.edges
      .map(
        (e) =>
          `${label(e.from.node)}.${portName(e.from.node, "outputs", e.from.port)} -${e.kind}-> ${label(e.to.node)}.${portName(e.to.node, "inputs", e.to.port)}`,
      )
      .sort(),
    relations: g.relations.map((r) => `${label(r.from)} ${r.kind} ${label(r.to)}`).sort(),
  };
}

/** Trigger → [Planner → Worker ⇄ Critic] → Output, a shared gateway used by the team, and two layers. */
function teamGraph() {
  const p = newProject("Team demo");
  const g = p.root;
  const trigger = createBlock("trigger", 0, 0);
  const planner = createBlock("planner", 300, 0);
  const worker = createBlock("worker", 600, 0);
  const critic = createBlock("critic", 600, 250);
  const output = createBlock("output", 900, 0);
  for (const n of [trigger, planner, worker, critic, output]) n.label = n.type[0]?.toUpperCase() + n.type.slice(1);
  g.nodes.push(trigger, planner, worker, critic, output);
  link(g, trigger, trigger.outputs[0]?.name ?? "", planner, planner.inputs[0]?.name ?? "");
  link(g, planner, planner.outputs[0]?.name ?? "", worker, worker.inputs[0]?.name ?? "");
  link(g, worker, "result", critic, critic.inputs[0]?.name ?? "");
  link(g, critic, "revise", planner, planner.inputs[0]?.name ?? "", "feedback");
  link(g, worker, "result", output, output.inputs[0]?.name ?? "");
  const gateway = createComponent(p, "model_gateway", "Main gateway");
  const gw = placeShared(g, "component", gateway.id, { x: 450, y: 500 });
  g.relations.push(
    { id: "r1", from: planner.id, to: gw.id, kind: "uses", label: "" },
    { id: "r2", from: worker.id, to: gw.id, kind: "uses", label: "" },
    { id: "r3", from: critic.id, to: output.id, kind: "observes", label: "" },
  );
  g.layers.push(
    { id: "team", name: "Team", color: "#fff", members: [planner.id, worker.id, critic.id] },
    { id: "front", name: "Front", color: "#fff", members: [trigger.id, planner.id] },
  );
  return { p, g, trigger, planner, worker, critic, output, gateway, team: [planner.id, worker.id, critic.id] };
}

describe("make subharness from a selection", () => {
  it("derives the interface from crossing connections and the needs from shared components", () => {
    const { p, g, team, planner, worker } = teamGraph();
    const plan = planExtraction(p, g, team);
    expect(plan?.inputs.map((x) => [x.name, x.outside])).toEqual([[planner.inputs[0]?.name, ["Trigger.event"]]]);
    expect(plan?.inputs[0]?.required).toBe(true);
    expect(plan?.outputs.map((x) => [x.name, x.type, x.outside])).toEqual([
      ["result", worker.outputs.find((o) => o.name === "result")?.type, ["Output.result"]],
    ]);
    expect(plan?.needs.map((x) => [x.name, x.type, x.inside.length, x.pulled.length])).toEqual([["Main gateway", "model_gateway", 0, 1]]);
    expect(plan?.retargetedRelations).toEqual(["r3"]);
    expect(plan?.movedLayers).toEqual(["team"]);
    expect(plan?.shrunkLayers).toEqual(["front"]);
  });

  it("replaces the selection with one instance and keeps the architecture valid", () => {
    const { p, g, team, gateway } = teamGraph();
    const plan = planExtraction(p, g, team);
    if (!plan) throw new Error("no plan");
    const { definition, instance, removedPlacements } = extractSubharness(p, g, plan, "Agent team", {
      [plan.inputs[0]?.key ?? ""]: "task",
    });
    expect(() => loadProject(p)).not.toThrow();

    expect(describeGraph(p, g)).toEqual({
      nodes: ["Agent team", "Output", "Trigger"],
      edges: ["Agent team.result -flow-> Output.result", "Trigger.event -flow-> Agent team.task"],
      relations: ["Agent team observes Output"],
    });
    expect(g.shared).toEqual([]);
    expect(removedPlacements).toHaveLength(1);
    expect(g.layers.find((l) => l.id === "front")?.members).toEqual([g.nodes.find((n) => n.label === "Trigger")?.id, instance.id]);

    expect(definition.interface?.inputs.map((x) => x.name)).toEqual(["task"]);
    expect(describeGraph(p, definition).relations).toEqual(["Planner uses need:Main gateway", "Worker uses need:Main gateway"]);
    expect(definition.layers.map((l) => l.name)).toEqual(["Team"]);
    expect(instance.bindings).toEqual({ [definition.needs[0]?.id ?? ""]: { kind: "component", ref: gateway.id } });
    expect(
      componentUsage(p)
        .get(gateway.id)
        ?.map((u) => [u.graphId, u.via]),
    ).toEqual([[definition.id, "binding"]]);

    const codes = validateArchitecture(p).map((i) => i.code);
    for (const bad of ["DANGLING_EDGE", "TYPE_MISMATCH", "UNBOUND_NEED", "INTERFACE_DRIFT", "BOUNDARY_DRIFT", "BOUNDARY_COUNT"])
      expect(codes).not.toContain(bad);
  });

  it("merges fan-in and fan-out into single interface ports", () => {
    const p = newProject();
    const g = p.root;
    const src = createBlock("trigger", 0, 0);
    const a = createBlock("worker", 300, 0);
    const b = createBlock("worker", 300, 200);
    const sink1 = createBlock("output", 700, 0);
    const sink2 = createBlock("output", 700, 200);
    g.nodes.push(src, a, b, sink1, sink2);
    link(g, src, "event", a, a.inputs[0]?.name ?? "");
    link(g, src, "event", b, b.inputs[0]?.name ?? "");
    link(g, a, "result", sink1, sink1.inputs[0]?.name ?? "");
    link(g, a, "result", sink2, sink2.inputs[0]?.name ?? "");
    const plan = planExtraction(p, g, [a.id, b.id]);
    expect(plan?.inputs).toHaveLength(1);
    expect(plan?.outputs).toHaveLength(1);
    if (!plan) return;
    const { definition } = extractSubharness(p, g, plan, "Pair");
    expect(g.edges).toHaveLength(3);
    expect(definition.edges).toHaveLength(3);
    expect(() => loadProject(p)).not.toThrow();
  });

  it("forwards needs of the enclosing definition, and ignores boundary-only selections", () => {
    const p = newProject();
    const outer = createDefinition(p, "Outer");
    insertInstance(p, p.root, outer, { x: 0, y: 0 });
    const need = addNeed(outer, "Gateway", "model_gateway");
    const agent = createBlock("agent", 0, 0);
    outer.nodes.push(agent);
    const ref = placeShared(outer, "need", need.id, { x: 0, y: 300 });
    outer.relations.push({ id: "u", from: agent.id, to: ref.id, kind: "uses", label: "" });
    expect(planExtraction(p, outer, [outer.nodes[0]?.id ?? ""])).toBeNull();
    const plan = planExtraction(p, outer, [agent.id, ref.id]);
    if (!plan) throw new Error("no plan");
    const { definition, instance } = extractSubharness(p, outer, plan, "Inner");
    expect(instance.bindings).toEqual({ [definition.needs[0]?.id ?? ""]: { kind: "need", ref: need.id } });
    expect(() => loadProject(p)).not.toThrow();
  });
});

describe("unpack and make unique", () => {
  it("unpacking an extracted team restores the original architecture", () => {
    const { p, g, team } = teamGraph();
    const before = describeGraph(p, g);
    const plan = planExtraction(p, g, team);
    if (!plan) throw new Error("no plan");
    const { instance, definition } = extractSubharness(p, g, plan, "Team");
    const result = inlineInstance(p, g, instance.id);
    expect(result).toMatchObject({ droppedRelations: 1, droppedPlacements: 0, definitionDeleted: true });
    expect(p.subgraphs.find((x) => x.id === definition.id)).toBeUndefined();
    const after = describeGraph(p, g);
    expect(after.nodes).toEqual(before.nodes);
    expect(after.edges).toEqual(before.edges);
    // The relation from inside to an outside node was coarsened to the instance and cannot be restored.
    expect(after.relations).toEqual(before.relations.filter((r) => !r.includes("observes")));
    expect(() => loadProject(p)).not.toThrow();
  });

  it("keeps a definition that other instances still use", () => {
    const { p, g, team } = teamGraph();
    const plan = planExtraction(p, g, team);
    if (!plan) throw new Error("no plan");
    const { instance, definition } = extractSubharness(p, g, plan, "Team");
    insertInstance(p, g, definition, { x: 0, y: 900 });
    expect(inlineInstance(p, g, instance.id)?.definitionDeleted).toBe(false);
    expect(p.subgraphs.some((x) => x.id === definition.id)).toBe(true);
  });

  it("gives one instance its own copy of the definition", () => {
    const { p, g, team, gateway } = teamGraph();
    const plan = planExtraction(p, g, team);
    if (!plan) throw new Error("no plan");
    const { instance, definition } = extractSubharness(p, g, plan, "Team");
    const other = insertInstance(p, g, definition, { x: 0, y: 900 }) as HarnessNode;
    other.bindings = { [definition.needs[0]?.id ?? ""]: { kind: "component", ref: gateway.id } };
    const fork = forkDefinition(p, g, instance.id);
    expect(fork?.name).toBe("Team (variant)");
    expect(instance.subgraphId).toBe(fork?.id);
    expect(instance.label).toBe("Team (variant)");
    fork?.nodes.push(createBlock("critic", 0, 0));
    expect(definition.nodes).toHaveLength(fork ? fork.nodes.length - 1 : 0);
    expect(() => loadProject(p)).not.toThrow();
  });
});
