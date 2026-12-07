import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  connect,
  createAgent,
  createBlock,
  createDefinition,
  createPackage,
  deleteAgent,
  deleteDefinition,
  deletePackage,
  fieldOptions,
  fullMarkdown,
  type HarnessNode,
  type Issue,
  isPinnedPackage,
  loadProject,
  loadProjectText,
  newProject,
  type Package,
  PI_PROFILE,
  type Project,
  ProjectSchema,
  packageUsage,
  piArtifactKind,
  piEvent,
  piSkillNameProblem,
  projectJsonSchema,
  serializeProject,
  setTarget,
  specification,
  updateAgent,
  updatePackage,
  validateArchitecture,
} from "../src";
import { here } from "./helpers";

// Event names from the "Events" section of Pi's extensions.md (revision in the profile).
const DOC_EVENTS = [
  "project_trust",
  "resources_discover",
  "mcp_servers_change",
  "session_start",
  "session_info_changed",
  "session_before_switch",
  "session_before_fork",
  "session_before_compact",
  "session_compact",
  "session_compact_failed",
  "session_before_tree",
  "session_tree",
  "session_shutdown",
  "before_agent_start",
  "agent_start",
  "agent_end",
  "agent_before_settle",
  "agent_settled",
  "ui_prompt_start",
  "ui_prompt_end",
  "turn_start",
  "turn_end",
  "message_start",
  "message_update",
  "message_end",
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
  "context",
  "context_with_system",
  "before_provider_headers",
  "before_provider_request",
  "after_provider_response",
  "provider_stream_event",
  "cache_warming_decision",
  "model_select",
  "thinking_level_select",
  "tool_call",
  "tool_result",
  "user_bash",
  "input",
];

function piProject(): Project {
  const p = newProject();
  setTarget(p, { runtime: "pi", version: "1.0.0", control: "sdk" });
  return p;
}

function add(p: Project, type: string, config: Record<string, string> = {}, extra: Partial<HarnessNode> = {}): HarnessNode {
  const n = createBlock(type, 0, 0);
  Object.assign(n.config, config);
  Object.assign(n, { notes: "x" }, extra);
  p.root.nodes.push(n);
  return n;
}

const codes = (issues: Issue[]) => issues.map((i) => i.code).filter((c) => c.startsWith("pi_"));
const piCodes = (p: Project, mode: "Sketch" | "Implementation" = "Sketch") => codes(validateArchitecture(p, mode));
const find = (p: Project, code: string, mode: "Sketch" | "Implementation" = "Sketch") =>
  validateArchitecture(p, mode).find((i) => i.code === code);

describe("file format", () => {
  it("round-trips a v6 file without the new fields unchanged", () => {
    const text = readFileSync(here("fixtures", "mixed.harness.json"), "utf8");
    const out = serializeProject(loadProjectText(text));
    // The fixture is hand-formatted, so compare the data; a second save must be byte-stable.
    expect(JSON.parse(out)).toEqual(JSON.parse(text));
    expect(serializeProject(loadProjectText(out))).toBe(out);
    for (const key of ["target", "packages", "agents"]) expect(JSON.parse(out)).not.toHaveProperty(key);
  });

  it("round-trips target, packages, agents, packageId and runsIn", () => {
    const p = piProject();
    const pkg = createPackage(p, { name: "guard", spec: "./extensions/guard", resources: { extensions: ["index.ts"] } });
    const n = add(p, "hook", { phase: "tool_call" }, { packageId: pkg.id, runsIn: "agent" });
    createAgent(p, { name: "Planner", role: "plans", graphId: "root", tools: ["read"], packages: [pkg.id], control: "rpc", model: "m" });
    expect(loadProjectText(serializeProject(p))).toEqual(p);
    expect(loadProject(JSON.parse(JSON.stringify(p))).root.nodes[0]?.packageId).toBe(pkg.id);
    expect(n.runsIn).toBe("agent");
  });

  it("describes the new fields in the JSON Schema", () => {
    const schema = JSON.stringify(projectJsonSchema());
    for (const key of ['"target"', '"packages"', '"agents"', '"packageId"', '"runsIn"']) expect(schema).toContain(key);
    expect(readFileSync(here("..", "schema", "harness.schema.json"), "utf8")).toContain('"runsIn"');
  });

  it("rejects broken references", () => {
    const base = () => {
      const p = piProject();
      const pkg = createPackage(p);
      return { p, pkg };
    };
    const bad = (mutate: (p: Project, pkg: Package) => void, message: string) => {
      const { p, pkg } = base();
      mutate(p, pkg);
      const r = ProjectSchema.safeParse(JSON.parse(JSON.stringify(p)));
      expect(r.success).toBe(false);
      expect(r.error?.issues.map((i) => i.message).join("\n")).toContain(message);
    };
    bad((p) => add(p, "tool", {}, { packageId: "nope" }), "missing package");
    bad((p) => p.components.push({ id: "c", type: "sandbox", label: "s", notes: "", config: {}, packageId: "nope" }), "missing package");
    bad((p) => createAgent(p, { packages: ["nope"] }), "missing package");
    bad((p) => createAgent(p, { graphId: "gone" }), "missing graph");
    bad((p, pkg) => p.packages?.push({ ...pkg }), "Duplicate package id");
    bad((p) => {
      const a = createAgent(p);
      p.agents?.push({ ...a });
    }, "Duplicate agent id");
    bad((p) => add(p, "tool", {}, { runsIn: "elsewhere" as never }), "Invalid option");
  });
});

