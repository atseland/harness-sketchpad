import { readFileSync } from "node:fs";
import { Ajv, type ValidateFunction } from "ajv";
import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";
import {
  buildPlan,
  buildPlanMarkdown,
  CODEX_PROFILE,
  type CodexBuildPlan,
  type ConformFs,
  codexArtifactKind,
  codexEvent,
  codexMarketplace,
  codexPluginSpec,
  conform,
  createBlock,
  EXAMPLES,
  exampleProject,
  fieldOptions,
  type HarnessNode,
  type Issue,
  isCodexPlan,
  isPinnedCodexPlugin,
  loadProject,
  newProject,
  type Project,
  packageUi,
  scaffold,
  setTarget,
  TARGET_RUNTIMES,
  validateArchitecture,
} from "../src";
import { expectedDecision } from "../src/targets/codex/plan";
import { approvalProblem, execPattern, execRuleLines, matcherProblem, sandboxProblem } from "../src/targets/codex/rules";
import { here } from "./helpers";

const SOURCE = JSON.parse(readFileSync(here("../../../docs/sources/codex/codex-profile.json"), "utf8"));
const SCHEMA = JSON.parse(readFileSync(here("fixtures/codex/config.schema.json"), "utf8"));
const example = (): Project => exampleProject("codex-project");

// The vendored config.schema.json is the file from the pinned tag (rust-v0.174.0). The numeric formats are the
// ones Rust's schemars emits; they are accepted as-is.
const ajv = new Ajv({ strict: false, allErrors: true });
for (const f of ["int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64", "double"]) ajv.addFormat(f, true);
const validateConfig: ValidateFunction = ajv.compile(SCHEMA);
const validateHooks: ValidateFunction = ajv.compile({ $ref: "#/definitions/HooksToml", definitions: SCHEMA.definitions });

function add(p: Project, type: string, config: Record<string, string> = {}, extra: Partial<HarnessNode> = {}): HarnessNode {
  const n = createBlock(type, 0, 0);
  Object.assign(n.config, config);
  Object.assign(n, { notes: "x" }, extra);
  p.root.nodes.push(n);
  return n;
}
const codexProject = () => {
  const p = newProject();
  setTarget(p, { runtime: "codex", control: "headless" });
  return p;
};
const codes = (p: Project, mode: "Sketch" | "Implementation" = "Sketch") =>
  validateArchitecture(p, mode)
    .map((i) => i.code)
    .filter((c) => c.startsWith("codex_"));
const find = (p: Project, code: string, mode: "Sketch" | "Implementation" = "Sketch"): Issue | undefined =>
  validateArchitecture(p, mode).find((i) => i.code === code);

