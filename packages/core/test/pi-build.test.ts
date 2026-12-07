import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPlan as anyBuildPlan,
  buildPlanMarkdown,
  type ConformFs,
  conform,
  createBlock,
  createPackage,
  designFingerprint,
  EXAMPLES,
  exampleProject,
  isPiPlan,
  loadProjectText,
  newProject,
  PI_PROFILE,
  type PiBuildPlan,
  type Project,
  parseFrontmatter,
  scaffold,
  setTarget,
  type ValidationMode,
  validateArchitecture,
} from "../src";
import { here } from "./helpers";

/** The Pi build plan; fails when the project targets another runtime. */
const buildPlan = (p: Project, mode?: ValidationMode): PiBuildPlan => {
  const plan = anyBuildPlan(p, mode);
  if (!isPiPlan(plan)) throw new Error("Not a Pi plan");
  return plan;
};

const EXAMPLE = here("../src/catalog/data/examples/pi-project.harness.json");
const example = (): Project => loadProjectText(readFileSync(EXAMPLE, "utf8"));

/** An in-memory project directory for conform. */
function memoryFs(files: Record<string, string>): ConformFs {
  return {
    read: (p) => files[p] ?? null,
    list: (dir) => {
      const prefix = dir ? `${dir}/` : "";
      return [
        ...new Set(
          Object.keys(files)
            .filter((f) => f.startsWith(prefix))
            .map((f) => f.slice(prefix.length).split("/")[0] as string),
        ),
      ];
    },
  };
}
const scaffolded = (p: Project) => Object.fromEntries(scaffold(p).map((f) => [f.path, f.content]));

describe("example project", () => {
  it("validates without errors in Implementation mode", () => {
    const issues = validateArchitecture(example(), "Implementation");
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(issues).toEqual([]);
  });

  it("marks third-party packages as examples", () => {
    for (const x of (example().packages ?? []).filter((y) => y.origin === "third-party")) {
      expect(x.spec).toContain("example");
      expect(x.notes).toMatch(/EXAMPLE/);
    }
  });
});

