import { z } from "zod";
import { BLUEPRINTS, blockDef, isBlockType } from "../catalog";
import {
  CONTROL_MODES,
  EDGE_KINDS,
  LIMITS,
  MODEL_TIERS,
  NOT_SHAREABLE,
  PACKAGE_ORIGINS,
  PACKAGE_SCOPES,
  PACKAGE_SOURCES,
  RUNS_IN,
  STANCES,
  TARGET_RUNTIMES,
} from "../constants";
import { type Agent, IdSchema, type Package, type Port, type Project, ProjectSchema, type Target } from "../schema";
import { summarize, validateArchitecture } from "../validate";
import {
  connect,
  createBlock,
  graphById,
  insertInstance,
  insertOpaqueBlueprint,
  instantiateBlueprint,
  isOpaqueBlueprint,
  nodeById,
} from "./graph";
import {
  agentById,
  createAgent,
  createPackage,
  deleteAgent,
  deletePackage,
  packageById,
  packageUsage,
  setTarget,
  updateAgent,
  updatePackage,
} from "./packages";

const point = {
  x: z
    .number()
    .min(-LIMITS.coordinate + 1)
    .max(LIMITS.coordinate - 1),
  y: z
    .number()
    .min(-LIMITS.coordinate + 1)
    .max(LIMITS.coordinate - 1),
};
const changes = {
  label: z.string().trim().min(1).optional(),
  notes: z.string().optional(),
  config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  packageId: IdSchema.nullable().optional().describe("Package id or an upsert_package alias; null clears it."),
  runsIn: z.enum(RUNS_IN).nullable().optional().describe("Where the block runs; null clears it."),
  stance: z.enum(STANCES).nullable().optional().describe("guard, crutch or meter; null falls back to the block type's default."),
  builtFor: z.enum(MODEL_TIERS).nullable().optional().describe("Crutches: the strongest model tier it helps; null clears it."),
};
const optionalText = z.string().nullable().optional().describe("null clears the field.");
const list = z.array(z.string()).nullable().optional().describe("null clears the list.");
const packageFields = {
  name: z.string().trim().min(1).optional(),
  origin: z.enum(PACKAGE_ORIGINS).optional(),
  source: z.enum(PACKAGE_SOURCES).optional(),
  spec: z.string().optional(),
  version: optionalText,
  license: optionalText,
  repo: optionalText,
  marketplace: optionalText,
  scope: z.enum(PACKAGE_SCOPES).optional(),
  resources: z
    .strictObject({
      extensions: z.array(z.string()).optional(),
      skills: z.array(z.string()).optional(),
      prompts: z.array(z.string()).optional(),
      themes: z.array(z.string()).optional(),
    })
    .nullable()
    .optional()
    .describe("Resource filter; null clears it."),
  notes: z.string().optional(),
};
const agentFields = {
  name: z.string().trim().min(1).optional(),
  role: z.string().optional(),
  graphId: IdSchema.optional().describe("The agent's harness: a graph ID, or the alias of a subharness instance added earlier."),
  control: z.enum(CONTROL_MODES).nullable().optional().describe("null clears it."),
  model: optionalText,
  modelTier: z.enum(MODEL_TIERS).nullable().optional().describe("Capability tier of the agent's model; null clears it."),
  tools: list,
  packages: list.describe("Package ids or aliases enabled for this agent; null means all project packages."),
  notes: z.string().optional(),
};
const endpoint = z
  .strictObject({ node: IdSchema, port: IdSchema })
  .describe("Node ID (or an earlier operation's alias), and port ID or exact port name.");
const operation = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add_block"), as: IdSchema, type: IdSchema, ...point, ...changes }),
  z.strictObject({ op: z.literal("update_node"), node: IdSchema, ...changes }),
  z.strictObject({ op: z.literal("move_node"), node: IdSchema, ...point }),
  z.strictObject({
    op: z.literal("connect"),
    from: endpoint,
    to: endpoint,
    kind: z.enum(EDGE_KINDS).optional(),
    label: z.string().optional(),
  }),
  z.strictObject({ op: z.literal("disconnect"), edge: IdSchema }),
  z.strictObject({ op: z.literal("insert_blueprint"), as: IdSchema, blueprint: IdSchema, ...point, label: changes.label }),
  z.strictObject({
    op: z.literal("set_target"),
    runtime: z.enum(TARGET_RUNTIMES).nullable().describe("null removes the target."),
    version: optionalText,
    control: z.enum(CONTROL_MODES).nullable().optional(),
  }),
  z
    .strictObject({ op: z.literal("upsert_package"), id: IdSchema.optional(), as: IdSchema.optional(), ...packageFields })
    .describe("Give id (an existing package or earlier alias) to change it, or as (a new alias) with name to create one."),
  z.strictObject({ op: z.literal("delete_package"), id: IdSchema }),
  z
    .strictObject({ op: z.literal("upsert_agent"), id: IdSchema.optional(), as: IdSchema.optional(), ...agentFields })
    .describe("Give id (an existing agent or earlier alias) to change it, or as (a new alias) with name and graphId to create one."),
  z.strictObject({ op: z.literal("delete_agent"), id: IdSchema }),
]);

