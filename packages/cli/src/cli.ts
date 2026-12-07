import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import {
  allGraphs,
  buildPlan,
  buildPlanMarkdown,
  type ConformFs,
  conform,
  fullMarkdown,
  type Graph,
  graphDiff,
  type HarnessCard,
  harnessCard,
  type Issue,
  loadProjectText,
  mermaid,
  type Project,
  projectJsonSchema,
  scaffold,
  specification,
  summarize,
  TargetNotImplementedError,
  VALIDATION_MODES,
  type ValidationMode,
  validateArchitecture,
} from "@harness/core";
import { runLive } from "./live";

export type Io = {
  out: (text: string) => void;
  err: (text: string) => void;
  read: (path: string) => Promise<string>;
  /** Writes a file and creates missing parent directories. */
  write: (path: string, text: string) => Promise<void>;
  exists: (path: string) => Promise<boolean>;
  /** Direct children of a directory; empty when it does not exist. */
  readDir: (path: string) => Promise<{ name: string; dir: boolean }[]>;
};

export const nodeIo: Io = {
  out: (t) => process.stdout.write(t),
  err: (t) => process.stderr.write(t),
  read: (p) => (p === "-" ? readStdin() : readFile(p, "utf8")),
  write: async (p, t) => {
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, t, "utf8");
  },
  exists: (p) =>
    stat(p).then(
      () => true,
      () => false,
    ),
  readDir: (p) =>
    readdir(p, { withFileTypes: true }).then(
      (entries) => entries.map((e) => ({ name: e.name, dir: e.isDirectory() })),
      () => [],
    ),
};