describe("buildPlan", () => {
  const plan = buildPlan(example());

  it("is JSON-serialisable, versioned and deterministic", () => {
    expect(plan.planVersion).toBe(1);
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    expect(buildPlan(example())).toEqual(plan);
    expect(buildPlanMarkdown(buildPlan(example()))).toBe(buildPlanMarkdown(plan));
  });

  it("has all ten sections in the Markdown", () => {
    const md = buildPlanMarkdown(plan);
    const titles = [...md.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => `${m[1]} ${m[2]}`);
    expect(titles).toEqual([
      "1 Summary",
      "2 Agents",
      "3 Install",
      "4 Build (own packages)",
      "5 Skills",
      "6 Context files",
      "7 Controller",
      "8 Infrastructure",
      "9 Build order",
      "10 Open questions",
    ]);
  });

  it("lists install commands with -l for project scope", () => {
    expect(plan.install.commands).toEqual([
      "pi install npm:@example/pi-web-search@1.4.0 -l",
      "pi install git:github.com/example/pi-lint@v2.1.0 -l",
      "pi install npm:@example/pi-theme-night@0.3.1",
    ]);
    expect(plan.install.projectSettings.packages).toContainEqual({
      source: "git:github.com/example/pi-lint@v2.1.0",
      extensions: ["extensions/*.ts", "!extensions/legacy.ts"],
    });
    expect(plan.install.globalSettingsPackages).toHaveLength(1);
  });

  it("describes agents, own packages, skills, controller and infrastructure", () => {
    expect(plan.agents.map((a) => a.name)).toEqual(["Planner", "Implementer", "Reviewer"]);
    expect(plan.agents[1]?.allPackages).toBe(true);
    const guard = plan.build.find((b) => b.name === "guard");
    expect(guard?.handlers.map((h) => h.event)).toEqual(["tool_call", "tool_call"]);
    expect(guard?.acceptance.some((a) => a.includes("Destructive actions policy"))).toBe(true);
    expect(plan.build.find((b) => b.name === "ledger")?.tools[0]?.name).toBe("task_ledger");
    expect(plan.skills.map((s) => s.name)).toEqual(["code-review", "release-notes"]);
    expect(plan.contextFiles.map((f) => f.path)).toEqual([".pi/APPEND_SYSTEM.md", "AGENTS.md"]);
    expect(plan.controller.stages.map((s) => s.type)).toEqual(["trigger", "workflow", "gate", "approval", "vcs"]);
    expect(plan.infrastructure.map((i) => i.type)).toEqual(["sandbox", "egress_proxy", "mcp_gateway", "credential_broker"]);
    expect(plan.openQuestions).toEqual([]);
  });

  it("orders the build: infrastructure, installs, packages, skills, controller, evals, conform", () => {
    expect(plan.buildOrder.map((s) => s.phase)).toEqual([
      "infrastructure",
      "install",
      "own-packages",
      "skills-context",
      "controller",
      "evals",
      "conform",
    ]);
  });

  it("orders own packages by edges between their blocks", () => {
    const p = newProject("deps");
    setTarget(p, { runtime: "pi" });
    const a = createPackage(p, { name: "consumer", origin: "own", source: "local", spec: "./a" });
    const b = createPackage(p, { name: "producer", origin: "own", source: "local", spec: "./b" });
    const hookA = createBlock("hook", 0, 0);
    hookA.config.phase = "tool_call";
    hookA.packageId = a.id;
    const hookB = createBlock("hook", 0, 0);
    hookB.config.phase = "turn_end";
    hookB.packageId = b.id;
    p.root.nodes.push(hookA, hookB);
    p.root.edges.push({
      id: "e1",
      from: { node: hookB.id, port: hookB.outputs[0]?.id ?? "" },
      to: { node: hookA.id, port: hookA.inputs[0]?.id ?? "" },
      kind: "flow",
      label: "",
    });
    expect(buildPlan(p).build.map((x) => x.name)).toEqual(["producer", "consumer"]);
  });

  it("raises open questions for gaps", () => {
    const p = newProject("gaps");
    setTarget(p, { runtime: "pi" });
    const hook = createBlock("hook", 0, 0);
    p.root.nodes.push(hook);
    const q = buildPlan(p).openQuestions.join("\n");
    expect(q).toContain("No agents are defined");
    expect(q).toContain("hook has no Pi event");
  });
});

