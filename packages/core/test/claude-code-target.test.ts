import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLOCKS,
  BLUEPRINTS,
  buildPlan,
  buildPlanMarkdown,
  CC_PROFILE,
  type ConformFs,
  ccArtifactKind,
  ccEvent,
  ccPluginNameProblem,
  ccSkillNameProblem,
  conform,
  containsOpaque,
  createBlock,
  createPackage,
  EXAMPLES,
  exampleProject,
  fieldOptions,
  type HarnessNode,
  type Issue,
  instantiateBlueprint,
  isClaudeCodePlan,
  isOpaqueBlock,
  isPinnedPlugin,
  loadProject,
  newProject,
  type Project,
  ProjectSchema,
  packageUi,
  parseFrontmatter,
  planExtraction,
  scaffold,
  setTarget,
  validateArchitecture,
} from "../src";
import { here } from "./helpers";

const SOURCE = JSON.parse(readFileSync(here("../../../docs/sources/claude-code/claude-code-profile.json"), "utf8"));
const example = (): Project => exampleProject("claude-code-project");

function add(p: Project, type: string, config: Record<string, string> = {}, extra: Partial<HarnessNode> = {}): HarnessNode {
  const n = createBlock(type, 0, 0);
  Object.assign(n.config, config);
  Object.assign(n, { notes: "x" }, extra);
  p.root.nodes.push(n);
  return n;
}
const ccProject = () => {
  const p = newProject();
  setTarget(p, { runtime: "claude-code", control: "sdk" });
  return p;
};
const ccCodes = (p: Project, mode: "Sketch" | "Implementation" = "Sketch") =>
  validateArchitecture(p, mode)
    .map((i) => i.code)
    .filter((c) => c.startsWith("cc_"));
const find = (p: Project, code: string, mode: "Sketch" | "Implementation" = "Sketch"): Issue | undefined =>
  validateArchitecture(p, mode).find((i) => i.code === code);

const fsOf = (files: { path: string; content: string }[]): ConformFs => {
  const map = new Map(files.map((f) => [f.path, f.content]));
  return {
    read: (path) => map.get(path) ?? null,
    list: (dir) => [
      ...new Set(
        [...map.keys()]
          .filter((k) => k.startsWith(dir ? `${dir}/` : ""))
          .map((k) => k.slice(dir ? dir.length + 1 : 0).split("/")[0] as string),
      ),
    ],
  };
};
const withFile = (files: { path: string; content: string }[], path: string, content: string | null) =>
  content === null ? files.filter((f) => f.path !== path) : files.map((f) => (f.path === path ? { path, content } : f));
const conformOf = (p: Project, files: { path: string; content: string }[]) => conform(p, fsOf(files));

describe("Claude Code profile", () => {
  it("equals the verified source profile for events, settings keys and tools", () => {
    expect(CC_PROFILE.hookEvents).toEqual(SOURCE.hookEvents);
    expect(CC_PROFILE.settingsKeys).toEqual(SOURCE.settingsKeys);
    expect(CC_PROFILE.builtinTools).toEqual(SOURCE.builtinTools);
    expect(CC_PROFILE.hookEvents).toHaveLength(34);
    expect(CC_PROFILE.controlModes).toEqual(["interactive", "sdk", "headless"]);
    expect(CC_PROFILE.packageSources).toEqual(["marketplace", "local"]);
    expect(CC_PROFILE.packageScopes).toEqual(["user", "project", "local", "managed"]);
  });

  it("offers the 34 events as hook phases and the handler types, only for this target", () => {
    const p = ccProject();
    expect(fieldOptions("hook", "phase", p)).toEqual(expect.arrayContaining(CC_PROFILE.hookEvents.map((e) => e.name)));
    expect(fieldOptions("hook", "handler", p)).toEqual(["command", "http", "mcp_tool", "prompt", "agent"]);
    const pi = newProject();
    setTarget(pi, { runtime: "pi" });
    expect(fieldOptions("hook", "phase", pi)).not.toContain("PreToolUse");
    expect(fieldOptions("hook", "handler", pi)).toEqual([]);
  });

  it("maps blocks to artifacts", () => {
    expect(ccArtifactKind({ type: "hook", config: {} })).toBe("hook");
    expect(ccArtifactKind({ type: "worker", config: {} })).toBe("subagent");
    expect(ccArtifactKind({ type: "instructions", config: { file: "CLAUDE.md" } })).toBe("memory-file");
    expect(ccArtifactKind({ type: "sandbox", config: {}, runsIn: "infrastructure" })).toBe("sandbox");
    expect(ccArtifactKind({ type: "mcp_gateway", config: {}, runsIn: "infrastructure" })).toBe("infrastructure");
    expect(ccArtifactKind({ type: "gate", config: {}, runsIn: "controller" })).toBe("controller");
    expect(ccArtifactKind({ type: "tool", config: {} })).toBe("design-only");
  });

  it("checks names the way the docs describe", () => {
    expect(ccPluginNameProblem("my-plugin")).toBeNull();
    for (const bad of ["claude-tools", "anthropic-x", "anthropics-x", "cc-plugin-x", "claude", "claude-code", "claude-mods"])
      expect(ccPluginNameProblem(bad)).not.toBeNull();
    expect(ccSkillNameProblem("Code review")).toBeNull();
    for (const bad of ["a<b", "a​b", "a  b", "a\tb"]) expect(ccSkillNameProblem(bad)).not.toBeNull();
    expect(ccEvent("PreToolUse")?.canBlock).toBe(true);
    expect(ccEvent("PostToolUse")?.canBlock).toBe(false);
    expect(ccEvent("Stop")?.matcher).toBeNull();
  });

  it("pins marketplace plugins by the marketplace ref", () => {
    const base = { origin: "third-party", source: "marketplace" } as const;
    expect(isPinnedPlugin({ ...base, marketplace: "github:o/r@v1.2.0" })).toBe(true);
    expect(isPinnedPlugin({ ...base, marketplace: "github:o/r" })).toBe(false);
    expect(isPinnedPlugin({ ...base, marketplace: "github:o/r@main" })).toBe(false);
    expect(isPinnedPlugin({ ...base, marketplace: undefined })).toBe(false);
    expect(isPinnedPlugin({ origin: "own", source: "local", marketplace: undefined })).toBe(true);
  });
});

