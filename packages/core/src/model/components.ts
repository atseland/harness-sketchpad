import { blockDef } from "../catalog";
import { NOT_SHAREABLE, ROOT_ID } from "../constants";
import { uid } from "../ids";
import type { Binding, Component, Graph, HarnessNode, Need, Project, Reference, SharedRef } from "../schema";
import { allGraphs, graphById, nodeById } from "./graph";

// Shared components (v6): infrastructure that exists once per project — a model gateway,
// a queue, a trace sink — placed in any number of graphs. Subharness definitions declare
// *needs* ("a model_gateway"); each instance *binds* every need to a component, or forwards
// it to a need of the graph it sits in. Only semantic relations cross into a placement;
// typed data flow still goes through interface ports.

export const isShareable = (type: string): boolean => !NOT_SHAREABLE.has(type);

export const componentById = (p: Project, id: string): Component | undefined => p.components.find((c) => c.id === id);
export const needById = (g: Graph, id: string): Need | undefined => g.needs.find((x) => x.id === id);
export const sharedById = (g: Graph, id: string): SharedRef | undefined => g.shared.find((r) => r.id === id);

/** New component with catalog defaults. */
export function createComponent(p: Project, type: string, label?: string): Component {
  if (!isShareable(type)) throw new Error(`${type} cannot be shared`);
  const def = blockDef(type);
  const c: Component = {
    id: uid(),
    type,
    label: label || def.name,
    notes: "",
    config: Object.fromEntries(def.fields.map((f) => [f.key, f.default])),
  };
  p.components.push(c);
  return c;
}

/** Place a component, or a need of `g`, on graph `g`. */
export function placeShared(g: Graph, kind: SharedRef["kind"], ref: string, pos: { x: number; y: number }): SharedRef {
  const r: SharedRef = { id: uid(), kind, ref, x: Math.round(pos.x), y: Math.round(pos.y) };
  g.shared.push(r);
  return r;
}

/**
 * Turn an ordinary node into a shared component placed where the node was. Relations and
 * layer memberships move to the placement; typed connections are dropped (components have
 * no ports). Returns the component, or null for nodes that cannot be shared.
 */
export function shareNode(
  p: Project,
  g: Graph,
  nodeId: string,
): { component: Component; placement: SharedRef; droppedEdges: number } | null {
  const n = nodeById(g, nodeId);
  if (!n || !isShareable(n.type)) return null;
  // JSON copies, not structuredClone: inside the app these are Immer draft proxies, which cannot be cloned structurally.
  const component: Component = { id: uid(), type: n.type, label: n.label, notes: n.notes, config: { ...n.config } };
  if (n.reference) component.reference = JSON.parse(JSON.stringify(n.reference)) as Reference;
  if (n.elementKind) component.elementKind = n.elementKind;
  if (n.externalEnforcement) component.externalEnforcement = n.externalEnforcement;
  p.components.push(component);
  const placement: SharedRef = { id: uid(), kind: "component", ref: component.id, x: n.x, y: n.y };
  g.shared.push(placement);
  const before = g.edges.length;
  g.edges = g.edges.filter((e) => e.from.node !== nodeId && e.to.node !== nodeId);
  for (const r of g.relations) {
    if (r.from === nodeId) r.from = placement.id;
    if (r.to === nodeId) r.to = placement.id;
  }
  for (const l of g.layers) l.members = l.members.map((m) => (m === nodeId ? placement.id : m));
  for (const l of g.layers) if (l.scope) l.scope.constraints = l.scope.constraints.map((m) => (m === nodeId ? placement.id : m));
  g.nodes = g.nodes.filter((x) => x.id !== nodeId);
  return { component, placement, droppedEdges: before - g.edges.length };
}

/** Remove placements (and what hangs off them) from one graph. */
function dropPlacements(g: Graph, doomed: (r: SharedRef) => boolean): void {
  const ids = new Set(g.shared.filter(doomed).map((r) => r.id));
  if (!ids.size) return;
  g.shared = g.shared.filter((r) => !ids.has(r.id));
  g.relations = g.relations.filter((r) => !ids.has(r.from) && !ids.has(r.to));
  for (const l of g.layers) {
    l.members = l.members.filter((m) => !ids.has(m));
    if (l.scope) l.scope.constraints = l.scope.constraints.filter((m) => !ids.has(m));
  }
  g.layers = g.layers.filter((l) => l.members.length);
}

/** Drop bindings that match `doomed`; an emptied map is removed so files stay minimal. */
function dropBindings(g: Graph, doomed: (needId: string, b: Binding, n: HarnessNode) => boolean): void {
  for (const n of g.nodes) {
    if (!n.bindings) continue;
    for (const [needId, b] of Object.entries(n.bindings)) if (doomed(needId, b, n)) delete n.bindings[needId];
    if (!Object.keys(n.bindings).length) delete n.bindings;
  }
}

