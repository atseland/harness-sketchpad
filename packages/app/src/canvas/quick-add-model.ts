import {
  connect,
  createBlock,
  type Edge,
  type Endpoint,
  estimateNodeHeight,
  type Graph,
  type HarnessNode,
  inputPort,
  isBlockType,
  LIBRARY_BLOCKS,
  LIMITS,
  NODE_WIDTH,
  nodeById,
  outputPort,
  portsCompatible,
  SHARED_WIDTH,
  type Size,
} from "@harness/core";

export type AddMode = { kind: "canvas" } | { kind: "output"; from: Endpoint } | { kind: "edge"; id: string };
export type Point = { x: number; y: number };
export type QuickAddState = { graphId: string; anchor: Point; mode: AddMode; pos?: Point };

type PortChoice = { input: number; output?: number };
const blocks = LIBRARY_BLOCKS.filter((def) => def.id !== "subharness");
let defaults: Map<string, HarnessNode> | undefined;

function connectedPorts(graph: Graph, mode: Exclude<AddMode, { kind: "canvas" }>) {
  const edge = mode.kind === "edge" ? graph.edges.find((e) => e.id === mode.id) : undefined;
  const from = mode.kind === "output" ? mode.from : edge?.from;
  const source = from && outputPort(graph, { from });
  const target = edge && inputPort(graph, edge);
  return source && (mode.kind === "output" || target) ? { source, target, edge, from } : null;
}

function choices(ends: ReturnType<typeof connectedPorts>, node: HarnessNode): PortChoice[] {
  if (!ends) return [];
  return node.inputs.flatMap((input, i) => {
    if (!portsCompatible(ends.source, input)) return [];
    if (!ends.target) return [{ input: i }];
    return node.outputs.flatMap((output, j) => (portsCompatible(output, ends.target) ? [{ input: i, output: j }] : []));
  });
}

export function addCandidates(graph: Graph, mode: AddMode) {
  defaults ??= new Map(blocks.map((def) => [def.id, createBlock(def.id, 0, 0)]));
  const byType = defaults;
  const ends = mode.kind === "canvas" ? null : connectedPorts(graph, mode);
  return blocks.flatMap((def) => {
    const node = byType.get(def.id);
    if (!node) return [];
    const ports = choices(ends, node);
    return mode.kind === "canvas" || ports.length ? [{ def, inputs: node.inputs, outputs: node.outputs, ports }] : [];
  });
}

function openPosition(graph: Graph, origin: Point, height: number, sizes: ReadonlyMap<string, Size>): Point | null {
  const limit = LIMITS.coordinate - 1;
  const x = Math.max(-limit, Math.min(limit, origin.x));
  let y = Math.max(-limit, Math.min(limit, origin.y));
  const gap = 28;
  const taken = [...graph.nodes, ...graph.shared]
    .flatMap((n) => {
      const block = "type" in n;
      const width = sizes.get(n.id)?.width ?? (block ? NODE_WIDTH : SHARED_WIDTH);
      const h = Math.max(sizes.get(n.id)?.height ?? 0, block ? estimateNodeHeight(n) : 48);
      return x < n.x + width + gap && x + NODE_WIDTH + gap > n.x ? [{ top: n.y - gap, bottom: n.y + h + gap }] : [];
    })
    .sort((a, b) => a.top - b.top);
  for (const box of taken) {
    if (y + height <= box.top) break;
    if (y < box.bottom) y = box.bottom;
  }
  return y <= limit ? { x, y } : null;
}

/** Plan with the live graph and existing connection rules. No document changes until both legs succeed. */
export function planQuickAdd(
  graph: Graph,
  mode: AddMode,
  type: string,
  pos: Point,
  choice?: PortChoice,
  sizes: ReadonlyMap<string, Size> = new Map(),
) {
  if (!isBlockType(type) || !blocks.some((def) => def.id === type)) return null;
  const node = createBlock(type, 0, 0);
  const height = estimateNodeHeight(node);
  if (mode.kind === "canvas") {
    // Honour the requested canvas point; unlike a continuation, this isn't positioned relative to other blocks.
    const bound = (n: number) => Math.round(Math.max(-LIMITS.coordinate + 1, Math.min(LIMITS.coordinate - 1, n)));
    Object.assign(node, { x: bound(pos.x), y: bound(pos.y) });
    return { node, edges: [] as Edge[] };
  }
  const ends = connectedPorts(graph, mode);
  if (!choice || !choices(ends, node).some((c) => c.input === choice.input && c.output === choice.output)) return null;
  const source = ends?.from && nodeById(graph, ends.from.node);
  const input = node.inputs[choice.input];
  if (!ends?.from || !source || !input) return null;
  const old = ends.edge;
  const target = old && nodeById(graph, old.to.node);
  const preferred =
    target && target.x - source.x >= 2 * (NODE_WIDTH + 28)
      ? { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 }
      : {
          x: source.x + NODE_WIDTH + 88,
          y:
            source.y +
            (target
              ? 168
              : Math.max(
                  0,
                  source.outputs.findIndex((p) => p.id === ends.from?.port),
                ) * 150),
        };
  const placed = openPosition(graph, preferred, height, sizes);
  if (!placed) return null;
  Object.assign(node, { x: Math.round(placed.x), y: Math.round(placed.y) });
  // A fresh edge array lets us use core connect without changing the active graph while planning.
  const draft = { ...graph, nodes: [...graph.nodes, node], edges: [] as Edge[] };
  const first = connect(draft, ends.from, { node: node.id, port: input.id }, old?.kind, old?.label);
  if (!first.ok) return null;
  if (old) {
    const output = choice.output === undefined ? undefined : node.outputs[choice.output];
    if (!output || !connect(draft, { node: node.id, port: output.id }, old.to, old.kind).ok) return null;
    // Keep the existing edge identity and label on the source leg.
    first.edge.id = old.id;
  }
  return { node, edges: draft.edges, replaced: old?.id };
}

export function applyQuickAdd(graph: Graph, plan: NonNullable<ReturnType<typeof planQuickAdd>>) {
  graph.nodes.push(plan.node);
  if (plan.replaced) graph.edges = graph.edges.filter((edge) => edge.id !== plan.replaced);
  graph.edges.push(...plan.edges);
}
