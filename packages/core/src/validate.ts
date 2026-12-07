import { MODEL_TIERS, ROOT_ID, type ValidationMode } from "./constants";
import { componentById, componentUsage, placementLabel, placementType } from "./model/components";
import { allGraphs, graphById, isBoundary, reachable } from "./model/graph";
import { portSignature, portsCompatible } from "./model/ports";
import type { Graph, HarnessNode, Project } from "./schema";
import { activeScopes, stanceOf } from "./semantics";
import { adapterOf } from "./targets";

export type Severity = "error" | "warning";
export type IssueCode =
  | "EMPTY_GRAPH"
  | "DUPLICATE_PORT"
  | "REQUIRED_INPUT"
  | "ISOLATED_NODE"
  | "TERMINATION_UNSPECIFIED"
  | "MISSING_DEFINITION"
  | "RECURSIVE_SUBHARNESS"
  | "INTERFACE_DRIFT"
  | "DANGLING_EDGE"
  | "TYPE_MISMATCH"
  | "BOUNDARY_COUNT"
  | "BOUNDARY_DRIFT"
  | "POLICY_UNSPECIFIED"
  | "RESPONSIBILITY_UNSPECIFIED"
  | "WILDCARD_CONTRACT"
  | "SCHEMA_UNRESOLVED"
  | "POSSIBLE_SECRET"
  | "EMPTY_SCOPE"
  | "DANGLING_SCOPE"
  | "CYCLE_TERMINATION"
  | "UNBOUND_NEED"
  | "BINDING_TYPE_MISMATCH"
  | "UNUSED_COMPONENT"
  | "UNUSED_NEED"
  | "ISOLATED_SHARED"
  | "CRUTCH_OUTGROWN"
  | "pi_unpinned_package"
  | "pi_unknown_event"
  | "pi_block_on_observe"
  | "pi_skill_name"
  | "pi_skill_description"
  | "pi_tool_name_missing"
  | "pi_unsandboxed_bash"
  | "pi_package_unused"
  | "pi_runs_in_missing"
  | "pi_agent_unknown_tool"
  | "pi_scope_unsupported"
  | "pi_control_unsupported"
  | "pi_source_unsupported"
  | "cc_unknown_event"
  | "cc_block_unsupported"
  | "cc_matcher_unsupported"
  | "cc_handler_missing"
  | "cc_unpinned_package"
  | "cc_plugin_name"
  | "cc_skill_name"
  | "cc_skill_description"
  | "cc_subagent_description"
  | "cc_permission_syntax"
  | "cc_unsandboxed_shell"
  | "cc_agent_unknown_tool"
  | "cc_tool_absent_by_default"
  | "cc_tool_registration"
  | "cc_agents_md_hidden"
  | "cc_scope_unsupported"
  | "cc_control_unsupported"
  | "cc_source_unsupported"
  | "codex_unknown_event"
  | "codex_block_unsupported"
  | "codex_matcher_unsupported"
  | "codex_handler_missing"
  | "codex_handler_skipped"
  | "codex_unpinned_package"
  | "codex_plugin_name"
  | "codex_skill_name"
  | "codex_skill_description"
  | "codex_agent_description"
  | "codex_rule_syntax"
  | "codex_approval_unsupported"
  | "codex_sandbox_unsupported"
  | "codex_unsandboxed_shell"
  | "codex_user_only_key"
  | "codex_tool_registration"
  | "codex_context_file"
  | "codex_scope_unsupported"
  | "codex_control_unsupported"
  | "codex_source_unsupported";

export type Issue = {
  graphId: string;
  severity: Severity;
  code: IssueCode;
  message: string;
  nodeId: string | null;
  edgeId: string | null;
};