describe("opaque Claude Code block", () => {
  it("is never extracted into a subharness, alone or in a selection", () => {
    const p = example();
    const cc = p.root.nodes.find((n) => n.type === "claude_code") as HarnessNode;
    const hook = p.root.nodes.find((n) => n.type === "hook") as HarnessNode;
    expect(containsOpaque(p.root, [cc.id])).toBe(true);
    expect(planExtraction(p, p.root, [cc.id])).toBeNull();
    expect(planExtraction(p, p.root, [cc.id, hook.id])).toBeNull();
    expect(planExtraction(p, p.root, [hook.id])).not.toBeNull();
  });

  it("package dialog texts and pin check come from the target", () => {
    const own = { origin: "third-party", source: "marketplace", spec: "fmt@acme", marketplace: "github:acme/tools@v1" } as const;
    expect(packageUi({ runtime: "claude-code" }).isPinned(own)).toBe(true);
    expect(packageUi({ runtime: "claude-code" }).isPinned({ ...own, marketplace: "github:acme/tools@main" })).toBe(false);
    expect(packageUi({ runtime: "pi" }).isPinned({ ...own, source: "npm", spec: "npm:x@1.2.3" })).toBe(true);
    expect(packageUi(undefined).noun).toBe("package");
  });

  it("is the only opaque block; it has the documented surfaces as ports", () => {
    expect(BLOCKS.filter((b) => b.opaque).map((b) => b.id)).toEqual(["claude_code"]);
    expect(isOpaqueBlock("claude_code")).toBe(true);
    expect(isOpaqueBlock("hook")).toBe(false);
    const n = createBlock("claude_code", 0, 0);
    expect(n.inputs.map((x) => x.name)).toEqual([
      "task",
      "instructions",
      "skills",
      "subagents",
      "mcp tools",
      "permissions",
      "hooks",
      "settings",
    ]);
    expect(n.outputs.map((x) => x.name)).toEqual(["result", "hook events", "telemetry"]);
    expect(n.inputs[0]?.required).toBe(true);
  });

  it("rejects a subgraph on an opaque block", () => {
    const p = example();
    const cc = p.root.nodes.find((n) => n.type === "claude_code");
    if (!cc) throw new Error("no claude_code node");
    expect(ProjectSchema.safeParse(JSON.parse(JSON.stringify(p))).success).toBe(true);
    const bad = JSON.parse(JSON.stringify(p));
    bad.root.nodes.find((n: HarnessNode) => n.type === "claude_code").subgraphId = "root";
    const r = ProjectSchema.safeParse(bad);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("closed source");
    expect(() => loadProject(bad)).toThrow();
  });

  it("has a blueprint that is one node with its interface and no internals", () => {
    const b = BLUEPRINTS["claude-code"];
    expect(b?.nodes).toHaveLength(1);
    expect(b?.nodes[0]?.type).toBe("claude_code");
    expect(b?.interface.inputs.find((x) => x.name === "task")?.required).toBe(true);
    const p = newProject();
    const def = instantiateBlueprint(p, "claude-code");
    expect(def.nodes.filter((n) => n.type !== "sub_input" && n.type !== "sub_output")).toHaveLength(1);
  });
});

describe("example: Claude Code project", () => {
  it("is registered and valid in Implementation mode with no errors", () => {
    expect(EXAMPLES.map((e) => e.key)).toContain("claude-code-project");
    const issues = validateArchitecture(example(), "Implementation");
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(issues.filter((i) => i.code.startsWith("cc_"))).toEqual([]);
  });

  it("has one opaque node at the centre and no Claude Code internals", () => {
    const nodes = example().root.nodes;
    expect(nodes.filter((n) => n.type === "claude_code")).toHaveLength(1);
    for (const type of ["agent", "model", "compaction", "context", "tool_dispatch"]) expect(nodes.some((n) => n.type === type)).toBe(false);
    expect(nodes.every((n) => !n.subgraphId)).toBe(true);
    const cc = nodes.find((n) => n.type === "claude_code");
    const touching = new Set(
      example().root.edges.flatMap((e) => (e.from.node === cc?.id ? [e.to.node] : e.to.node === cc?.id ? [e.from.node] : [])),
    );
    expect(touching.size).toBeGreaterThanOrEqual(12);
  });

  it("covers the requested pieces", () => {
    const p = example();
    const events = p.root.nodes.filter((n) => n.type === "hook").map((n) => n.config.phase);
    expect(events).toEqual(["PreToolUse", "PostToolUse", "Stop", "SessionStart"]);
    expect(p.root.nodes.filter((n) => n.type === "worker")).toHaveLength(2);
    expect(p.agents?.map((a) => a.name)).toEqual(["Planner", "Implementer", "Reviewer"]);
    expect(p.packages?.map((x) => x.origin)).toEqual(["own", "third-party"]);
    const third = p.packages?.find((x) => x.origin === "third-party");
    expect(third?.spec).toMatch(/^example-.+@example-marketplace$/);
    expect(third?.marketplace).toMatch(/@v\d/);
  });
});

