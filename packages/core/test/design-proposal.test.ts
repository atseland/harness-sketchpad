import { describe, expect, it } from "vitest";
import {
  createBlock,
  DesignProposalSchema,
  designCatalog,
  formatZodError,
  newProject,
  previewDesignProposal,
  proposalJsonSchema,
  readDesign,
} from "../src";

const proposal = (operations: unknown[]) =>
  DesignProposalSchema.parse({ version: 1, baseRevision: 1, graphId: "root", title: "Describe approval", operations });

describe("design proposals", () => {
  it("reuses real ports, validates the result, and never mutates the supplied document", () => {
    const p = newProject();
    const request = createBlock("trigger", 0, 0);
    p.root.nodes.push(request);
    const { project, review, validation } = previewDesignProposal(
      p,
      proposal([
        { op: "add_block", as: "review", type: "approval", x: 300, y: 0, label: "Publish approval" },
        { op: "update_node", node: "review", config: { condition: "Before publishing" } },
        { op: "connect", from: { node: request.id, port: "event" }, to: { node: "review", port: "input" } },
      ]),
    );
    const reviewNode = project.root.nodes.find((n) => n.type === "approval");
    expect(p.root.nodes).toEqual([request]);
    expect(p.root.edges).toEqual([]);
    expect(reviewNode?.config.condition).toBe("Before publishing");
    expect(project.root.edges[0]?.to.node).toBe(reviewNode?.id);
    expect(validation.errors).toBe(0);
    expect(review.map((line) => line.text)).toContain("Connect Trigger / Input · event → Publish approval · input (flow)");
  });

  it("fails the whole proposal on an incompatible connection", () => {
    const p = newProject();
    const request = createBlock("trigger", 0, 0);
    p.root.nodes.push(request);
    expect(() =>
      previewDesignProposal(
        p,
        proposal([
          { op: "add_block", as: "agent", type: "agent", x: 300, y: 0 },
          { op: "connect", from: { node: request.id, port: "event" }, to: { node: "agent", port: "context" } },
        ]),
      ),
    ).toThrow(/Operation 2.*Incompatible ports/);
    expect(p.root.nodes).toEqual([request]);
  });

  it("reports incomplete architecture that a human may still choose to sketch", () => {
    const p = newProject();
    const result = previewDesignProposal(p, proposal([{ op: "insert_blueprint", as: "t3", blueprint: "t3-code", x: 0, y: 0 }]));
    expect(result.newIssues.map((i) => i.code)).toContain("REQUIRED_INPUT");
    expect(result.project.subgraphs[0]?.reference?.key).toBe("t3-code");
    expect(p.subgraphs).toHaveLength(0);
  });

  it("places the closed-source Claude Code blueprint as one bare node: no subharness, no definition", () => {
    const p = newProject();
    const result = previewDesignProposal(p, proposal([{ op: "insert_blueprint", as: "cc", blueprint: "claude-code", x: 10, y: 20 }]));
    expect(result.project.subgraphs).toHaveLength(0);
    expect(result.project.root.nodes).toHaveLength(1);
    const n = result.project.root.nodes[0];
    expect(n?.type).toBe("claude_code");
    expect(n?.subgraphId).toBeUndefined();
    expect(n?.inputs.map((x) => x.name)).toContain("hooks");
  });

  it("rejects extra keys and cannot create or replace structural nodes as ordinary blocks", () => {
    expect(() => proposal([{ op: "update_node", node: "n", id: "new" }])).toThrow();
    expect(() => previewDesignProposal(newProject(), proposal([{ op: "add_block", as: "n", type: "sub_input", x: 0, y: 0 }]))).toThrow(
      /Cannot add block type/,
    );
    expect(() =>
      previewDesignProposal(newProject(), proposal([{ op: "insert_blueprint", as: "n", blueprint: "missing", x: 0, y: 0 }])),
    ).toThrow(/Unknown blueprint/);
    expect(formatZodError(DesignProposalSchema.safeParse({}).error)).toContain("baseRevision");
  });
});