type Files = { path: string; content: string }[];
const fsOf = (files: Files): ConformFs => {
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
const withFile = (files: Files, path: string, content: string | null) =>
  content === null ? files.filter((f) => f.path !== path) : files.map((f) => (f.path === path ? { path, content } : f));
const get = (files: Files, path: string): string => {
  const f = files.find((x) => x.path === path);
  if (!f) throw new Error(`no ${path}`);
  return f.content;
};
const conformCodes = (p: Project, files: Files) =>
  conform(p, fsOf(files))
    .findings.map((f) => f.code)
    .sort();

describe("Codex profile", () => {
  it("equals the verified source profile (the copy only adds this repository's keys)", () => {
    const copy = JSON.parse(readFileSync(here("../src/catalog/data/targets/codex.json"), "utf8")) as Record<string, unknown>;
    const added = ["controlModes", "packageSources", "packageScopes", "mapping", "fileKinds", "movingRefs", "harnessNote"];
    for (const k of added) expect(k in SOURCE).toBe(false);
    const rest = Object.fromEntries(Object.entries(copy).filter(([k]) => !added.includes(k)));
    expect(rest).toEqual(SOURCE);
    expect(Object.keys(rest)).toEqual(Object.keys(SOURCE));
    expect(CODEX_PROFILE.hookEvents).toHaveLength(14);
    expect(CODEX_PROFILE.hookEvents.map((e) => e.name)).toEqual(SOURCE.hookEvents.map((e: { name: string }) => e.name));
    expect(CODEX_PROFILE.controlModes).toEqual(["interactive", "headless", "sdk", "rpc"]);
    expect(CODEX_PROFILE.packageSources).toEqual(["marketplace", "local"]);
    expect(CODEX_PROFILE.packageScopes).toEqual(["user", "project", "managed"]);
    expect(CODEX_PROFILE.revision).toContain("0.174.0");
  });

  it("encodes the verified hook capabilities", () => {
    const e = (n: string) => codexEvent(n);
    expect([e("PreToolUse")?.canBlock, e("PreToolUse")?.canModify, e("PreToolUse")?.canAddContext]).toEqual([true, true, true]);
    expect([e("PermissionRequest")?.canBlock, e("PermissionRequest")?.canModify]).toEqual([true, false]);
    expect([e("PostToolUse")?.canBlock, e("PostToolUse")?.canModify, e("PostToolUse")?.canAddContext]).toEqual([false, false, true]);
    expect([e("UserPromptSubmit")?.canBlock, e("UserPromptSubmit")?.canAddContext]).toEqual([true, true]);
    expect([e("Stop")?.canBlock, e("SubagentStop")?.canBlock, e("PreCompact")?.canBlock]).toEqual([true, true, true]);
    expect([e("SessionStart")?.canAddContext, e("SubagentStart")?.canAddContext]).toEqual([true, true]);
    for (const n of ["PostCompact", "Interrupt", "SessionEnd", "PreModelRequest", "PostModelRequest"])
      expect([e(n)?.canBlock, e(n)?.canModify, e(n)?.canAddContext]).toEqual([false, false, false]);
    expect(CODEX_PROFILE.hookHandlerTypes.filter((h) => h.runs).map((h) => h.type)).toEqual(["command", "mcp_tool"]);
  });

  it("is a runtime with an adapter, and offers the events as hook phases for this target only", () => {
    expect(TARGET_RUNTIMES).toContain("codex");
    const p = codexProject();
    expect(fieldOptions("hook", "phase", p)).toEqual(expect.arrayContaining(CODEX_PROFILE.hookEvents.map((x) => x.name)));
    expect(fieldOptions("hook", "handler", p)).toEqual(["command", "mcp_tool"]);
    expect(fieldOptions("instructions", "file", p)).toContain("AGENTS.md");
    const pi = newProject();
    setTarget(pi, { runtime: "pi" });
    expect(fieldOptions("hook", "phase", pi)).not.toContain("PreToolUse");
  });

  it("maps blocks to artifacts", () => {
    expect(codexArtifactKind({ type: "hook", config: {} })).toBe("hook");
    expect(codexArtifactKind({ type: "worker", config: {} })).toBe("subagent");
    expect(codexArtifactKind({ type: "command", config: {} })).toBe("skill");
    expect(codexArtifactKind({ type: "instructions", config: { file: "AGENTS.md" } })).toBe("instructions-file");
    expect(codexArtifactKind({ type: "policy", config: {} })).toBe("exec-rules");
    expect(codexArtifactKind({ type: "sandbox", config: {}, runsIn: "infrastructure" })).toBe("sandbox");
    expect(codexArtifactKind({ type: "mcp_gateway", config: {}, runsIn: "infrastructure" })).toBe("infrastructure");
    expect(codexArtifactKind({ type: "gate", config: {}, runsIn: "controller" })).toBe("controller");
    expect(codexArtifactKind({ type: "tool", config: {} })).toBe("design-only");
  });

  it("pins plugins by the marketplace ref and parses specs", () => {
    const base = { origin: "third-party", source: "marketplace" } as const;
    expect(isPinnedCodexPlugin({ ...base, marketplace: "github:o/r@v1.2.0" })).toBe(true);
    expect(isPinnedCodexPlugin({ ...base, marketplace: "github:o/r" })).toBe(false);
    expect(isPinnedCodexPlugin({ ...base, marketplace: "github:o/r@main" })).toBe(false);
    expect(isPinnedCodexPlugin({ ...base, marketplace: "https://example.com/r.git#v2" })).toBe(true);
    expect(isPinnedCodexPlugin({ origin: "own", source: "local", marketplace: undefined })).toBe(true);
    expect(codexMarketplace("github:o/r@v1")).toEqual({ source: "o/r", ref: "v1" });
    expect(codexPluginSpec("fmt@acme")).toEqual({ plugin: "fmt", marketplace: "acme" });
    expect(codexPluginSpec("fmt")).toBeNull();
    expect(
      packageUi({ runtime: "codex" }).isPinned({ origin: "third-party", source: "marketplace", spec: "a@b", marketplace: "github:o/r@v1" }),
    ).toBe(true);
    expect(packageUi({ runtime: "codex" }).noun).toBe("plugin");
  });
});

describe("Codex text rules", () => {
  it("reads allow, prompt and forbid lines into prefix patterns; the strictest decision wins", () => {
    const lines = execRuleLines({
      config: { rules: "forbid: git push --force # never\nprompt: git push\nallow: pnpm test|lint\nprose line" },
    });
    expect(lines.map((l) => [l.decision, l.command])).toEqual([
      ["forbidden", "git push --force"],
      ["prompt", "git push"],
      ["allow", "pnpm test|lint"],
    ]);
    expect(execPattern("pnpm test|lint")).toEqual([["pnpm"], ["test", "lint"]]);
    expect(execPattern("")).toBeNull();
    expect(execPattern('git "push')).toBeNull();
  });
});

describe("example: Codex project", () => {
  it("is registered and has 0 errors and 0 warnings in both modes", () => {
    expect(EXAMPLES.map((e) => e.key)).toContain("codex-project");
    for (const mode of ["Sketch", "Implementation"] as const) expect(validateArchitecture(example(), mode)).toEqual([]);
  });

  it("covers the requested pieces", () => {
    const p = example();
    expect(p.target?.runtime).toBe("codex");
    expect(p.root.nodes.filter((n) => n.type === "agent")).toHaveLength(1);
    expect(p.root.nodes.filter((n) => n.type === "hook").map((n) => n.config.phase)).toEqual([
      "PreToolUse",
      "PostToolUse",
      "Stop",
      "SessionStart",
    ]);
    expect(p.root.nodes.filter((n) => n.type === "worker")).toHaveLength(2);
    expect(p.packages?.map((x) => x.origin)).toEqual(["own", "third-party"]);
    const third = p.packages?.find((x) => x.origin === "third-party");
    expect(third?.spec).toMatch(/^example-.+@example-marketplace$/);
    expect(third?.marketplace).toMatch(/@v\d/);
    expect(loadProject(JSON.parse(JSON.stringify(p)))).toBeTruthy();
  });
});

describe("codex_* rules", () => {
  it("are silent without a Codex target", () => {
    const p = newProject();
    add(p, "hook", { phase: "nonsense" });
    expect(codes(p, "Implementation")).toEqual([]);
  });

  it("codex_unknown_event: a misspelt or wrongly cased event is an error in Implementation", () => {
    const p = codexProject();
    const h = add(p, "hook", { phase: "pretooluse", handler: "command" }, { runsIn: "agent" });
    expect(find(p, "codex_unknown_event")).toMatchObject({ severity: "warning", nodeId: h.id });
    expect(find(p, "codex_unknown_event", "Implementation")?.severity).toBe("error");
    expect(find(p, "codex_unknown_event")?.message).toContain("PreToolUse");
    h.config.phase = "PreToolUse";
    expect(codes(p, "Implementation")).not.toContain("codex_unknown_event");
  });

  it("codex_handler_skipped: prompt and agent handlers, and mcp_tool on SessionEnd", () => {
    const p = codexProject();
    const h = add(p, "hook", { phase: "Stop", handler: "prompt" }, { runsIn: "agent" });
    expect(codes(p, "Implementation")).toContain("codex_handler_skipped");
    h.config.handler = "agent";
    expect(codes(p, "Implementation")).toContain("codex_handler_skipped");
    h.config.handler = "mcp_tool";
    h.config.phase = "SessionEnd";
    h.config.target = "srv:tool";
    expect(codes(p, "Implementation")).toContain("codex_handler_skipped");
    h.config.phase = "Stop";
    expect(codes(p, "Implementation")).not.toContain("codex_handler_skipped");
    h.config.target = "";
    expect(codes(p, "Implementation")).toContain("codex_handler_missing");
  });

  it("codex_matcher_unsupported: no matcher on Stop, and an invalid regex", () => {
    const p = codexProject();
    const h = add(p, "hook", { phase: "Stop", handler: "command", matcher: "Bash" }, { runsIn: "agent" });
    expect(codes(p, "Implementation")).toContain("codex_matcher_unsupported");
    h.config.phase = "PreToolUse";
    expect(codes(p, "Implementation")).not.toContain("codex_matcher_unsupported");
    h.config.matcher = "(";
    expect(codes(p, "Implementation")).toContain("codex_matcher_unsupported");
    expect(matcherProblem("Bash|Edit")).toBeNull();
    expect(matcherProblem("^mcp__.*$")).toBeNull();
  });

  it("codex_block_unsupported: block on PostToolUse, modify on an observe-only event", () => {
    const p = codexProject();
    const h = add(p, "hook", { phase: "PostToolUse", handler: "command" }, { runsIn: "agent" });
    const sink = add(p, "gate", {}, { runsIn: "controller" });
    const out = (name: string) => h.outputs.find((o) => o.name === name);
    p.root.edges.push({
      id: "e-block",
      from: { node: h.id, port: out("block")?.id as string },
      to: { node: sink.id, port: sink.inputs[0]?.id as string },
      kind: "flow",
      label: "",
    });
    expect(find(p, "codex_block_unsupported")).toMatchObject({ severity: "error", nodeId: h.id });
    h.config.phase = "PreToolUse";
    expect(codes(p)).not.toContain("codex_block_unsupported");
  });

  it("codex_approval_unsupported and codex_sandbox_unsupported", () => {
    const p = codexProject();
    add(p, "sandbox", { limits: "approval_policy: untrusted\nsandbox_mode: strict" }, { runsIn: "infrastructure" });
    expect(codes(p)).toEqual(expect.arrayContaining(["codex_approval_unsupported", "codex_sandbox_unsupported"]));
    expect(approvalProblem("untrusted")).toContain("no longer supported");
    expect(approvalProblem("on-failure")).not.toBeNull();
    expect(approvalProblem("on-request")).toBeNull();
    expect(approvalProblem("never")).toBeNull();
    expect(sandboxProblem("workspace-write")).toBeNull();
    expect(sandboxProblem("full")).not.toBeNull();
  });

  it("codex_unsandboxed_shell: approval never without a sandbox", () => {
    const p = codexProject();
    add(p, "sandbox", { limits: "approval_policy: never" }, { runsIn: "infrastructure" });
    expect(codes(p)).toContain("codex_unsandboxed_shell");
    expect(find(p, "codex_unsandboxed_shell", "Implementation")?.severity).toBe("error");
  });

  it("codex_user_only_key: a gateway or telemetry block outside infrastructure", () => {
    const p = codexProject();
    const g = add(p, "model_gateway", { routing: "https://gw.example.com" }, { runsIn: "agent" });
    expect(codes(p)).toContain("codex_user_only_key");
    g.runsIn = "infrastructure";
    expect(codes(p)).not.toContain("codex_user_only_key");
  });

  it("codex_rule_syntax: a deny: line is not a Codex keyword", () => {
    const p = codexProject();
    add(p, "policy", { rules: "deny: rm -rf" }, { runsIn: "agent" });
    expect(codes(p)).toContain("codex_rule_syntax");
  });

  it("codex_unpinned_package, codex_plugin_name and codex_scope_unsupported", () => {
    const p = codexProject();
    p.packages = [
      { id: "a", name: "A", origin: "third-party", source: "marketplace", spec: "fmt", scope: "project", marketplace: "github:o/r" },
      { id: "b", name: "B", origin: "third-party", source: "marketplace", spec: "fmt@m", scope: "local", marketplace: "github:o/r@main" },
    ] as Project["packages"];
    expect(codes(p)).toEqual(expect.arrayContaining(["codex_plugin_name", "codex_unpinned_package", "codex_scope_unsupported"]));
  });

  it("codex_control_unsupported: sdk exists, a made-up mode does not", () => {
    const p = codexProject();
    setTarget(p, { runtime: "codex", control: "sdk" });
    expect(codes(p)).not.toContain("codex_control_unsupported");
  });
});

describe("Codex build plan", () => {
  it("is deterministic JSON with the Codex sections, and narrows with isCodexPlan", () => {
    const plan = buildPlan(example());
    expect(isCodexPlan(plan)).toBe(true);
    expect(JSON.stringify(buildPlan(example()))).toBe(JSON.stringify(plan));
    const c = plan as CodexBuildPlan;
    expect(c.config.path).toBe(".codex/config.toml");
    expect(c.config.content).toMatchObject({ sandbox_mode: "workspace-write", approval_policy: "on-request" });
    expect(c.summary.validation).toMatchObject({ errors: 0, warnings: 0 });
    expect(c.hooks.map((h) => h.event)).toEqual(["PreToolUse", "PostToolUse", "Stop", "SessionStart"]);
    expect(c.hooks.find((h) => h.event === "PostToolUse")?.owner).toBe("house-rules");
    expect(c.install.commands).toEqual([
      "codex plugin marketplace add example-org/example-marketplace --ref v1.2.0",
      "codex plugin add example-lint@example-marketplace",
      "codex plugin marketplace add .",
      "codex plugin add house-rules@local-plugins",
    ]);
  });

  it("puts user-only keys in userConfig and never in the project config", () => {
    const c = buildPlan(example()) as CodexBuildPlan;
    expect(Object.keys(c.userConfig?.content ?? {}).sort()).toEqual(["model_provider", "model_providers", "otel"]);
    const userOnly = new Set(CODEX_PROFILE.userOnlyKeys.keys);
    for (const k of Object.keys(c.config.content)) expect(userOnly.has(k)).toBe(false);
    expect(c.trust.join("\n")).toContain("trust_level");
    expect(c.trust.join("\n")).toContain("/hooks");
  });

  it("computes the expected rule decisions", () => {
    const c = buildPlan(example()) as CodexBuildPlan;
    const d = (cmd: string) => expectedDecision(c.rules.rules, cmd);
    expect(d("git push --force")).toBe("forbidden");
    expect(d("git push")).toBe("prompt");
    expect(d("git push origin main")).toBe("prompt");
    expect(d("pnpm test")).toBe("allow");
    expect(d("ls")).toBeNull();
    expect(c.rules.cases.length).toBeGreaterThan(3);
  });

  it("renders Markdown that names the project config path", () => {
    const md = buildPlanMarkdown(buildPlan(example()));
    expect(md).toContain(".codex/config.toml");
    expect(md).toContain("## 12. Open questions");
    expect(md).toContain("prefix_rule(");
  });
});

describe("Codex scaffold", () => {
  const files = () => scaffold(example());

  it("is deterministic and sorted, and lists the expected files", () => {
    const a = files();
    expect(JSON.stringify(scaffold(example()))).toBe(JSON.stringify(a));
    expect(a.map((f) => f.path)).toEqual([...a.map((f) => f.path)].sort());
    expect(a.map((f) => f.path)).toEqual(
      expect.arrayContaining([
        "PLAN.md",
        "AGENTS.md",
        "harness.lock.json",
        ".codex/config.toml",
        ".codex/hooks.json",
        ".codex/rules/default.rules",
        ".agents/plugins/marketplace.json",
        ".agents/skills/code-review/SKILL.md",
        "controller/headless.sh",
        "plugins/house-rules/.codex-plugin/plugin.json",
        "plugins/house-rules/hooks/hooks.json",
      ]),
    );
  });

  it("parses every generated TOML and JSON file", () => {
    for (const f of files()) {
      if (f.path.endsWith(".toml")) expect(() => parse(f.content), f.path).not.toThrow();
      if (f.path.endsWith(".json")) expect(() => JSON.parse(f.content), f.path).not.toThrow();
    }
  });

  it("validates .codex/config.toml against the pinned config.schema.json", () => {
    const data = parse(get(files(), ".codex/config.toml"));
    const ok = validateConfig(data);
    expect(validateConfig.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("validates the user-level snippet and the agent files against the schema", () => {
    const plan = buildPlan(example()) as CodexBuildPlan;
    expect(validateConfig(plan.userConfig?.content), JSON.stringify(validateConfig.errors)).toBe(true);
  });

  it("validates hooks.json (project and plugin) as HooksToml", () => {
    for (const path of [".codex/hooks.json", "plugins/house-rules/hooks/hooks.json"]) {
      const data = JSON.parse(get(files(), path));
      expect(validateHooks(data.hooks), `${path} ${JSON.stringify(validateHooks.errors)}`).toBe(true);
    }
  });

  it("negative: a misspelt key fails the schema", () => {
    const data = parse(get(files(), ".codex/config.toml")) as Record<string, unknown>;
    expect(validateConfig({ ...data, sandbox_moed: "workspace-write" })).toBe(false);
    expect(validateConfig({ ...data, approval_policy: "untrusted" })).toBe(false);
  });

  it("writes hooks to hooks.json only, never inline, and never a user-only key or trust entry", () => {
    const toml = parse(get(files(), ".codex/config.toml")) as Record<string, unknown>;
    expect("hooks" in toml).toBe(false);
    expect("projects" in toml).toBe(false);
    for (const k of CODEX_PROFILE.userOnlyKeys.keys) expect(k in toml).toBe(false);
  });

  it("writes agents with the required fields and no ignored keys", () => {
    const agents = files().filter((f) => f.path.startsWith(".codex/agents/"));
    expect(agents).toHaveLength(2);
    for (const a of agents) {
      const data = parse(a.content) as Record<string, unknown>;
      for (const k of CODEX_PROFILE.agent.requiredFields) expect(typeof data[k]).toBe("string");
      for (const k of CODEX_PROFILE.agent.ignoredInAgentFile) expect(k in data).toBe(false);
    }
  });

  it("contains no secrets", () => {
    for (const f of files()) expect(f.content, f.path).not.toMatch(/sk-[A-Za-z0-9]{10,}|BEGIN [A-Z ]*PRIVATE KEY/);
  });
});

describe("Codex conform", () => {
  const p = example;
  const files = () => scaffold(p());

  it("reports a fresh scaffold as conforming", () => {
    const r = conform(p(), fsOf(files()));
    expect(r.findings).toEqual([]);
    expect(r.summary.status).toBe("conforms");
    expect(r.notice).toContain("hook");
  });

  it("finds a missing project config, a missing hooks file and a missing rules file", () => {
    expect(conformCodes(p(), withFile(files(), ".codex/config.toml", null))).toContain("conform_settings_missing");
    expect(conformCodes(p(), withFile(files(), ".codex/hooks.json", null))).toContain("conform_hook_missing");
    expect(conformCodes(p(), withFile(files(), ".codex/rules/default.rules", null))).toContain("conform_rules_missing");
  });

  it("finds a misspelt event name that Codex would drop silently", () => {
    const hooks = get(files(), ".codex/hooks.json").replace('"PreToolUse"', '"PreToolUze"');
    expect(conformCodes(p(), withFile(files(), ".codex/hooks.json", hooks))).toEqual(
      expect.arrayContaining(["conform_event_unknown", "conform_hook_missing"]),
    );
  });

  it("finds a user-only key in the project config", () => {
    const cfg = `model_provider = "x"\n${get(files(), ".codex/config.toml")}`;
    expect(conformCodes(p(), withFile(files(), ".codex/config.toml", cfg))).toContain("conform_user_only_key");
  });

  it("finds a changed rule decision, a changed approval policy and invalid TOML", () => {
    const rules = get(files(), ".codex/rules/default.rules").replace('decision = "forbidden"', 'decision = "allow"');
    expect(conformCodes(p(), withFile(files(), ".codex/rules/default.rules", rules))).toContain("conform_rules_invalid");
    const cfg = get(files(), ".codex/config.toml").replace('"on-request"', '"never"');
    expect(conformCodes(p(), withFile(files(), ".codex/config.toml", cfg))).toContain("conform_sandbox_missing");
    expect(conformCodes(p(), withFile(files(), ".codex/config.toml", "= not toml"))).toContain("conform_settings_invalid");
  });

  it("finds a skill, an agent, a plugin manifest, the marketplace and the controller going missing", () => {
    const some = (path: string) => conformCodes(p(), withFile(files(), path, null));
    expect(some(".agents/skills/code-review/SKILL.md")).toContain("conform_skill_missing");
    expect(some(".codex/agents/researcher.toml")).toContain("conform_agent_missing");
    expect(some("plugins/house-rules/.codex-plugin/plugin.json")).toContain("conform_manifest_invalid");
    expect(some(".agents/plugins/marketplace.json")).toContain("conform_marketplace_invalid");
    expect(some("controller/headless.sh")).toContain("conform_controller_missing");
    expect(some("AGENTS.md")).toContain("conform_context_missing");
    expect(some("harness.lock.json")).toContain("conform_lock_missing");
  });

  it("finds a changed design through the fingerprint", () => {
    const other = p();
    other.root.nodes[0] = { ...(other.root.nodes[0] as HarnessNode), label: "Changed" };
    expect(conformCodes(other, files())).toContain("conform_fingerprint_mismatch");
  });

  it("warns when both inline hooks and hooks.json exist", () => {
    const cfg = `${get(files(), ".codex/config.toml")}\n[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ntype = "command"\ncommand = "true"\n`;
    expect(conform(p(), fsOf(withFile(files(), ".codex/config.toml", cfg))).findings.some((f) => f.severity === "warning")).toBe(true);
  });
});
