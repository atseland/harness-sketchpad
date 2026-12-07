import {
  type ConnectionKind,
  componentById,
  type Graph,
  graphById,
  type HarnessNode,
  instancesOf,
  isConnectionVisible,
  type Layer,
  NODE_WIDTH,
  needById,
  type Origin,
  type Project,
  provenance,
  type SharedRef,
  type VisibilityFilter,
} from "@harness/core";
import { type Edge as FlowEdge, type Node as FlowNode, MarkerType } from "@xyflow/react";
import { edgeStyle, roleOf } from "@/lib/roles";
import type { Selection } from "@/store/editor";

/** For subharness instances: how many needs the definition declares and how many this instance leaves unbound. */
export type NeedSummary = { total: number; unbound: number };
export type HarnessNodeData = {
  node: HarnessNode;
  origin: Origin;
  dimmed: boolean;
  subName: string | null;
  needs: NeedSummary | null;
  /** Subharness instances: how many instances share the definition. */
  instances: number;
  /** Subharness instances: blocks inside the definition, not counting its interface nodes. */
  inner: number;
};
export type HarnessFlowNode = FlowNode<HarnessNodeData, "harness">;

export type SharedNodeData = {
  placement: SharedRef;
  /** Block type of the component or need; undefined when the reference is dangling. */
  type: string | undefined;
  label: string;
  /** Number of graphs placing the component (components only). */
  placedIn: number;
  dimmed: boolean;
};
export type SharedFlowNode = FlowNode<SharedNodeData, "shared">;

/** A group folded into one node. Purely a view: the members still exist, just hidden. */
export type FoldedNodeData = {
  layer: Layer;
  /** Focus mode: no member is related to the focused node. */
  dimmed: boolean;
  /** Block types of the members, for the glyph strip. */
  types: string[];
  /** Where the members' top-left corner is, so a drag can move them all by the same delta. */
  origin: { x: number; y: number };
};
export type FoldedFlowNode = FlowNode<FoldedNodeData, "folded">;
export type CanvasNode = HarnessFlowNode | SharedFlowNode | FoldedFlowNode;

export const FOLD_PREFIX = "fold:";
export const FOLD_IN = "fold-in";
export const FOLD_OUT = "fold-out";
export const foldId = (layerId: string) => `${FOLD_PREFIX}${layerId}`;
export const isFoldId = (id: string) => id.startsWith(FOLD_PREFIX);

/**
 * Selected ids as model ids: a folded node stands for its layer's members, and ids that are
 * neither nodes nor placements of the graph are dropped. Never store a fold id in the model.
 */
export function expandFoldIds(g: Graph, ids: Iterable<string>): string[] {
  const real = (id: string) => g.nodes.some((n) => n.id === id) || g.shared.some((r) => r.id === id);
  const out = new Set<string>();
  for (const id of ids) {
    const members = isFoldId(id) ? (g.layers.find((l) => foldId(l.id) === id)?.members ?? []) : [id];
    for (const m of members) if (real(m)) out.add(m);
  }
  return [...out];
}

/** Member id → the folded layer that hides it. */
export function foldMap(g: Graph, folded: readonly string[]): Map<string, Layer> {
  const map = new Map<string, Layer>();
  const set = new Set(folded);
  // The largest folded group owns a shared member, so folding an outer group swallows inner folded ones.
  const layers = g.layers.filter((l) => set.has(l.id)).sort((a, b) => b.members.length - a.members.length);
  for (const l of layers) for (const m of l.members) if (!map.has(m)) map.set(m, l);
  return map;
}
export type TypedEdgeData = {
  label: string;
  kind: ConnectionKind;
  /** Connections merged into this one by folding. */
  count?: number;
  /** With a node hovered or selected: whether this edge touches it (active) or not (dim). */
  emphasis?: "active" | "dim";
  /** Connections that run backwards are routed around the graph along this y (flow coordinates). */
  lane?: number;
};
export type HarnessFlowEdge = FlowEdge<TypedEdgeData, "typed" | "relation">;

export const RELATION_SOURCE = "relation-source";
export const RELATION_TARGET = "relation-target";
const ACCENT = "var(--accent)";
const RELATION_COLOR = "var(--outline)";

/**
 * Graph nodes and shared placements → React Flow nodes.
 * Measured sizes from the previous render are kept so edges render immediately.
 */
