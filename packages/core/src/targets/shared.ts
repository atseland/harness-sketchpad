import type { ControlMode, ValidationMode } from "../constants";
import { allGraphs } from "../model/graph";
import { fingerprint, textHash } from "../provenance";
import type { Graph, Project } from "../schema";

// What every target shares: the plan envelope (summary, agents, build order, open questions, lock fingerprint),
// scaffold file shape and the conform report shape. Target-specific plan sections live in the target's own folder.

// ---------------------------------------------------------------------------------------------------------------------
// Plan envelope

export const PLAN_VERSION = 1;

export type PlanIssue = { code: string; severity: "error" | "warning"; message: string; graph: string; node: string | null };

export type PlanAgent = {
  id: string;
  name: string;
  role: string;
  graphId: string;
  graph: string;
  control: ControlMode;
  model: string | null;
  tools: string[];
  /** Names of the enabled packages; every project package when the agent lists none. */
  packages: string[];
  allPackages: boolean;
  notes: string;
};

export type PlanStep = { step: number; phase: string; title: string; actions: string[] };

export type PlanSummary = {
  projectId: string;
  name: string;
  runtime: string | null;
  version: string | null;
  control: ControlMode | null;
  designFingerprint: string;
  validation: { mode: ValidationMode; status: "valid" | "warnings" | "invalid"; errors: number; warnings: number; issues: PlanIssue[] };
  counts: { graphs: number; blocks: number; packages: number; agents: number };
};

/** The part of a build plan every target has. A target's plan adds its own sections. */
export type PlanEnvelope = {
  planVersion: 1;
  /** 1. Summary */
  summary: PlanSummary;
  /** 2. Agents */
  agents: PlanAgent[];
  /** Ordered steps to build and check the project. */
  buildOrder: PlanStep[];
  openQuestions: string[];
};

const byJson = (a: unknown, b: unknown) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);

/** Hash of the semantic content of a design: what it means, not where blocks sit or what the canvas looks like. */
export function designFingerprint(p: Project): string {
  const graph = (g: Graph) => ({
    id: g.id,
    name: g.name,
    nodes: g.nodes
      .map((n) => [n.id, fingerprint(n), n.packageId ?? null, n.runsIn ?? null, n.subgraphId ?? null, n.bindings ?? null])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    edges: g.edges.map((e) => [e.from.node, e.from.port, e.to.node, e.to.port, e.kind, e.label]).sort(byJson),
    relations: g.relations.map((r) => [r.from, r.to, r.kind, r.label]).sort(byJson),
    interface: g.interface ?? null,
    needs: g.needs,
  });
  return textHash(
    JSON.stringify([
      p.projectId,
      p.target ?? null,
      p.packages ?? [],
      p.agents ?? [],
      allGraphs(p).map(graph),
      p.components.map((c) => [c.id, c.type, c.label, c.notes, c.config, c.packageId ?? null, c.runsIn ?? null]),
    ]),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan helpers shared by the targets' build plans

export type PlanConfig = Record<string, string | number | boolean | null>;

export const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();

/** Config fields of the blocks that state acceptance criteria. */
export const CRITERIA_FIELDS: Record<string, string[]> = {
  gate: ["criteria"],
  guardrail: ["threats", "action"],
  policy: ["rules"],
  invariant: ["assertion"],
  approval: ["condition"],
};

export const EVAL_TYPES = new Set(["eval", "scenario", "grader", "test_harness"]);

/** Ids connected to `id` by an edge or relation in either direction (one hop). */
export function neighbours(g: Graph, id: string): Set<string> {
  const out = new Set<string>();
  for (const e of g.edges) {
    if (e.from.node === id) out.add(e.to.node);
    if (e.to.node === id) out.add(e.from.node);
  }
  for (const r of g.relations) {
    if (r.from === id) out.add(r.to);
    if (r.to === id) out.add(r.from);
  }
  return out;
}

/** Kahn's algorithm, stable: ties keep input order. Members of cycles follow the rest in input order. */
export function topo<T extends { id: string }>(items: T[], edges: { from: string; to: string }[]): T[] {
  const ids = new Set(items.map((i) => i.id));
  const indeg = new Map(items.map((i) => [i.id, 0]));
  const next = new Map<string, string[]>();
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  }
  const done = new Set<string>();
  const out: T[] = [];
  while (out.length < items.length) {
    const ready = items.find((i) => !done.has(i.id) && (indeg.get(i.id) ?? 0) === 0);
    if (!ready) {
      for (const i of items)
        if (!done.has(i.id)) {
          done.add(i.id);
          out.push(i);
        }
      break;
    }
    done.add(ready.id);
    out.push(ready);
    for (const n of next.get(ready.id) ?? []) indeg.set(n, (indeg.get(n) ?? 0) - 1);
  }
  return out;
}

export const cell = (s: string) => s.replaceAll("|", "\\|").replace(/\s*\n\s*/g, " ");
export const bullets = (xs: string[], empty = "None.") => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : empty);
export const quote = (s: string) =>
  s
    .split("\n")
    .map((l) => `  > ${l}`)
    .join("\n");