describe("package and agent helpers", () => {
  it("deletes a package and every reference to it", () => {
    const p = piProject();
    const a = createPackage(p, { name: "a" });
    const b = createPackage(p, { name: "b" });
    const n = add(p, "tool", { name: "t" }, { packageId: a.id });
    p.components.push({ id: "c", type: "sandbox", label: "s", notes: "", config: {}, packageId: a.id });
    const agent = createAgent(p, { packages: [a.id, b.id] });
    expect(packageUsage(p, a.id)).toEqual({ nodes: [{ graphId: "root", nodeId: n.id }], components: ["c"], agents: [agent.id], count: 3 });
    expect(deletePackage(p, a.id)).toBe(true);
    expect(n.packageId).toBeUndefined();
    expect(p.components[0]?.packageId).toBeUndefined();
    expect(p.agents?.[0]?.packages).toEqual([b.id]);
    expect(packageUsage(p, a.id).count).toBe(0);
    expect(deletePackage(p, a.id)).toBe(false);
    expect(() => loadProject(JSON.parse(JSON.stringify(p)))).not.toThrow();
    deletePackage(p, b.id);
    expect(p.packages).toBeUndefined();
  });

  it("updates and removes optional fields", () => {
    const p = piProject();
    const pkg = createPackage(p, { version: "1" });
    expect(updatePackage(p, pkg.id, { name: "x", version: undefined })).toMatchObject({ name: "x" });
    expect(pkg.version).toBeUndefined();
    expect(updatePackage(p, "nope", { name: "y" })).toBeNull();
    const agent = createAgent(p, { model: "m" });
    updateAgent(p, agent.id, { model: undefined, role: "r" });
    expect(agent).not.toHaveProperty("model");
    expect(deleteAgent(p, agent.id)).toBe(true);
    expect(p.agents).toBeUndefined();
    setTarget(p, undefined);
    expect(p).not.toHaveProperty("target");
  });

  it("points an agent back to the root graph when its definition is deleted", () => {
    const p = piProject();
    const def = createDefinition(p, "Reviewer harness");
    const agent = createAgent(p, { graphId: def.id });
    expect(deleteDefinition(p, def.id)).toBe(true);
    expect(agent.graphId).toBe("root");
    expect(() => loadProject(JSON.parse(JSON.stringify(p)))).not.toThrow();
  });
});