async function readStdin(): Promise<string> {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/** Release version, from this package's package.json. */
export const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export const USAGE = `harness — read .harness.json files (format v6) and emit derived artefacts.

Usage
  harness validate <file> [--mode sketch|implementation] [--fail-on error|warning] [--json]
  harness spec     <file> [--mode …] [-o out.json]
  harness markdown <file> [--mode …] [-o out.md]
  harness mermaid  <file> [--graph <id|name>] [-o out.mmd]
  harness diff     <file> [--json]           changes since each graph's recorded baseline
  harness card     <file> [--json]           which of the eight harness components the design describes
  harness plan     <file> [--mode …] [--json] [-o out]       build plan for the target (Pi, Claude Code or Codex): install, build, order, open questions
  harness scaffold <file> --out <dir> [--force]              write PLAN.md, the target settings (.pi/settings.json, .claude/settings.json or .codex/config.toml), stubs,
                                                             skills, context files, controller skeleton and harness.lock.json; never overwrites without --force
  harness conform  <file> --dir <dir> [--json] [--fail-on error|warning]   static check of a project directory against the design
  harness schema   [-o harness.schema.json]       JSON Schema for the project format

  harness live --help                             Work with the open editor (opt-in local session)
  harness --version

<file> may be "-" for stdin. plan and scaffold default to --mode implementation.
Exit codes: 0 ok, 1 validation failed (plan, scaffold) or project diverges from the design (conform), 2 usage or input error.
conform reads files and matches text; it does not run Pi, Claude Code or Codex.
`;

class UsageError extends Error {}

const parseMode = (value: string | undefined): ValidationMode => {
  if (!value) return "Sketch";
  const mode = VALIDATION_MODES.find((m) => m.toLowerCase() === value.toLowerCase());
  if (!mode) throw new UsageError(`Unknown --mode "${value}" (expected ${VALIDATION_MODES.join(" or ").toLowerCase()})`);
  return mode;
};

function graphName(p: Project, id: string): string {
  return allGraphs(p).find((g) => g.id === id)?.name ?? id;
}

function formatIssues(p: Project, issues: readonly Issue[]): string {
  const lines = issues.map((i) => {
    const where = [
      graphName(p, i.graphId),
      i.nodeId &&
        allGraphs(p)
          .flatMap((g) => g.nodes)
          .find((n) => n.id === i.nodeId)?.label,
    ]
      .filter(Boolean)
      .join(" › ");
    return `${i.severity === "error" ? "✖" : "⚠"} ${i.code.padEnd(27)} ${where}: ${i.message}`;
  });
  const s = summarize(issues);
  lines.push(`${s.status === "valid" ? "✔" : s.status === "warnings" ? "⚠" : "✖"} ${s.errors} error(s), ${s.warnings} warning(s)`);
  return `${lines.join("\n")}\n`;
}

function pickGraph(p: Project, key: string | undefined): Graph {
  if (!key) return p.root;
  const g = allGraphs(p).find((x) => x.id === key) ?? allGraphs(p).find((x) => x.name.toLowerCase() === key.toLowerCase());
  if (!g)
    throw new UsageError(
      `No graph "${key}". Graphs: ${allGraphs(p)
        .map((x) => `${x.name} (${x.id})`)
        .join(", ")}`,
    );
  return g;
}

function formatCard(card: HarnessCard): string {
  const out: string[] = [];
  let band = "";
  for (const c of card.components) {
    if (c.band !== band) {
      band = c.band;
      out.push(`${band[0]?.toUpperCase()}${band.slice(1)}`);
    }
    const labels = [...new Set(c.describedBy.map((x) => x.label))];
    out.push(`  ${labels.length ? "✔" : "·"} ${c.name.padEnd(44)} ${labels.length ? labels.join(", ") : "not described"}`);
  }
  if (card.models.length) {
    out.push("Models per role");
    for (const m of card.models) {
      const models = [...m.models.map((x) => x.label), ...(m.configured ? [m.configured] : [])];
      out.push(`  ${m.role.label.padEnd(30)} ${models.length ? models.join(", ") : "no model connected"}`);
    }
  }
  if (card.mutable.length) {
    out.push("Declared mutable");
    for (const m of card.mutable)
      out.push(
        `  ${m.editor.label}: ${m.declared || "(not declared)"}${m.targets.length ? ` → ${m.targets.map((x) => x.label).join(", ")}` : ""}`,
      );
  }
  return `${out.join("\n")}\n`;
}

function formatDiff(p: Project): string {
  const out: string[] = [];
  for (const g of allGraphs(p)) {
    const d = graphDiff(g);
    if (d.status === "no baseline") continue;
    const parts = [
      ...d.added.map((n) => `  + ${n.label}`),
      ...d.modified.map((n) => `  ~ ${n.label}`),
      ...d.removed.map((n) => `  - ${n.label}`),
    ];
    const conn = (label: string, c: { added: unknown[]; modified: unknown[]; removed: unknown[] }) =>
      c.added.length || c.modified.length || c.removed.length
        ? [`  ${label}: +${c.added.length} ~${c.modified.length} -${c.removed.length}`]
        : [];
    parts.push(...conn("connections", d.connections), ...conn("relations", d.relations));
    if (d.interfaceChanged) parts.push("  interface changed");
    if (d.layersChanged) parts.push("  groups changed");
    out.push(`${g.name}${parts.length ? "" : ": unchanged since baseline"}`, ...parts);
  }
  return out.length ? `${out.join("\n")}\n` : "No graph has a recorded baseline.\n";
}

/** Scaffold paths must stay inside --out: relative, no "..", no backslashes or NUL. */
function assertSafePath(path: string): void {
  if (
    !path ||
    path.startsWith("/") ||
    /^[A-Za-z]:/.test(path) ||
    path.includes("\\") ||
    path.includes("\0") ||
    path.split("/").some((s) => s === ".." || s === "." || s === "")
  )
    throw new UsageError(`Refusing to write outside --out: "${path}"`);
}

const TEXT_FILE = /\.(?:[cm]?[tj]s|json|md|sh)$/;
const SKIP_DIR = new Set(["node_modules", ".git"]);

/** Read a project directory into memory (text files only, bounded) so conform can run synchronously. */
async function loadDir(io: Io, root: string): Promise<ConformFs> {
  const files = new Map<string, string | null>();
  const dirs = new Map<string, string[]>();
  const base = root.replace(/[\\/]+$/, "") || ".";
  async function walk(rel: string, depth: number): Promise<void> {
    const entries = await io.readDir(rel ? `${base}/${rel}` : base);
    dirs.set(
      rel,
      entries.map((e) => e.name),
    );
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.dir) {
        if (depth < 8 && !SKIP_DIR.has(e.name) && files.size < 5000) await walk(childRel, depth + 1);
      } else files.set(childRel, TEXT_FILE.test(e.name) ? await io.read(`${base}/${childRel}`).catch(() => null) : null);
    }
  }
  await walk("", 0);
  return { read: (p) => files.get(p) ?? null, list: (d) => dirs.get(d) ?? [] };
}

function formatConform(r: ReturnType<typeof conform>): string {
  const lines = r.findings.map(
    (f) => `${f.severity === "error" ? "✖" : "⚠"} ${f.code.padEnd(30)} ${f.path ? `${f.path}: ` : ""}${f.message}`,
  );
  const mark = r.summary.status === "conforms" ? "✔" : r.summary.status === "warnings" ? "⚠" : "✖";
  lines.push(`${mark} ${r.summary.errors} error(s), ${r.summary.warnings} warning(s) · design ${r.designFingerprint}`);
  lines.push(r.notice);
  return `${lines.join("\n")}\n`;
}