describe("cc_* rules", () => {
  it("are silent without a Claude Code target", () => {
    const p = newProject();
    add(p, "hook", { phase: "nonsense" });
    expect(ccCodes(p, "Implementation")).toEqual([]);
  });

  it("cc_unknown_event", () => {
    const p = ccProject();
    const h = add(p, "hook", { phase: "before tool call", handler: "command" }, { runsIn: "agent" });
    expect(find(p, "cc_unknown_event")).toMatchObject({ severity: "warning", nodeId: h.id });
    expect(find(p, "cc_unknown_event", "Implementation")?.severity).toBe("error");
    h.config.phase = "PreToolUse";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_unknown_event");
    h.config.phase = "";
    expect(ccCodes(p)).not.toContain("cc_unknown_event");
    expect(ccCodes(p, "Implementation")).toContain("cc_unknown_event");
  });

  it("cc_block_unsupported: block on an event that cannot block, modify on one that cannot change anything", () => {
    const p = ccProject();
    const h = add(p, "hook", { phase: "PostToolUse", handler: "command" }, { runsIn: "agent" });
    const sink = add(p, "gate", {}, { runsIn: "controller" });
    const out = (name: string) => h.outputs.find((o) => o.name === name);
    const edge = (name: string) =>
      p.root.edges.push({
        id: `e-${name}`,
        from: { node: h.id, port: out(name)?.id as string },
        to: { node: sink.id, port: sink.inputs[0]?.id as string },
        kind: "flow",
        label: "",
      });
    edge("modify");
    expect(ccCodes(p, "Implementation")).not.toContain("cc_block_unsupported");
    edge("block");
    expect(find(p, "cc_block_unsupported")).toMatchObject({ severity: "error", nodeId: h.id });
    h.config.phase = "PreToolUse";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_block_unsupported");
    h.config.phase = "SessionEnd";
    expect(find(p, "cc_block_unsupported")?.message).toMatch(/cannot/);
    expect(validateArchitecture(p, "Sketch").filter((i) => i.code === "cc_block_unsupported")).toHaveLength(2);
  });

  it("cc_matcher_unsupported", () => {
    const p = ccProject();
    const h = add(p, "hook", { phase: "Stop", matcher: "Bash", handler: "command" }, { runsIn: "agent" });
    expect(find(p, "cc_matcher_unsupported")).toMatchObject({ severity: "warning", nodeId: h.id });
    expect(find(p, "cc_matcher_unsupported", "Implementation")?.severity).toBe("error");
    h.config.phase = "PreToolUse";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_matcher_unsupported");
    h.config.phase = "Stop";
    h.config.matcher = "";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_matcher_unsupported");
  });

  it("cc_handler_missing", () => {
    const p = ccProject();
    const h = add(p, "hook", { phase: "PreToolUse" }, { runsIn: "agent" });
    expect(find(p, "cc_handler_missing")?.severity).toBe("warning");
    h.config.handler = "bash";
    expect(find(p, "cc_handler_missing")?.message).toMatch(/not a hook handler type/);
    h.config.handler = "command";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_handler_missing");
    h.config.handler = "http";
    expect(ccCodes(p, "Implementation")).toContain("cc_handler_missing");
    h.config.target = "https://hooks.example.com/pre";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_handler_missing");
    h.config.handler = "mcp_tool";
    h.config.target = "";
    expect(ccCodes(p, "Implementation")).toContain("cc_handler_missing");
    h.config.target = "docs:search";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_handler_missing");
    h.config.handler = "prompt";
    expect(ccCodes(p, "Implementation")).toContain("cc_handler_missing");
    h.config.behavior = "Is this command safe?";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_handler_missing");
  });

  it("cc_unpinned_package", () => {
    const p = ccProject();
    const x = createPackage(p, { origin: "third-party", source: "marketplace", spec: "lint@acme", marketplace: "github:acme/plugins" });
    expect(find(p, "cc_unpinned_package")?.severity).toBe("warning");
    expect(find(p, "cc_unpinned_package", "Implementation")?.severity).toBe("error");
    x.marketplace = "github:acme/plugins@main";
    expect(ccCodes(p)).toContain("cc_unpinned_package");
    x.marketplace = "github:acme/plugins@v1.0.0";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_unpinned_package");
    x.origin = "own";
    x.marketplace = undefined;
    expect(ccCodes(p, "Implementation")).not.toContain("cc_unpinned_package");
  });

  it("cc_plugin_name", () => {
    const p = ccProject();
    const x = createPackage(p, { name: "Claude tools", origin: "own", source: "local", spec: "./plugins/x" });
    expect(ccCodes(p)).toContain("cc_plugin_name");
    x.name = "House rules";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_plugin_name");
    const y = createPackage(p, { origin: "third-party", source: "marketplace", spec: "claude-lint@acme", marketplace: "github:acme/p@v1" });
    expect(ccCodes(p)).toContain("cc_plugin_name");
    y.spec = "lint";
    expect(find(p, "cc_plugin_name")?.message).toMatch(/<plugin>@<marketplace>/);
    y.spec = "lint@acme";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_plugin_name");
  });

  it("cc_skill_name and cc_skill_description", () => {
    const p = ccProject();
    const s = add(p, "skill", { name: "bad<name", description: "Does a thing" }, { runsIn: "agent" });
    expect(find(p, "cc_skill_name")?.severity).toBe("error");
    s.config.name = "good name";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_skill_name");
    s.config.name = "";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_skill_name");
    s.config.description = "";
    expect(find(p, "cc_skill_description")?.severity).toBe("warning");
    s.config.description = "x".repeat(1600);
    expect(find(p, "cc_skill_description")?.message).toMatch(/1,536/);
    s.config.description = "Short";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_skill_description");
  });

  it("cc_subagent_description", () => {
    const p = ccProject();
    const w = add(p, "worker", { role: "" }, { runsIn: "agent" });
    expect(find(p, "cc_subagent_description")?.severity).toBe("warning");
    expect(find(p, "cc_subagent_description", "Implementation")?.severity).toBe("error");
    w.config.role = "Reviews diffs";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_subagent_description");
  });

  it("cc_permission_syntax", () => {
    const p = ccProject();
    const pol = add(p, "policy", { rules: "Be careful with secrets.\ndeny:Read(./.env)\nask:Bash(git push *)" }, { runsIn: "agent" });
    expect(ccCodes(p, "Implementation")).not.toContain("cc_permission_syntax");
    pol.config.rules = "deny:Frobnicate(x)";
    expect(find(p, "cc_permission_syntax")?.message).toMatch(/not a documented Claude Code tool/);
    pol.config.rules = "deny:mcp__docs__search(x)";
    expect(find(p, "cc_permission_syntax")?.message).toMatch(/parentheses/);
    pol.config.rules = "allow:Bash(pnpm test *";
    expect(ccCodes(p)).toContain("cc_permission_syntax");
    pol.config.rules = "allow:mcp__docs__*";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_permission_syntax");
    const g = add(p, "guardrail", { rules: "deny:Nope" }, { runsIn: "agent" });
    expect(find(p, "cc_permission_syntax")?.nodeId).toBe(g.id);
  });

  it("cc_unsandboxed_shell", () => {
    const p = ccProject();
    const a = { name: "Implementer", role: "x", tools: ["Read", "Bash(git *)"] };
    p.agents = [{ id: "a1", graphId: "root", notes: "", ...a }];
    expect(find(p, "cc_unsandboxed_shell")?.severity).toBe("warning");
    expect(find(p, "cc_unsandboxed_shell", "Implementation")?.severity).toBe("error");
    add(p, "sandbox", {}, { runsIn: "infrastructure" });
    expect(ccCodes(p, "Implementation")).not.toContain("cc_unsandboxed_shell");
    p.root.nodes.pop();
    expect(ccCodes(p)).toContain("cc_unsandboxed_shell");
    // a subagent that lists a shell tool counts too
    p.agents = [];
    expect(ccCodes(p)).not.toContain("cc_unsandboxed_shell");
    add(p, "worker", { role: "x", scope: "Read, Bash" }, { runsIn: "agent" });
    expect(ccCodes(p)).toContain("cc_unsandboxed_shell");
  });

  it("cc_tool_absent_by_default: Glob/Grep with Bash are flagged, profile data matches the docs", () => {
    expect(CC_PROFILE.absentByDefaultTools).toEqual(["Glob", "Grep"]);
    expect(SOURCE.absentByDefaultTools).toEqual(CC_PROFILE.absentByDefaultTools);
    const p = ccProject();
    p.agents = [{ id: "a1", graphId: "root", notes: "", name: "A", role: "x", tools: ["Read", "Bash", "Grep", "Glob"] }];
    const found = validateArchitecture(p).filter((i) => i.code === "cc_tool_absent_by_default");
    expect(found.map((i) => i.message.match(/: (\w+) is/)?.[1])).toEqual(["Grep", "Glob"]);
    p.agents = [{ id: "a1", graphId: "root", notes: "", name: "A", role: "x", tools: ["Read", "Grep"] }];
    expect(ccCodes(p)).not.toContain("cc_tool_absent_by_default");
  });

  it("cc_agent_unknown_tool", () => {
    const p = ccProject();
    p.agents = [{ id: "a1", graphId: "root", notes: "", name: "A", role: "x", tools: ["Read", "mcp__docs__search", "Grep", "Frobnicate"] }];
    const found = validateArchitecture(p).filter((i) => i.code === "cc_agent_unknown_tool");
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("Frobnicate");
    expect(found[0]?.severity).toBe("warning");
  });

  it("cc_tool_registration", () => {
    const p = ccProject();
    const t = add(p, "tool", { name: "ledger" }, { runsIn: "agent" });
    expect(find(p, "cc_tool_registration")?.severity).toBe("warning");
    expect(find(p, "cc_tool_registration", "Implementation")?.severity).toBe("error");
    t.runsIn = "controller";
    expect(ccCodes(p, "Implementation")).not.toContain("cc_tool_registration");
  });

  it("cc_agents_md_hidden", () => {
    const p = ccProject();
    add(p, "instructions", { file: "AGENTS.md", files: "a" }, { runsIn: "agent" });
    expect(ccCodes(p)).not.toContain("cc_agents_md_hidden");
    add(p, "instructions", { file: "CLAUDE.md", files: "b" }, { runsIn: "agent" });
    expect(find(p, "cc_agents_md_hidden")?.severity).toBe("warning");
  });

  it("cc_control_unsupported, cc_source_unsupported, cc_scope_unsupported", () => {
    const p = ccProject();
    setTarget(p, { runtime: "claude-code", control: "rpc" });
    p.agents = [{ id: "a1", graphId: "root", notes: "", name: "A", role: "x", control: "json" }];
    createPackage(p, { name: "x", origin: "own", source: "npm", scope: "global", spec: "./x" });
    for (const [mode, severity] of [
      ["Sketch", "warning"],
      ["Implementation", "error"],
    ] as const) {
      const found = validateArchitecture(p, mode).filter((i) =>
        ["cc_control_unsupported", "cc_source_unsupported", "cc_scope_unsupported"].includes(i.code),
      );
      expect(new Set(found.map((i) => i.code)).size).toBe(3);
      expect(found.filter((i) => i.code === "cc_control_unsupported")).toHaveLength(2);
      expect(found.every((i) => i.severity === severity)).toBe(true);
    }
  });
});

