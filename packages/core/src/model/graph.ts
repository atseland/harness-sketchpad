import {
  BLUEPRINTS,
  blockDef,
  isOpaqueBlock,
  NO_REQUIRED_DEFAULT_INPUT,
  OPTIONAL_FIRST_INPUT,
  PORT_PRESETS,
  type Template,
} from "../catalog";
import { CURRENT_VERSION, DEFAULT_VIEW, type EdgeKind, FORMAT, ROOT_ID } from "../constants";
import { uid } from "../ids";
import { recordBaseline } from "../provenance";
import type { Edge, Endpoint, Graph, HarnessNode, Interface, Layer, Port, Project, Relation, SharedRef } from "../schema";
import { makePort, portsCompatible } from "./ports";

// Graph operations mutate the objects they receive. They are written to run
// inside an Immer draft (the app) or on plain objects (tests, CLI).

export const clone = <T>(x: T): T => structuredClone(x);

export const newGraph = (name: string, id: string = uid()): Graph => ({
  id,
  name,
  nodes: [],
  edges: [],
  relations: [],
  layers: [],
  view: { ...DEFAULT_VIEW },
  needs: [],
  shared: [],
});

export const newProject = (name = "Untitled harness"): Project => ({
  format: FORMAT,
  version: CURRENT_VERSION,
  projectId: uid(),
  root: newGraph(name, ROOT_ID),
  subgraphs: [],
  components: [],
  schemas: {},
  profiles: [],
});

export const allGraphs = (p: Project): Graph[] => [p.root, ...p.subgraphs];
export const graphById = (p: Project, id: string): Graph | undefined => (id === ROOT_ID ? p.root : p.subgraphs.find((g) => g.id === id));
export const nodeById = (g: Graph, id: string): HarnessNode | undefined => g.nodes.find((n) => n.id === id);
export const isBoundary = (n: Pick<HarnessNode, "type">): boolean => n.type === "sub_input" || n.type === "sub_output";

export const outputPort = (g: Graph, e: Pick<Edge, "from">): Port | undefined =>
  nodeById(g, e.from.node)?.outputs.find((p) => p.id === e.from.port);
export const inputPort = (g: Graph, e: Pick<Edge, "to">): Port | undefined =>
  nodeById(g, e.to.node)?.inputs.find((p) => p.id === e.to.port);

/** A node with catalog defaults: one generic input (except entry blocks) and the catalog outputs. */
export function makeNode(type: string, x: number, y: number, label?: string, config: Record<string, string> = {}): HarnessNode {
  const def = blockDef(type);
  return {
    id: uid(),
    type,
    x,
    y,
    label: label || def.name,
    notes: "",
    config: { ...Object.fromEntries(def.fields.map((f) => [f.key, f.default])), ...config },
    inputs: type === "trigger" || type === "command" || type === "sub_input" ? [] : [makePort("input")],
    outputs: def.outputs.map((name) => makePort(name)),
  };
}

/** Typed interface suggestions for new blocks from the library. */
export function applyPortPreset(n: HarnessNode): HarnessNode {
  const preset = PORT_PRESETS[n.type];
  if (preset) {
    n.inputs = preset.inputs.map((p, i) => makePort(p.name, p.type, i === 0 && !OPTIONAL_FIRST_INPUT.has(n.type)));
    n.outputs = preset.outputs.map((p) => makePort(p.name, p.type));
  } else if (!NO_REQUIRED_DEFAULT_INPUT.has(n.type) && n.inputs[0]) {
    n.inputs[0].required = true;
  }
  return n;
}

/** A block as placed from the library. */
export const createBlock = (type: string, x: number, y: number): HarnessNode =>
  applyPortPreset(makeNode(type, Math.round(x), Math.round(y)));

/** Replace a port list; connections whose port id disappears are removed. Ports keep identity across reorder/rename. */
export function replacePorts(g: Graph, n: HarnessNode, side: "inputs" | "outputs", next: readonly Port[]): void {
  const keep = new Set(next.map((p) => p.id));
  const end = side === "inputs" ? "to" : "from";
  g.edges = g.edges.filter((e) => e[end].node !== n.id || keep.has(e[end].port));
  n[side] = clone([...next]);
}

/** True when `to` is `from` or nested (transitively) inside it. */
export function reachable(p: Project, from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return !!graphById(p, from)?.nodes.some((n) => n.type === "subharness" && !!n.subgraphId && reachable(p, n.subgraphId, to, seen));
}

export const instancesOf = (p: Project, graphId: string): HarnessNode[] =>
  allGraphs(p).flatMap((g) => g.nodes.filter((n) => n.type === "subharness" && n.subgraphId === graphId));

