import { isOpaqueBlock } from "../catalog";
import { NODE_WIDTH } from "../constants";
import { uid } from "../ids";
import { estimateNodeHeight } from "../layout";
import type { Binding, Edge, Graph, HarnessNode, Layer, Port, Project, Relation, SharedRef } from "../schema";
import { componentById, needById } from "./components";
import { allGraphs, createDefinition, graphById, insertInstance, isBoundary, nodeById, syncInterface } from "./graph";

// Abstraction in both directions:
//   extractSubharness  — selected nodes become a new subharness definition with one instance in their place
//   inlineInstance     — the reverse: an instance is replaced by a copy of its definition's contents
//   forkDefinition     — give one instance its own copy of a shared definition
// All of them run inside Immer drafts in the app, so objects that move between graphs are copied
// as plain JSON first (structuredClone cannot copy draft proxies).

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** One port of the derived interface and the crossing connections it replaces. */
export type ExtractedPort = {
  key: string;
  name: string;
  type: Port["type"];
  schema: string;
  required: boolean;
  /** Crossing connections this port stands for. */
  edgeIds: string[];
  /** Labels for the preview: where the connections come from (inputs) or go to (outputs). */
  outside: string[];
};

/** A shared component (or forwarded need) the new definition will need instead of using it directly. */
export type ExtractedNeed = {
  key: string;
  name: string;
  type: string;
  binding: Binding;
  /** Placements inside the selection that become placements of the need. */
  inside: string[];
  /** Placements outside the selection that selected nodes relate to; those relations move inside. */
  pulled: string[];
};

export type ExtractionPlan = {
  graphId: string;
  /** Nodes and shared placements that move into the definition. */
  ids: string[];
  inputs: ExtractedPort[];
  outputs: ExtractedPort[];
  needs: ExtractedNeed[];
  /** Relations to outside nodes that will point at the instance instead. */
  retargetedRelations: string[];
  /** Layers that move whole, and layers that keep the instance in place of their moved members. */
  movedLayers: string[];
  shrunkLayers: string[];
  /** The graph is a repository blueprint: moved nodes will show as removed in its diff. */
  touchesBaseline: boolean;
};

const unique = (names: string[]) => {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const k = seen.get(n) ?? 0;
    seen.set(n, k + 1);
    return k ? `${n} ${k + 1}` : n;
  });
};

/** True when any of the nodes is a closed-source block (a runtime such as Claude Code). Those are never wrapped or extracted. */
export const containsOpaque = (g: Graph, ids: Iterable<string>): boolean => {
  const wanted = new Set(ids);
  return g.nodes.some((n) => wanted.has(n.id) && isOpaqueBlock(n.type));
};

/**
 * What turning `selected` into a subharness would do. Pure: nothing changes.
 * Returns null when nothing movable is selected (boundary nodes never move) or when the selection contains a closed-source block.
 */