describe("Claude Code build plan", () => {
  const plan = buildPlan(example());
  if (!isClaudeCodePlan(plan)) throw new Error("not a Claude Code plan");

  it("has the planned sections and is deterministic", () => {
    expect(plan.planVersion).toBe(1);
    expect(plan.summary).toMatchObject({ runtime: "claude-code", version: "2.1.337", control: "sdk" });
    expect(plan.summary.validation).toMatchObject({ mode: "Implementation", errors: 0 });
    for (const k of [
      "install",
      "settings",
      "plugins",
      "hooks",
      "skills",
      "subagents",
      "mcpServers",
      "memoryFiles",
      "controller",
      "infrastructure",
      "evals",
      "buildOrder",
      "openQuestions",
      "agents",
    ])
      expect(plan).toHaveProperty(k);
    expect(buildPlan(example())).toEqual(plan);
    expect(buildPlanMarkdown(buildPlan(example()))).toBe(buildPlanMarkdown(plan));
    expect(plan.buildOrder.map((s) => s.step)).toEqual(plan.buildOrder.map((_, i) => i + 1));
  });

  it("writes only documented settings: hooks, permissions, sandbox, env, plugins and marketplaces", () => {
    const s = plan.settings.content;
    expect(Object.keys(s).sort()).toEqual(["enabledPlugins", "env", "extraKnownMarketplaces", "hooks", "permissions", "sandbox"]);
    expect(Object.keys(s.hooks ?? {})).toEqual(["PreToolUse", "SessionStart", "Stop"]);
    expect(s.permissions).toEqual({
      allow: ["Bash(pnpm test *)"],
      ask: ["Bash(git push *)"],
      deny: ["Read(./.env)", "Read(./secrets/**)"],
    });
    expect(s.sandbox).toEqual({ enabled: true, network: { allowedDomains: ["api.github.com", "registry.npmjs.org"] } });
    expect(s.env).toEqual({ ANTHROPIC_BASE_URL: "https://llm-gateway.example.com" });
    expect(s.enabledPlugins).toEqual({ "example-lint@example-marketplace": true });
    expect(s.extraKnownMarketplaces).toEqual({
      "example-marketplace": { source: { source: "github", repo: "example-org/example-marketplace", ref: "v1.2.0" } },
    });
    for (const key of Object.keys(s)) expect(CC_PROFILE.settingsKeys).toContain(key);
  });

  it("keeps OpenTelemetry variables out of the project settings and puts them in the controller", () => {
    expect(JSON.stringify(plan.settings.content)).not.toMatch(/OTEL|CLAUDE_CODE_ENABLE_TELEMETRY/);
    expect(plan.controller.env).toMatchObject({
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector.example.com:4318",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
    });
    expect(plan.openQuestions.join("\n")).toMatch(/OpenTelemetry variables are ignored/);
    expect(JSON.stringify(plan)).not.toMatch(/ANTHROPIC_(AUTH_TOKEN|API_KEY)["']?\s*[:=]\s*["'][^"' ]/);
  });

  it("lists own plugin with its components, install commands and the local marketplace", () => {
    expect(plan.plugins).toHaveLength(1);
    expect(plan.plugins[0]).toMatchObject({
      slug: "house-rules",
      dir: "plugins/house-rules",
      hooks: ["Format after edit"],
      skills: ["release-notes"],
    });
    expect(plan.install.localMarketplace).toEqual({
      name: "local-plugins",
      path: ".claude-plugin/marketplace.json",
      plugins: [{ name: "house-rules", source: "./plugins/house-rules" }],
    });
    expect(plan.install.commands).toEqual([
      "claude plugin marketplace add example-org/example-marketplace@v1.2.0 --scope project",
      "claude plugin install example-lint@example-marketplace --scope project",
      "claude plugin marketplace add ./ --scope local",
      "claude plugin install house-rules@local-plugins --scope project",
    ]);
    expect(plan.settings.content.enabledPlugins).not.toHaveProperty("house-rules@local-plugins");
  });

  it("maps hooks, skills, subagents, MCP and memory", () => {
    expect(plan.hooks.map((h) => [h.event, h.matcher, h.handler, h.owner])).toEqual([
      ["PreToolUse", "Bash", "command", "project"],
      ["PostToolUse", "Edit|Write", "command", "house-rules"],
      ["Stop", "", "command", "project"],
      ["SessionStart", "startup|resume", "command", "project"],
    ]);
    expect(plan.skills.map((s) => s.dir)).toEqual([".claude/skills/code-review", "plugins/house-rules/skills/release-notes"]);
    expect(plan.subagents.map((s) => [s.file, s.tools, s.model])).toEqual([
      [".claude/agents/code-reviewer.md", ["Read"], "sonnet"],
      [".claude/agents/researcher.md", ["Read", "WebFetch"], "haiku"],
    ]);
    expect(plan.mcpServers[0]?.entry).toEqual({ type: "http", url: "https://mcp.example.com/docs" });
    expect(plan.memoryFiles.map((f) => f.path)).toEqual(["CLAUDE.md"]);
  });

  it("describes the controller and infrastructure", () => {
    expect(plan.controller.modes).toEqual(["sdk"]);
    expect(plan.controller.stages.map((s) => s.type)).toEqual(["trigger", "budget", "workflow", "gate", "approval", "vcs"]);
    expect(plan.controller.guidance.join(" ")).toMatch(/query\(/);
    expect(plan.infrastructure.map((i) => [i.type, i.kind])).toEqual([
      ["mcp_gateway", "infrastructure"],
      ["sandbox", "sandbox"],
      ["egress_proxy", "egress"],
      ["model_gateway", "gateway"],
      ["trace", "telemetry"],
    ]);
    expect(plan.evals.map((e) => e.type)).toEqual(["scenario", "grader"]);
  });

  it("states open questions instead of guessing", () => {
    const q = plan.openQuestions.join("\n");
    expect(q).toMatch(/not listed in enabledPlugins/);
    expect(q).toMatch(/workspace trust|trusted/);
    expect(q).toMatch(/credentials .* never written/);
    const p = ccProject();
    add(p, "hook", { phase: "Nope" }, { runsIn: "agent" });
    add(p, "egress_proxy", { allowlist: "the git remote, example.com" }, { runsIn: "infrastructure" });
    const bad = buildPlan(p);
    expect(bad.openQuestions.join("\n")).toMatch(/not a Claude Code hook event/);
    expect(bad.openQuestions.join("\n")).toMatch(/not domain names/);
    expect(bad.openQuestions.join("\n")).toMatch(/no sandbox block/);
  });
});

describe("Claude Code scaffold", () => {
  const files = scaffold(example());
  const byPath = Object.fromEntries(files.map((f) => [f.path, f.content]));

  it("lists the files for the example, sorted and deterministic", () => {
    expect(files.map((f) => f.path)).toEqual([
      ".claude-plugin/marketplace.json",
      ".claude/agents/code-reviewer.md",
      ".claude/agents/researcher.md",
      ".claude/hooks/guard-destructive-bash.sh",
      ".claude/hooks/load-project-context.sh",
      ".claude/hooks/tests-before-stop.sh",
      ".claude/settings.json",
      ".claude/skills/code-review/SKILL.md",
      ".mcp.json",
      "CLAUDE.md",
      "PLAN.md",
      "controller/README.md",
      "controller/sdk.ts",
      "harness.lock.json",
      "plugins/house-rules/.claude-plugin/plugin.json",
      "plugins/house-rules/hooks/format-after-edit.sh",
      "plugins/house-rules/hooks/hooks.json",
      "plugins/house-rules/skills/release-notes/SKILL.md",
    ]);
    expect(scaffold(example())).toEqual(files);
    expect(byPath["PLAN.md"]).toBe(buildPlanMarkdown(buildPlan(example())));
  });

  it("writes JSON files that parse and use the documented shapes", () => {
    for (const f of files.filter((x) => x.path.endsWith(".json"))) expect(() => JSON.parse(f.content), f.path).not.toThrow();
    expect(JSON.parse(byPath[".mcp.json"] as string)).toEqual({
      mcpServers: { "docs-server": { type: "http", url: "https://mcp.example.com/docs" } },
    });
    expect(JSON.parse(byPath["plugins/house-rules/.claude-plugin/plugin.json"] as string).name).toBe("house-rules");
    const mk = JSON.parse(byPath[".claude-plugin/marketplace.json"] as string);
    expect(mk).toMatchObject({
      name: "local-plugins",
      owner: { name: expect.any(String) },
      plugins: [{ name: "house-rules", source: "./plugins/house-rules" }],
    });
    const hooks = JSON.parse(byPath["plugins/house-rules/hooks/hooks.json"] as string);
    expect(hooks.hooks.PostToolUse[0]).toMatchObject({
      matcher: "Edit|Write",
      hooks: [{ type: "command", command: "bash", args: ["$" + "{CLAUDE_PLUGIN_ROOT}/hooks/format-after-edit.sh"] }],
    });
    const settings = JSON.parse(byPath[".claude/settings.json"] as string);
    expect(settings.hooks.PreToolUse[0].hooks[0].args).toEqual(["$" + "{CLAUDE_PROJECT_DIR}/.claude/hooks/guard-destructive-bash.sh"]);
  });

  it("writes skill and subagent frontmatter that is valid", () => {
    const skill = parseFrontmatter(byPath[".claude/skills/code-review/SKILL.md"] as string);
    expect(skill?.name).toBe("code-review");
    expect(skill?.description).toMatch(/Review a diff/);
    expect(skill?.when_to_use).toBe("When reviewing a diff");
    for (const path of [".claude/agents/code-reviewer.md", ".claude/agents/researcher.md"]) {
      const fm = parseFrontmatter(byPath[path] as string);
      expect(fm?.name).toMatch(/^[a-z-]+$/);
      expect(fm?.description?.length).toBeGreaterThan(10);
      expect(fm?.tools).toMatch(/^Read/);
    }
    // Plugin subagents ignore hooks, mcpServers and permissionMode, so none are written.
    expect(byPath[".claude/agents/code-reviewer.md"]).not.toMatch(/permissionMode|mcpServers|hooks:/);
  });

  it("writes hook stubs that pass bash -n and say what the event can do", () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-scaffold-"));
    try {
      for (const f of files.filter((x) => x.path.endsWith(".sh"))) {
        const path = join(dir, f.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, f.content);
        expect(() => execFileSync("bash", ["-n", path], { stdio: "pipe" }), f.path).not.toThrow();
        expect(f.content).toMatch(/input="\$\(cat\)"/);
        expect(f.content.trimEnd().endsWith("exit 0")).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(byPath[".claude/hooks/guard-destructive-bash.sh"]).toMatch(/can block: yes/i);
    expect(byPath["plugins/house-rules/hooks/format-after-edit.sh"]).toMatch(/can block: no; can modify: yes/i);
  });

  it("writes the SDK controller with the documented options and no credentials", () => {
    const sdk = byPath["controller/sdk.ts"] as string;
    expect(sdk).toContain('from "@anthropic-ai/claude-agent-sdk"');
    expect(sdk).toMatch(/for await \(const message of query\(/);
    expect(sdk).toMatch(/env: \{ \.\.\.process\.env, \.\.\.TELEMETRY_ENV \}/);
    expect(sdk).toContain('"path": "./plugins/house-rules"');
    expect(sdk).not.toMatch(/ANTHROPIC_(AUTH_TOKEN|API_KEY)/);
  });

  it("writes a headless controller with documented flags when the control mode is headless", () => {
    const p = example();
    p.target = { runtime: "claude-code", version: "2.1.337", control: "headless" };
    for (const a of p.agents ?? []) a.control = "headless";
    const out = Object.fromEntries(scaffold(p).map((f) => [f.path, f.content]));
    expect(out["controller/sdk.ts"]).toBeUndefined();
    const sh = out["controller/headless.sh"] as string;
    expect(sh).toContain("claude -p");
    expect(sh).toContain("--output-format stream-json --verbose");
    expect(sh).toContain("--tools 'Read'");
    const dir = mkdtempSync(join(tmpdir(), "cc-headless-"));
    try {
      writeFileSync(join(dir, "headless.sh"), sh);
      expect(() => execFileSync("bash", ["-n", join(dir, "headless.sh")], { stdio: "pipe" })).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("neutralises line breaks in free text", () => {
    const p = example();
    const hook = p.root.nodes.find((n) => n.type === "hook");
    if (!hook) throw new Error("no hook");
    hook.config.behavior = "line one rm -rf /\nline three";
    const stub = scaffold(p).find((f) => f.path === ".claude/hooks/guard-destructive-bash.sh")?.content ?? "";
    expect(
      stub
        .split("\n")
        .filter((l) => l.includes("rm -rf /"))
        .every((l) => l.startsWith("#")),
    ).toBe(true);
  });
});

describe("Claude Code conform", () => {
  const files = scaffold(example());

  it("finds no errors in the scaffold of the example", () => {
    const r = conformOf(example(), files);
    expect(r.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(r.summary.status).toBe("conforms");
    expect(r.static).toBe(true);
    expect(r.notice).toMatch(/Claude Code was not run/);
  });

  const codes = (r: ReturnType<typeof conformOf>) => r.findings.map((f) => f.code);

  it("detects missing and changed pieces", () => {
    const p = example();
    expect(codes(conformOf(p, withFile(files, ".claude/settings.json", null)))).toContain("conform_settings_missing");
    expect(codes(conformOf(p, withFile(files, ".claude/settings.json", "[]")))).toContain("conform_settings_invalid");
    const settings = JSON.parse(files.find((f) => f.path === ".claude/settings.json")?.content as string);
    // biome-ignore lint/suspicious/noExplicitAny: settings are edited ad hoc in drift cases
    const edit = (fn: (s: Record<string, any>) => void) => {
      const s = structuredClone(settings);
      fn(s);
      return conformOf(p, withFile(files, ".claude/settings.json", JSON.stringify(s)));
    };
    expect(codes(edit((s) => delete s.hooks.PreToolUse))).toContain("conform_hook_missing");
    expect(codes(edit((s) => (s.hooks.PreToolUse[0].matcher = "Read")))).toContain("conform_hook_missing");
    expect(codes(edit((s) => s.permissions.deny.pop()))).toContain("conform_permission_missing");
    expect(codes(edit((s) => delete s.sandbox))).toContain("conform_sandbox_missing");
    expect(codes(edit((s) => s.sandbox.network.allowedDomains.pop()))).toContain("conform_sandbox_missing");
    expect(codes(edit((s) => (s.env.ANTHROPIC_BASE_URL = "https://other.example.com")))).toContain("conform_env_missing");
    expect(codes(edit((s) => delete s.enabledPlugins["example-lint@example-marketplace"]))).toContain("conform_package_missing");
    expect(codes(edit((s) => (s.extraKnownMarketplaces["example-marketplace"].source.ref = "main")))).toContain("conform_package_drift");
    expect(codes(edit((s) => (s.enabledPlugins["other@elsewhere"] = true)))).toContain("conform_package_extra");
    expect(codes(edit((s) => (s.notASetting = 1)))).toContain("conform_settings_invalid");
    expect(codes(edit((s) => (s.env.ANTHROPIC_AUTH_TOKEN = "x")))).toContain("conform_settings_invalid");
  });

  it("detects missing files and invalid frontmatter", () => {
    const p = example();
    expect(codes(conformOf(p, withFile(files, ".claude/hooks/guard-destructive-bash.sh", null)))).toContain("conform_hook_script_missing");
    expect(codes(conformOf(p, withFile(files, ".claude/skills/code-review/SKILL.md", null)))).toContain("conform_skill_missing");
    expect(codes(conformOf(p, withFile(files, ".claude/skills/code-review/SKILL.md", "no frontmatter")))).toContain(
      "conform_skill_invalid",
    );
    expect(codes(conformOf(p, withFile(files, ".claude/agents/researcher.md", null)))).toContain("conform_agent_missing");
    expect(codes(conformOf(p, withFile(files, ".claude/agents/researcher.md", "---\nname: researcher\n---\nbody")))).toContain(
      "conform_agent_invalid",
    );
    expect(codes(conformOf(p, withFile(files, ".mcp.json", null)))).toContain("conform_mcp_missing");
    expect(
      codes(
        conformOf(
          p,
          withFile(files, ".mcp.json", JSON.stringify({ mcpServers: { "docs-server": { url: "https://mcp.example.com/docs" } } })),
        ),
      ),
    ).toContain("conform_mcp_missing");
    expect(codes(conformOf(p, withFile(files, "CLAUDE.md", null)))).toContain("conform_context_missing");
    expect(codes(conformOf(p, withFile(files, "CLAUDE.md", "  ")))).toContain("conform_context_empty");
    expect(codes(conformOf(p, withFile(files, "controller/sdk.ts", null)))).toContain("conform_controller_missing");
    expect(codes(conformOf(p, withFile(files, "controller/sdk.ts", "export {}")))).toContain("conform_controller_missing");
  });

  it("detects broken plugin and marketplace files", () => {
    const p = example();
    expect(codes(conformOf(p, withFile(files, "plugins/house-rules/.claude-plugin/plugin.json", null)))).toContain(
      "conform_manifest_invalid",
    );
    expect(codes(conformOf(p, withFile(files, "plugins/house-rules/.claude-plugin/plugin.json", '{"name":"other"}')))).toContain(
      "conform_manifest_invalid",
    );
    expect(codes(conformOf(p, withFile(files, ".claude-plugin/marketplace.json", null)))).toContain("conform_marketplace_invalid");
    expect(
      codes(conformOf(p, withFile(files, ".claude-plugin/marketplace.json", '{"name":"local-plugins","owner":{"name":"x"},"plugins":[]}'))),
    ).toContain("conform_marketplace_invalid");
    expect(codes(conformOf(p, withFile(files, "plugins/house-rules/hooks/hooks.json", null)))).toContain("conform_hook_missing");
  });

  it("detects a design that changed after the scaffold", () => {
    const p = example();
    expect(codes(conformOf(p, withFile(files, "harness.lock.json", null)))).toContain("conform_lock_missing");
    expect(codes(conformOf(p, withFile(files, "harness.lock.json", "{")))).toContain("conform_lock_invalid");
    const edited = example();
    const hook = edited.root.nodes.find((n) => n.type === "hook");
    if (!hook) throw new Error("no hook");
    hook.config.matcher = "Bash|PowerShell";
    const r = conformOf(edited, files);
    expect(codes(r)).toEqual(expect.arrayContaining(["conform_fingerprint_mismatch", "conform_hook_missing"]));
    expect(r.summary.status).toBe("diverges");
  });
});
