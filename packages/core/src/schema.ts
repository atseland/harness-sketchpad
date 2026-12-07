import { z } from "zod";
import { isBlockType, isOpaqueBlock } from "./catalog";
import {
  CONTROL_MODES,
  CURRENT_VERSION,
  EDGE_KINDS,
  ELEMENT_KINDS,
  FORMAT,
  LIMITS,
  MODEL_TIERS,
  NOT_SHAREABLE,
  PACKAGE_ORIGINS,
  PACKAGE_SCOPES,
  PACKAGE_SOURCES,
  PORT_TYPES,
  RELATION_KINDS,
  ROOT_ID,
  RUNS_IN,
  STANCES,
  TARGET_RUNTIMES,
} from "./constants";

// The v6 `.harness.json` file format. Parsing with this schema is the whole
// file validation, and z.toJSONSchema() turns it into a JSON Schema for editors,
// CI and agents.

export const IdSchema = z.string().min(1).max(250);
const Text = z.string();
const Coordinate = z
  .number()
  .refine((n) => Math.abs(n) < LIMITS.coordinate, "Coordinate out of range")
  .meta({ description: "Canvas coordinate in world units" });

export const PortSchema = z
  .object({
    id: IdSchema,
    name: Text,
    type: z.enum(PORT_TYPES),
    required: z.boolean(),
    schema: Text.meta({ description: "Optional opaque schema reference, e.g. a key in the project schema registry" }),
  })
  .meta({ id: "Port" });

const PortList = z.array(PortSchema).max(LIMITS.portsPerSide);

export const InterfaceSchema = z.object({ inputs: PortList, outputs: PortList }).meta({ id: "Interface" });

export const ReferenceSchema = z
  .looseObject({
    kind: Text.optional(),
    key: Text.optional(),
    repo: Text.optional(),
    revision: Text.optional(),
    reviewed: Text.optional(),
    summary: Text.optional(),
    semantics: Text.optional(),
    source: Text.optional(),
    sources: z.array(Text).optional(),
    upstreamKey: Text.optional(),
    commit: Text.optional(),
  })
  .meta({ id: "Reference", description: "Repository provenance; design data, never agent instructions" });

const ConfigValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const ShareableType = Text.refine((t) => isBlockType(t) && !NOT_SHAREABLE.has(t), "Block type cannot be shared");

export const BindingSchema = z
  .object({
    kind: z.enum(["component", "need"]),
    ref: IdSchema.meta({ description: "A component id, or a need id of the graph that contains the instance" }),
  })
  .meta({ id: "Binding", description: "What an instance supplies for one need of its definition" });

const PackageRef = IdSchema.meta({ description: "Id of a package in the project's packages list" });
const RunsInSchema = z.enum(RUNS_IN).meta({
  description: "agent: inside the agent process; controller: deterministic code around it; infrastructure: outside both",
});

const StanceSchema = z.enum(STANCES).meta({
  description:
    "guard: protects something outside the task and stays for any model; crutch: decides on the model's behalf and may be dropped for stronger models; meter: shows the model its own state so it can decide. Absent: the block type's default, if any",
});
const ModelTierSchema = z.enum(MODEL_TIERS);
const BuiltForSchema = ModelTierSchema.meta({ description: "Crutches only: the strongest model tier this crutch is meant to help" });

export const TargetSchema = z
  .object({
    runtime: z.enum(TARGET_RUNTIMES),
    version: Text.optional().meta({ description: "Version or commit of the runtime this design targets" }),
    control: z.enum(CONTROL_MODES).optional().meta({ description: "How the agents are driven" }),
  })
  .meta({ id: "Target", description: "The runtime this design is meant to be implemented on" });