export const DesignProposalSchema = z.strictObject({
  version: z.literal(1),
  baseRevision: z
    .number()
    .int()
    .min(1)
    .describe("Session revision from a live read. Any intervening project edit invalidates the proposal."),
  graphId: IdSchema,
  title: z.string().trim().min(1).max(160),
  operations: z.array(operation).min(1).max(100),
});
export type DesignProposal = z.infer<typeof DesignProposalSchema>;
export const proposalJsonSchema = () => z.toJSONSchema(DesignProposalSchema, { target: "draft-2020-12" });

type Change = { text: string; before?: string; after?: string };

/** Replay on a copy, using the same block, connection and blueprint operations as the editor. */
export function previewDesignProposal(base: Project, proposal: DesignProposal) {
  const draft = structuredClone(base);
  const g = graphById(draft, proposal.graphId);
  if (!g) throw new Error(`Graph not found: ${proposal.graphId}`);
  const review: Change[] = [];
  const aliases = new Map<string, string>();
  const remember = (alias: string, id: string) => {
    if (aliases.has(alias) || nodeById(g, alias) || g.shared.some((p) => p.id === alias)) throw new Error(`Alias already used: ${alias}`);
    aliases.set(alias, id);
  };
  const node = (ref: string) => {
    const n = nodeById(g, aliases.get(ref) ?? ref);
    if (!n) throw new Error(`Node not found: ${ref}`);
    return n;
  };
  const port = (ports: Port[], ref: string): Port => {
    const exact = ports.find((p) => p.id === ref);
    if (exact) return exact;
    const names = ports.filter((p) => p.name === ref);
    if (names.length > 1) throw new Error(`Ambiguous port name: ${ref}; use a port ID`);
    const found = names[0];
    if (!found) throw new Error(`Port not found: ${ref}`);
    return found;
  };
  const packageAliases = new Map<string, string>();
  const agentAliases = new Map<string, string>();
  const pkgId = (ref: string) => {
    const id = packageAliases.get(ref) ?? ref;
    if (!packageById(draft, id)) throw new Error(`Package not found: ${ref}`);
    return id;
  };
  const pkgName = (id?: string) => (id ? (packageById(draft, id)?.name ?? id) : "None");
  const agentId = (ref: string) => {
    const id = agentAliases.get(ref) ?? ref;
    if (!agentById(draft, id)) throw new Error(`Agent not found: ${ref}`);
    return id;
  };
  const newAlias = (map: Map<string, string>, alias: string, id: string) => {
    if (map.has(alias)) throw new Error(`Alias already used: ${alias}`);
    map.set(alias, id);
  };
  const show = (v: unknown) => (v === undefined || v === null ? "Not set" : typeof v === "string" ? v || "Empty" : JSON.stringify(v));
  /** Record each changed field of a patch (null = clear) and return the patch as updatePackage/updateAgent expect it. */
  const patchRecord = (
    what: string,
    name: string,
    before: Record<string, unknown>,
    patch: Record<string, unknown>,
    fmt: (key: string, value: unknown) => unknown = (_k, v) => v,
  ) => {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      const after = value === null ? undefined : value;
      next[key] = after;
      if (JSON.stringify(before[key]) !== JSON.stringify(after))
        review.push({ text: `${what} ${name} · ${key}`, before: show(fmt(key, before[key])), after: show(fmt(key, after)) });
    }
    return next;
  };
  const update = (
    n: ReturnType<typeof node>,
    op: {
      config?: typeof n.config;
      label?: string;
      notes?: string;
      packageId?: string | null;
      runsIn?: (typeof RUNS_IN)[number] | null;
      stance?: (typeof STANCES)[number] | null;
      builtFor?: (typeof MODEL_TIERS)[number] | null;
    },
  ) => {
    const field = (label: string, before: string, after: string) => {
      if (before !== after) review.push({ text: `${n.label} · ${label}`, before, after });
    };
    if (op.label !== undefined) {
      field("Display name", n.label, op.label);
      n.label = op.label;
    }
    if (op.notes !== undefined) {
      field("Project note", n.notes, op.notes);
      n.notes = op.notes;
    }
    if (op.packageId !== undefined) {
      const id = op.packageId === null ? undefined : pkgId(op.packageId);
      field("Package", pkgName(n.packageId), pkgName(id));
      if (id) n.packageId = id;
      else delete n.packageId;
    }
    if (op.runsIn !== undefined) {
      field("Runs in", n.runsIn ?? "Not set", op.runsIn ?? "Not set");
      if (op.runsIn) n.runsIn = op.runsIn;
      else delete n.runsIn;
    }
    if (op.stance !== undefined) {
      field("Stance", n.stance ?? "Block default", op.stance ?? "Block default");
      if (op.stance) n.stance = op.stance;
      else delete n.stance;
    }
    if (op.builtFor !== undefined) {
      field("Built for", n.builtFor ?? "Not set", op.builtFor ?? "Not set");
      if (op.builtFor) n.builtFor = op.builtFor;
      else delete n.builtFor;
    }
    for (const [key, value] of Object.entries(op.config ?? {})) {
      const def = blockDef(n.type).fields.find((f) => f.key === key);
      if (!def && !Object.hasOwn(n.config, key)) throw new Error(`Unknown configuration key on ${n.label}: ${key}`);
      field(def?.label ?? key, JSON.stringify(n.config[key]) ?? "Not set", JSON.stringify(value));
      Object.defineProperty(n.config, key, { value, enumerable: true, configurable: true, writable: true });
    }
  };

  for (const [i, op] of proposal.operations.entries()) {
    try {
      switch (op.op) {
        case "add_block": {
          if (!isBlockType(op.type) || NOT_SHAREABLE.has(op.type)) throw new Error(`Cannot add block type: ${op.type}`);
          const n = createBlock(op.type, op.x, op.y);
          remember(op.as, n.id);
          g.nodes.push(n);
          review.push({ text: `Add ${blockDef(n.type).name} at (${n.x}, ${n.y})` });
          update(n, op);
          break;
        }
        case "update_node":
          update(node(op.node), op);
          break;
        case "move_node": {
          const n = node(op.node);
          const [x, y] = [Math.round(op.x), Math.round(op.y)];
          if (x !== n.x || y !== n.y) review.push({ text: `Move ${n.label}`, before: `(${n.x}, ${n.y})`, after: `(${x}, ${y})` });
          Object.assign(n, { x, y });
          break;
        }
        case "connect": {
          const a = node(op.from.node);
          const b = node(op.to.node);
          const from = port(a.outputs, op.from.port);
          const to = port(b.inputs, op.to.port);
          const result = connect(g, { node: a.id, port: from.id }, { node: b.id, port: to.id }, op.kind, op.label);
          if (!result.ok) throw new Error(result.message);
          review.push({
            text: `Connect ${a.label} · ${from.name} → ${b.label} · ${to.name} (${result.edge.kind})`,
            ...(op.label ? { after: op.label } : {}),
          });
          break;
        }
        case "disconnect": {
          const edge = g.edges.find((e) => e.id === op.edge);
          if (!edge) throw new Error(`Connection not found: ${op.edge}`);
          const a = node(edge.from.node);
          const b = node(edge.to.node);
          review.push({
            text: `Disconnect ${a.label} · ${port(a.outputs, edge.from.port).name} → ${b.label} · ${port(b.inputs, edge.to.port).name}`,
          });
          g.edges = g.edges.filter((e) => e !== edge);
          break;
        }
        case "insert_blueprint": {
          if (!Object.hasOwn(BLUEPRINTS, op.blueprint)) throw new Error(`Unknown blueprint: ${op.blueprint}`);
          if (isOpaqueBlueprint(op.blueprint)) {
            const bare = insertOpaqueBlueprint(g, op.blueprint, op);
            remember(op.as, bare.id);
            if (op.label) bare.label = op.label;
            review.push({
              text: `Insert ${bare.label} at (${bare.x}, ${bare.y})`,
              after: "Adds one closed-source block; there is nothing to drill into.",
            });
            break;
          }
          const def = instantiateBlueprint(draft, op.blueprint);
          const n = insertInstance(draft, g, def, op);
          if (!n) throw new Error(`Cannot insert blueprint: ${op.blueprint}`);
          remember(op.as, n.id);
          if (op.label) n.label = op.label;
          n.notes = `Editable ${def.name} reference blueprint; open to inspect or adapt.`;
          review.push({
            text: `Insert ${n.label} at (${n.x}, ${n.y})`,
            after: `Adds a new definition “${def.name}” with ${def.nodes.length} nodes.`,
          });
          break;
        }
        case "set_target": {
          const before: Target | undefined = draft.target;
          const next: Target = { ...(before ?? { runtime: "pi" }) } as Target;
          if (op.runtime === null) {
            setTarget(draft, undefined);
          } else {
            next.runtime = op.runtime;
            for (const key of ["version", "control"] as const) {
              const v = op[key];
              if (v === null) delete next[key];
              else if (v !== undefined) (next as Record<string, unknown>)[key] = v;
            }
            setTarget(draft, next);
          }
          const describe = (t?: Target) => (t ? [t.runtime, t.version, t.control].filter(Boolean).join(" · ") : "None");
          if (describe(before) !== describe(draft.target))
            review.push({ text: "Set implementation target", before: describe(before), after: describe(draft.target) });
          break;
        }
        case "upsert_package": {
          if (!!op.id === !!op.as) throw new Error("Give id to change a package, or as to create one");
          const { op: _op, id, as, ...patch } = op;
          if (id) {
            const pkg = packageById(draft, pkgId(id)) as Package;
            const before = structuredClone(pkg) as Record<string, unknown>;
            updatePackage(draft, pkg.id, patchRecord("Package", pkg.name, before, patch) as Partial<Package>);
          } else {
            if (!patch.name) throw new Error("name is required to create a package");
            const init: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== null) init[k] = v;
            const pkg = createPackage(draft, init as Partial<Package>);
            newAlias(packageAliases, as as string, pkg.id);
            review.push({ text: `Add package ${pkg.name}`, after: `${pkg.origin} · ${pkg.source}${pkg.spec ? ` · ${pkg.spec}` : ""}` });
          }
          break;
        }
        case "delete_package": {
          const id = pkgId(op.id);
          const pkg = packageById(draft, id) as Package;
          const { count } = packageUsage(draft, id);
          deletePackage(draft, id);
          review.push({
            text: `Delete package ${pkg.name}`,
            ...(count ? { after: `Removes ${count} reference(s) from blocks, components and agents.` } : {}),
          });
          break;
        }
        case "upsert_agent": {
          if (!!op.id === !!op.as) throw new Error("Give id to change an agent, or as to create one");
          const { op: _op, id, as, ...patch } = op;
          const resolved: Record<string, unknown> = { ...patch };
          if (patch.graphId !== undefined) {
            const viaAlias = aliases.has(patch.graphId) ? node(patch.graphId).subgraphId : undefined;
            const graphId = graphById(draft, patch.graphId) ? patch.graphId : viaAlias;
            if (!graphId) throw new Error(`Graph not found: ${patch.graphId}`);
            resolved.graphId = graphId;
          }
          if (Array.isArray(patch.packages)) resolved.packages = patch.packages.map(pkgId);
          const graphName = (gid: unknown) => (typeof gid === "string" ? (graphById(draft, gid)?.name ?? gid) : "Not set");
          if (id) {
            const agent = agentById(draft, agentId(id)) as Agent;
            const before = structuredClone(agent) as Record<string, unknown>;
            const fmt = (key: string, v: unknown) => (key === "graphId" ? graphName(v) : v);
            updateAgent(draft, agent.id, patchRecord("Agent", agent.name, before, resolved, fmt) as Partial<Agent>);
          } else {
            if (!patch.name) throw new Error("name is required to create an agent");
            const init: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(resolved)) if (v !== undefined && v !== null) init[k] = v;
            const agent = createAgent(draft, init as Partial<Agent>);
            newAlias(agentAliases, as as string, agent.id);
            review.push({ text: `Add agent ${agent.name}`, after: `${agent.role || "No role"} · harness: ${graphName(agent.graphId)}` });
          }
          break;
        }
        case "delete_agent": {
          const agent = agentById(draft, agentId(op.id)) as Agent;
          deleteAgent(draft, agent.id);
          review.push({ text: `Delete agent ${agent.name}` });
          break;
        }
      }
    } catch (error) {
      throw new Error(`Operation ${i + 1} (${op.op}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  // Incomplete designs are allowed in the editor; report architecture issues rather than silently fixing or rejecting them.
  const project = ProjectSchema.parse(draft);
  const issues = validateArchitecture(project);
  const before = new Set(validateArchitecture(base).map((i) => JSON.stringify(i)));
  return {
    project,
    graphName: g.name,
    review,
    validation: summarize(issues),
    newIssues: issues.filter((i) => !before.has(JSON.stringify(i))),
  };
}