export const cfg = (c: PlanConfig) =>
  Object.entries(c)
    .filter(([, v]) => text(v) !== "")
    .map(([k, v]) => `${k}: ${text(v).replace(/\s*\n\s*/g, " / ")}`);

// ---------------------------------------------------------------------------------------------------------------------
// Scaffold

export type ScaffoldFile = { path: string; content: string };

export const LOCK_PATH = "harness.lock.json";
export const GENERATED_NOTE = "Generated by `harness scaffold`. Replace the TODOs; run `harness conform` to check the result.";

export const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
/** Locale-independent order, so output is the same on every machine. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The design fingerprint in the lock file, and what it was built from. */
export function lockFile(p: Project, plan: PlanEnvelope): string {
  return json({
    lockVersion: 1,
    planVersion: plan.planVersion,
    projectId: p.projectId,
    designFingerprint: plan.summary.designFingerprint,
    target: p.target ?? null,
    packages: (p.packages ?? []).map((x) => ({ id: x.id, name: x.name, origin: x.origin, source: x.source, spec: x.spec })),
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Conform

export type ConformFs = {
  /** File contents, or null when the path is not a readable file. Paths are relative to the project directory. */
  read(path: string): string | null;
  /** Names of the direct children of a directory (empty when it does not exist). */
  list(dir: string): string[];
};

export type ConformFinding = { code: ConformCode; severity: "error" | "warning"; message: string; path: string };

export type ConformCode =
  | "conform_design_invalid"
  | "conform_lock_missing"
  | "conform_lock_invalid"
  | "conform_fingerprint_mismatch"
  | "conform_settings_missing"
  | "conform_settings_invalid"
  | "conform_package_missing"
  | "conform_package_drift"
  | "conform_package_filter"
  | "conform_package_extra"
  | "conform_extension_missing"
  | "conform_manifest_invalid"
  | "conform_handler_missing"
  | "conform_tool_missing"
  | "conform_command_missing"
  | "conform_skill_missing"
  | "conform_skill_invalid"
  | "conform_context_missing"
  | "conform_context_empty"
  | "conform_controller_missing"
  | "conform_hook_missing"
  | "conform_hook_script_missing"
  | "conform_permission_missing"
  | "conform_sandbox_missing"
  | "conform_env_missing"
  | "conform_agent_missing"
  | "conform_agent_invalid"
  | "conform_mcp_missing"
  | "conform_marketplace_invalid"
  | "conform_rules_missing"
  | "conform_rules_invalid"
  | "conform_event_unknown"
  | "conform_user_only_key";

export type ConformReport = {
  /** Always true: the check reads text and never runs the target. */
  static: true;
  notice: string;
  designFingerprint: string;
  summary: { errors: number; warnings: number; status: "conforms" | "warnings" | "diverges" };
  findings: ConformFinding[];
};

/** Frontmatter keys of a Markdown file; null when there is no frontmatter block. */
export function parseFrontmatter(content: string): Record<string, string> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!m?.[1]) return null;
  const out: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv?.[1]) continue;
    let v = (kv[2] ?? "").trim();
    if (v.startsWith('"')) {
      try {
        v = JSON.parse(v) as string;
      } catch {
        /* keep raw */
      }
    } else if (v.startsWith("'") && v.endsWith("'") && v.length > 1) v = v.slice(1, -1);
    out[kv[1]] = v;
  }
  return out;
}