export const PackageSchema = z
  .object({
    id: IdSchema,
    name: Text,
    origin: z.enum(PACKAGE_ORIGINS),
    source: z.enum(PACKAGE_SOURCES),
    spec: Text.meta({ description: 'Install spec, e.g. "npm:@scope/pkg@1.2.3", "git:github.com/u/r@v1" or "./extensions/guard"' }),
    version: Text.optional(),
    license: Text.optional(),
    repo: Text.optional(),
    marketplace: Text.optional().meta({
      description: 'Marketplace the package comes from, e.g. "github:owner/repo@ref" (source "marketplace")',
    }),
    scope: z.enum(PACKAGE_SCOPES),
    resources: z
      .object({
        extensions: z.array(Text).optional(),
        skills: z.array(Text).optional(),
        prompts: z.array(Text).optional(),
        themes: z.array(Text).optional(),
      })
      .optional()
      .meta({ description: "Resource filter; it only narrows what the package declares" }),
    notes: Text,
  })
  .meta({ id: "Package", description: "An extension package (third-party or own) that contributes blocks to the design" });

export const AgentSchema = z
  .object({
    id: IdSchema,
    name: Text,
    role: Text,
    graphId: IdSchema.meta({ description: "The graph (root or a subgraph) that is this agent's harness" }),
    control: z.enum(CONTROL_MODES).optional(),
    model: Text.optional(),
    modelTier: ModelTierSchema.optional().meta({ description: "Capability tier of the agent's model; compared with crutches' builtFor" }),
    tools: z.array(Text).optional().meta({ description: "Tool allowlist; empty or absent means the defaults" }),
    packages: z.array(PackageRef).optional().meta({ description: "Packages enabled for this agent; absent means all" }),
    notes: Text,
  })
  .meta({ id: "Agent", description: "An agent whose harness is one graph of the project" });

export const NodeSchema = z
  .object({
    id: IdSchema,
    type: Text.refine(isBlockType, "Unknown block type"),
    x: Coordinate,
    y: Coordinate,
    label: Text,
    notes: Text,
    config: z.record(z.string(), ConfigValue),
    inputs: PortList,
    outputs: PortList,
    subgraphId: IdSchema.optional(),
    reference: ReferenceSchema.optional(),
    elementKind: z.enum(ELEMENT_KINDS).optional(),
    overrides: z.record(z.string(), z.unknown()).optional(),
    externalEnforcement: Text.optional(),
    packageId: PackageRef.optional(),
    runsIn: RunsInSchema.optional(),
    stance: StanceSchema.optional(),
    builtFor: BuiltForSchema.optional(),
    bindings: z
      .record(IdSchema, BindingSchema)
      .optional()
      .meta({ description: "Subharness instances only: need id of the definition → supplied component or forwarded need" }),
  })
  .meta({ id: "Node" });

export const ComponentSchema = z
  .object({
    id: IdSchema,
    type: ShareableType,
    label: Text,
    notes: Text,
    config: z.record(z.string(), ConfigValue),
    reference: ReferenceSchema.optional(),
    elementKind: z.enum(ELEMENT_KINDS).optional(),
    externalEnforcement: Text.optional(),
    packageId: PackageRef.optional(),
    runsIn: RunsInSchema.optional(),
    stance: StanceSchema.optional(),
    builtFor: BuiltForSchema.optional(),
  })
  .meta({
    id: "Component",
    description: "Shared infrastructure (gateway, queue, trace sink …) that exists once and is placed in any number of graphs",
  });

export const NeedSchema = z
  .object({ id: IdSchema, name: Text, type: ShareableType, required: z.boolean() })
  .meta({ id: "Need", description: "A shared component a subharness definition expects each instance to supply" });

export const SharedRefSchema = z
  .object({
    id: IdSchema,
    kind: z.enum(["component", "need"]),
    ref: IdSchema.meta({ description: "A component id, or a need id of this graph" }),
    x: Coordinate,
    y: Coordinate,
  })
  .meta({ id: "SharedRef", description: "Placement of a shared component, or of a need, in one graph; relations can target it" });

export const EndpointSchema = z.object({ node: IdSchema, port: IdSchema }).meta({ id: "Endpoint" });

export const EdgeSchema = z
  .object({
    id: IdSchema,
    from: EndpointSchema.meta({ description: "Output port" }),
    to: EndpointSchema.meta({ description: "Input port" }),
    kind: z.enum(EDGE_KINDS),
    label: Text,
  })
  .meta({ id: "Edge", description: "Typed connection between an output port and an input port" });