/** Run the CLI. Returns the process exit code. */
export async function run(argv: string[], io: Io = nodeIo): Promise<number> {
  if (argv[0] === "live") return runLive(argv.slice(1), io);
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        mode: { type: "string", short: "m" },
        output: { type: "string", short: "o" },
        graph: { type: "string", short: "g" },
        json: { type: "boolean" },
        out: { type: "string" },
        dir: { type: "string" },
        force: { type: "boolean" },
        "fail-on": { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
    const [command, file, ...rest] = positionals;
    if (values.version) {
      io.out(`harness ${VERSION}\n`);
      return 0;
    }
    if (values.help || !command || command === "help") {
      io.out(USAGE);
      return command || values.help ? 0 : 2;
    }
    if (rest.length) throw new UsageError(`Unexpected arguments: ${rest.join(" ")}`);

    const emit = async (text: string) => {
      if (values.output) await io.write(values.output, text);
      else io.out(text);
    };

    if (command === "schema") {
      await emit(`${JSON.stringify(projectJsonSchema(), null, 2)}\n`);
      return 0;
    }

    const commands = ["validate", "spec", "markdown", "mermaid", "diff", "card", "plan", "scaffold", "conform"];
    if (!commands.includes(command)) throw new UsageError(`Unknown command "${command}"`);
    if (!file) throw new UsageError(`"${command}" needs a file (or "-" for stdin)`);

    let project: Project;
    try {
      project = loadProjectText(await io.read(file));
    } catch (e) {
      io.err(`${file}: ${e instanceof Error ? e.message : String(e)}\n`);
      return 2;
    }
    const mode = values.mode ? parseMode(values.mode) : command === "plan" || command === "scaffold" ? "Implementation" : "Sketch";
    const failOn = values["fail-on"] ?? "error";
    if (failOn !== "error" && failOn !== "warning") throw new UsageError(`--fail-on must be "error" or "warning"`);

    switch (command) {
      case "validate": {
        const issues = validateArchitecture(project, mode);
        const s = summarize(issues);
        if (values.json) await emit(`${JSON.stringify({ file, mode, ...s, issues }, null, 2)}\n`);
        else await emit(`${file} · ${mode} mode\n${formatIssues(project, issues)}`);
        return s.errors || (failOn === "warning" && s.warnings) ? 1 : 0;
      }
      case "spec":
        await emit(`${JSON.stringify(specification(project, mode), null, 2)}\n`);
        return 0;
      case "markdown":
        await emit(fullMarkdown(project, mode));
        return 0;
      case "mermaid":
        await emit(`${mermaid(pickGraph(project, values.graph), project)}\n`);
        return 0;
      case "diff":
        if (values.json) {
          const diffs = Object.fromEntries(allGraphs(project).map((g) => [g.id, { name: g.name, ...graphDiff(g) }]));
          await emit(`${JSON.stringify(diffs, null, 2)}\n`);
        } else await emit(formatDiff(project));
        return 0;
      case "card": {
        const card = harnessCard(project);
        await emit(values.json ? `${JSON.stringify(card, null, 2)}\n` : formatCard(card));
        return 0;
      }
      case "plan": {
        const plan = buildPlan(project, mode);
        await emit(values.json ? `${JSON.stringify(plan, null, 2)}\n` : buildPlanMarkdown(plan));
        const v = plan.summary.validation;
        return v.errors || (failOn === "warning" && v.warnings) ? 1 : 0;
      }
      case "scaffold": {
        if (!values.out) throw new UsageError(`"scaffold" needs --out <dir>`);
        const files = scaffold(project);
        for (const f of files) assertSafePath(f.path);
        const out = values.out.replace(/[\\/]+$/, "");
        const taken: string[] = [];
        for (const f of files) if (await io.exists(`${out}/${f.path}`)) taken.push(f.path);
        if (taken.length && !values.force) {
          io.err(
            `Refusing to overwrite ${taken.length} existing file(s) in ${out} (use --force):\n${taken.map((x) => `  ${x}`).join("\n")}\n`,
          );
          return 2;
        }
        for (const f of files) {
          await io.write(`${out}/${f.path}`, f.content);
          io.out(`wrote ${out}/${f.path}\n`);
        }
        const v = buildPlan(project, mode).summary.validation;
        if (v.errors || v.warnings)
          io.err(`${v.errors} error(s), ${v.warnings} warning(s) in the design (${mode} mode); run "harness plan" for details.\n`);
        return v.errors || (failOn === "warning" && v.warnings) ? 1 : 0;
      }
      case "conform": {
        if (!values.dir) throw new UsageError(`"conform" needs --dir <project directory>`);
        const report = conform(project, await loadDir(io, values.dir));
        if (values.json) await emit(`${JSON.stringify(report, null, 2)}\n`);
        else await emit(formatConform(report));
        return report.summary.errors || (failOn === "warning" && report.summary.warnings) ? 1 : 0;
      }
    }
    return 2;
  } catch (e) {
    if (e instanceof UsageError || (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS"))) {
      io.err(`${e.message}\n\n${USAGE}`);
      return 2;
    }
    if (e instanceof TargetNotImplementedError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
}