/** Structural checks: ports, required inputs, isolation, subharness integrity. */
function structural(p: Project): Issue[] {
  const issues: Issue[] = [];
  const push = (
    g: Graph,
    severity: Severity,
    code: IssueCode,
    message: string,
    nodeId: string | null = null,
    edgeId: string | null = null,
  ) => issues.push({ graphId: g.id, severity, code, message, nodeId, edgeId });
  for (const g of allGraphs(p)) {
    const nodes = new Map(g.nodes.map((n) => [n.id, n]));
    if (!g.nodes.length) push(g, "warning", "EMPTY_GRAPH", "Graph contains no blocks");
    for (const n of g.nodes) {
      for (const [dir, ports] of [
        ["inputs", n.inputs],
        ["outputs", n.outputs],
      ] as const) {
        const names = new Set<string>();
        for (const port of ports) {
          if (names.has(port.name)) push(g, "error", "DUPLICATE_PORT", `${n.label}: duplicate ${dir} port name “${port.name}”`, n.id);
          names.add(port.name);
        }
      }
      for (const port of n.inputs)
        if (port.required && !g.edges.some((e) => e.to.node === n.id && e.to.port === port.id))
          push(g, "error", "REQUIRED_INPUT", `${n.label}: required input “${port.name}” is not connected`, n.id);
      if (!isBoundary(n) && g.nodes.length > 1 && !g.edges.some((e) => e.from.node === n.id || e.to.node === n.id))
        push(g, "warning", "ISOLATED_NODE", `${n.label} has no connections`, n.id);
      if (n.type === "agent" && !String(n.config.termination || "").trim())
        push(g, "warning", "TERMINATION_UNSPECIFIED", `${n.label}: explicit stop criteria are not specified`, n.id);
      if (n.type === "subharness") {
        const sub = n.subgraphId ? graphById(p, n.subgraphId) : undefined;
        if (!sub || sub.id === ROOT_ID || !sub.interface)
          push(g, "error", "MISSING_DEFINITION", `${n.label}: missing subharness definition`, n.id);
        else {
          if (reachable(p, sub.id, g.id)) push(g, "error", "RECURSIVE_SUBHARNESS", `${n.label}: recursive subharness dependency`, n.id);
          if (
            portSignature(n.inputs) !== portSignature(sub.interface.inputs) ||
            portSignature(n.outputs) !== portSignature(sub.interface.outputs)
          )
            push(g, "error", "INTERFACE_DRIFT", `${n.label}: instance interface differs from its shared definition`, n.id);
        }
      }
    }
    for (const e of g.edges) {
      const a = nodes.get(e.from.node);
      const b = nodes.get(e.to.node);
      const op = a?.outputs.find((x) => x.id === e.from.port);
      const ip = b?.inputs.find((x) => x.id === e.to.port);
      if (!a || !b || !op || !ip) push(g, "error", "DANGLING_EDGE", "Connection references a missing node or port", null, e.id);
      else if (!portsCompatible(op, ip))
        push(g, "error", "TYPE_MISMATCH", `${a.label}.${op.name} (${op.type}) → ${b.label}.${ip.name} (${ip.type})`, null, e.id);
    }
    if (g !== p.root) {
      const inputs = g.nodes.filter((n) => n.type === "sub_input");
      const outputs = g.nodes.filter((n) => n.type === "sub_output");
      const [input] = inputs;
      const [output] = outputs;
      if (inputs.length !== 1 || outputs.length !== 1 || !input || !output)
        push(g, "error", "BOUNDARY_COUNT", "A subharness must have exactly one input and one output boundary node");
      else if (
        portSignature(input.outputs, false) !== portSignature(g.interface?.inputs ?? [], false) ||
        portSignature(output.inputs, false) !== portSignature(g.interface?.outputs ?? [], false)
      )
        push(g, "error", "BOUNDARY_DRIFT", "Internal interface differs from the declared graph interface");
    }
  }
  return issues;
}