export function toFlowNodes(
  p: Project,
  g: Graph,
  previous: readonly CanvasNode[],
  selected: ReadonlySet<string>,
  focus: ReadonlySet<string> | null,
  hidden: ReadonlyMap<string, Layer> = new Map(),
): CanvasNode[] {
  const prev = new Map(previous.map((n) => [n.id, n]));
  const kept = (id: string) => {
    const old = prev.get(id);
    return old?.measured ? { measured: old.measured } : {};
  };
  const nodes: CanvasNode[] = g.nodes.flatMap((n): CanvasNode[] => {
    if (hidden.has(n.id)) return [];
    const def = n.type === "subharness" && n.subgraphId ? graphById(p, n.subgraphId) : undefined;
    return [
      {
        id: n.id,
        type: "harness",
        position: { x: n.x, y: n.y },
        selected: selected.has(n.id),
        ...kept(n.id),
        data: {
          node: n,
          origin: provenance(g, n),
          dimmed: !!focus && !focus.has(n.id),
          subName: n.type === "subharness" ? (def?.name ?? null) : null,
          needs: def?.needs.length
            ? { total: def.needs.length, unbound: def.needs.filter((x) => x.required && !n.bindings?.[x.id]).length }
            : null,
          instances: def ? instancesOf(p, def.id).length : 0,
          inner: def ? def.nodes.filter((x) => x.type !== "sub_input" && x.type !== "sub_output").length : 0,
        },
      },
    ];
  });
  for (const r of g.shared) {
    if (hidden.has(r.id)) continue;
    const component = r.kind === "component" ? componentById(p, r.ref) : undefined;
    const need = r.kind === "need" ? needById(g, r.ref) : undefined;
    nodes.push({
      id: r.id,
      type: "shared",
      position: { x: r.x, y: r.y },
      selected: selected.has(r.id),
      ...kept(r.id),
      data: {
        placement: r,
        type: component?.type ?? need?.type,
        label: component?.label ?? need?.name ?? "(missing)",
        placedIn: component ? [p.root, ...p.subgraphs].filter((x) => x.shared.some((y) => y.ref === component.id)).length : 0,
        dimmed: !!focus && !focus.has(r.id),
      },
    });
  }
  // One node per folded layer, at the members' top-left corner.
  for (const layer of new Set(hidden.values())) {
    const members = [...g.nodes, ...g.shared].filter((m) => hidden.get(m.id) === layer);
    if (!members.length) continue;
    const origin = { x: Math.min(...members.map((m) => m.x)), y: Math.min(...members.map((m) => m.y)) };
    const id = foldId(layer.id);
    nodes.push({
      id,
      type: "folded",
      position: origin,
      selected: selected.has(id),
      ...kept(id),
      width: NODE_WIDTH,
      data: {
        layer,
        dimmed: !!focus && !members.some((m) => focus.has(m.id)),
        types: members.map((m) => ("type" in m ? m.type : (componentById(p, m.ref)?.type ?? needById(g, m.ref)?.type ?? "custom"))),
        origin,
      },
    });
  }
  return nodes;
}

/**
 * Typed connections and semantic relations → React Flow edges, filtered by view, kind and focus.
 * Endpoints inside a folded group attach to the group's node; parallel connections are merged.
 */
export function toFlowEdges(
  g: Graph,
  selection: Selection,
  filter: VisibilityFilter,
  hidden: ReadonlyMap<string, Layer> = new Map(),
): HarnessFlowEdge[] {
  const edges: HarnessFlowEdge[] = [];
  const merged = new Map<string, HarnessFlowEdge & { data: TypedEdgeData }>();
  const end = (id: string) => {
    const layer = hidden.get(id);
    return layer ? foldId(layer.id) : null;
  };
  const fold = (edge: HarnessFlowEdge & { data: TypedEdgeData }) => {
    const source = end(edge.source);
    const target = end(edge.target);
    if (!source && !target) return edges.push(edge);
    if (source && source === target) return; // entirely inside one folded group
    const relation = edge.type === "relation";
    const next = {
      ...edge,
      source: source ?? edge.source,
      target: target ?? edge.target,
      sourceHandle: source ? (relation ? RELATION_SOURCE : FOLD_OUT) : edge.sourceHandle,
      targetHandle: target ? (relation ? RELATION_TARGET : FOLD_IN) : edge.targetHandle,
      selectable: false,
      reconnectable: false,
    };
    const key = `${next.type}|${next.source}|${next.sourceHandle}|${next.target}|${next.targetHandle}|${next.data.kind}`;
    const existing = merged.get(key);
    if (existing) {
      existing.data = { ...existing.data, count: (existing.data.count ?? 1) + 1 };
      return;
    }
    next.id = `${FOLD_PREFIX}${key}`;
    merged.set(key, next);
    edges.push(next);
  };
  for (const e of g.edges) {
    if (!isConnectionVisible(e.kind, e.from.node, e.to.node, filter)) continue;
    const isSelected = selection?.kind === "edge" && selection.id === e.id;
    const st = edgeStyle(e.kind, roleOf(g.nodes.find((n) => n.id === e.from.node)?.type), isSelected);
    fold({
      id: e.id,
      type: "typed",
      source: e.from.node,
      sourceHandle: e.from.port,
      target: e.to.node,
      targetHandle: e.to.port,
      selected: isSelected,
      reconnectable: isSelected,
      data: { label: e.label, kind: e.kind },
      markerEnd: { type: MarkerType.ArrowClosed, color: st.color, width: 12, height: 12 },
      style: { stroke: st.color, strokeWidth: st.width, strokeDasharray: st.dash },
    });
  }
  for (const r of g.relations) {
    if (!isConnectionVisible(r.kind, r.from, r.to, filter)) continue;
    const isSelected = selection?.kind === "relation" && selection.id === r.id;
    fold({
      id: r.id,
      type: "relation",
      source: r.from,
      sourceHandle: RELATION_SOURCE,
      target: r.to,
      targetHandle: RELATION_TARGET,
      selected: isSelected,
      reconnectable: false,
      data: { label: r.label ? `${r.kind} · ${r.label}` : r.kind, kind: r.kind },
      markerEnd: { type: MarkerType.ArrowClosed, color: isSelected ? ACCENT : RELATION_COLOR, width: 14, height: 14 },
      style: {
        stroke: isSelected ? ACCENT : RELATION_COLOR,
        strokeWidth: isSelected ? 2.5 : 1.25,
        strokeDasharray: "1 5",
        strokeLinecap: "round",
      },
    });
  }
  return edges;
}

