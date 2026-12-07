import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  autoLayout,
  BLOCKS,
  connect,
  copyNodes,
  createBlock,
  createDefinition,
  graphDiff,
  insertInstance,
  instantiateBlueprint,
  LIBRARY_BLOCKS,
  loadProject,
  loadProjectText,
  makePort,
  NODE_ROLES,
  newProject,
  type Project,
  pasteNodes,
  projectJsonSchema,
  provenance,
  removeNodes,
  replacePorts,
  serializeProject,
  syncInterface,
  validateArchitecture,
} from "../src";
import { here, readJson } from "./helpers";

describe("catalog", () => {
  it("has 117 block types in 16 groups, 115 of them (incl. Subharness) in the library", () => {
    expect(BLOCKS).toHaveLength(117);
    expect(new Set(BLOCKS.map((b) => b.group)).size).toBe(16);
    expect(LIBRARY_BLOCKS).toHaveLength(115);
  });

  it("gives every block a role, and uses every role", () => {
    const role = (id: string) => BLOCKS.find((b) => b.id === id)?.role;
    expect(new Set(BLOCKS.map((b) => b.role))).toEqual(new Set(NODE_ROLES));
    expect([role("router"), role("agent"), role("memory"), role("sandbox"), role("trigger")]).toEqual([
      "orchestrator",
      "agent",
      "state",
      "execution",
      "entry",
    ]);
  });

  it("gives every block its own icon and trimmed field defaults", () => {
    expect(new Set(BLOCKS.map((b) => b.icon)).size).toBe(BLOCKS.length);
    expect(BLOCKS.flatMap((b) => b.fields).some((f) => f.default.trim() !== f.default)).toBe(false);
  });
});

const fixture = () => readJson<Project>("fixtures", "mixed.harness.json");

describe("file format", () => {
  it("round-trips v6 files", () => {
    const project = loadProject(fixture());
    expect(project.subgraphs.map((g) => g.name)).toEqual(["OpenCode", "Pi Agent", "Codex", "Review loop"]);
    expect(loadProjectText(serializeProject(project))).toEqual(project);
  });

  it("reads only the current version", () => {
    expect(() => loadProject({ ...fixture(), version: 5 })).toThrow(/Unsupported project version 5; this version reads v6/);
    expect(() => loadProject({ name: "old", nodes: [], edges: [] })).toThrow(/format must be "harness-sketchpad"/);
    expect(() => loadProjectText("{")).toThrow(/not valid JSON/);
  });

  it("rejects unknown blocks, dangling ports and recursion", () => {
    const unknown = fixture();
    const first = unknown.root.nodes[0];
    if (first) first.type = "nope";
    expect(() => loadProject(unknown)).toThrow(/Unknown block type/);
    const broken = fixture();
    (broken.root.edges[0] as { from: { port: string } }).from.port = "missing";
    expect(() => loadProject(broken)).toThrow(/source port does not exist/);
    const p = newProject();
    const a = createDefinition(p, "A");
    const b = createDefinition(p, "B");
    insertInstance(p, a, b, { x: 0, y: 0 });
    const cyclic = structuredClone(p);
    const inst = structuredClone(cyclic.subgraphs[0]?.nodes.at(-1));
    if (inst) {
      inst.id = "loop";
      inst.subgraphId = a.id;
      cyclic.subgraphs[1]?.nodes.push(inst);
    }
    expect(() => loadProject(cyclic)).toThrow(/Recursive/);
  });

  it("publishes a JSON Schema that matches the committed schema file", () => {
    const schema = projectJsonSchema();
    expect(schema.$schema).toContain("2020-12");
    expect(JSON.stringify(schema)).toContain("tool_result");
    const committed = JSON.parse(readFileSync(here("../schema/harness.schema.json"), "utf8"));
    expect(committed).toEqual(schema);
  });
});

