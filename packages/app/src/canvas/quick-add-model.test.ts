import { connect, createBlock, newGraph } from "@harness/core";
import { describe, expect, it } from "vitest";
import { type AddMode, addCandidates, applyQuickAdd, planQuickAdd } from "./quick-add-model";

const pos = { x: 80, y: 180 };

function setup() {
  const graph = newGraph("Workshop");
  const source = createBlock("trigger", 0, 0);
  const target = createBlock("agent", 300, 0);
  graph.nodes.push(source, target);
  const from = { node: source.id, port: source.outputs[0]?.id ?? "" };
  const to = { node: target.id, port: target.inputs[0]?.id ?? "" };
  const connection = connect(graph, from, to, "control", "run when ready");
  if (!connection.ok) throw new Error(connection.message);
  return { graph, from, to, target, edge: connection.edge };
}

describe("canvas quick add", () => {
  it("only offers compatible inputs and refuses incompatible or stale choices", () => {
    const { graph, from } = setup();
    const mode = { kind: "output", from } as const;
    const options = addCandidates(graph, mode);
    expect(options.find((option) => option.def.id === "agent")?.ports).toEqual([{ input: 0 }]);
    expect(options.some((option) => option.def.id === "trigger")).toBe(false);
    const before = structuredClone(graph);
    expect(planQuickAdd(graph, mode, "agent", pos, { input: 1 })).toBeNull();
    expect(planQuickAdd(graph, { kind: "output", from: { ...from, port: "missing" } }, "agent", pos, { input: 0 })).toBeNull();
    expect(graph).toEqual(before);
  });

  it("validates both sides of an insertion and keeps the old label, kind and ID on the first leg", () => {
    const { graph, edge, from, to } = setup();
    const mode: AddMode = { kind: "edge", id: edge.id };
    const options = addCandidates(graph, mode);
    expect(options.some((option) => option.def.id === "output")).toBe(false);
    expect(options.find((option) => option.def.id === "gate")?.ports).toEqual([
      { input: 0, output: 0 },
      { input: 0, output: 1 },
    ]);
    expect(planQuickAdd(graph, mode, "gate", pos, { input: 0 })).toBeNull();
    const plan = planQuickAdd(graph, mode, "gate", pos, { input: 0, output: 1 });
    if (!plan) throw new Error("expected insertion plan");
    expect(graph.edges).toEqual([edge]);
    applyQuickAdd(graph, plan);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toEqual([
      { ...edge, from, to: { node: plan.node.id, port: plan.node.inputs[0]?.id } },
      { id: expect.any(String), kind: edge.kind, label: "", from: { node: plan.node.id, port: plan.node.outputs[1]?.id }, to },
    ]);
  });

  it("places a continuation clear of existing nodes, including larger measured ones", () => {
    const { graph, from, target } = setup();
    const plan = planQuickAdd(
      graph,
      { kind: "output", from },
      "gate",
      pos,
      { input: 0 },
      new Map([[target.id, { width: 212, height: 440 }]]),
    );
    expect(plan?.node).toMatchObject({ x: 300, y: 468 });
    expect(plan?.edges).toHaveLength(1);
    expect(graph.nodes).toHaveLength(2);
  });
});
