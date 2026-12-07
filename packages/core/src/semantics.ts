import { blockDef, isBlockType } from "./catalog";
import type { ConnectionKind, ElementKind, Stance, ViewMode } from "./constants";
import { VIEW_KINDS } from "./constants";
import type { Graph, HarnessNode } from "./schema";

const CONSTRAINT = new Set(["policy", "guardrail", "budget", "invariant", "identity", "rate_limit", "credential_broker"]);
const INTERFACE = new Set(["mcp", "api", "sub_input", "sub_output", "mcp_gateway", "agent_gateway", "browser"]);
const RESOURCE = new Set([
  "workspace",
  "db",
  "memory",
  "state",
  "artifact",
  "cache",
  "ledger",
  "model",
  "model_gateway",
  "profile",
  "scenario",
  "vcs",
  "snapshot",
  "registry",
  "instructions",
  "task_list",
  "dataset",
  "harness_library",
  "change_record",
]);

/** Architectural element kind: explicit, or inferred from the block type. */
export function elementKind(n: Pick<HarnessNode, "type" | "elementKind">): ElementKind {
  if (n.elementKind) return n.elementKind;
  if (CONSTRAINT.has(n.type)) return "Constraint";
  if (INTERFACE.has(n.type)) return "Interface";
  if (RESOURCE.has(n.type)) return "Resource";
  if (n.type === "trigger" || n.type === "queue") return "Event";
  if (n.type === "context_isolation" || n.type === "sandbox" || n.type === "egress_proxy") return "Scope";
  return "Process";
}

/** Guard, crutch or meter: set on the instance, else the block type's default; null when neither applies. */
export function stanceOf(n: { type: string; stance?: Stance | undefined }): Stance | null {
  return n.stance ?? (isBlockType(n.type) ? (blockDef(n.type).stance ?? null) : null);
}

/** The graph without its crutches and the connections, relations and layer memberships that touch them. */
export function withoutCrutches(g: Graph): Graph {
  const gone = new Set(g.nodes.filter((n) => stanceOf(n) === "crutch").map((n) => n.id));
  if (!gone.size) return g;
  return {
    ...g,
    nodes: g.nodes.filter((n) => !gone.has(n.id)),
    edges: g.edges.filter((e) => !gone.has(e.from.node) && !gone.has(e.to.node)),
    relations: g.relations.filter((r) => !gone.has(r.from) && !gone.has(r.to)),
    layers: g.layers.map((l) => ({ ...l, members: l.members.filter((m) => !gone.has(m)) })),
  };
}

export type ActiveScope = { id: string; name: string; rules: string; constraints: string[] };

/** Scoped layers a node belongs to directly. */
export function activeScopes(g: Graph, n: Pick<HarnessNode, "id">): ActiveScope[] {
  return g.layers
    .filter((l) => l.scope && l.members.includes(n.id))
    .map((l) => ({ id: l.id, name: l.name, rules: l.scope?.rules ?? "", constraints: l.scope?.constraints ?? [] }));
}

/** The focused node plus its direct neighbours over connections and relations. */
export function focusSet(g: Graph, focusId: string | null): Set<string> | null {
  if (!focusId) return null;
  const set = new Set([focusId]);
  for (const e of g.edges)
    if (e.from.node === focusId || e.to.node === focusId) {
      set.add(e.from.node);
      set.add(e.to.node);
    }
  for (const r of g.relations)
    if (r.from === focusId || r.to === focusId) {
      set.add(r.from);
      set.add(r.to);
    }
  return set;
}

export type VisibilityFilter = { view: ViewMode; kinds: ReadonlySet<ConnectionKind>; focusId: string | null };

export function isConnectionVisible(kind: ConnectionKind, from: string, to: string, f: VisibilityFilter): boolean {
  const allowed: readonly ConnectionKind[] | null = VIEW_KINDS[f.view];
  return f.kinds.has(kind) && (!allowed || allowed.includes(kind)) && (!f.focusId || from === f.focusId || to === f.focusId);
}