describe("Pi profile", () => {
  it("covers every event in extensions.md exactly once, with an effect and return description", () => {
    expect(PI_PROFILE.events.map((e) => e.name).sort()).toEqual([...DOC_EVENTS].sort());
    for (const e of PI_PROFILE.events) expect(e.returns, e.name).not.toBe("");
    expect(piEvent("tool_call")?.effect).toBe("block");
    expect(piEvent("agent_settled")?.effect).toBe("observe");
    expect(piEvent("session_before_switch")?.effect).toBe("cancel");
    expect(piEvent("tool_result")?.effect).toBe("modify");
    expect(piEvent("nope")).toBeUndefined();
    expect(PI_PROFILE.revision).toBe("2989ae11897a5071c915e56f7ba0d2bbff36be50");
  });

  it("maps block types to artifact kinds, with runsIn and file overriding", () => {
    const kind = (type: string, config: Record<string, string> = {}, runsIn?: HarnessNode["runsIn"]) =>
      piArtifactKind({ type, config, runsIn });
    expect(kind("hook")).toBe("event-handler");
    expect(kind("tool")).toBe("tool");
    expect(kind("command")).toBe("command");
    expect(kind("skill")).toBe("skill");
    expect(kind("instructions")).toBe("context-file");
    expect(kind("prompt")).toBe("system-prompt");
    expect(kind("prompt", { file: "prompt template" })).toBe("prompt-template");
    expect(kind("prompt", { file: "AGENTS.md" })).toBe("context-file");
    expect(kind("model_gateway")).toBe("provider");
    expect(kind("mcp")).toBe("mcp-server");
    expect(kind("gate")).toBe("design-only");
    expect(kind("gate", {}, "controller")).toBe("controller");
    expect(kind("sandbox", {}, "infrastructure")).toBe("infrastructure");
    expect(kind("tool", {}, "controller")).toBe("controller");
  });

  it("merges catalog and target options without making fields closed", () => {
    const pi = piProject();
    expect(fieldOptions("hook", "phase", pi).slice(0, DOC_EVENTS.length)).toEqual(PI_PROFILE.events.map((e) => e.name));
    expect(fieldOptions("hook", "phase", pi)).toContain("before run");
    expect(fieldOptions("hook", "phase", newProject())).toEqual([
      "before model call",
      "after model call",
      "before tool call",
      "after tool call",
      "before run",
      "after run",
    ]);
    expect(fieldOptions("instructions", "file", pi)).toEqual(["AGENTS.md", "CLAUDE.md", "SYSTEM.md", "APPEND_SYSTEM.md"]);
    expect(fieldOptions("tool", "name", pi)).toEqual([]);
  });

  it("checks skill names and package pins", () => {
    expect(piSkillNameProblem("code-review")).toBeNull();
    for (const bad of ["", "Code", "-a", "a-", "a--b", "a_b", "x".repeat(65)]) expect(piSkillNameProblem(bad), bad).not.toBeNull();
    const pkg = (source: Package["source"], spec: string) => isPinnedPackage({ source, spec });
    expect(pkg("npm", "npm:@scope/x@1.2.3")).toBe(true);
    expect(pkg("npm", "npm:x@1.2.3")).toBe(true);
    expect(pkg("npm", "npm:@scope/x")).toBe(false);
    expect(pkg("npm", "npm:x@^1.0.0")).toBe(false);
    expect(pkg("git", "git:github.com/u/r@v1")).toBe(true);
    expect(pkg("git", "git:github.com/u/r")).toBe(false);
    expect(pkg("git", "git:github.com/u/r@main")).toBe(false);
    expect(pkg("local", "./x")).toBe(true);
  });

  it("gives the command block no input and an event output", () => {
    const n = createBlock("command", 0, 0);
    expect(n.inputs).toEqual([]);
    expect(n.outputs.map((o) => o.type)).toEqual(["event"]);
  });
});

