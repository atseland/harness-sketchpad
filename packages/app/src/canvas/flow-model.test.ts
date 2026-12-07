import { describe, expect, it } from "vitest";
import { type CanvasNode, emphasize, type HarnessFlowEdge, routeBackEdges } from "./flow-model";

const node = (id: string, x: number, y = 0, h = 80) =>
  ({ id, type: "harness", position: { x, y }, measured: { width: 200, height: h }, data: {} }) as unknown as CanvasNode;
const edge = (id: string, source: string, target: string, type: "typed" | "relation" = "typed"): HarnessFlowEdge => ({
  id,
  source,
  target,
  type,
  data: { label: "", kind: "flow" },
});

describe("edge emphasis", () => {
  it("leaves edges alone without focus", () => {
    const edges = [edge("e1", "a", "b")];
    expect(emphasize(edges, new Set(), null)).toBe(edges);
  });

  it("dims edges away from the focused node and draws the active ones last", () => {
    const out = emphasize([edge("e1", "a", "b"), edge("e2", "c", "d"), edge("e3", "d", "a")], new Set(["a"]), null);
    expect(out.map((e) => [e.id, e.data?.emphasis])).toEqual([
      ["e2", "dim"],
      ["e1", "active"],
      ["e3", "active"],
    ]);
  });

  it("keeps a selected edge active", () => {
    const out = emphasize([edge("e1", "a", "b"), edge("e2", "c", "d")], new Set(), "e2");
    expect(out.find((e) => e.id === "e2")?.data?.emphasis).toBe("active");
  });
});

describe("back-edge lanes", () => {
  const nodes = [node("a", 0), node("b", 400), node("c", 800)];

  it("routes connections that run backwards around every node in their span", () => {
    const out = routeBackEdges([edge("fwd", "a", "b"), edge("back", "c", "a")], nodes);
    expect(out.find((e) => e.id === "fwd")?.data?.lane).toBeUndefined();
    // Below the row of 80px-high nodes, with a 36px gap.
    expect(out.find((e) => e.id === "back")?.data?.lane).toBe(116);
  });

  it("stacks overlapping detours on their own lanes, shortest innermost", () => {
    const out = routeBackEdges([edge("long", "c", "a"), edge("short", "b", "a")], nodes);
    const lane = (id: string) => out.find((e) => e.id === id)?.data?.lane ?? 0;
    expect(lane("short")).toBeLessThan(lane("long"));
  });

  it("goes above when that is the shorter detour", () => {
    const low = [node("a", 0, 0), node("b", 400, 0), node("tall", 200, -20, 600)];
    const out = routeBackEdges([edge("back", "b", "a")], low);
    expect(out[0]?.data?.lane).toBeLessThan(0);
  });

  it("ignores relations", () => {
    const out = routeBackEdges([edge("r", "c", "a", "relation")], nodes);
    expect(out[0]?.data?.lane).toBeUndefined();
  });
});
