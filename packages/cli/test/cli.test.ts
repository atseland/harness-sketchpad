import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  applyTemplate,
  buildPlan,
  buildPlanMarkdown,
  fullMarkdown,
  loadProjectText,
  mermaid,
  newProject,
  projectJsonSchema,
  scaffold,
  serializeProject,
  summarize,
  TEMPLATES,
  validateArchitecture,
} from "@harness/core";
import { describe, expect, it } from "vitest";
import { type Io, run } from "../src/cli";

const MIXED = resolve(import.meta.dirname, "../../core/test/fixtures/mixed.harness.json");
const mixed = () => loadProjectText(readFileSync(MIXED, "utf8"));

/** A project file built from a template, as text. */
function templateFile(name: string): string {
  const t = TEMPLATES.find((x) => x.name === name);
  if (!t) throw new Error(`no template ${name}`);
  const p = newProject(name);
  applyTemplate(p.root, t);
  return serializeProject(p);
}

const PI_EXAMPLE = resolve(import.meta.dirname, "../../core/src/catalog/data/examples/pi-project.harness.json");

const CC_EXAMPLE = resolve(import.meta.dirname, "../../core/src/catalog/data/examples/claude-code-project.harness.json");

function memoryIo(files: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const written: Record<string, string> = {};
  const io: Io = {
    out: (t) => void out.push(t),
    err: (t) => void err.push(t),
    read: async (p) => files[p] ?? readFileSync(p, "utf8"),
    write: async (p, t) => {
      written[p] = t;
    },
    exists: async (p) => p in written || p in files || Object.keys({ ...files, ...written }).some((k) => k.startsWith(`${p}/`)),
    readDir: async (dir) => {
      const all = { ...files, ...written };
      const prefix = `${dir}/`;
      const names = new Map<string, boolean>();
      for (const k of Object.keys(all).filter((x) => x.startsWith(prefix))) {
        const rest = k.slice(prefix.length);
        const [first] = rest.split("/");
        if (first) names.set(first, rest.includes("/") || names.get(first) === true);
      }
      return [...names].map(([name, isDir]) => ({ name, dir: isDir }));
    },
  };
  return { io, out: () => out.join(""), err: () => err.join(""), written };
}