describe("pi_* validation", () => {
  it("is silent without a Pi target", () => {
    const p = newProject();
    add(p, "hook", { phase: "nonsense" });
    add(p, "tool", { name: "bash" });
    expect(piCodes(p, "Implementation")).toEqual([]);
  });

  it("pi_unpinned_package", () => {
    const p = piProject();
    const used = createPackage(p, { origin: "third-party", source: "npm", spec: "npm:@example/x" });
    add(p, "tool", { name: "t" }, { packageId: used.id });
    expect(find(p, "pi_unpinned_package")?.severity).toBe("warning");
    expect(find(p, "pi_unpinned_package", "Implementation")?.severity).toBe("error");
    updatePackage(p, used.id, { spec: "npm:@example/x@1.4.0" });
    expect(piCodes(p, "Implementation")).not.toContain("pi_unpinned_package");
    updatePackage(p, used.id, { origin: "own", spec: "npm:@example/x" });
    expect(piCodes(p)).not.toContain("pi_unpinned_package");
  });

  it("pi_unknown_event", () => {
    const p = piProject();
    const h = add(p, "hook", { phase: "before tool call" }, { runsIn: "agent" });
    expect(find(p, "pi_unknown_event")).toMatchObject({ severity: "warning", nodeId: h.id });
    expect(find(p, "pi_unknown_event", "Implementation")?.severity).toBe("error");
    h.config.phase = "tool_call";
    expect(piCodes(p, "Implementation")).not.toContain("pi_unknown_event");
    h.config.phase = "";
    expect(piCodes(p)).not.toContain("pi_unknown_event");
    expect(piCodes(p, "Implementation")).toContain("pi_unknown_event");
    h.config.phase = "nope";
    h.runsIn = "controller";
    expect(piCodes(p, "Implementation")).not.toContain("pi_unknown_event");
  });

  it("pi_block_on_observe", () => {
    const p = piProject();
    const h = add(p, "hook", { phase: "agent_end" }, { runsIn: "agent" });
    const sink = add(p, "audit");
    const block = h.outputs.find((o) => o.name === "block");
    const pass = h.outputs.find((o) => o.name === "continue");
    const input = sink.inputs[0];
    if (!block || !pass || !input) throw new Error("ports");
    connect(p.root, { node: h.id, port: pass.id }, { node: sink.id, port: input.id });
    expect(piCodes(p)).not.toContain("pi_block_on_observe");
    p.root.edges = [];
    connect(p.root, { node: h.id, port: block.id }, { node: sink.id, port: input.id });
    expect(find(p, "pi_block_on_observe")).toMatchObject({ severity: "error", nodeId: h.id });
    h.config.phase = "tool_call";
    expect(piCodes(p)).not.toContain("pi_block_on_observe");
  });

  it("pi_skill_name and pi_skill_description", () => {
    const p = piProject();
    const s = add(p, "skill", { name: "Bad Name", description: "Does x. Use when y." }, { runsIn: "agent" });
    expect(find(p, "pi_skill_name")?.severity).toBe("error");
    s.config.name = "code-review";
    expect(piCodes(p)).not.toContain("pi_skill_name");
    expect(piCodes(p)).not.toContain("pi_skill_description");
    s.config.description = "";
    expect(find(p, "pi_skill_description")?.severity).toBe("warning");
    s.config.description = "x".repeat(1025);
    expect(find(p, "pi_skill_description")?.severity).toBe("error");
    s.config.name = "";
    expect(find(p, "pi_skill_name")?.severity).toBe("warning");
    expect(find(p, "pi_skill_name", "Implementation")?.severity).toBe("error");
  });

  it("pi_tool_name_missing", () => {
    const p = piProject();
    const t = add(p, "tool", { name: "" }, { runsIn: "agent" });
    expect(piCodes(p)).not.toContain("pi_tool_name_missing");
    expect(find(p, "pi_tool_name_missing", "Implementation")).toMatchObject({ severity: "error", nodeId: t.id });
    t.config.name = "ledger";
    expect(piCodes(p, "Implementation")).not.toContain("pi_tool_name_missing");
  });

  it("pi_unsandboxed_bash", () => {
    const p = piProject();
    const t = add(p, "tool", { name: "bash" }, { runsIn: "agent" });
    const issue = find(p, "pi_unsandboxed_bash");
    expect(issue).toMatchObject({ severity: "warning", nodeId: t.id });
    expect(issue?.message).toContain("no built-in sandbox");
    expect(find(p, "pi_unsandboxed_bash", "Implementation")?.severity).toBe("error");
    add(p, "sandbox", {}, { runsIn: "agent" });
    expect(piCodes(p)).toContain("pi_unsandboxed_bash");
    add(p, "sandbox", {}, { runsIn: "infrastructure" });
    expect(piCodes(p)).not.toContain("pi_unsandboxed_bash");
  });

  it("pi_unsandboxed_bash also covers an agent allowlist", () => {
    const p = piProject();
    createAgent(p, { name: "Impl", tools: ["read", "bash"] });
    expect(piCodes(p)).toContain("pi_unsandboxed_bash");
    p.agents = [];
    createAgent(p, { name: "Impl", tools: ["read", "edit"] });
    expect(piCodes(p)).not.toContain("pi_unsandboxed_bash");
  });

  it("pi_package_unused", () => {
    const p = piProject();
    const pkg = createPackage(p, { name: "guard" });
    expect(find(p, "pi_package_unused")?.severity).toBe("warning");
    updatePackage(p, pkg.id, { resources: { skills: ["skills/x"] } });
    expect(piCodes(p)).not.toContain("pi_package_unused");
    updatePackage(p, pkg.id, { resources: undefined });
    add(p, "tool", { name: "t" }, { packageId: pkg.id });
    expect(piCodes(p)).not.toContain("pi_package_unused");
  });

  it("pi_runs_in_missing", () => {
    const p = piProject();
    const t = add(p, "tool", { name: "t" });
    const g = add(p, "gate");
    expect(piCodes(p)).not.toContain("pi_runs_in_missing");
    const hits = validateArchitecture(p, "Implementation").filter((i) => i.code === "pi_runs_in_missing");
    expect(hits.map((i) => i.nodeId)).toEqual([t.id]);
    expect(hits[0]?.severity).toBe("warning");
    t.runsIn = "agent";
    expect(piCodes(p, "Implementation")).not.toContain("pi_runs_in_missing");
    expect(g.runsIn).toBeUndefined();
  });

  it("pi_agent_unknown_tool", () => {
    const p = piProject();
    add(p, "tool", { name: "ledger" }, { runsIn: "agent" });
    const a = createAgent(p, { tools: ["read", "ledger", "mcp__x__y", "web_*", "+edit", "mystery"] });
    const hits = validateArchitecture(p).filter((i) => i.code === "pi_agent_unknown_tool");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.message).toContain("mystery");
    updateAgent(p, a.id, { tools: ["read", "ledger"] });
    expect(piCodes(p)).not.toContain("pi_agent_unknown_tool");
  });
});

