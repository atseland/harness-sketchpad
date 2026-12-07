import type { Graph, HarnessNode } from "./schema";

// Reference provenance tracks semantic changes, not cosmetic positions.

export type Origin = "upstream" | "modified" | "untracked" | "custom" | "";

/** cyrb53: a fast 53-bit string hash. Baselines only need change detection, not security. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Stable text hash (cyrb53, base 36) for change detection, also used for design fingerprints. */
export const textHash = hash;

/** Hash of what a node means (type, label, notes, config, ports, semantics), not where it sits. */
export function fingerprint(n: HarnessNode): string {
  return hash(
    JSON.stringify([
      n.type,
      n.label,
      n.notes,
      n.config,
      n.inputs.map((p) => [p.name, p.type, p.required, p.schema]),
      n.outputs.map((p) => [p.name, p.type, p.required, p.schema]),
      n.elementKind || null,
      n.overrides || null,
      n.externalEnforcement || null,
    ]),
  );
}

export function recordBaseline(g: Graph): void {
  g.baseline = {
    nodes: Object.fromEntries(
      g.nodes.map((n) => [n.id, { label: n.label, fingerprint: fingerprint(n), source: n.reference?.source || null }]),
    ),
    edges: structuredClone(g.edges),
    relations: structuredClone(g.relations),
    interface: structuredClone(g.interface),
    layers: structuredClone(g.layers),
  };
}

export function provenance(g: Graph, n: HarnessNode): Origin {
  if (!g.reference) return "";
  const base = g.baseline?.nodes[n.id];
  if (base) return base.fingerprint === fingerprint(n) ? "upstream" : "modified";
  return n.reference ? "untracked" : "custom";
}

type Change = { added: string[]; removed: string[]; modified: string[] };
export type GraphDiff =
  | { status: "no baseline"; added: []; modified: []; removed: [] }
  | {
      status: "tracked";
      added: { id: string; label: string }[];
      modified: { id: string; label: string }[];
      removed: { id: string; label: string }[];
      connections: Change;
      relations: Change;
      interfaceChanged: boolean;
      layersChanged: boolean;
    };

function changes(before: readonly { id?: unknown }[], after: readonly { id: string }[]): Change {
  const a = new Map(before.map((e) => [String(e.id), JSON.stringify(e)]));
  const b = new Map(after.map((e) => [e.id, JSON.stringify(e)]));
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    removed: [...a.keys()].filter((k) => !b.has(k)),
    modified: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)),
  };
}

/** What changed in a blueprint relative to its captured upstream baseline. */
export function graphDiff(g: Graph): GraphDiff {
  const base = g.baseline;
  if (!base) return { status: "no baseline", added: [], modified: [], removed: [] };
  const live = new Set(g.nodes.map((n) => n.id));
  return {
    status: "tracked",
    added: g.nodes.filter((n) => !base.nodes[n.id]).map((n) => ({ id: n.id, label: n.label })),
    modified: g.nodes.filter((n) => base.nodes[n.id] && provenance(g, n) === "modified").map((n) => ({ id: n.id, label: n.label })),
    removed: Object.entries(base.nodes)
      .filter(([id]) => !live.has(id))
      .map(([id, b]) => ({ id, label: b.label })),
    connections: changes(base.edges, g.edges),
    relations: changes(base.relations, g.relations),
    interfaceChanged: JSON.stringify(base.interface) !== JSON.stringify(g.interface),
    layersChanged: JSON.stringify(base.layers) !== JSON.stringify(g.layers),
  };
}