describe("graph operations", () => {
  it("rejects incompatible connections and duplicates", () => {
    const p = newProject();
    const model = createBlock("model", 0, 0);
    const tool = createBlock("tool", 300, 0);
    p.root.nodes.push(model, tool);
    const from = { node: model.id, port: model.outputs[0]?.id ?? "" };
    const bad = connect(p.root, from, { node: tool.id, port: tool.inputs[0]?.id ?? "" });
    expect(bad).toMatchObject({ ok: false, reason: "incompatible" });
    tool.inputs[0] = { ...makePort("anything"), id: tool.inputs[0]?.id ?? "" };
    expect(connect(p.root, from, { node: tool.id, port: tool.inputs[0].id }).ok).toBe(true);
    expect(connect(p.root, from, { node: tool.id, port: tool.inputs[0].id })).toMatchObject({ reason: "duplicate" });
  });

  it("keeps connections across port reorder and drops them on delete", () => {
    const p = newProject();
    const a = createBlock("trigger", 0, 0);
    const b = createBlock("agent", 300, 0);
    p.root.nodes.push(a, b);
    const [task, context] = b.inputs;
    connect(p.root, { node: a.id, port: a.outputs[0]?.id ?? "" }, { node: b.id, port: task?.id ?? "" });
    replacePorts(
      p.root,
      b,
      "inputs",
      [context, task].filter((x) => !!x),
    );
    expect(p.root.edges).toHaveLength(1);
    replacePorts(
      p.root,
      b,
      "inputs",
      [context].filter((x) => !!x),
    );
    expect(p.root.edges).toHaveLength(0);
  });

  it("synchronizes a shared interface to boundary nodes and every instance", () => {
    const p = newProject();
    const def = createDefinition(p, "Shared");
    const one = insertInstance(p, p.root, def, { x: 0, y: 0 });
    const two = insertInstance(p, p.root, def, { x: 0, y: 300 });
    syncInterface(p, def, { inputs: [...(def.interface?.inputs ?? []), makePort("ctx", "context", true)], outputs: [] });
    expect(one?.inputs.map((x) => x.name)).toEqual(["input", "ctx"]);
    expect(two?.outputs).toEqual([]);
    expect(def.nodes[0]?.outputs.every((x) => !x.required)).toBe(true);
    expect(validateArchitecture(p).filter((i) => i.code.endsWith("DRIFT"))).toEqual([]);
    expect(insertInstance(p, def, def, { x: 0, y: 0 })).toBeNull();
  });

  it("copies and pastes nodes with fresh ids, internal edges and relations", () => {
    const p = newProject();
    const a = createBlock("trigger", 0, 0);
    const b = createBlock("agent", 300, 0);
    p.root.nodes.push(a, b);
    connect(p.root, { node: a.id, port: a.outputs[0]?.id ?? "" }, { node: b.id, port: b.inputs[0]?.id ?? "" });
    p.root.relations.push({ id: "r", from: a.id, to: b.id, kind: "uses", label: "" });
    const clip = copyNodes(p.root, new Set([a.id, b.id]));
    const ids = clip && pasteNodes(p, p.root, clip);
    expect(ids).toHaveLength(2);
    expect(p.root.nodes).toHaveLength(4);
    expect(p.root.edges).toHaveLength(2);
    expect(p.root.relations).toHaveLength(2);
    removeNodes(p.root, new Set(ids));
    expect(p.root.edges).toHaveLength(1);
    expect(p.root.relations).toHaveLength(1);
  });

  it("tracks blueprint provenance against the captured baseline", () => {
    const p = newProject();
    const g = instantiateBlueprint(p, "pi");
    const core = g.nodes.find((n) => n.reference?.upstreamKey === "core");
    expect(core && provenance(g, core)).toBe("upstream");
    if (core) core.notes = "changed";
    expect(core && provenance(g, core)).toBe("modified");
    const diff = graphDiff(g);
    expect(diff.status === "tracked" && diff.modified.map((x) => x.label)).toEqual(["pi-agent-core / Agent loop"]);
  });

  it("lays out every node left to right", async () => {
    const p = newProject();
    const g = instantiateBlueprint(p, "codex");
    const positions = await autoLayout(g);
    expect(positions.size).toBe(g.nodes.length);
    const input = g.nodes.find((n) => n.type === "sub_input");
    const output = g.nodes.find((n) => n.type === "sub_output");
    expect(positions.get(input?.id ?? "")?.x).toBeLessThan(positions.get(output?.id ?? "")?.x ?? 0);
  });
});