/** Apply a shared interface to the definition's boundary nodes and to every instance. */
export function syncInterface(p: Project, g: Graph, next: Interface): void {
  g.interface = clone(next);
  for (const n of g.nodes) {
    if (n.type === "sub_input")
      replacePorts(
        g,
        n,
        "outputs",
        next.inputs.map((x) => ({ ...x, required: false })),
      );
    if (n.type === "sub_output")
      replacePorts(
        g,
        n,
        "inputs",
        next.outputs.map((x) => ({ ...x })),
      );
  }
  for (const owner of allGraphs(p))
    for (const n of owner.nodes)
      if (n.type === "subharness" && n.subgraphId === g.id) {
        replacePorts(owner, n, "inputs", next.inputs);
        replacePorts(owner, n, "outputs", next.outputs);
      }
}

/** New reusable subharness definition with interface boundary nodes. */
export function createDefinition(p: Project, name: string): Graph {
  const g = newGraph(name);
  g.interface = { inputs: [makePort("input")], outputs: [makePort("output")] };
  const a = makeNode("sub_input", 0, 0, "Graph inputs");
  const b = makeNode("sub_output", 560, 0, "Graph outputs");
  a.outputs = clone(g.interface.inputs);
  a.inputs = [];
  b.inputs = g.interface.outputs.map((x) => ({ ...x }));
  b.outputs = [];
  g.nodes.push(a, b);
  p.subgraphs.push(g);
  return g;
}

/** Insert an instance of `def` into graph `target`. Returns the node, or null for a recursive reference. */
export function insertInstance(p: Project, target: Graph, def: Graph, pos: { x: number; y: number }): HarnessNode | null {
  if (reachable(p, def.id, target.id) || !def.interface) return null;
  const n = makeNode("subharness", Math.round(pos.x), Math.round(pos.y), def.name);
  n.subgraphId = def.id;
  n.inputs = clone(def.interface.inputs);
  n.outputs = clone(def.interface.outputs);
  target.nodes.push(n);
  return n;
}

/** A blueprint that is just one closed-source block: it is placed bare, never wrapped in a subharness (nothing to drill into). */
export function isOpaqueBlueprint(key: string): boolean {
  const b = BLUEPRINTS[key];
  return !!b && b.nodes.length === 1 && isOpaqueBlock(b.nodes[0]?.type ?? "");
}

/** Place the single opaque node of a blueprint directly on `target`. No definition, no subgraph. */
export function insertOpaqueBlueprint(target: Graph, key: string, pos: { x: number; y: number }): HarnessNode {
  const b = BLUEPRINTS[key];
  const spec = b?.nodes[0];
  if (!b || !spec || !isOpaqueBlueprint(key)) throw new Error(`Not an opaque blueprint: ${key}`);
  const n = makeNode(spec.type, Math.round(pos.x), Math.round(pos.y), spec.label, spec.config);
  n.inputs = spec.inputs.map((x) => makePort(x.name, x.type));
  n.outputs = spec.outputs.map((x) => makePort(x.name, x.type));
  n.notes = spec.notes;
  n.reference = { source: spec.source, summary: `Mapped responsibility in ${b.name}; editable design abstraction.`, upstreamKey: spec.key };
  target.nodes.push(n);
  return n;
}

export function deleteDefinition(p: Project, id: string): boolean {
  if (instancesOf(p, id).length) return false;
  p.subgraphs = p.subgraphs.filter((g) => g.id !== id);
  // An agent whose harness graph is deleted falls back to the root graph rather than dangling.
  for (const a of p.agents ?? []) if (a.graphId === id) a.graphId = ROOT_ID;
  return true;
}

export type ConnectResult = { ok: true; edge: Edge } | { ok: false; reason: "missing" | "incompatible" | "duplicate"; message: string };

export function connect(g: Graph, from: Endpoint, to: Endpoint, kind: EdgeKind = "flow", label = ""): ConnectResult {
  const a = nodeById(g, from.node)?.outputs.find((x) => x.id === from.port);
  const b = nodeById(g, to.node)?.inputs.find((x) => x.id === to.port);
  if (!a || !b) return { ok: false, reason: "missing", message: "Port not found" };
  if (!portsCompatible(a, b))
    return {
      ok: false,
      reason: "incompatible",
      message: `Incompatible ports: ${a.type} → ${b.type} — edit interface or add a transform`,
    };
  if (g.edges.some((e) => e.from.node === from.node && e.from.port === from.port && e.to.node === to.node && e.to.port === to.port))
    return { ok: false, reason: "duplicate", message: "Already connected" };
  const edge: Edge = { id: uid(), from: { ...from }, to: { ...to }, kind, label };
  g.edges.push(edge);
  return { ok: true, edge };
}