describe("exports", () => {
  it("puts target, packages, agents, package and runs-in into the spec", () => {
    const p = piProject();
    const pkg = createPackage(p, { name: "guard", spec: "./extensions/guard" });
    const h = add(p, "hook", { phase: "tool_call" }, { packageId: pkg.id, runsIn: "agent" });
    const g = add(p, "gate", {}, { runsIn: "controller" });
    createAgent(p, { name: "Impl", role: "builds", packages: [pkg.id] });
    const sp = specification(p);
    expect(sp.schemaVersion).toBe(6);
    expect(sp.target).toEqual({ runtime: "pi", version: "1.0.0", control: "sdk" });
    expect(sp.packages.map((x) => x.name)).toEqual(["guard"]);
    expect(sp.agents.map((x) => x.name)).toEqual(["Impl"]);
    const nodes = sp.graphs[0]?.nodes ?? [];
    expect(nodes.find((n) => n.id === h.id)).toMatchObject({ packageId: pkg.id, runsIn: "agent", artifact: "event-handler" });
    expect(nodes.find((n) => n.id === g.id)).toMatchObject({ packageId: null, runsIn: "controller", artifact: "controller" });

    const md = fullMarkdown(p);
    expect(md).toContain("## Target");
    expect(md).toContain("Runtime: pi");
    expect(md).toContain("Control: sdk");
    expect(md).toMatch(/\| guard \| own \| local \| `\.\/extensions\/guard` \| project \|/);
    expect(md).toMatch(/\| Impl \| builds \| .* \| guard \|/);
    expect(md).toContain("Package: guard");
    expect(md).toContain("Runs in: controller");
    expect(md).toContain("Target artifact: event-handler");
  });

  it("leaves projects without a target unchanged", () => {
    const p = newProject();
    add(p, "tool", { name: "t" });
    const sp = specification(p);
    expect(sp.target).toBeNull();
    expect(sp.packages).toEqual([]);
    expect(sp.graphs[0]?.nodes[0]).not.toHaveProperty("artifact");
    expect(fullMarkdown(p)).not.toContain("## Target");
  });
});