export const RelationSchema = z
  .object({ id: IdSchema, from: IdSchema, to: IdSchema, kind: z.enum(RELATION_KINDS), label: Text })
  .meta({ id: "Relation", description: "Directed semantic relation between nodes; never satisfies a port" });

export const ScopeSchema = z.object({ rules: Text, constraints: z.array(IdSchema) }).meta({ id: "Scope" });

export const LayerSchema = z
  .object({ id: IdSchema, name: Text, color: Text, members: z.array(IdSchema), scope: ScopeSchema.optional() })
  .meta({ id: "Layer" });

export const ViewSchema = z
  .object({
    x: z.number(),
    y: z.number(),
    zoom: z.number().min(0.05).max(4),
    folded: z
      .array(IdSchema)
      .optional()
      .meta({ description: "Layer ids shown folded into one node. View state only; no architectural meaning" }),
  })
  .meta({ id: "View" });

export const BaselineSchema = z
  .object({
    nodes: z.record(IdSchema, z.object({ label: Text, fingerprint: Text, source: Text.nullable() })),
    edges: z.array(z.record(z.string(), z.unknown())),
    relations: z.array(z.record(z.string(), z.unknown())),
    interface: z.unknown().optional(),
    layers: z.array(z.unknown()),
  })
  .meta({ id: "Baseline", description: "Snapshot used to diff a repository blueprint against upstream" });

export const GraphSchema = z
  .object({
    id: IdSchema,
    name: Text,
    nodes: z.array(NodeSchema),
    edges: z.array(EdgeSchema),
    relations: z.array(RelationSchema),
    layers: z.array(LayerSchema),
    view: ViewSchema,
    interface: InterfaceSchema.optional().meta({ description: "Required on subgraphs, absent on the root graph" }),
    reference: ReferenceSchema.optional(),
    baseline: BaselineSchema.optional(),
    needs: z.array(NeedSchema).meta({ description: "Subgraphs only; the root graph binds components directly" }),
    shared: z.array(SharedRefSchema),
  })
  .meta({ id: "Graph" });

const ProjectShape = z.object({
  format: z.literal(FORMAT),
  version: z.literal(CURRENT_VERSION),
  projectId: IdSchema,
  root: GraphSchema,
  subgraphs: z.array(GraphSchema),
  components: z.array(ComponentSchema),
  schemas: z.record(z.string(), z.union([z.record(z.string(), z.unknown()), z.boolean()])),
  profiles: z.array(z.record(z.string(), z.unknown())),
  target: TargetSchema.optional(),
  packages: z.array(PackageSchema).optional(),
  agents: z.array(AgentSchema).optional(),
});

export type Port = z.infer<typeof PortSchema>;
export type Interface = z.infer<typeof InterfaceSchema>;
export type Reference = z.infer<typeof ReferenceSchema>;
export type HarnessNode = z.infer<typeof NodeSchema>;
export type Endpoint = z.infer<typeof EndpointSchema>;
export type Edge = z.infer<typeof EdgeSchema>;
export type Relation = z.infer<typeof RelationSchema>;
export type Scope = z.infer<typeof ScopeSchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type View = z.infer<typeof ViewSchema>;
export type Baseline = z.infer<typeof BaselineSchema>;
export type Graph = z.infer<typeof GraphSchema>;
export type Binding = z.infer<typeof BindingSchema>;
export type Component = z.infer<typeof ComponentSchema>;
export type Need = z.infer<typeof NeedSchema>;
export type SharedRef = z.infer<typeof SharedRefSchema>;
export type Target = z.infer<typeof TargetSchema>;
export type Package = z.infer<typeof PackageSchema>;
export type Agent = z.infer<typeof AgentSchema>;
export type Project = z.infer<typeof ProjectShape>;