describe("selective design reads", () => {
  it("does not return node config or notes until the node is requested", () => {
    const p = newProject();
    const b = createBlock("approval", 0, 0);
    b.label = "Require sign-off";
    b.notes = "Only this node should show this note.";
    p.root.nodes.push(b);
    expect(JSON.stringify(readDesign(p, "root", "summary"))).not.toContain(b.label);
    expect(JSON.stringify(readDesign(p, "root", "graph"))).toContain(b.label);
    expect(JSON.stringify(readDesign(p, "root", "graph"))).not.toContain(b.notes);
    expect(readDesign(p, "root", "node", undefined, b.id)).toMatchObject({ notes: b.notes, explanation: { purpose: expect.any(String) } });
    expect(designCatalog("", "approval")).toMatchObject({ interface: { inputs: [{ name: "input", type: "any", required: true }] } });
  });
});

describe("package, agent and target operations", () => {
  const base = () => {
    const p = newProject();
    p.root.nodes.push(createBlock("hook", 0, 0));
    return p;
  };

  it("creates packages and agents, assigns nodes by alias and keeps the input untouched", () => {
    const p = base();
    const hook = p.root.nodes[0];
    const result = previewDesignProposal(
      p,
      proposal([
        { op: "set_target", runtime: "pi", version: "0.1.0", control: "sdk" },
        { op: "upsert_package", as: "guard", name: "guard", origin: "own", source: "local", spec: "./extensions/guard" },
        { op: "update_node", node: hook?.id, packageId: "guard", runsIn: "agent", config: { phase: "tool_call" } },
        { op: "upsert_agent", as: "dev", name: "Developer", role: "Writes code", graphId: "root", packages: ["guard"], tools: ["read"] },
      ]),
    );
    const pkg = result.project.packages?.[0];
    expect(result.project.target).toEqual({ runtime: "pi", version: "0.1.0", control: "sdk" });
    expect(result.project.root.nodes[0]?.packageId).toBe(pkg?.id);
    expect(result.project.agents?.[0]).toMatchObject({ name: "Developer", packages: [pkg?.id], tools: ["read"] });
    expect(result.review.map((r) => r.text)).toEqual(
      expect.arrayContaining(["Set implementation target", "Add package guard", "Add agent Developer"]),
    );
    expect(p.packages).toBeUndefined();
    expect(p.target).toBeUndefined();
  });

  it("patches and deletes by id, clearing optional fields with null", () => {
    const p = base();
    const first = previewDesignProposal(
      p,
      proposal([
        { op: "upsert_package", as: "x", name: "x", origin: "third-party", source: "npm", spec: "npm:@example/x", version: "1.0.0" },
        { op: "upsert_agent", as: "a", name: "A", graphId: "root" },
      ]),
    ).project;
    const [pkg, agent] = [first.packages?.[0], first.agents?.[0]];
    const next = previewDesignProposal(
      first,
      proposal([
        { op: "upsert_package", id: pkg?.id, spec: "npm:@example/x@1.0.0", version: null },
        { op: "upsert_agent", id: agent?.id, model: "m", control: "rpc" },
        { op: "delete_agent", id: agent?.id },
        { op: "delete_package", id: pkg?.id },
      ]),
    );
    expect(next.project.packages).toBeUndefined();
    expect(next.project.agents).toBeUndefined();
    expect(next.review.map((r) => r.text)).toContain("Package x · version");
  });

  it("rejects unknown packages and ambiguous upserts", () => {
    const p = base();
    const hook = p.root.nodes[0]?.id;
    expect(() => previewDesignProposal(p, proposal([{ op: "update_node", node: hook, packageId: "nope" }]))).toThrow(/Package not found/);
    expect(() => previewDesignProposal(p, proposal([{ op: "upsert_package", name: "x" }]))).toThrow(/id to change a package/);
    expect(() => previewDesignProposal(p, proposal([{ op: "upsert_package", as: "x" }]))).toThrow(/name is required/);
    expect(() => previewDesignProposal(p, proposal([{ op: "upsert_agent", as: "a", name: "A", graphId: "missing" }]))).toThrow(
      /Graph not found/,
    );
  });

  it("exposes target, packages and agents in the summary and the proposal schema", () => {
    const p = base();
    p.target = { runtime: "pi" };
    const summary = readDesign(p, "root", "summary") as { target: unknown; packages: unknown[]; agents: unknown[] };
    expect(summary).toMatchObject({ target: { runtime: "pi" }, packages: [], agents: [] });
    expect(JSON.stringify(proposalJsonSchema())).toContain("upsert_package");
  });
});