describe("scaffold", () => {
  const files = scaffold(example());
  const byPath = scaffolded(example());

  it("is deterministic and sorted", () => {
    expect(scaffold(example())).toEqual(files);
    const paths = files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
  });

  it("produces the expected files", () => {
    expect(Object.keys(byPath)).toEqual(
      [
        ".pi/APPEND_SYSTEM.md",
        ".pi/extensions/checkpoint/index.ts",
        ".pi/extensions/guard/index.ts",
        ".pi/extensions/ledger/index.ts",
        ".pi/settings.json",
        ".pi/skills/code-review/SKILL.md",
        ".pi/skills/release-notes/SKILL.md",
        "AGENTS.md",
        "PLAN.md",
        "controller/README.md",
        "controller/sdk.ts",
        "harness.lock.json",
      ].sort(),
    );
    expect(byPath["PLAN.md"]).toBe(buildPlanMarkdown(buildPlan(example())));
    expect(byPath[".pi/extensions/guard/index.ts"]).toContain('pi.on("tool_call"');
    expect(byPath[".pi/extensions/ledger/index.ts"]).toContain("pi.registerTool({");
    expect(byPath[".pi/extensions/ledger/index.ts"]).toContain('pi.registerCommand("ledger"');
  });

  it("writes settings with documented keys only", () => {
    const settings = JSON.parse(byPath[".pi/settings.json"] as string) as Record<string, unknown>;
    for (const k of Object.keys(settings)) expect(PI_PROFILE.settingsKeys).toContain(k);
    expect(settings.packages).toHaveLength(2);
  });

  it("splits provider/model into defaultProvider and defaultModel", () => {
    const withModel = (model: string) => {
      const p = example();
      for (const a of p.agents ?? []) a.model = model;
      return JSON.parse(scaffold(p).find((f) => f.path === ".pi/settings.json")?.content as string);
    };
    const s = withModel("anthropic/claude-sonnet-5-5");
    expect(s.defaultProvider).toBe("anthropic");
    expect(s.defaultModel).toBe("claude-sonnet-5-5");
    const bare = withModel("claude-sonnet-5-5");
    expect(bare.defaultProvider).toBeUndefined();
    expect(bare.defaultModel).toBe("claude-sonnet-5-5");
  });

  it("writes SKILL.md with valid frontmatter", () => {
    for (const [path, content] of Object.entries(byPath).filter(([x]) => x.endsWith("SKILL.md"))) {
      const fm = parseFrontmatter(content);
      expect(path).toContain(`/${fm?.name}/`);
      expect(fm?.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(fm?.description?.length).toBeGreaterThan(10);
    }
  });

  it("records the design fingerprint in the lock file", () => {
    const lock = JSON.parse(byPath["harness.lock.json"] as string);
    expect(lock.designFingerprint).toBe(designFingerprint(example()));
    expect(lock.generatedAt).toBeUndefined();
  });

  it("generates TypeScript without syntax errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-scaffold-"));
    try {
      const ts = files.filter((f) => f.path.endsWith(".ts"));
      expect(ts.length).toBeGreaterThan(3);
      for (const f of ts) {
        mkdirSync(dirname(join(dir, f.path)), { recursive: true });
        writeFileSync(join(dir, f.path), f.content);
      }
      expect(
        syntaxErrors(
          dir,
          ts.map((f) => f.path),
        ),
      ).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("escapes hostile design text in generated code", () => {
    const p = newProject("hostile");
    setTarget(p, { runtime: "pi", control: "rpc" });
    const evil = '"); process.exit(1); /* */ //   injected();\n}); pwn(); ("';
    const tool = createBlock("tool", 0, 0);
    Object.assign(tool.config, { name: 'x"y', description: evil, parameters: evil });
    const hook = createBlock("hook", 0, 0);
    Object.assign(hook.config, { phase: "tool_call", behavior: evil, order: evil });
    hook.label = evil;
    const cmd = createBlock("command", 0, 0);
    Object.assign(cmd.config, { name: "go", description: evil, behavior: evil });
    p.root.nodes.push(tool, hook, cmd);
    p.agents = [{ id: "a1", name: evil, role: evil, graphId: p.root.id, notes: evil, control: "rpc" }];
    const out = scaffold(p).filter((f) => f.path.endsWith(".ts"));
    expect(out.map((f) => f.path)).toContain("controller/rpc.ts");
    const dir = mkdtempSync(join(tmpdir(), "harness-scaffold-"));
    try {
      for (const f of out) {
        mkdirSync(dirname(join(dir, f.path)), { recursive: true });
        writeFileSync(join(dir, f.path), f.content);
        expect(f.content).not.toMatch(/^\s*pwn\(\)/m);
      }
      expect(
        syntaxErrors(
          dir,
          out.map((f) => f.path),
        ),
      ).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Syntax diagnostics (TS1xxx) from the repository's tsc; unresolved imports and missing types are ignored. */
function syntaxErrors(dir: string, paths: string[]): string {
  const tsc = here("../../../node_modules/.bin/tsc");
  try {
    execFileSync(
      tsc,
      [
        "--noEmit",
        "--noResolve",
        "--skipLibCheck",
        "--target",
        "es2022",
        "--module",
        "esnext",
        "--moduleResolution",
        "bundler",
        "--pretty",
        "false",
        ...paths,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        stdio: "pipe",
      },
    );
    return "";
  } catch (e) {
    const out = String((e as { stdout?: string }).stdout ?? e);
    return out
      .split("\n")
      .filter((l) => /error TS1\d{3}:/.test(l))
      .join("\n");
  }
}

describe("conform", () => {
  const p = example();
  const files = scaffolded(p);
  const codes = (fs: Record<string, string>, project = p) => conform(project, memoryFs(fs)).findings.map((f) => f.code);

  it("accepts the scaffold output", () => {
    const r = conform(p, memoryFs(files));
    expect(r.findings).toEqual([]);
    expect(r.static).toBe(true);
    expect(r.notice).toMatch(/Static check/);
    expect(r.summary.status).toBe("conforms");
  });

  it("reports a removed handler", () => {
    const broken = {
      ...files,
      ".pi/extensions/guard/index.ts": (files[".pi/extensions/guard/index.ts"] as string).replaceAll(
        'pi.on("tool_call"',
        'pi.on("turn_start"',
      ),
    };
    const r = conform(p, memoryFs(broken));
    expect(r.summary.status).toBe("diverges");
    expect(r.findings.map((f) => f.code)).toEqual(["conform_handler_missing", "conform_handler_missing"]);
  });

  it("reports a missing tool, command, skill, context file and extension", () => {
    const rest = { ...files };
    rest[".pi/extensions/ledger/index.ts"] = "export default function () {}\n";
    delete rest[".pi/skills/code-review/SKILL.md"];
    delete rest["AGENTS.md"];
    delete rest[".pi/extensions/checkpoint/index.ts"];
    expect(codes(rest).sort()).toEqual(
      [
        "conform_command_missing",
        "conform_context_missing",
        "conform_extension_missing",
        "conform_skill_missing",
        "conform_tool_missing",
      ].sort(),
    );
  });

  it("reports invalid skill frontmatter", () => {
    expect(codes({ ...files, ".pi/skills/code-review/SKILL.md": "# no frontmatter\n" })).toEqual(["conform_skill_invalid"]);
  });

  it("reports package version drift, missing and extra packages", () => {
    const settings = JSON.parse(files[".pi/settings.json"] as string);
    settings.packages[0] = "npm:@example/pi-web-search@1.5.0";
    expect(codes({ ...files, ".pi/settings.json": JSON.stringify(settings) })).toEqual(["conform_package_drift"]);
    settings.packages = [settings.packages[1], "npm:@example/other@1.0.0"];
    expect(codes({ ...files, ".pi/settings.json": JSON.stringify(settings) }).sort()).toEqual([
      "conform_package_extra",
      "conform_package_missing",
    ]);
  });

  it("detects a design edited after scaffolding", () => {
    const edited = example();
    const hook = edited.root.nodes.find((n) => n.label === "Protected paths");
    if (!hook) throw new Error("fixture changed");
    hook.config.behavior = "Something else";
    expect(designFingerprint(edited)).not.toBe(designFingerprint(p));
    expect(codes(files, edited)).toEqual(["conform_fingerprint_mismatch"]);
  });

  it("ignores layout-only changes in the fingerprint", () => {
    const moved = example();
    for (const n of moved.root.nodes) n.x += 40;
    moved.root.view = { x: 1, y: 2, zoom: 2 };
    expect(designFingerprint(moved)).toBe(designFingerprint(p));
  });

  it("warns about a missing lock file", () => {
    const { "harness.lock.json": _lock, ...rest } = files;
    expect(codes(rest)).toEqual(["conform_lock_missing"]);
  });
});

describe("plan type", () => {
  it("exposes the sections as typed keys", () => {
    const keys: (keyof PiBuildPlan)[] = [
      "summary",
      "agents",
      "install",
      "build",
      "skills",
      "contextFiles",
      "controller",
      "infrastructure",
      "buildOrder",
      "openQuestions",
    ];
    for (const k of keys) expect(buildPlan(example())).toHaveProperty(k);
  });
});

describe("bundled examples", () => {
  it("every example loads, validates without errors and is a fresh copy", () => {
    for (const x of EXAMPLES) {
      const p = exampleProject(x.key);
      expect(validateArchitecture(p, "Implementation").filter((i) => i.severity === "error")).toEqual([]);
      p.root.name = "changed";
      expect(exampleProject(x.key).root.name).not.toBe("changed");
    }
    expect(() => exampleProject("nope")).toThrow();
  });

  it("every example has no errors and no warnings in either validation mode", () => {
    for (const x of EXAMPLES) {
      for (const mode of ["Sketch", "Implementation"] as const) {
        const issues = validateArchitecture(exampleProject(x.key), mode).map((i) => `${i.severity} ${i.code} ${i.message}`);
        expect({ example: x.key, mode, issues }).toEqual({ example: x.key, mode, issues: [] });
      }
    }
  });
});