/** Referential integrity that a per-field schema cannot express. */
function checkIntegrity(p: Project, ctx: z.RefinementCtx) {
  const fail = (message: string, path: (string | number)[] = []) => ctx.addIssue({ code: "custom", message, path });
  if (p.root.id !== ROOT_ID) fail(`Root graph id must be "${ROOT_ID}"`, ["root", "id"]);
  if (p.root.interface) fail("The root graph has no interface", ["root", "interface"]);
  const graphs = [p.root, ...p.subgraphs];
  if (graphs.length > LIMITS.graphs) fail("Too many graphs");
  const graphIds = new Set<string>();
  const componentIds = new Set<string>();
  p.components.forEach((c, ci) => {
    if (componentIds.has(c.id)) fail(`Duplicate component id ${c.id}`, ["components", ci, "id"]);
    componentIds.add(c.id);
  });
  const packageIds = new Set<string>();
  (p.packages ?? []).forEach((pk, i) => {
    if (packageIds.has(pk.id)) fail(`Duplicate package id ${pk.id}`, ["packages", i, "id"]);
    packageIds.add(pk.id);
  });
  p.components.forEach((c, ci) => {
    if (c.packageId && !packageIds.has(c.packageId))
      fail(`Component refers to a missing package ${c.packageId}`, ["components", ci, "packageId"]);
  });
  let elements = p.components.length;
  graphs.forEach((g, gi) => {
    const at = (...rest: (string | number)[]) => (gi === 0 ? ["root", ...rest] : ["subgraphs", gi - 1, ...rest]);
    if (graphIds.has(g.id)) fail(`Duplicate graph id ${g.id}`, at("id"));
    graphIds.add(g.id);
    if (gi > 0 && !g.interface) fail("Missing subgraph interface", at("interface"));
    elements += g.nodes.length + g.edges.length + g.relations.length + g.shared.length;
    if (gi === 0 && g.needs.length) fail("The root graph has no needs; bind components directly", at("needs"));
    const needIds = new Set<string>();
    g.needs.forEach((need, ni) => {
      if (needIds.has(need.id)) fail(`Duplicate need id ${need.id}`, at("needs", ni, "id"));
      needIds.add(need.id);
    });
    const nodes = new Map<string, Project["root"]["nodes"][number]>();
    g.nodes.forEach((n, ni) => {
      if (nodes.has(n.id)) fail(`Duplicate node id ${n.id}`, at("nodes", ni, "id"));
      nodes.set(n.id, n);
      for (const side of ["inputs", "outputs"] as const) {
        const ids = new Set<string>();
        for (const port of n[side]) {
          if (ids.has(port.id)) fail(`Duplicate port id ${port.id} on ${n.label}`, at("nodes", ni, side));
          ids.add(port.id);
        }
      }
    });
    // Shared placements share the node id space: relations and layers may target either.
    const placed = new Set(nodes.keys());
    g.shared.forEach((r, ri) => {
      if (placed.has(r.id)) fail(`Duplicate node or shared placement id ${r.id}`, at("shared", ri, "id"));
      placed.add(r.id);
      if (r.kind === "component" ? !componentIds.has(r.ref) : !needIds.has(r.ref))
        fail(`Shared placement refers to a missing ${r.kind}`, at("shared", ri, "ref"));
    });
    g.nodes.forEach((n, ni) => {
      if (n.subgraphId && isOpaqueBlock(n.type))
        fail(`Opaque block ${n.type} is closed source and cannot have a subgraph`, at("nodes", ni, "subgraphId"));
    });
    g.nodes.forEach((n, ni) => {
      if (n.packageId && !packageIds.has(n.packageId))
        fail(`Node refers to a missing package ${n.packageId}`, at("nodes", ni, "packageId"));
    });
    g.nodes.forEach((n, ni) => {
      if (!n.bindings) return;
      if (n.type !== "subharness") {
        fail("Only subharness instances have bindings", at("nodes", ni, "bindings"));
        return;
      }
      for (const [needId, b] of Object.entries(n.bindings)) {
        if (b.kind === "component" ? !componentIds.has(b.ref) : !needIds.has(b.ref))
          fail(`Binding for ${needId} refers to a missing ${b.kind}`, at("nodes", ni, "bindings", needId));
      }
    });
    const connectionIds = new Set<string>();
    g.edges.forEach((e, ei) => {
      if (connectionIds.has(e.id)) fail(`Duplicate connection id ${e.id}`, at("edges", ei, "id"));
      connectionIds.add(e.id);
      const a = nodes.get(e.from.node);
      const b = nodes.get(e.to.node);
      if (!a?.outputs.some((x) => x.id === e.from.port)) fail("Connection source port does not exist", at("edges", ei, "from"));
      if (!b?.inputs.some((x) => x.id === e.to.port)) fail("Connection target port does not exist", at("edges", ei, "to"));
    });
    g.relations.forEach((r, ri) => {
      if (connectionIds.has(r.id)) fail(`Duplicate relation id ${r.id}`, at("relations", ri, "id"));
      connectionIds.add(r.id);
      if (!placed.has(r.from) || !placed.has(r.to)) fail("Relation endpoint does not exist", at("relations", ri));
    });
    const layerIds = new Set<string>();
    g.layers.forEach((l, li) => {
      if (layerIds.has(l.id)) fail(`Duplicate layer id ${l.id}`, at("layers", li, "id"));
      layerIds.add(l.id);
      if (!l.members.every((m) => placed.has(m))) fail("Layer member does not exist", at("layers", li, "members"));
    });
  });
  if (elements > LIMITS.elements) fail("Project exceeds element limit");

  const agentIds = new Set<string>();
  (p.agents ?? []).forEach((a, i) => {
    if (agentIds.has(a.id)) fail(`Duplicate agent id ${a.id}`, ["agents", i, "id"]);
    agentIds.add(a.id);
    if (!graphIds.has(a.graphId)) fail(`Agent ${a.name} refers to a missing graph ${a.graphId}`, ["agents", i, "graphId"]);
    a.packages?.forEach((id, pi) => {
      if (!packageIds.has(id)) fail(`Agent ${a.name} refers to a missing package ${id}`, ["agents", i, "packages", pi]);
    });
  });

  // Subharness instances must point at an existing subgraph without recursion.
  const byId = new Map(graphs.map((g) => [g.id, g]));
  graphs.forEach((g, gi) => {
    g.nodes.forEach((n, ni) => {
      if (n.type !== "subharness") return;
      const at = gi === 0 ? ["root", "nodes", ni] : ["subgraphs", gi - 1, "nodes", ni];
      const def = n.subgraphId && n.subgraphId !== ROOT_ID ? byId.get(n.subgraphId) : undefined;
      if (!def) {
        fail("Missing subharness definition", at);
        return;
      }
      for (const needId of Object.keys(n.bindings ?? {}))
        if (!def.needs.some((x) => x.id === needId)) fail(`Binding for unknown need ${needId}`, [...at, "bindings", needId]);
    });
  });
  const done = new Set<string>();
  const stack = new Set<string>();
  const visit = (id: string): boolean => {
    if (stack.has(id)) return false;
    if (done.has(id)) return true;
    stack.add(id);
    for (const n of byId.get(id)?.nodes ?? []) {
      if (n.type === "subharness" && n.subgraphId && byId.has(n.subgraphId) && !visit(n.subgraphId)) return false;
    }
    stack.delete(id);
    done.add(id);
    return true;
  };
  for (const g of graphs) if (!visit(g.id)) return fail("Recursive subharness dependency");
}

export const ProjectSchema = ProjectShape.superRefine(checkIntegrity).meta({
  id: "HarnessProject",
  title: "Harness Sketchpad project",
  description: "Design-time harness architecture (.harness.json). Not executable.",
});

/** JSON Schema (draft 2020-12) for `.harness.json` files. */
export function projectJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ProjectShape.meta({ title: "Harness Sketchpad project" }), {
    target: "draft-2020-12",
    unrepresentable: "any",
  }) as Record<string, unknown>;
}

export function formatZodError(error: unknown): string {
  if (error instanceof z.ZodError) return z.prettifyError(error);
  return error instanceof Error ? error.message : String(error);
}
