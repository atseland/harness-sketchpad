import { describe, expect, it } from "vitest";
import {
  applyTemplate,
  BLOCKS,
  createBlock,
  fullMarkdown,
  HARNESS_COMPONENTS,
  harnessCard,
  harnessComponentOf,
  loadProject,
  newProject,
  specification,
  TEMPLATES,
  validateArchitecture,
} from "../src";

const NEW_TEMPLATES = [
  "Long-running coding agent",
  "Planner, generator and evaluator",
  "Self-improving harness (Harness²-style)",
  "Secure execution platform",
  "Enterprise agent gateway",
  "Eval flywheel",
];

const fromTemplate = (name: string) => {
  const t = TEMPLATES.find((x) => x.name === name);
  if (!t) throw new Error(`no template ${name}`);
  const p = newProject(name);
  applyTemplate(p.root, t);
  return p;
};

describe("harness infrastructure templates", () => {
  it.each(NEW_TEMPLATES)("%s builds a valid graph without errors", (name) => {
    const p = fromTemplate(name);
    expect(() => loadProject(JSON.parse(JSON.stringify(p)))).not.toThrow();
    expect(validateArchitecture(p).filter((i) => i.severity === "error")).toEqual([]);
  });

  it.each(TEMPLATES.map((t) => t.name))("%s wires connections to typed library inputs", (name) => {
    const p = fromTemplate(name);
    const labels = p.root.nodes.map((n) => `${n.label} / `);
    const inputs = p.root.nodes.flatMap((n) => n.inputs);
    expect(inputs.filter((x) => labels.some((l) => x.name.startsWith(l)))).toEqual([]);
    const fed = new Set(p.root.edges.map((e) => e.to.port));
    expect(inputs.filter((x) => x.required && !fed.has(x.id))).toEqual([]);
  });

  it("keeps Blank canvas last", () => {
    expect(TEMPLATES.at(-1)?.name).toBe("Blank canvas");
  });

  it("counts an egress proxy or MCP gateway as enforcement for what it constrains", () => {
    const codes = validateArchitecture(fromTemplate("Secure execution platform")).map((i) => i.code);
    expect(codes).not.toContain("POLICY_UNSPECIFIED");
  });
});

describe("harness card", () => {
  it("maps every block type except entry, model, utility and contract blocks", () => {
    const unmapped = BLOCKS.filter((b) => !harnessComponentOf(b.id)).map((b) => b.id);
    expect(unmapped.sort()).toEqual(
      [
        "claude_code",
        "command",
        "custom",
        "model",
        "model_gateway",
        "output",
        "schema",
        "stream",
        "structured_output",
        "sub_input",
        "sub_output",
        "transform",
        "trigger",
      ].sort(),
    );
    expect(HARNESS_COMPONENTS.map((c) => c.band)).toEqual([
      "cognitive",
      "cognitive",
      "cognitive",
      "cognitive",
      "control",
      "control",
      "assurance",
      "assurance",
    ]);
  });

  it("shows which components a design leaves undescribed", () => {
    expect(harnessCard(fromTemplate("Minimal agent loop")).undescribed).toEqual(["sandbox", "permissions", "verification", "runtime"]);
    const secure = harnessCard(fromTemplate("Secure execution platform"));
    expect(secure.components.find((c) => c.key === "sandbox")?.describedBy.map((x) => x.label)).toEqual([
      "Sandbox pool",
      "MicroVM sandbox",
      "Snapshot / resume",
      "Egress proxy",
    ]);
    expect(secure.components.find((c) => c.key === "permissions")?.describedBy.map((x) => x.type)).toEqual([
      "policy",
      "approval",
      "credential_broker",
    ]);
  });

  it("pairs roles with the models they are connected to", () => {
    const card = harnessCard(fromTemplate("Enterprise agent gateway"));
    expect(card.models.map((m) => [m.role.label, m.models.map((x) => x.label)])).toEqual([["Orchestrating agent", ["Model gateway"]]]);
    const p = newProject();
    const worker = createBlock("worker", 0, 0);
    worker.config.model = "small-fast-model";
    p.root.nodes.push(worker);
    expect(harnessCard(p).models).toEqual([expect.objectContaining({ configured: "small-fast-model", models: [] })]);
  });

  it("lists what a harness editor may change, and the nodes it relates to", () => {
    const p = newProject();
    const editor = createBlock("harness_editor", 0, 0);
    const skill = createBlock("skill", 300, 0);
    p.root.nodes.push(editor, skill);
    p.root.relations.push({ id: "r", from: editor.id, to: skill.id, kind: "constrains", label: "edits" });
    const [entry] = harnessCard(p).mutable;
    expect(entry?.declared).toContain("guardrails");
    expect(entry?.targets.map((x) => x.label)).toEqual(["Skill"]);
  });

  it("is part of the implementation spec", () => {
    const spec = specification(fromTemplate("Eval flywheel"));
    expect(spec.harnessCard.undescribed).toEqual(["context", "tools", "sandbox", "permissions", "runtime"]);
    expect(spec.semantics.harnessCard).toContain("eight harness components");
  });

  it("is in the Markdown, after the summary and before the graphs", () => {
    const p = fromTemplate("Enterprise agent gateway");
    const gw = p.root.nodes.find((n) => n.label === "MCP gateway");
    if (gw) gw.label = "MCP | gateway";
    const md = fullMarkdown(p);
    expect(md.indexOf("- Validation (Sketch mode): valid")).toBeLessThan(md.indexOf("## Harness card"));
    expect(md.indexOf("## Harness card")).toBeLessThan(md.indexOf("## Enterprise agent gateway\nRoot graph."));
    expect(md).toContain("## Harness card\n4 of 8 harness components described.");
    expect(md).toContain("| Control | Sandboxing | Not described |");
    expect(md).toContain("Agent & MCP registry, Agent gateway (A2A), MCP \\| gateway, MCP servers");
    expect(md).toContain("### Models per role\n- Orchestrating agent: Model gateway");
  });
});

describe("Markdown export", () => {
  it("leaves out empty sections and carries no JSON dump", () => {
    const md = fullMarkdown(fromTemplate("Enterprise agent gateway"));
    for (const absent of ["## Validation issues", "## Shared components", "## Registry", "### Groups", "```json"])
      expect(md).not.toContain(absent);
    expect(md).toContain("### Connections\n- ");
  });

  it("names the issue code and where it is", () => {
    const md = fullMarkdown(fromTemplate("Minimal agent loop"));
    expect(md).toMatch(/## Validation issues\n- warning `TERMINATION_UNSPECIFIED` \(Minimal agent loop › [^)]+\): /);
  });
});