describe("harness CLI", () => {
  it("prints usage", async () => {
    const m = memoryIo();
    expect(await run(["--help"], m.io)).toBe(0);
    expect(m.out()).toContain("harness validate <file>");
    expect(await run([], memoryIo().io)).toBe(2);
    const v = memoryIo();
    expect(await run(["--version"], v.io)).toBe(0);
    expect(v.out()).toBe("harness 6.0.0\n");
  });

  it("emits Markdown and Mermaid for a named subgraph", async () => {
    const project = mixed();
    const md = memoryIo();
    expect(await run(["markdown", MIXED], md.io)).toBe(0);
    expect(md.out()).toBe(fullMarkdown(project));
    const sub = project.subgraphs.find((g) => g.name === "Codex");
    if (!sub) throw new Error("fixture has no Codex subgraph");
    const m = memoryIo();
    expect(await run(["mermaid", MIXED, "--graph", "codex"], m.io)).toBe(0);
    expect(m.out()).toBe(`${mermaid(sub, project)}\n`);
  });

  it("validates with exit codes and JSON output", async () => {
    const files = { "mixed.harness.json": readFileSync(MIXED, "utf8"), "loop.harness.json": templateFile("Context engineering") };
    for (const [name, text] of Object.entries(files)) {
      const project = loadProjectText(text);
      for (const mode of ["Sketch", "Implementation"] as const) {
        const s = summarize(validateArchitecture(project, mode));
        const m = memoryIo(files);
        const code = await run(["validate", name, "--mode", mode.toLowerCase(), "--json"], m.io);
        expect(JSON.parse(m.out())).toMatchObject({ file: name, mode, errors: s.errors, warnings: s.warnings });
        expect(code).toBe(s.errors ? 1 : 0);
        const strict = await run(["validate", name, "--mode", mode, "--fail-on", "warning"], memoryIo(files).io);
        expect(strict).toBe(s.errors || s.warnings ? 1 : 0);
      }
    }
    const text = memoryIo();
    expect(await run(["validate", MIXED], text.io)).toBe(1);
    expect(text.out()).toContain("REQUIRED_INPUT");
    expect(text.out()).toContain("✖ 4 error(s), 13 warning(s)");
  });

  it("reads stdin and writes to a file", async () => {
    const m = memoryIo({ "-": readFileSync(MIXED, "utf8") });
    expect(await run(["markdown", "-", "-o", "out.md"], m.io)).toBe(0);
    expect(m.written["out.md"]).toBe(fullMarkdown(mixed()));
  });

  it("reports diffs against recorded baselines", async () => {
    const m = memoryIo();
    expect(await run(["diff", MIXED, "--json"], m.io)).toBe(0);
    const diffs = JSON.parse(m.out()) as Record<string, { status: string }>;
    expect(Object.values(diffs).some((d) => d.status === "tracked")).toBe(true);
    const text = memoryIo();
    expect(await run(["diff", MIXED], text.io)).toBe(0);
    expect(text.out()).toContain("Run budget");
  });

  it("prints the harness card", async () => {
    const files = { "loop.harness.json": templateFile("Minimal agent loop") };
    const m = memoryIo(files);
    expect(await run(["card", "loop.harness.json"], m.io)).toBe(0);
    expect(m.out()).toContain("Cognitive");
    expect(m.out()).toMatch(/· Sandboxing\s+not described/);
    expect(m.out()).toMatch(/✔ Tool and action interfaces\s+Tool executor/);
    const j = memoryIo(files);
    expect(await run(["card", "loop.harness.json", "--json"], j.io)).toBe(0);
    expect(JSON.parse(j.out()).undescribed).toContain("permissions");
  });

  it("writes the JSON Schema", async () => {
    const m = memoryIo();
    expect(await run(["schema"], m.io)).toBe(0);
    expect(JSON.parse(m.out())).toEqual(projectJsonSchema());
  });

  it("rejects bad input with exit code 2", async () => {
    const bad = memoryIo({ "bad.json": '{"version": 99}', "old.json": '{"format": "harness-sketchpad", "version": 5}' });
    expect(await run(["validate", "bad.json"], bad.io)).toBe(2);
    expect(bad.err()).toMatch(/bad\.json:/);
    expect(await run(["validate", "old.json"], bad.io)).toBe(2);
    expect(bad.err()).toContain("Unsupported project version 5");
    expect(await run(["migrate", MIXED], memoryIo().io)).toBe(2);
    expect(await run(["frobnicate", "x"], memoryIo().io)).toBe(2);
    expect(await run(["validate", MIXED, "--mode", "nope"], memoryIo().io)).toBe(2);
    expect(await run(["validate", "--bogus"], memoryIo().io)).toBe(2);
  });

  it("prints the build plan as Markdown and JSON", async () => {
    const md = memoryIo();
    expect(await run(["plan", PI_EXAMPLE], md.io)).toBe(0);
    expect(md.out()).toBe(buildPlanMarkdown(buildPlan(loadProjectText(readFileSync(PI_EXAMPLE, "utf8")))));
    const j = memoryIo();
    expect(await run(["plan", PI_EXAMPLE, "--json", "-o", "plan.json"], j.io)).toBe(0);
    expect(JSON.parse(j.written["plan.json"] ?? "").planVersion).toBe(1);
    // A design with validation errors exits 1 but still prints the plan.
    const bad = memoryIo();
    expect(await run(["plan", MIXED], bad.io)).toBe(1);
    expect(bad.out()).toContain("## 10. Open questions");
    expect(await run(["plan", MIXED, "--fail-on", "nope"], memoryIo().io)).toBe(2);
  });

  it("scaffolds into --out, refuses to overwrite and honours --force", async () => {
    const m = memoryIo();
    expect(await run(["scaffold", PI_EXAMPLE, "--out", "proj"], m.io)).toBe(0);
    expect(Object.keys(m.written)).toEqual(scaffold(loadProjectText(readFileSync(PI_EXAMPLE, "utf8"))).map((f) => `proj/${f.path}`));
    expect(m.out()).toContain("wrote proj/.pi/settings.json");
    const again = memoryIo(m.written);
    expect(await run(["scaffold", PI_EXAMPLE, "--out", "proj"], again.io)).toBe(2);
    expect(again.err()).toContain("Refusing to overwrite");
    expect(Object.keys(again.written)).toEqual([]);
    expect(await run(["scaffold", PI_EXAMPLE, "--out", "proj", "--force"], again.io)).toBe(0);
    expect(await run(["scaffold", PI_EXAMPLE], memoryIo().io)).toBe(2);
  });

  it("never writes outside --out", async () => {
    const p = loadProjectText(readFileSync(PI_EXAMPLE, "utf8"));
    const g = p.root.nodes.find((n) => n.type === "skill");
    if (!g) throw new Error("fixture has no skill");
    g.config.name = "../../escape";
    // An invalid skill name is skipped by the scaffold, so no unsafe path is produced.
    const m = memoryIo({ "evil.json": serializeProject(p) });
    expect(await run(["scaffold", "evil.json", "--out", "out"], m.io)).toBe(1);
    expect(Object.keys(m.written).every((k) => k.startsWith("out/") && !k.includes(".."))).toBe(true);
  });

  it("conforms a scaffolded project and reports divergence", async () => {
    const m = memoryIo();
    await run(["scaffold", PI_EXAMPLE, "--out", "proj"], m.io);
    const ok = memoryIo(m.written);
    expect(await run(["conform", PI_EXAMPLE, "--dir", "proj"], ok.io)).toBe(0);
    expect(ok.out()).toContain("0 error(s)");
    expect(ok.out()).toContain("Static check");
    const broken = { ...m.written };
    broken["proj/.pi/extensions/guard/index.ts"] = "export default function () {}\n";
    const bad = memoryIo(broken);
    expect(await run(["conform", PI_EXAMPLE, "--dir", "proj/", "--json"], bad.io)).toBe(1);
    const report = JSON.parse(bad.out());
    expect(report.static).toBe(true);
    expect(report.findings.map((f: { code: string }) => f.code)).toContain("conform_handler_missing");
    expect(await run(["conform", PI_EXAMPLE], memoryIo().io)).toBe(2);
  });

  it("plans, scaffolds and conforms the Claude Code example", async () => {
    const plan = memoryIo();
    expect(await run(["plan", CC_EXAMPLE, "--json"], plan.io)).toBe(0);
    expect(JSON.parse(plan.out()).summary.runtime).toBe("claude-code");
    const md = memoryIo();
    expect(await run(["plan", CC_EXAMPLE], md.io)).toBe(0);
    expect(md.out()).toBe(buildPlanMarkdown(buildPlan(loadProjectText(readFileSync(CC_EXAMPLE, "utf8")))));

    const m = memoryIo();
    expect(await run(["scaffold", CC_EXAMPLE, "--out", "proj"], m.io)).toBe(0);
    expect(Object.keys(m.written)).toEqual(scaffold(loadProjectText(readFileSync(CC_EXAMPLE, "utf8"))).map((f) => `proj/${f.path}`));
    expect(m.written["proj/.claude/hooks/guard-destructive-bash.sh"]).toContain("#!/usr/bin/env bash");
    expect(m.written["proj/.claude/settings.json"]).toContain("PreToolUse");

    const ok = memoryIo(m.written);
    expect(await run(["conform", CC_EXAMPLE, "--dir", "proj"], ok.io)).toBe(0);
    expect(ok.out()).toContain("0 error(s)");

    const broken = { ...m.written };
    delete broken["proj/.claude/hooks/guard-destructive-bash.sh"];
    const bad = memoryIo(broken);
    expect(await run(["conform", CC_EXAMPLE, "--dir", "proj", "--json"], bad.io)).toBe(1);
    expect(JSON.parse(bad.out()).findings.map((f: { code: string }) => f.code)).toContain("conform_hook_script_missing");
  });

  it("runs through the bin wrapper", () => {
    const bin = resolve(import.meta.dirname, "../bin/harness.mjs");
    const out = execFileSync(process.execPath, [bin, "mermaid", MIXED], { encoding: "utf8" });
    expect(out).toBe(`${mermaid(mixed().root, mixed())}\n`);
  });
});
