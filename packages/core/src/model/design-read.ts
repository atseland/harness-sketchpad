import { BLUEPRINTS, blockDef, LIBRARY_BLOCKS } from "../catalog";
import { blockExplanation } from "../catalog/explanations";
import type { Project } from "../schema";
import { stanceOf } from "../semantics";
import { validateArchitecture } from "../validate";
import { placementLabel } from "./components";
import { explainSelection } from "./explain";
import { allGraphs, createBlock, graphById, isBoundary, nodeById } from "./graph";

/** Catalog queries can run offline. No project or browser state is needed. */
export function designCatalog(query = "", detail?: string) {
  if (detail) {
    const bp = Object.hasOwn(BLUEPRINTS, detail) ? BLUEPRINTS[detail] : undefined;
    if (bp) return { key: bp.key, name: bp.name, summary: bp.summary, interface: bp.interface };
    const block = blockDef(detail);
    const node = createBlock(detail, 0, 0);
    const describe = ({ name, type, required }: (typeof node.inputs)[number]) => ({ name, type, required });
    const interfacePorts =
      isBoundary(node) || detail === "subharness" ? null : { inputs: node.inputs.map(describe), outputs: node.outputs.map(describe) };
    return { ...block, interface: interfacePorts, explanation: blockExplanation(detail) };
  }
  const q = query.trim().toLowerCase();
  return {
    blocks: LIBRARY_BLOCKS.filter((b) =>
      `${b.id} ${b.name} ${b.group} ${b.description} ${b.mcpTools?.join(" ") ?? ""}`.toLowerCase().includes(q),
    ).map(({ id, name, group, description }) => ({ id, name, group, description })),
    blueprints: Object.values(BLUEPRINTS)
      .filter((b) => `${b.key} ${b.name} ${b.subtitle}`.toLowerCase().includes(q))
      .map(({ key, name, subtitle }) => ({ key, name, subtitle })),
  };
}

export function readDesign(p: Project, activeId: string, view: string, graph?: string, node?: string, selectedNodeId?: string) {
  const compact = (g: Project["root"]) => ({
    id: g.id,
    name: g.name,
    nodes: g.nodes.length,
    placements: g.shared.length,
    connections: g.edges.length,
  });
  if (view === "summary")
    return {
      projectId: p.projectId,
      name: p.root.name,
      activeGraph: activeId,
      selectedNode: selectedNodeId ?? null,
      graphs: allGraphs(p).map(compact),
      target: p.target ?? null,
      packages: (p.packages ?? []).map(({ id, name, origin, source, spec, scope }) => ({ id, name, origin, source, spec, scope })),
      agents: (p.agents ?? []).map(({ id, name, role, graphId }) => ({ id, name, role, graphId })),
    };
  if (view === "snapshot") return p;
  const g = graphById(p, graph ?? activeId);
  if (!g) throw new Error(`Graph not found: ${graph ?? activeId}`);
  if (view === "graph")
    return {
      ...compact(g),
      blocks: g.nodes.map(({ id, label, type, x, y, subgraphId, packageId, runsIn, stance, builtFor }) => ({
        id,
        label,
        type,
        x,
        y,
        subgraphId,
        ...(packageId ? { packageId } : {}),
        ...(runsIn ? { runsIn } : {}),
        ...(stanceOf({ type, stance }) ? { stance: stanceOf({ type, stance }) } : {}),
        ...(builtFor ? { builtFor } : {}),
      })),
      edges: g.edges,
      relations: g.relations,
      layers: g.layers.map(({ id, name, members }) => ({ id, name, members })),
      placements: g.shared.map((r) => ({ ...r, label: placementLabel(p, g, r) })),
    };
  if (view === "node") {
    node ??= g.id === activeId ? selectedNodeId : undefined;
    if (!node) throw new Error("No selected node. Select one in the editor or pass a node ID.");
    const block = nodeById(g, node) ?? g.shared.find((r) => r.id === node);
    if (!block) throw new Error(`Node or placement not found: ${node}`);
    return {
      ...block,
      explanation: explainSelection(p, g, node),
      edges: g.edges.filter((e) => e.from.node === node || e.to.node === node),
      relations: g.relations.filter((r) => r.from === node || r.to === node),
    };
  }
  if (view === "validate") return validateArchitecture(p).filter((i) => i.graphId === g.id);
  throw new Error("Unknown read scope; use summary, graph, node, validate or snapshot");
}