const ENFORCED = new Set(["tool_dispatch", "tool", "sandbox", "browser"]);
/** Blocks whose connection or `constrains` relation counts as enforcement for an ENFORCED block. */
const POLICY = new Set(["policy", "guardrail", "identity", "egress_proxy", "mcp_gateway", "credential_broker"]);
const TERMINATORS = new Set(["budget", "stall", "loop", "retry"]);
const SECRET_KEY = /api[_ -]?key|password|secret/i;
const SECRET_REF = /^(env:|ref:|\$\{|vault:)/i;

function hasControlCycle(g: Graph): boolean {
  const forward = g.edges.filter((e) => e.kind === "flow" || e.kind === "control" || e.kind === "feedback");
  const done = new Set<string>();
  const stack = new Set<string>();
  let cycle = false;
  const visit = (id: string) => {
    if (stack.has(id)) {
      cycle = true;
      return;
    }
    if (done.has(id)) return;
    stack.add(id);
    for (const e of forward) if (e.from.node === id) visit(e.to.node);
    stack.delete(id);
    done.add(id);
  };
  for (const n of g.nodes) visit(n.id);
  return cycle;
}

/**
 * Validate every graph. "Sketch" mode reports structural and enforcement-mapping issues;
 * "Implementation" adds checks a coding agent needs resolved (contracts, responsibilities, cycles).
 * Structural validation only — it does not prove runtime safety or correctness.
 */
export function validateArchitecture(p: Project, mode: ValidationMode = "Sketch"): Issue[] {
  const issues = structural(p);
  const strict = mode === "Implementation";
  const issue = (g: Graph, n: HarnessNode | null, code: IssueCode, message: string, severity: Severity = "warning") =>
    issues.push({ graphId: g.id, nodeId: n?.id ?? null, edgeId: null, code, message, severity });
  for (const g of allGraphs(p)) {
    // Nodes connected only by semantic relations are not isolated.
    const related = new Set(g.relations.flatMap((r) => [r.from, r.to]));
    for (let i = issues.length - 1; i >= 0; i--) {
      const x = issues[i];
      if (x && x.graphId === g.id && x.code === "ISOLATED_NODE" && x.nodeId && related.has(x.nodeId)) issues.splice(i, 1);
    }
    // Shared policy components placed in this graph enforce like local policy nodes.
    const policy = new Set([
      ...g.nodes.filter((x) => POLICY.has(x.type)).map((x) => x.id),
      ...g.shared.filter((r) => POLICY.has(placementType(p, g, r) ?? "")).map((r) => r.id),
    ]);
    for (const n of g.nodes) {
      if (ENFORCED.has(n.type)) {
        const covered =
          g.relations.some((r) => r.to === n.id && r.kind === "constrains" && policy.has(r.from)) ||
          g.edges.some((e) => e.to.node === n.id && policy.has(e.from.node)) ||
          activeScopes(g, n).some((s) => s.constraints.some((id) => policy.has(id)));
        if (!covered && !n.externalEnforcement?.trim())
          issue(g, n, "POLICY_UNSPECIFIED", `${n.label}: enforcement not mapped; document external enforcement or add a policy relation`);
      }
      if (strict) {
        if (!isBoundary(n) && !n.notes.trim())
          issue(g, n, "RESPONSIBILITY_UNSPECIFIED", `${n.label}: specify responsibility and acceptance criteria`);
        for (const port of [...n.inputs, ...n.outputs]) {
          if (port.type === "any") issue(g, n, "WILDCARD_CONTRACT", `${n.label}.${port.name}: unresolved wildcard contract`);
          if (port.schema && !Object.hasOwn(p.schemas, port.schema))
            issue(g, n, "SCHEMA_UNRESOLVED", `${n.label}.${port.name}: schema not in registry (may be external)`);
        }
        if (Object.entries(n.config).some(([k, v]) => SECRET_KEY.test(k) && typeof v === "string" && v && !SECRET_REF.test(v)))
          issue(g, n, "POSSIBLE_SECRET", `${n.label}: configuration may contain a secret; use a reference`);
      }
    }
    for (const l of g.layers) {
      if (!l.scope) continue;
      if (!l.scope.rules.trim() && !l.scope.constraints.length)
        issue(g, null, "EMPTY_SCOPE", `${l.name}: scope has no declared constraints`);
      if (l.scope.constraints.some((id) => !g.nodes.some((n) => n.id === id) && !g.shared.some((r) => r.id === id)))
        issue(g, null, "DANGLING_SCOPE", `${l.name}: missing constraint node`, "error");
    }
    if (strict && hasControlCycle(g)) {
      const terminated = g.nodes.some((n) => TERMINATORS.has(n.type) || (n.type === "agent" && n.config.termination));
      if (!terminated)
        issue(g, null, "CYCLE_TERMINATION", "Control-flow cycle without a mapped termination mechanism (review scope manually)");
    }
  }
  issues.push(...sharedIssues(p));
  issues.push(...crutchIssues(p));
  if (p.target) issues.push(...(adapterOf(p.target.runtime)?.rules(p, mode) ?? []));
  return issues;
}

/** Shared components, needs and bindings (v6). Silent for projects that use none of them. */
function sharedIssues(p: Project): Issue[] {
  const issues: Issue[] = [];
  const push = (g: Graph, severity: Severity, code: IssueCode, message: string, nodeId: string | null = null) =>
    issues.push({ graphId: g.id, severity, code, message, nodeId, edgeId: null });
  for (const g of allGraphs(p)) {
    for (const n of g.nodes) {
      if (n.type !== "subharness" || !n.subgraphId) continue;
      const def = graphById(p, n.subgraphId);
      if (!def) continue;
      for (const need of def.needs) {
        const b = n.bindings?.[need.id];
        if (!b) {
          if (need.required) push(g, "error", "UNBOUND_NEED", `${n.label}: need “${need.name}” (${need.type}) is not bound`, n.id);
          continue;
        }
        const target = b.kind === "component" ? componentById(p, b.ref) : g.needs.find((x) => x.id === b.ref);
        const label = target ? ("label" in target ? target.label : target.name) : b.ref;
        if (target && target.type !== need.type)
          push(
            g,
            "error",
            "BINDING_TYPE_MISMATCH",
            `${n.label}: need “${need.name}” expects ${need.type}, bound to ${label} (${target.type})`,
            n.id,
          );
      }
    }
    for (const need of g.needs) {
      const used =
        g.shared.some((r) => r.kind === "need" && r.ref === need.id) ||
        g.nodes.some((n) => Object.values(n.bindings ?? {}).some((b) => b.kind === "need" && b.ref === need.id));
      if (!used) push(g, "warning", "UNUSED_NEED", `Need “${need.name}” is neither placed nor forwarded in ${g.name}`);
    }
    const related = new Set(g.relations.flatMap((r) => [r.from, r.to]));
    for (const r of g.shared)
      if (!related.has(r.id)) push(g, "warning", "ISOLATED_SHARED", `${placementLabel(p, g, r)} is placed but nothing relates to it`, r.id);
  }
  if (p.components.length) {
    const usage = componentUsage(p);
    const bound = new Set(
      allGraphs(p)
        .flatMap((g) => g.nodes.flatMap((n) => Object.values(n.bindings ?? {})))
        .filter((b) => b.kind === "component")
        .map((b) => b.ref),
    );
    for (const c of p.components)
      if (!usage.get(c.id)?.length && !bound.has(c.id))
        push(p.root, "warning", "UNUSED_COMPONENT", `Shared component ${c.label} is not placed or bound anywhere`);
  }
  return issues;
}

/** The graph and every subharness definition nested in it. */
function harnessGraphs(p: Project, id: string, seen = new Set<string>()): Graph[] {
  const g = graphById(p, id);
  if (!g || seen.has(id)) return [];
  seen.add(id);
  return [g, ...g.nodes.flatMap((n) => (n.type === "subharness" && n.subgraphId ? harnessGraphs(p, n.subgraphId, seen) : []))];
}

/**
 * Crutches built for a weaker model tier than the agent that runs them. A review prompt, not a defect:
 * where a crutch stops helping is not mapped, so the design decides.
 */
function crutchIssues(p: Project): Issue[] {
  const issues: Issue[] = [];
  const rank = (t: string) => MODEL_TIERS.indexOf(t as (typeof MODEL_TIERS)[number]);
  for (const a of p.agents ?? []) {
    if (!a.modelTier) continue;
    for (const g of harnessGraphs(p, a.graphId))
      for (const n of g.nodes)
        if (stanceOf(n) === "crutch" && n.builtFor && rank(n.builtFor) < rank(a.modelTier))
          issues.push({
            graphId: g.id,
            severity: "warning",
            code: "CRUTCH_OUTGROWN",
            message: `${n.label}: crutch built for ${n.builtFor} models, but ${a.name} runs a ${a.modelTier} model; review whether it still helps or a meter should replace it`,
            nodeId: n.id,
            edgeId: null,
          });
  }
  return issues;
}

export function summarize(issues: readonly Issue[]): { errors: number; warnings: number; status: "valid" | "warnings" | "invalid" } {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  return { errors, warnings, status: errors ? "invalid" : issues.length ? "warnings" : "valid" };
}