/** Delete a component everywhere: its placements, relations to them, and bindings to it. */
export function deleteComponent(p: Project, id: string): void {
  p.components = p.components.filter((c) => c.id !== id);
  for (const g of allGraphs(p)) {
    dropPlacements(g, (r) => r.kind === "component" && r.ref === id);
    dropBindings(g, (_need, b) => b.kind === "component" && b.ref === id);
  }
}

export function addNeed(def: Graph, name: string, type: string, required = true): Need {
  if (def.id === ROOT_ID) throw new Error("The root graph has no needs");
  if (!isShareable(type)) throw new Error(`${type} cannot be shared`);
  const need: Need = { id: uid(), name: name || blockDef(type).name, type, required };
  def.needs.push(need);
  return need;
}

/**
 * Remove a need from a definition: its placements inside the definition, instance bindings
 * for it everywhere, and bindings inside the definition that forwarded it.
 */
export function removeNeed(p: Project, def: Graph, needId: string): void {
  def.needs = def.needs.filter((x) => x.id !== needId);
  dropPlacements(def, (r) => r.kind === "need" && r.ref === needId);
  dropBindings(def, (_need, b) => b.kind === "need" && b.ref === needId);
  for (const g of allGraphs(p)) dropBindings(g, (need, _b, n) => n.subgraphId === def.id && need === needId);
}

/** Bind (or with `null`, unbind) one need of an instance's definition. */
export function bindNeed(instance: HarnessNode, needId: string, binding: Binding | null): void {
  if (instance.type !== "subharness") throw new Error("Only subharness instances have bindings");
  if (binding) instance.bindings = { ...instance.bindings, [needId]: { ...binding } };
  else if (instance.bindings) {
    delete instance.bindings[needId];
    if (!Object.keys(instance.bindings).length) delete instance.bindings;
  }
}

/** The block type a placement stands for (component type, or the declared type of the need). */
export function placementType(p: Project, g: Graph, r: SharedRef): string | undefined {
  return r.kind === "component" ? componentById(p, r.ref)?.type : needById(g, r.ref)?.type;
}

/** Display label for a placement. */
export function placementLabel(p: Project, g: Graph, r: SharedRef): string {
  return (r.kind === "component" ? componentById(p, r.ref)?.label : needById(g, r.ref)?.name) ?? "(missing)";
}

/** Components and enclosing needs an instance in graph `owner` may bind `need` to. */
export function bindingCandidates(p: Project, owner: Graph, need: Pick<Need, "type">): { binding: Binding; label: string }[] {
  return [
    ...p.components
      .filter((c) => c.type === need.type)
      .map((c) => ({ binding: { kind: "component" as const, ref: c.id }, label: c.label })),
    ...owner.needs
      .filter((x) => x.type === need.type)
      .map((x) => ({ binding: { kind: "need" as const, ref: x.id }, label: `${x.name} (forwarded need)` })),
  ];
}

export type ComponentUse = {
  /** Instance node ids from the walk's start graph down to `graphId`. */
  path: string[];
  /** Graph the walk started in: the root, or an unused definition. */
  startId: string;
  graphId: string;
  placementId: string;
  via: "direct" | "binding";
};

const MAX_VISITS = 20_000;

/**
 * Which placements resolve to which component, per instance path. Direct placements always
 * resolve; need placements resolve through the bindings along the path from the root. Definitions
 * that no instance reaches are walked on their own, so their direct placements still count.
 */
export function componentUsage(p: Project): Map<string, ComponentUse[]> {
  const uses = new Map<string, ComponentUse[]>();
  const seen = new Set<string>();
  let visits = 0;
  const walk = (g: Graph, env: ReadonlyMap<string, string | null>, path: string[], startId: string) => {
    if (++visits > MAX_VISITS) return;
    seen.add(g.id);
    for (const r of g.shared) {
      const id = r.kind === "component" ? r.ref : env.get(r.ref);
      if (!id) continue;
      const list = uses.get(id) ?? [];
      list.push({ path, startId, graphId: g.id, placementId: r.id, via: r.kind === "component" ? "direct" : "binding" });
      uses.set(id, list);
    }
    for (const n of g.nodes) {
      if (n.type !== "subharness" || !n.subgraphId) continue;
      const def = graphById(p, n.subgraphId);
      if (!def || def.id === ROOT_ID || path.includes(n.id)) continue;
      const next = new Map<string, string | null>();
      for (const need of def.needs) {
        const b = n.bindings?.[need.id];
        next.set(need.id, b?.kind === "component" ? b.ref : b?.kind === "need" ? (env.get(b.ref) ?? null) : null);
      }
      walk(def, next, [...path, n.id], startId);
    }
  };
  walk(p.root, new Map(), [], ROOT_ID);
  for (const g of p.subgraphs) if (!seen.has(g.id)) walk(g, new Map(), [], g.id);
  return uses;
}

/** Instances of `defId` and how each binds the definition's needs. */
export function instanceBindings(p: Project, defId: string): { graph: Graph; instance: HarnessNode }[] {
  return allGraphs(p).flatMap((graph) =>
    graph.nodes.filter((n) => n.type === "subharness" && n.subgraphId === defId).map((instance) => ({ graph, instance })),
  );
}