export function planExtraction(p: Project, g: Graph, selected: Iterable<string>): ExtractionPlan | null {
  const wanted = new Set(selected);
  if (containsOpaque(g, wanted)) return null;
  const nodes = g.nodes.filter((n) => wanted.has(n.id) && !isBoundary(n));
  const placements = g.shared.filter((r) => wanted.has(r.id));
  if (!nodes.length) return null;
  const inside = new Set([...nodes, ...placements].map((x) => x.id));
  const label = (id: string) => nodeById(g, id)?.label ?? id;

  // Inputs: one per outside source port; it may feed several inside ports.
  const inputs = new Map<string, ExtractedPort>();
  for (const e of g.edges) {
    if (inside.has(e.from.node) || !inside.has(e.to.node)) continue;
    const source = nodeById(g, e.from.node)?.outputs.find((x) => x.id === e.from.port);
    const target = nodeById(g, e.to.node)?.inputs.find((x) => x.id === e.to.port);
    if (!source || !target) continue;
    const key = `${e.from.node}|${e.from.port}`;
    const port = inputs.get(key) ?? {
      key,
      name: target.name,
      type: source.type,
      schema: source.schema,
      required: false,
      edgeIds: [],
      outside: [`${label(e.from.node)}.${source.name}`],
    };
    port.required ||= target.required;
    if (port.edgeIds.length && port.name !== target.name) port.name = source.name;
    port.edgeIds.push(e.id);
    inputs.set(key, port);
  }
  // Outputs: one per inside source port; it may feed several outside ports.
  const outputs = new Map<string, ExtractedPort>();
  for (const e of g.edges) {
    if (!inside.has(e.from.node) || inside.has(e.to.node)) continue;
    const source = nodeById(g, e.from.node)?.outputs.find((x) => x.id === e.from.port);
    const target = nodeById(g, e.to.node)?.inputs.find((x) => x.id === e.to.port);
    if (!source || !target) continue;
    const key = `${e.from.node}|${e.from.port}`;
    const port = outputs.get(key) ?? {
      key,
      name: source.name,
      type: source.type,
      schema: source.schema,
      required: false,
      edgeIds: [],
      outside: [],
    };
    port.edgeIds.push(e.id);
    port.outside.push(`${label(e.to.node)}.${target.name}`);
    outputs.set(key, port);
  }
  const named = (ports: ExtractedPort[]) => {
    const names = unique(ports.map((x) => x.name));
    return ports.map((x, i) => ({ ...x, name: names[i] ?? x.name }));
  };

  // Shared placements: inside ones and outside ones that selected nodes relate to become needs.
  const needs = new Map<string, ExtractedNeed>();
  const needFor = (r: SharedRef): ExtractedNeed | null => {
    const key = `${r.kind}:${r.ref}`;
    const existing = needs.get(key);
    if (existing) return existing;
    const component = r.kind === "component" ? componentById(p, r.ref) : undefined;
    const need = r.kind === "need" ? needById(g, r.ref) : undefined;
    const type = component?.type ?? need?.type;
    if (!type) return null;
    const created: ExtractedNeed = {
      key,
      name: component?.label ?? need?.name ?? type,
      type,
      binding: { kind: r.kind, ref: r.ref },
      inside: [],
      pulled: [],
    };
    needs.set(key, created);
    return created;
  };
  for (const r of placements) needFor(r)?.inside.push(r.id);
  const retargeted: string[] = [];
  for (const rel of g.relations) {
    const a = inside.has(rel.from);
    const b = inside.has(rel.to);
    if (a === b) continue;
    const outsideId = a ? rel.to : rel.from;
    const placement = g.shared.find((r) => r.id === outsideId);
    const need = placement ? needFor(placement) : null;
    if (need && placement) {
      if (!need.pulled.includes(placement.id)) need.pulled.push(placement.id);
    } else retargeted.push(rel.id);
  }

  return {
    graphId: g.id,
    ids: [...inside],
    inputs: named([...inputs.values()]),
    outputs: named([...outputs.values()]),
    needs: [...needs.values()],
    retargetedRelations: retargeted,
    movedLayers: g.layers.filter((l) => l.members.length && l.members.every((m) => inside.has(m))).map((l) => l.id),
    shrunkLayers: g.layers.filter((l) => l.members.some((m) => inside.has(m)) && !l.members.every((m) => inside.has(m))).map((l) => l.id),
    touchesBaseline: !!g.baseline,
  };
}

export type ExtractionResult = { definition: Graph; instance: HarnessNode; removedPlacements: string[] };

/**
 * Apply a plan from `planExtraction` to the same graph. `names` overrides port names by key.
 * Positions are kept, so the definition looks like the selection did; the instance sits where it was.
 */