/**
 * Fit-to-view margins: room for the floating top bar and bottom controls, and on wide screens
 * for an open inspector on wide screens, so fitted nodes never sit under the chrome.
 */
export const fitPadding = (inspectorOpen = false) => {
  const wide = typeof window === "undefined" || window.innerWidth > 900;
  return { top: "76px", bottom: "64px", left: "32px", right: wide && inspectorOpen ? "384px" : "32px" } as const;
};

/**
 * Emphasis for a focused node: edges touching a focused node (or the selected edge) are active,
 * all others dim. Active edges are drawn last, on top of the dimmed ones. No focus: unchanged.
 */
export function emphasize(edges: HarnessFlowEdge[], focus: ReadonlySet<string>, selectedEdge: string | null): HarnessFlowEdge[] {
  if (!focus.size && !selectedEdge) return edges;
  const out = edges.map((e) => {
    const active = e.id === selectedEdge || focus.has(e.source) || focus.has(e.target);
    return { ...e, data: { ...(e.data as TypedEdgeData), emphasis: active ? ("active" as const) : ("dim" as const) } };
  });
  return [...out.filter((e) => e.data.emphasis === "dim"), ...out.filter((e) => e.data.emphasis === "active")];
}

type Box = { x: number; y: number; w: number; h: number };
const LANE_GAP = 36;
const LANE_STEP = 14;

/**
 * Lanes for typed connections that run backwards (target left of source): instead of cutting
 * through the graph they go around it, below or above every node in their horizontal span,
 * whichever detour is shorter. Overlapping detours on the same side get their own lane.
 */
export function routeBackEdges(edges: HarnessFlowEdge[], nodes: readonly CanvasNode[]): HarnessFlowEdge[] {
  const boxes = new Map<string, Box>(
    nodes.map((n) => [n.id, { x: n.position.x, y: n.position.y, w: n.measured?.width ?? NODE_WIDTH, h: n.measured?.height ?? 90 }]),
  );
  const taken: { side: "below" | "above"; from: number; to: number; lane: number }[] = [];
  const back = edges
    .map((e) => ({ e, a: boxes.get(e.source), b: boxes.get(e.target) }))
    .filter((x): x is { e: HarnessFlowEdge; a: Box; b: Box } => x.e.type === "typed" && !!x.a && !!x.b && x.e.source !== x.e.target)
    .filter(({ a, b }) => b.x + b.w / 2 < a.x + a.w / 2 - 40)
    // Short detours first, so they take the inner lanes.
    .sort((p, q) => p.a.x + p.a.w - p.b.x - (q.a.x + q.a.w - q.b.x));
  const lanes = new Map<string, number>();
  for (const { e, a, b } of back) {
    const from = Math.min(a.x, b.x);
    const to = Math.max(a.x + a.w, b.x + b.w);
    const inSpan = [...boxes.values()].filter((n) => n.x < to && n.x + n.w > from);
    const bottom = Math.max(...inSpan.map((n) => n.y + n.h));
    const top = Math.min(...inSpan.map((n) => n.y));
    const mid = (a.y + a.h / 2 + b.y + b.h / 2) / 2;
    const side = bottom - mid <= mid - top ? "below" : "above";
    const stacked = taken.filter((t) => t.side === side && t.from < to && t.to > from).length;
    const lane = side === "below" ? bottom + LANE_GAP + stacked * LANE_STEP : top - LANE_GAP - stacked * LANE_STEP;
    taken.push({ side, from, to, lane });
    lanes.set(e.id, lane);
  }
  if (!lanes.size) return edges;
  return edges.map((e) => (lanes.has(e.id) ? { ...e, data: { ...(e.data as TypedEdgeData), lane: lanes.get(e.id) } } : e));
}
