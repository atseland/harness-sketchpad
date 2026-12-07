/**
 * Scaffolds the Claude Code example into a temp dir and runs the local
 * `claude plugin validate` on it. Offline only: validate reads manifests and
 * frontmatter and never calls the model. The run uses a throwaway
 * CLAUDE_CONFIG_DIR and a dead proxy so nothing can reach the user's account.
 * Skips cleanly when the claude CLI is absent.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { exampleProject, scaffold } from "../src";

const version = spawnSync("claude", ["--version"], { encoding: "utf8" });
if (version.error || version.status !== 0) {
  console.log("verify:claude-code skipped: the claude CLI is not installed");
  process.exit(0);
}

const root = mkdtempSync(join(tmpdir(), "harness-cc-"));
const config = mkdtempSync(join(tmpdir(), "harness-cc-config-"));
let failed = 0;
try {
  const files = scaffold(exampleProject("claude-code-project"));
  for (const f of files) {
    const path = join(root, f.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, f.content);
  }
  console.log(`claude ${version.stdout.trim()}; scaffolded ${files.length} files into ${root}`);

  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    CLAUDE_CONFIG_DIR: config,
    HTTPS_PROXY: "http://127.0.0.1:9",
    HTTP_PROXY: "http://127.0.0.1:9",
    NO_PROXY: "",
  };
  const targets = [
    ".",
    ...files.filter((f) => f.path.endsWith("/.claude-plugin/plugin.json")).map((f) => f.path.replace("/.claude-plugin/plugin.json", "")),
    ".claude",
  ];
  for (const target of targets) {
    const r = spawnSync("claude", ["plugin", "validate", target], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
    const ok = r.status === 0;
    if (!ok) failed++;
    console.log(`\n$ claude plugin validate ${target}  ->  ${ok ? "ok" : `exit ${r.status}`}`);
    console.log((r.stdout + r.stderr).trim());
  }
} finally {
  rmSync(root, { recursive: true, force: true });
  rmSync(config, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
