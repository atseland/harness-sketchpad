import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPlan, buildPlanMarkdown, loadProjectText, scaffold } from "../src";
import { here } from "./helpers";

// Byte-for-byte snapshot of the Claude Code example's plan and scaffold. The Claude Code output must not change when the
// target code is refactored. Files carry a .fixture suffix so tsc and the linter ignore the generated sources. Regenerate deliberately with UPDATE_CLAUDE_CODE_SNAPSHOT=1.

const DIR = here("fixtures/claude-code-snapshot");
const example = () => loadProjectText(readFileSync(here("../src/catalog/data/examples/claude-code-project.harness.json"), "utf8"));

const current = (): Record<string, string> => {
  const p = example();
  const out: Record<string, string> = {
    "plan.json": `${JSON.stringify(buildPlan(p), null, 2)}\n`,
    "plan.md": buildPlanMarkdown(buildPlan(p)),
  };
  for (const f of scaffold(p)) out[`scaffold/${f.path}`] = f.content;
  return out;
};

const walk = (dir: string, base = ""): string[] =>
  readdirSync(dir).flatMap((n) => {
    const rel = base ? `${base}/${n}` : n;
    return statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), rel) : [rel];
  });

describe("Claude Code snapshot", () => {
  if (process.env.UPDATE_CLAUDE_CODE_SNAPSHOT) {
    it("writes the snapshot", () => {
      rmSync(DIR, { recursive: true, force: true });
      for (const [rel, content] of Object.entries(current())) {
        mkdirSync(dirname(join(DIR, `${rel}.fixture`)), { recursive: true });
        writeFileSync(join(DIR, `${rel}.fixture`), content);
      }
    });
    return;
  }
  it("plan and scaffold output is byte-identical", () => {
    const now = current();
    expect(Object.keys(now).sort()).toEqual(
      walk(DIR)
        .map((f) => f.replace(/\.fixture$/, ""))
        .sort(),
    );
    for (const [rel, content] of Object.entries(now)) expect(readFileSync(join(DIR, `${rel}.fixture`), "utf8"), rel).toBe(content);
  });
});