export function extractSubharness(
  p: Project,
  g: Graph,
  plan: ExtractionPlan,
  name: string,
  names: Readonly<Record<string, string>> = {},
): ExtractionResult {
  if (plan.graphId !== g.id) throw new Error("Plan belongs to another graph");
  const inside = new Set(plan.ids);
  const moving = g.nodes.filter((n) => inside.has(n.id));
  const movingShared = g.shared.filter((r) => inside.has(r.id));

  // Bounding box of what moves, for the instance and boundary nodes.
  const boxes = [
    ...moving.map((n) => ({ x: n.x, y: n.y, w: NODE_WIDTH, h: estimateNodeHeight(n) })),
    ...movingShared.map((r) => ({ x: r.x, y: r.y, w: 190, h: 50 })),
  ];
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));

  const port = (x: ExtractedPort, required: boolean): Port => ({
    id: uid(),
    name: names[x.key]?.trim() || x.name,
    type: x.type,
    required,
    schema: x.schema,
  });
  const inputPorts = plan.inputs.map((x) => port(x, x.required));
  const outputPorts = plan.outputs.map((x) => port(x, false));

  const def = createDefinition(p, name.trim() || "Subharness");
  syncInterface(p, def, { inputs: inputPorts, outputs: outputPorts });
  const [entry, exit] = def.nodes as [HarnessNode, HarnessNode];
  Object.assign(entry, { x: Math.round(x0 - 330), y: Math.round((y0 + y1) / 2 - 60) });
  Object.assign(exit, { x: Math.round(x1 + 120), y: Math.round((y0 + y1) / 2 - 60) });

  // Move nodes and internal connections.
  def.nodes.push(...moving.map(plain));
  def.edges.push(...g.edges.filter((e) => inside.has(e.from.node) && inside.has(e.to.node)).map(plain));
  def.relations.push(...g.relations.filter((r) => inside.has(r.from) && inside.has(r.to)).map(plain));

  // Shared components become needs of the definition, bound by the instance.
  const bindings: Record<string, Binding> = {};
  const needPlacement = new Map<string, string>();
  for (const need of plan.needs) {
    const id = uid();
    def.needs.push({ id, name: need.name, type: need.type, required: true });
    bindings[id] = { ...need.binding };
    for (const rid of need.inside) {
      const r = g.shared.find((x) => x.id === rid);
      if (!r) continue;
      def.shared.push({ id: r.id, kind: "need", ref: id, x: r.x, y: r.y });
      needPlacement.set(need.key, r.id);
    }
    for (const rid of need.pulled) {
      if (needPlacement.has(need.key)) continue;
      const r = g.shared.find((x) => x.id === rid);
      if (!r) continue;
      const placed: SharedRef = { id: uid(), kind: "need", ref: id, x: r.x, y: r.y };
      def.shared.push(placed);
      needPlacement.set(need.key, placed.id);
    }
  }

  // Swap the selection for an instance.
  const instance = insertInstance(p, g, def, { x: (x0 + x1) / 2 - NODE_WIDTH / 2, y: (y0 + y1) / 2 - 80 });
  if (!instance) throw new Error("Could not insert the new subharness");
  if (Object.keys(bindings).length) instance.bindings = bindings;
  const inPort = new Map(plan.inputs.map((x, i) => [x.key, inputPorts[i] as Port]));
  const outPort = new Map(plan.outputs.map((x, i) => [x.key, outputPorts[i] as Port]));

  const kept: Edge[] = [];
  for (const e of g.edges) {
    const a = inside.has(e.from.node);
    const b = inside.has(e.to.node);
    if (a && b) continue;
    if (!a && b) {
      const port = inPort.get(`${e.from.node}|${e.from.port}`);
      if (!port) continue;
      if (
        !kept.some((k) => k.from.node === e.from.node && k.from.port === e.from.port && k.to.node === instance.id && k.to.port === port.id)
      )
        kept.push({ ...plain(e), to: { node: instance.id, port: port.id } });
      def.edges.push({ ...plain(e), id: uid(), from: { node: entry.id, port: port.id } });
    } else if (a && !b) {
      const port = outPort.get(`${e.from.node}|${e.from.port}`);
      if (!port) continue;
      kept.push({ ...plain(e), from: { node: instance.id, port: port.id } });
      if (!def.edges.some((d) => d.from.node === e.from.node && d.from.port === e.from.port && d.to.node === exit.id))
        def.edges.push({ ...plain(e), id: uid(), to: { node: exit.id, port: port.id } });
    } else kept.push(e);
  }
  g.edges = kept;

  // Relations: inside ones moved; to outside placements → inside, to the need; to outside nodes → the instance.
  const pulledTo = new Map<string, string>();
  for (const need of plan.needs) for (const rid of need.pulled) pulledTo.set(rid, needPlacement.get(need.key) ?? "");
  const relations: Relation[] = [];
  const pushUnique = (list: Relation[], r: Relation) => {
    if (!list.some((x) => x.from === r.from && x.to === r.to && x.kind === r.kind && x.label === r.label)) list.push(r);
  };
  for (const r of g.relations) {
    const a = inside.has(r.from);
    const b = inside.has(r.to);
    if (a && b) continue;
    if (!a && !b) {
      relations.push(r);
      continue;
    }
    const outsideId = a ? r.to : r.from;
    const target = pulledTo.get(outsideId);
    if (target) pushUnique(def.relations, { ...plain(r), from: a ? r.from : target, to: a ? target : r.to });
    else pushUnique(relations, { ...plain(r), from: a ? instance.id : r.from, to: a ? r.to : instance.id });
  }
  g.relations = relations;

  // Layers.
  const layers: Layer[] = [];
  for (const l of g.layers) {
    if (l.members.length && l.members.every((m) => inside.has(m))) {
      const moved = plain(l);
      if (moved.scope) moved.scope.constraints = moved.scope.constraints.filter((c) => inside.has(c));
      def.layers.push(moved);
      continue;
    }
    const swap = (ids: string[]) => [...new Set(ids.map((m) => (inside.has(m) ? instance.id : m)))];
    l.members = swap(l.members);
    if (l.scope) l.scope.constraints = swap(l.scope.constraints);
    layers.push(l);
  }
  g.layers = layers;

  g.nodes = g.nodes.filter((n) => !inside.has(n.id));
  g.shared = g.shared.filter((r) => !inside.has(r.id));
  // Outside placements whose only purpose was the moved nodes are now covered by the binding.
  const removedPlacements = [...pulledTo.keys()].filter(
    (id) => !g.relations.some((r) => r.from === id || r.to === id) && !g.layers.some((l) => l.members.includes(id)),
  );
  g.shared = g.shared.filter((r) => !removedPlacements.includes(r.id));
  return { definition: def, instance, removedPlacements };
}

