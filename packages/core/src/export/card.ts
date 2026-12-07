import { allGraphs } from "../model/graph";
import type { Graph, HarnessNode, Project } from "../schema";

/**
 * The eight functional components of an agent harness, after Gertler, Novelli and Floridi,
 * "Towards Portable Specification of the Agent Harness" (arXiv 2610.40917). Sandboxing and
 * permissions are separate because they fail independently; so are operational knowledge and context.
 */
export const HARNESS_COMPONENTS = [
  {
    key: "orchestration",
    name: "Orchestration and planning",
    band: "cognitive",
    types: [
      "router",
      "human_input",
      "agent",
      "planner",
      "worker",
      "handoff",
      "goal",
      "workflow",
      "orchestrator",
      "parallel",
      "merge",
      "branch",
      "loop",
      "subharness",
      "steering",
      "external_agent",
      "task_list",
      "t3_discover",
      "t3_delegate",
      "t3_harness_target",
      "t3_task_followup",
      "t3_threads",
      "t3_workflow",
      "t3_user_input",
    ],
  },
  {
    key: "context",
    name: "Context and memory",
    band: "cognitive",
    types: [
      "context",
      "retrieval",
      "compaction",
      "context_filter",
      "context_isolation",
      "memory_write",
      "context_budget",
      "offload",
      "disclosure",
      "context_reset",
      "memory",
      "state",
      "cache",
      "artifact",
      "ledger",
      "t3_context_transfer",
    ],
  },
  {
    key: "tools",
    name: "Tool and action interfaces",
    band: "cognitive",
    types: ["tool", "tool_registry", "tool_dispatch", "hook", "mcp", "api", "db", "mcp_gateway", "agent_gateway", "registry", "browser"],
  },
  {
    key: "knowledge",
    name: "Operational knowledge",
    band: "cognitive",
    types: ["prompt", "skill", "instructions", "profile", "harness_library"],
  },
  {
    key: "sandbox",
    name: "Sandboxing",
    band: "control",
    types: ["sandbox", "workspace", "provision", "egress_proxy", "snapshot"],
  },
  {
    key: "permissions",
    name: "Permission model",
    band: "control",
    types: ["policy", "approval", "guardrail", "secret", "identity", "credential_broker", "rate_limit"],
  },
  {
    key: "verification",
    name: "Verification, evaluation and observability",
    band: "assurance",
    types: [
      "gate",
      "critic",
      "invariant",
      "trace",
      "eval",
      "metrics",
      "audit",
      "test_harness",
      "evidence",
      "attribution",
      "scenario",
      "grader",
      "experiment",
      "dataset",
      "review_queue",
      "harness_editor",
      "probe",
      "change_record",
    ],
  },
  {
    key: "runtime",
    name: "Execution runtime and lifecycle",
    band: "assurance",
    types: [
      "run_manager",
      "checkpoint",
      "wait",
      "scheduler",
      "cancel",
      "dead_letter",
      "retry",
      "error_handler",
      "stall",
      "idempotency",
      "lock",
      "queue",
      "budget",
      "vcs",
      "t3_schedule",
      "t3_environments",
      "t3_worktrees",
      "t3_background_wait",
    ],
  },
] as const;

export type HarnessComponentKey = (typeof HARNESS_COMPONENTS)[number]["key"];

const COMPONENT_OF = new Map<string, HarnessComponentKey>(HARNESS_COMPONENTS.flatMap((c) => c.types.map((t) => [t, c.key] as const)));

/** Which of the eight harness components a block type describes, if any. */
export const harnessComponentOf = (type: string): HarnessComponentKey | undefined => COMPONENT_OF.get(type);

/** Blocks that act with a model of their own. */
const ROLES = new Set(["agent", "planner", "worker", "critic", "harness_editor"]);
const MODELS = new Set(["model", "model_gateway"]);

export type CardRef = { graphId: string | null; graphName: string; id: string; label: string; type: string };

export type HarnessCard = {
  components: {
    key: HarnessComponentKey;
    name: string;
    band: string;
    /** Nodes and shared components that describe this component. */
    describedBy: CardRef[];
  }[];
  /** Components nothing in the project describes. */
  undescribed: HarnessComponentKey[];
  /** Model pairing per role: models connected to it by an edge or relation, and a model named in its config. */
  models: { role: CardRef; models: CardRef[]; configured: string | null }[];
  /** What a harness editor is declared to change, and the nodes it relates to. */
  mutable: { editor: CardRef; declared: string; targets: CardRef[] }[];
};

/**
 * A harness card for disclosure: coverage of the eight components, model pairing per role and the
 * declared mutable parts. Generated from the design so it does not go stale; design-time only.
 */
export function harnessCard(p: Project): HarnessCard {
  const ref = (g: Graph, n: HarnessNode): CardRef => ({ graphId: g.id, graphName: g.name, id: n.id, label: n.label, type: n.type });
  const described = new Map<HarnessComponentKey, CardRef[]>(HARNESS_COMPONENTS.map((c) => [c.key, []]));
  for (const g of allGraphs(p))
    for (const n of g.nodes) {
      const key = harnessComponentOf(n.type);
      if (key) described.get(key)?.push(ref(g, n));
    }
  for (const c of p.components) {
    const key = harnessComponentOf(c.type);
    if (key) described.get(key)?.push({ graphId: null, graphName: "Shared components", id: c.id, label: c.label, type: c.type });
  }

  const models: HarnessCard["models"] = [];
  const mutable: HarnessCard["mutable"] = [];
  for (const g of allGraphs(p)) {
    const linked = (id: string) =>
      new Set([
        ...g.edges.flatMap((e) => (e.from.node === id ? [e.to.node] : e.to.node === id ? [e.from.node] : [])),
        ...g.relations.flatMap((r) => (r.from === id ? [r.to] : r.to === id ? [r.from] : [])),
      ]);
    const endpoint = (id: string): CardRef | null => {
      const n = g.nodes.find((x) => x.id === id);
      if (n) return ref(g, n);
      const r = g.shared.find((x) => x.id === id);
      const c = r?.kind === "component" ? p.components.find((x) => x.id === r.ref) : undefined;
      return r && c ? { graphId: g.id, graphName: g.name, id: r.id, label: c.label, type: c.type } : null;
    };
    for (const n of g.nodes) {
      if (ROLES.has(n.type)) {
        const connected = [...linked(n.id)].map(endpoint).filter((x): x is CardRef => !!x && MODELS.has(x.type));
        const configured = String(n.config.model ?? "").trim() || null;
        models.push({ role: ref(g, n), models: connected, configured });
      }
      if (n.type === "harness_editor")
        mutable.push({
          editor: ref(g, n),
          declared: String(n.config.targets ?? ""),
          targets: g.relations
            .filter((r) => r.from === n.id)
            .map((r) => endpoint(r.to))
            .filter((x): x is CardRef => !!x),
        });
    }
  }

  const components = HARNESS_COMPONENTS.map((c) => ({ key: c.key, name: c.name, band: c.band, describedBy: described.get(c.key) ?? [] }));
  return { components, undescribed: components.filter((c) => !c.describedBy.length).map((c) => c.key), models, mutable };
}
