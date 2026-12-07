import { describe, expect, it } from "vitest";
import {
  createAgent,
  createBlock,
  DesignProposalSchema,
  fullMarkdown,
  instantiateBlueprint,
  newProject,
  type Project,
  ProjectSchema,
  previewDesignProposal,
  specification,
  stanceOf,
  validateArchitecture,
} from "../src";

/** A root graph with a planner (crutch by default), a sandbox (guard) and a metrics meter that replaces the planner. */
function design(): { p: Project; planner: string; meter: string } {
  const p = newProject();
  const planner = createBlock("planner", 0, 0);
  const sandbox = createBlock("sandbox", 300, 0);
  const meter = createBlock("metrics", 600, 0);
  p.root.nodes.push(planner, sandbox, meter);
  p.root.relations.push({ id: "r1", from: meter.id, to: planner.id, kind: "replaces", label: "" });
  return { p, planner: planner.id, meter: meter.id };
}

const outgrown = (p: Project) => validateArchitecture(p).filter((i) => i.code === "CRUTCH_OUTGROWN");

describe("stance: guard, crutch, meter", () => {
  it("resolves the instance value first, then the block type's default, else null", () => {
    expect(stanceOf({ type: "planner" })).toBe("crutch");
    expect(stanceOf({ type: "sandbox" })).toBe("guard");
    expect(stanceOf({ type: "metrics" })).toBe("meter");
    expect(stanceOf({ type: "model" })).toBeNull();
    expect(stanceOf({ type: "gate" })).toBeNull();
    expect(stanceOf({ type: "gate", stance: "guard" })).toBe("guard");
    expect(stanceOf({ type: "planner", stance: "guard" })).toBe("guard");
  });

  it("is optional in the file format and rejects unknown values", () => {
    const { p } = design();
    expect(ProjectSchema.safeParse(p).success).toBe(true);
    const node = p.root.nodes[0];
    if (!node) throw new Error("no node");
    node.stance = "crutch";
    node.builtFor = "mid";
    expect(ProjectSchema.safeParse(p).success).toBe(true);
    (node as { stance: string }).stance = "scaffold";
    expect(ProjectSchema.safeParse(p).success).toBe(false);
  });

  it("warns when an agent's model tier is above what a crutch was built for, in nested harnesses too", () => {
    const { p, planner } = design();
    const n = p.root.nodes.find((x) => x.id === planner);
    if (!n) throw new Error("no planner");
    expect(outgrown(p)).toEqual([]); // no agent, no tier
    n.builtFor = "mid";
    const agent = createAgent(p, { name: "Coder", modelTier: "mid" });
    expect(outgrown(p)).toEqual([]); // same tier: still helps
    agent.modelTier = "frontier";
    const [issue] = outgrown(p);
    expect(issue).toMatchObject({ severity: "warning", nodeId: planner, graphId: "root" });
    expect(issue?.message).toContain("Coder");
    n.stance = "guard"; // reclassified: no longer a crutch
    expect(outgrown(p)).toEqual([]);
  });

  it("carries the resolved stance into the spec and lists crutches with their meters in Markdown", () => {
    const { p, planner } = design();
    const n = p.root.nodes.find((x) => x.id === planner);
    if (n) n.builtFor = "mid";
    const spec = specification(p);
    const nodes = spec.graphs[0]?.nodes ?? [];
    expect(nodes.map((x) => [x.type, x.stance])).toEqual([
      ["planner", "crutch"],
      ["sandbox", "guard"],
      ["metrics", "meter"],
    ]);
    expect(nodes[0]?.builtFor).toBe("mid");
    const md = fullMarkdown(p);
    expect(md).toContain("## Guards, crutches and meters");
    expect(md).toContain("| Planner | mid | Metrics / Alerts |");
    expect(md).toContain("Stance: crutch (built for mid models)");
  });

  it("lets agents set and clear a stance through a design proposal", () => {
    const { p, planner } = design();
    const run = (operations: unknown[]) =>
      previewDesignProposal(p, DesignProposalSchema.parse({ version: 1, baseRevision: 1, graphId: "root", title: "t", operations }));
    const set = run([{ op: "update_node", node: planner, stance: "guard", builtFor: "small" }]);
    const node = set.project.root.nodes.find((x) => x.id === planner);
    expect(node?.stance).toBe("guard");
    expect(node?.builtFor).toBe("small");
    expect(set.review.map((r) => r.text)).toContain("Planner · Stance");
    const cleared = run([{ op: "update_node", node: planner, stance: null }]);
    expect(cleared.project.root.nodes.find((x) => x.id === planner)?.stance).toBeUndefined();
  });

  it("ships a Freehand blueprint whose meter replaces threshold compaction", () => {
    const p = newProject();
    const g = instantiateBlueprint(p, "freehand");
    const byKey = (key: string) => g.nodes.find((n) => n.reference?.upstreamKey === key);
    const meter = byKey("meter");
    const compaction = byKey("compaction");
    expect(meter && stanceOf(meter)).toBe("meter");
    expect(compaction && stanceOf(compaction)).toBe("crutch");
    expect(g.relations).toContainEqual(expect.objectContaining({ kind: "replaces", from: meter?.id, to: compaction?.id }));
    expect(validateArchitecture(p).filter((i) => i.graphId === g.id && i.severity === "error")).toEqual([]);
  });
});
