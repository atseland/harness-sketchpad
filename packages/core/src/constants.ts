export const ROOT_ID = "root";
export const FORMAT = "harness-sketchpad";
export const CURRENT_VERSION = 6;

/** Structural block types that cannot become shared components or needs. */
export const NOT_SHAREABLE: ReadonlySet<string> = new Set(["subharness", "sub_input", "sub_output"]);

export const PORT_TYPES = [
  "any",
  "event",
  "control",
  "text",
  "json",
  "number",
  "boolean",
  "message",
  "context",
  "tool_call",
  "tool_result",
  "error",
  "artifact",
  "reference",
  "stream",
] as const;
export type PortType = (typeof PORT_TYPES)[number];

export const EDGE_KINDS = ["flow", "data", "control", "feedback"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

/**
 * What a block is responsible for, at a glance. The editor colours blocks by role:
 * orchestrator (deterministic control flow, gates, policy), agent (stochastic model work),
 * state (context, memory, records), execution (tools, sandboxes, integrations) and
 * entry (system boundaries: triggers, inputs, outputs, people).
 */
export const NODE_ROLES = ["orchestrator", "agent", "state", "execution", "entry"] as const;
export type NodeRole = (typeof NODE_ROLES)[number];

/** Semantic relations never transfer payloads and never satisfy a typed port. */
export const RELATION_KINDS = [
  "uses",
  "constrains",
  "observes",
  "owns",
  "implements",
  "depends_on",
  "emits",
  "subscribes",
  "delegates",
  "replaces",
] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export type ConnectionKind = EdgeKind | RelationKind;
export const CONNECTION_KINDS: readonly ConnectionKind[] = [...EDGE_KINDS, ...RELATION_KINDS];

export const ELEMENT_KINDS = ["Process", "Resource", "Constraint", "Interface", "Event", "Scope"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

export const LAYER_COLORS = ["#91b7dc", "#c5a7ef", "#79b7c0", "#e5af72", "#e18e93", "#8cbf99", "#a9b2c4"] as const;

/** Architecture views: which connection kinds each view shows. `null` shows everything. */
export const VIEW_KINDS = {
  All: null,
  System: ["uses", "owns", "implements", "depends_on", "delegates", "replaces"],
  Execution: ["flow", "control", "feedback", "delegates"],
  Context: ["data", "uses", "depends_on"],
  Security: ["constrains", "control", "owns"],
  Lifecycle: ["flow", "control", "emits", "subscribes"],
  Evaluation: ["feedback", "observes", "data"],
} as const satisfies Record<string, readonly ConnectionKind[] | null>;
export type ViewMode = keyof typeof VIEW_KINDS;
export const VIEW_MODES = Object.keys(VIEW_KINDS) as ViewMode[];

export const VALIDATION_MODES = ["Sketch", "Implementation"] as const;
export type ValidationMode = (typeof VALIDATION_MODES)[number];

/** Implementation targets a design can be built for. Each runtime has an adapter in targets/. */
export const TARGET_RUNTIMES = ["pi", "claude-code", "codex"] as const;
export type TargetRuntime = (typeof TARGET_RUNTIMES)[number];

/** How a target's agents are driven: by a person, or by code around them. */
export const CONTROL_MODES = ["interactive", "sdk", "rpc", "json", "headless"] as const;
export type ControlMode = (typeof CONTROL_MODES)[number];

export const PACKAGE_ORIGINS = ["third-party", "own"] as const;
export const PACKAGE_SOURCES = ["npm", "git", "local", "builtin", "marketplace"] as const;
export const PACKAGE_SCOPES = ["global", "project", "user", "local", "managed"] as const;

/**
 * What a block does for the model. guard: protects something outside the task (data, money, secrets, other
 * systems) and stays however strong the model is. crutch: decides on the model's behalf (fixed timeouts,
 * threshold compaction, forced planning) and may be dropped as models get stronger. meter: shows the model
 * its own state (context used, cost, time) so it can decide itself; a meter can replace a crutch.
 */
export const STANCES = ["guard", "crutch", "meter"] as const;
export type Stance = (typeof STANCES)[number];

/** Coarse, ordered model capability tiers. A crutch's builtFor is the strongest tier it is meant to help. */
export const MODEL_TIERS = ["small", "mid", "frontier"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

/** Where a block runs: inside the agent process, in deterministic code around it, or outside both. */
export const RUNS_IN = ["agent", "controller", "infrastructure"] as const;
export type RunsIn = (typeof RUNS_IN)[number];

export const LIMITS = {
  portsPerSide: 24,
  graphs: 200,
  elements: 25_000,
  coordinate: 1e7,
  importBytes: 10 * 1024 * 1024,
} as const;

/** Node geometry shared by the canvas, minimap and auto-layout. */
export const NODE_WIDTH = 212;
/** Width of a shared-component placement on the canvas. */
export const SHARED_WIDTH = 190;
export const DEFAULT_VIEW = { x: 90, y: 90, zoom: 1 } as const;