/**
 * Remove nodes and shared placements plus their connections, relations and layer memberships.
 * Boundary nodes are never removed. Removing a placement never deletes the shared component itself.
 */
export function removeNodes(g: Graph, ids: ReadonlySet<string>): void {
  const doomed = new Set(
    [...ids].filter((id) => {
      const n = nodeById(g, id);
      return (n && !isBoundary(n)) || g.shared.some((r) => r.id === id);
    }),
  );
  g.nodes = g.nodes.filter((n) => !doomed.has(n.id));
  g.shared = g.shared.filter((r) => !doomed.has(r.id));
  g.edges = g.edges.filter((e) => !doomed.has(e.from.node) && !doomed.has(e.to.node));
  g.relations = g.relations.filter((r) => !doomed.has(r.from) && !doomed.has(r.to));
  for (const l of g.layers) l.members = l.members.filter((id) => !doomed.has(id));
  g.layers = g.layers.filter((l) => l.members.length);
}

export function duplicateNode(g: Graph, id: string): HarnessNode | null {
  const orig = nodeById(g, id);
  if (!orig || isBoundary(orig)) return null;
  const n = clone(orig);
  n.id = uid();
  n.x += 35;
  n.y += 35;
  g.nodes.push(n);
  return n;
}

export type Clipboard = { nodes: HarnessNode[]; edges: Edge[]; relations: Relation[]; shared?: SharedRef[] };

export function copyNodes(g: Graph, ids: ReadonlySet<string>): Clipboard | null {
  const nodes = g.nodes.filter((n) => ids.has(n.id) && !isBoundary(n));
  const shared = g.shared.filter((r) => ids.has(r.id));
  if (!nodes.length && !shared.length) return null;
  const valid = new Set([...nodes, ...shared].map((n) => n.id));
  return clone({
    nodes,
    edges: g.edges.filter((e) => valid.has(e.from.node) && valid.has(e.to.node)),
    relations: g.relations.filter((r) => valid.has(r.from) && valid.has(r.to)),
    shared,
  });
}

/** Paste with fresh ids, offset by 44px. Returns new node ids, or null if a definition is missing or recursive. */
export function pasteNodes(p: Project, g: Graph, clipboard: Clipboard): string[] | null {
  if (
    clipboard.nodes.some(
      (n) => n.type === "subharness" && (!n.subgraphId || !graphById(p, n.subgraphId) || reachable(p, n.subgraphId, g.id)),
    )
  )
    return null;
  const clip = clone(clipboard);
  // Placements of a need only make sense in the graph that declares it; bindings likewise.
  const shared = (clip.shared ?? []).filter((r) =>
    r.kind === "component" ? p.components.some((c) => c.id === r.ref) : g.needs.some((x) => x.id === r.ref),
  );
  const ids = new Map([...clip.nodes, ...shared].map((n) => [n.id, uid()]));
  const map = (id: string) => ids.get(id) ?? id;
  for (const n of clip.nodes) {
    n.id = map(n.id);
    n.x += 44;
    n.y += 44;
    if (n.bindings) {
      for (const [needId, b] of Object.entries(n.bindings))
        if (b.kind === "need" && !g.needs.some((x) => x.id === b.ref)) delete n.bindings[needId];
      if (!Object.keys(n.bindings).length) delete n.bindings;
    }
    g.nodes.push(n);
  }
  for (const r of shared) g.shared.push({ ...r, id: map(r.id), x: r.x + 44, y: r.y + 44 });
  for (const e of clip.edges)
    g.edges.push({ ...e, id: uid(), from: { ...e.from, node: map(e.from.node) }, to: { ...e.to, node: map(e.to.node) } });
  for (const r of clip.relations)
    if (ids.has(r.from) && ids.has(r.to)) g.relations.push({ ...r, id: uid(), from: map(r.from), to: map(r.to) });
  return [...clip.nodes.map((n) => n.id), ...shared.map((r) => map(r.id))];
}

export function snapToGrid(g: Graph, size = 22): void {
  for (const n of [...g.nodes, ...g.shared]) {
    n.x = Math.round(n.x / size) * size;
    n.y = Math.round(n.y / size) * size;
  }
}

export function upsertLayer(g: Graph, layer: Layer): void {
  const i = g.layers.findIndex((l) => l.id === layer.id);
  if (i >= 0) g.layers[i] = layer;
  else g.layers.push(layer);
}

export function upsertRelation(g: Graph, relation: Relation): void {
  const i = g.relations.findIndex((r) => r.id === relation.id);
  if (i >= 0) g.relations[i] = relation;
  else g.relations.push(relation);
}