export type InlineResult = { ids: string[]; droppedRelations: number; droppedPlacements: number; definitionDeleted: boolean };

/**
 * Replace an instance with a copy of its definition's contents, rewiring through the interface.
 * The definition is deleted when this was its last instance and `deleteUnused` is set.
 */
export function inlineInstance(p: Project, g: Graph, instanceId: string, deleteUnused = true): InlineResult | null {
  const instance = nodeById(g, instanceId);
  const def = instance?.type === "subharness" && instance.subgraphId ? graphById(p, instance.subgraphId) : undefined;
  if (!instance || !def) return null;
  const entry = def.nodes.find((n) => n.type === "sub_input");
  const exit = def.nodes.find((n) => n.type === "sub_output");
  const inner = def.nodes.filter((n) => !isBoundary(n));

  // Place the contents around where the instance was.
  const boxes = [...inner, ...def.shared];
  const cx = boxes.length ? (Math.min(...boxes.map((b) => b.x)) + Math.max(...boxes.map((b) => b.x + NODE_WIDTH))) / 2 : 0;
  const cy = boxes.length ? (Math.min(...boxes.map((b) => b.y)) + Math.max(...boxes.map((b) => b.y + 140))) / 2 : 0;
  const dx = Math.round(instance.x + NODE_WIDTH / 2 - cx);
  const dy = Math.round(instance.y + 80 - cy);

  const ids = new Map<string, string>();
  for (const n of inner) {
    const copy = plain(n);
    copy.id = uid();
    copy.x += dx;
    copy.y += dy;
    ids.set(n.id, copy.id);
    // Nested instances that forwarded one of this definition's needs now bind what this instance bound.
    if (copy.bindings) {
      for (const [needId, b] of Object.entries(copy.bindings)) {
        if (b.kind !== "need") continue;
        const outer = instance.bindings?.[b.ref];
        if (outer) copy.bindings[needId] = { ...outer };
        else delete copy.bindings[needId];
      }
      if (!Object.keys(copy.bindings).length) delete copy.bindings;
    }
    g.nodes.push(copy);
  }

  // Placements: components stay components; needs resolve through this instance's bindings.
  let droppedPlacements = 0;
  for (const r of def.shared) {
    const binding: Binding | undefined = r.kind === "component" ? { kind: "component", ref: r.ref } : instance.bindings?.[r.ref];
    if (!binding) {
      droppedPlacements++;
      continue;
    }
    const id = uid();
    ids.set(r.id, id);
    g.shared.push({ id, kind: binding.kind, ref: binding.ref, x: r.x + dx, y: r.y + dy });
  }

  // Connections: internal ones copied; through the boundary they are joined with the outer ones.
  const outerIn = g.edges.filter((e) => e.to.node === instance.id);
  const outerOut = g.edges.filter((e) => e.from.node === instance.id);
  const edges = g.edges.filter((e) => e.to.node !== instance.id && e.from.node !== instance.id);
  for (const e of def.edges) {
    const from = ids.get(e.from.node);
    const to = ids.get(e.to.node);
    if (from && to) edges.push({ ...plain(e), id: uid(), from: { node: from, port: e.from.port }, to: { node: to, port: e.to.port } });
    else if (to && e.from.node === entry?.id)
      for (const o of outerIn.filter((x) => x.to.port === e.from.port))
        edges.push({ ...plain(o), id: uid(), to: { node: to, port: e.to.port }, label: o.label || e.label });
    else if (from && e.to.node === exit?.id)
      for (const o of outerOut.filter((x) => x.from.port === e.to.port))
        edges.push({ ...plain(o), id: uid(), from: { node: from, port: e.from.port }, label: o.label || e.label });
  }
  g.edges = edges;

  // Relations inside the definition are copied; relations to the instance itself have no single target left.
  let droppedRelations = 0;
  const relations = g.relations.filter((r) => {
    const touches = r.from === instance.id || r.to === instance.id;
    if (touches) droppedRelations++;
    return !touches;
  });
  for (const r of def.relations) {
    const from = ids.get(r.from);
    const to = ids.get(r.to);
    if (from && to) relations.push({ ...plain(r), id: uid(), from, to });
  }
  g.relations = relations;

  for (const l of g.layers) {
    if (l.members.includes(instance.id)) l.members = [...l.members.filter((m) => m !== instance.id), ...[...ids.values()]];
    if (l.scope) l.scope.constraints = l.scope.constraints.filter((c) => c !== instance.id);
  }
  for (const l of def.layers) {
    const members = l.members.map((m) => ids.get(m)).filter((m): m is string => !!m);
    if (members.length)
      g.layers.push({
        ...plain(l),
        id: uid(),
        members,
        ...(l.scope
          ? { scope: { rules: l.scope.rules, constraints: l.scope.constraints.map((c) => ids.get(c)).filter((c): c is string => !!c) } }
          : {}),
      });
  }

  g.nodes = g.nodes.filter((n) => n.id !== instance.id);
  const stillUsed = allGraphs(p).some((x) => x.nodes.some((n) => n.type === "subharness" && n.subgraphId === def.id));
  const definitionDeleted = deleteUnused && !stillUsed;
  if (definitionDeleted) p.subgraphs = p.subgraphs.filter((x) => x.id !== def.id);
  return { ids: [...ids.values()], droppedRelations, droppedPlacements, definitionDeleted };
}

/** Give one instance its own copy of the definition, so editing it leaves the other instances alone. */
export function forkDefinition(p: Project, g: Graph, instanceId: string, name?: string): Graph | null {
  const instance = nodeById(g, instanceId);
  const def = instance?.type === "subharness" && instance.subgraphId ? graphById(p, instance.subgraphId) : undefined;
  if (!instance || !def) return null;
  // Node, port and need ids stay the same inside the copy, so this instance's bindings remain valid.
  const copy = plain(def);
  copy.id = uid();
  copy.name = name?.trim() || `${def.name} (variant)`;
  p.subgraphs.push(copy);
  instance.subgraphId = copy.id;
  if (instance.label === def.name) instance.label = copy.name;
  return copy;
}
