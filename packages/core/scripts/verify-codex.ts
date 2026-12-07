/**
 * Scaffolds the Codex example into a temp dir and checks it against the real `codex` binary, offline.
 * Never calls a model and never touches ~/.codex: CODEX_HOME and HOME are empty temp dirs, the project is
 * marked trusted only inside that temp CODEX_HOME, and a dead proxy blocks every network call.
 *
 *   1. `codex execpolicy check` on the generated rules, for the cases the plan derives (and a rules file whose
 *      `match` example matches nothing must fail to load).
 *   2. `codex plugin marketplace add .` and `codex plugin add` for the own plugins (local source, no network).
 *   3. `codex debug prompt-input`: the project's skills, plugin skills, subagents and AGENTS.md are loaded.
 *   4. `codex app-server` over stdio: `hooks/list` returns every hook of the plan, with no warnings or errors.
 *
 * Skips cleanly when the codex CLI is absent.
 */
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { buildPlan, exampleProject, isCodexPlan, scaffold } from "../src";

const version = spawnSync("codex", ["--version"], { encoding: "utf8" });
if (version.error || version.status !== 0) {
  console.log("verify:codex skipped: the codex CLI is not installed");
  process.exit(0);
}

const base = realpathSync(mkdtempSync(join(tmpdir(), "harness-codex-")));
const project = join(base, "project");
const codexHome = join(base, "codex-home");
const home = join(base, "home");
let failed = 0;
const check = (ok: boolean, what: string, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${!ok && detail ? `\n${detail}` : ""}`);
};

const env = {
  PATH: process.env.PATH ?? "",
  HOME: home,
  CODEX_HOME: codexHome,
  HTTPS_PROXY: "http://127.0.0.1:9",
  HTTP_PROXY: "http://127.0.0.1:9",
  ALL_PROXY: "http://127.0.0.1:9",
  NO_PROXY: "",
};
const codex = (args: string[], timeout = 60_000) => spawnSync("codex", args, { cwd: project, env, encoding: "utf8", timeout });

/** One JSON-RPC conversation with `codex app-server` over stdio; resolves with the result of each request. */
function appServer(child: ChildProcessWithoutNullStreams) {
  const pending = new Map<number, (m: { result?: unknown; error?: unknown }) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const m = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
      if (typeof m.id === "number") pending.get(m.id)?.(m);
    } catch {
      /* not a response line */
    }
  });
  let id = 0;
  return {
    request(method: string, params: unknown): Promise<{ result?: unknown; error?: unknown }> {
      const n = ++id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${method}: no response in 30 s`)), 30_000);
        pending.set(n, (m) => {
          clearTimeout(timer);
          resolve(m);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
      });
    },
    notify(method: string) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
    },
  };
}

try {
  const p = exampleProject("codex-project");
  const plan = buildPlan(p);
  if (!isCodexPlan(plan)) throw new Error("the example is not a Codex plan");
  const files = scaffold(p);
  for (const f of files) {
    const path = join(project, f.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, f.content);
  }
  mkdirSync(home, { recursive: true });
  mkdirSync(codexHome, { recursive: true });
  // The trust entry lives in the throwaway user config, as it would for a person; the scaffold never writes it.
  writeFileSync(join(codexHome, "config.toml"), `[projects.${JSON.stringify(project)}]\ntrust_level = "trusted"\n`);
  spawnSync("git", ["init", "-q", "."], { cwd: project });
  console.log(`${version.stdout.trim()}; scaffolded ${files.length} files into ${project}`);

  // 1. Rules ---------------------------------------------------------------------------------------------------------
  for (const c of plan.rules.cases) {
    const r = codex(["execpolicy", "check", "--rules", plan.rules.path, "--", ...c.command.split(/\s+/)]);
    const out = r.status === 0 ? (JSON.parse(r.stdout) as { decision?: string }) : {};
    check(
      r.status === 0 && out.decision === (c.decision ?? undefined),
      `execpolicy: ${c.command} -> ${c.decision ?? "no match"}`,
      r.stdout + r.stderr,
    );
  }
  writeFileSync(join(project, "bad.rules"), 'prefix_rule(pattern = ["git", "push"], decision = "prompt", match = ["git pull"])\n');
  const bad = codex(["execpolicy", "check", "--rules", "bad.rules", "--", "git", "push"]);
  check(bad.status !== 0, "execpolicy: a rule whose match example matches nothing fails to load", bad.stdout + bad.stderr);

  // 2. Own plugins (local marketplace, no network) -------------------------------------------------------------------
  const market = plan.install.localMarketplace;
  if (market) {
    const add = codex(["plugin", "marketplace", "add", ".", "--json"]);
    check(add.status === 0 && add.stdout.includes(market.name), `plugin marketplace add . -> ${market.name}`, add.stdout + add.stderr);
    for (const x of market.plugins) {
      const r = codex(["plugin", "add", `${x.name}@${market.name}`, "--json"]);
      check(r.status === 0, `plugin add ${x.name}@${market.name}`, r.stdout + r.stderr);
    }
  }

  // 3. What Codex loads ----------------------------------------------------------------------------------------------
  const input = codex(["debug", "prompt-input", "hello"]);
  const prompt = input.stdout + input.stderr;
  check(input.status === 0, "debug prompt-input runs with the project config", prompt.slice(0, 600));
  for (const s of plan.skills.filter((x) => x.dir))
    check(prompt.includes(s.owner === "project" ? `${s.name}:` : `${s.owner}:${s.name}`), `skill loaded: ${s.name}`);
  for (const a of plan.subagents) check(prompt.includes(`${a.name}:`), `subagent loaded: ${a.name}`);
  for (const f of plan.instructions) for (const s of f.sources) check(prompt.includes(s.label), `${f.path} loaded: ${s.label}`);

  // 4. Hooks through app-server --------------------------------------------------------------------------------------
  const child = spawn("codex", ["app-server"], { cwd: project, env, stdio: ["pipe", "pipe", "pipe"] });
  try {
    const rpc = appServer(child);
    const init = await rpc.request("initialize", { clientInfo: { name: "harness-verify", version: "0" } });
    check(!init.error, "app-server initialize", JSON.stringify(init));
    rpc.notify("initialized");
    const list = await rpc.request("hooks/list", { cwds: [project] });
    type Entry = { eventName: string; source: string; pluginId: string | null; trustStatus: string };
    const data = ((list.result as { data?: { hooks: Entry[]; warnings: unknown[]; errors: unknown[] }[] } | undefined)?.data ?? [])[0];
    const want = plan.hooks.filter((h) => h.entry).length;
    check(!!data && data.hooks.length === want, `hooks/list: ${data?.hooks.length ?? 0} of ${want} hooks`, JSON.stringify(list));
    check(!!data && data.warnings.length === 0 && data.errors.length === 0, "hooks/list: no warnings or errors", JSON.stringify(data));
    for (const h of data?.hooks ?? [])
      console.log(`     ${h.eventName} (${h.source}${h.pluginId ? ` ${h.pluginId}` : ""}): ${h.trustStatus}`);
    console.log("     Hooks stay untrusted until a person reviews them in /hooks; a scaffold cannot pre-trust them.");
  } finally {
    child.kill();
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${(e as Error).message}`);
} finally {
  rmSync(base, { recursive: true, force: true });
}
console.log(failed ? `\nverify:codex: ${failed} check(s) failed` : "\nverify:codex: all checks passed");
process.exit(failed ? 1 : 0);