/**
 * Build a root graph from a template. Topology is preserved; each distinct incoming
 * connection gets its own named, typed input instead of inventing runtime schemas.
 */
/**
 * The input a template connection lands on: an unused input of the same concrete type, then any
 * input of that type, then an unused wildcard input, then any compatible input. If none fits, a new
 * input named after the source port is added.
 */
function templateInput(n: HarnessNode, source: Port, used: ReadonlySet<string>): Port {
  const fits = n.inputs.filter((p) => portsCompatible(source, p));
  const exact = fits.filter((p) => p.type === source.type && p.type !== "any");
  const pick =
    exact.find((p) => !used.has(p.id)) ??
    exact[0] ??
    fits.find((p) => p.type === "any" && !used.has(p.id)) ??
    fits.find((p) => !used.has(p.id)) ??
    fits[0];
  if (pick) return pick;
  const port = makePort(source.name, source.type, true);
  n.inputs.push(port);
  return port;
}

/** Replace a graph with a template. Nodes get their typed library ports; inputs nothing feeds become optional. */
export function applyTemplate(g: Graph, t: Template): void {
  g.name = t.name;
  g.layers = [];
  g.relations = [];
  g.nodes = t.nodes.map((spec) => applyPortPreset(makeNode(spec.type, spec.x, spec.y, spec.label, spec.config)));
  const used = new Set<string>();
  g.edges = t.edges.map(({ from, port, to, kind, label }) => {
    const a = g.nodes[from];
    const b = g.nodes[to];
    const source = a?.outputs[port];
    if (!a || !b || !source) throw new Error(`Invalid template edge in ${t.name}`);
    const target = templateInput(b, source, used);
    used.add(target.id);
    return { id: uid(), from: { node: a.id, port: source.id }, to: { node: b.id, port: target.id }, kind, label };
  });
  for (const n of g.nodes) for (const p of n.inputs) if (!used.has(p.id)) p.required = false;
}

/** Instantiate a repository blueprint as an ordinary editable subharness definition with a baseline. */
export function instantiateBlueprint(p: Project, key: string): Graph {
  const b = BLUEPRINTS[key];
  if (!b) throw new Error(`Unknown blueprint: ${key}`);
  const g = createDefinition(p, b.name);
  g.reference = {
    kind: "repository-blueprint",
    key,
    repo: b.repo,
    revision: b.revision,
    summary: b.summary,
    sources: [...b.sources],
    reviewed: b.reviewed,
    semantics: b.semantics,
  };
  syncInterface(p, g, {
    inputs: b.interface.inputs.map((x) => makePort(x.name, x.type, x.required)),
    outputs: b.interface.outputs.map((x) => makePort(x.name, x.type, x.required)),
  });
  const [input, output] = g.nodes as [HarnessNode, HarnessNode];
  Object.assign(input, { x: -330, y: 280 });
  Object.assign(output, { x: 1650, y: 280 });
  const map = new Map<string, HarnessNode>([
    ["in", input],
    ["out", output],
  ]);
  for (const spec of b.nodes) {
    const n = makeNode(spec.type, spec.col * 320, spec.row * 285, spec.label, spec.config);
    n.notes = spec.notes;
    n.reference = {
      source: spec.source,
      summary: `Mapped responsibility in ${b.name}; editable design abstraction.`,
      upstreamKey: spec.key,
    };
    n.inputs = spec.inputs.map((x) => makePort(x.name, x.type));
    n.outputs = spec.outputs.map((x) => makePort(x.name, x.type));
    g.nodes.push(n);
    map.set(spec.key, n);
  }
  for (const e of b.edges) {
    const a = map.get(e.from);
    const z = map.get(e.to);
    const op = a?.outputs.find((x) => x.name === e.fromPort);
    const ip = z?.inputs.find((x) => x.name === e.toPort);
    if (!a || !z || !op || !ip || !portsCompatible(op, ip))
      throw new Error(`Invalid reference link ${e.from}.${e.fromPort} → ${e.to}.${e.toPort}`);
    g.edges.push({ id: uid(), from: { node: a.id, port: op.id }, to: { node: z.id, port: ip.id }, kind: e.kind, label: e.label });
  }
  g.layers = b.layers.map((l) => ({
    id: uid(),
    name: l.name,
    color: l.color,
    members: l.members.map((k) => {
      const n = map.get(k);
      if (!n) throw new Error(`Unknown layer member ${k}`);
      return n.id;
    }),
  }));
  g.relations = [];
  for (const r of b.relations) {
    const a = map.get(r.from);
    const z = map.get(r.to);
    if (a && z) g.relations.push({ id: uid(), from: a.id, to: z.id, kind: r.kind, label: r.label });
  }
  recordBaseline(g);
  return g;
}
