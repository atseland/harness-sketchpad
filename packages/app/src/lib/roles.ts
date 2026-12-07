import { blockDef, type EdgeKind, isBlockType, type NodeRole } from "@harness/core";

/** Runtime names as shown in dialogs and the inspector. */
export const RUNTIME_LABEL: Record<string, string> = { pi: "Pi", "claude-code": "Claude Code", codex: "Codex" };

/** Role names as shown in eyebrows, legends and tooltips. */
export const ROLE_LABEL: Record<NodeRole, string> = {
  orchestrator: "Orchestrator",
  agent: "Agent",
  state: "State",
  execution: "Execution",
  entry: "Boundary",
};

export const ROLE_HINT: Record<NodeRole, string> = {
  orchestrator: "Deterministic control: routing, gates, policy, lifecycle",
  agent: "Stochastic intelligence: agents, planners, model inference",
  state: "Context, memory, artifacts and records",
  execution: "Tools, sandboxes, environments and integrations",
  entry: "System boundary: triggers, inputs, outputs, people",
};

/** Role colour as a CSS variable, so it follows the light and dark themes. */
export const roleColor = (role: NodeRole) => `var(--role-${role})`;
export const roleTint = (role: NodeRole) => `var(--role-${role}-tint)`;

/** Role of a block type; unknown types (dangling references) count as boundaries. */
export const roleOf = (type: string | undefined): NodeRole => (type && isBlockType(type) ? blockDef(type).role : "entry");

/**
 * Edge style by meaning: forward transitions are solid in the source role's colour, loop-backs
 * dashed terracotta, and passive data reads fine dashes in the source role's colour.
 */
export function edgeStyle(kind: EdgeKind, source: NodeRole, selected: boolean): { color: string; width: number; dash?: string } {
  const color = selected ? "var(--accent)" : kind === "feedback" ? roleColor("agent") : roleColor(source);
  const width = selected ? 3 : kind === "data" ? 1.5 : 2;
  const dash = kind === "feedback" ? "6 5" : kind === "data" ? "2 4" : kind === "control" ? "10 3" : undefined;
  return { color, width, dash };
}
