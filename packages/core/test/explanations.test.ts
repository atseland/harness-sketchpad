import { describe, expect, it } from "vitest";
import {
  addNeed,
  BLOCKS,
  blockExplanation,
  connect,
  createBlock,
  createComponent,
  createDefinition,
  explainSelection,
  explanationCatalog,
  explanationTypes,
  fullMarkdown,
  newProject,
  placeShared,
  serializeProject,
  specification,
} from "../src";

describe("English block explanations", () => {
  it("covers the exact catalog, with real configuration keys and distinct copy for each purpose", () => {
    expect([...explanationTypes].sort()).toEqual(BLOCKS.map((b) => b.id).sort());
    for (const b of BLOCKS) {
      const { purpose, how, field } = blockExplanation(b.id);
      expect(purpose, b.id).not.toBe(b.description);
      expect(how, b.id).not.toBe(purpose);
      expect(how, b.id).not.toBe(b.description);
      if (field)
        expect(
          b.fields.map((f) => f.key),
          b.id,
        ).toContain(field);
    }
  });

  it("follows edited port IDs and labels, not the catalog's default outcomes", () => {
    const p = newProject();
    const g = p.root;
    const gate = createBlock("gate", 0, 0);
    const review = createBlock("approval", 0, 0);
    gate.label = "Release check";
    review.label = "Editor review";
    const fail = gate.outputs[1];
    const input = review.inputs[0];
    if (!fail || !input) throw new Error("Test blocks missing default ports");
    fail.name = "needs work";
    g.nodes.push(gate, review);
    connect(g, { node: gate.id, port: fail.id }, { node: review.id, port: input.id });
    gate.config.criteria = "  ";
    const guide = () => explainSelection(p, g, gate.id);
    expect(guide()?.how).toBe(blockExplanation("gate").how);
    expect(guide()?.facts.map((f) => f.text)).toEqual([
      "Acceptance criteria: not specified.",
      "No outgoing connection is drawn for “pass”.",
      "“needs work” connects to ",
    ]);
    expect(guide()?.facts[2]?.target).toEqual({ id: review.id, label: "Editor review · input" });
    gate.config.criteria = "Two reviewers signed off";
    expect(guide()?.facts[0]?.text).toBe("Acceptance criteria: Two reviewers signed off");
    review.inputs = [];
    expect(guide()?.facts[2]?.text).toContain("missing endpoint");
  });

  it("reads the component through a placement and does not invent configuration for an unbound need", () => {
    const p = newProject();
    const g = createDefinition(p, "Editor");
    const c = createComponent(p, "memory", "Shared history");
    c.config.retention = "30 days";
    const need = addNeed(g, "Prior decisions", "memory", false);
    const a = placeShared(g, "component", c.id, { x: 0, y: 0 });
    const b = placeShared(g, "need", need.id, { x: 0, y: 0 });
    expect(explainSelection(p, g, a.id)?.facts[0]?.text).toContain("30 days");
    const guide = explainSelection(p, g, b.id);
    expect(guide?.how).toBe(blockExplanation("memory").how);
    expect(guide?.facts).toHaveLength(1);
    expect(guide?.facts[0]?.text).toContain("optional dependency of Editor");
    expect(explainSelection(p, g, "missing")).toBeUndefined();
  });

  it("snapshots only the types in use, without writing catalog text to the project", () => {
    const p = newProject();
    const gate = createBlock("gate", 0, 0);
    gate.notes = "Keep editorial decisions separate.";
    p.root.nodes.push(gate);
    const before = serializeProject(p);
    explainSelection(p, p.root, gate.id);
    const sp = specification(p);
    const { purpose, how } = blockExplanation("gate");
    expect(sp.explanationCatalog).toEqual({
      ...explanationCatalog,
      entries: { gate: { purpose, how } },
    });
    expect(fullMarkdown(p)).toContain(how);
    expect(serializeProject(p)).toBe(before);
    expect(before).toContain(gate.notes);
    expect(before).not.toContain(how);
  });
});
