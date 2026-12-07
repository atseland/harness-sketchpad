import type { ELK as ElkApi, ElkNode } from "elkjs/lib/elk-api";
import { NODE_WIDTH, SHARED_WIDTH } from "./constants";
import type { Graph, HarnessNode } from "./schema";

export type Size = { width: number; height: number };
export type Positions = Map<string, { x: number; y: number }>;

/** Rough node height when the DOM has not measured it (header + body + port rows). */
export const estimateNodeHeight = (n: Pick<HarnessNode, "inputs" | "outputs" | "type">): number =>
  104 + Math.max(n.inputs.length, n.outputs.length) * 25 + (n.type === "subharness" ? 30 : 0);

let elk: ElkApi | null = null;

/**
 * Port-aware layered layout (left → right). Typed connections define layers;
 * feedback edges are reversed by ELK's cycle breaking. Semantic relations do not affect layout;
 * shared placements go in a row beneath the graph.
 */
export async function autoLayout(g: Graph, sizes: ReadonlyMap<string, Size> = new Map()): Promise<Positions> {
  // Loaded on demand: ELK is ~1.4 MB and only needed when the user asks for a layout.
  elk ??= new (await import("elkjs/lib/elk.bundled.js")).default();
  const graph: ElkNode = {
    id: g.id,
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "SPLINES",
      "elk.layered.spacing.nodeNodeBetweenLayers": "110",
      "elk.spacing.nodeNode": "48",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: g.nodes.map((n) => ({
      id: n.id,
      width: sizes.get(n.id)?.width ?? NODE_WIDTH,
      height: sizes.get(n.id)?.height ?? estimateNodeHeight(n),
      layoutOptions: { "elk.portConstraints": "FIXED_ORDER" },
      ports: [
        ...n.inputs.map((p, i) => ({ id: `${n.id}|in|${p.id}`, layoutOptions: { "elk.port.side": "WEST", "elk.port.index": String(i) } })),
        ...n.outputs.map((p, i) => ({
          id: `${n.id}|out|${p.id}`,
          layoutOptions: { "elk.port.side": "EAST", "elk.port.index": String(i) },
        })),
      ],
    })),
    edges: g.edges
      .filter((e) => e.from.node !== e.to.node)
      .map((e) => ({
        id: e.id,
        sources: [`${e.from.node}|out|${e.from.port}`],
        targets: [`${e.to.node}|in|${e.to.port}`],
        ...(e.kind === "feedback" ? { layoutOptions: { "elk.layered.priority.direction": "0" } } : {}),
      })),
  };
  const result = await elk.layout(graph);
  const positions: Positions = new Map((result.children ?? []).map((c) => [c.id, { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) }]));
  // Shared placements carry no data flow: line them up as an infrastructure lane under the graph.
  const bottom = Math.max(0, ...(result.children ?? []).map((c) => (c.y ?? 0) + (c.height ?? 0)));
  g.shared.forEach((r, i) => {
    positions.set(r.id, { x: i * (SHARED_WIDTH + 40), y: Math.round(bottom + 110) });
  });
  return positions;
}
