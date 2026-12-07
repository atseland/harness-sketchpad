import { blockDef } from "../catalog";
import { blockExplanation } from "../catalog/explanations";
import type { Graph, Project } from "../schema";
import { componentById, needById, sharedById } from "./components";
import { nodeById } from "./graph";

export type ExplanationFact = { key: string; text: string; target?: { id: string; label: string } };
export type NodeExplanation = { purpose: string; how: string; facts: ExplanationFact[]; mcpTools?: readonly string[] };

/** Describe only what the selected graph records. No execution semantics or defaults inferred. */
export function explainSelection(project: Project, graph: Graph, id: string): NodeExplanation | undefined {
  const node = nodeById(graph, id);
  const placement = !node && sharedById(graph, id);
  const component = placement && placement.kind === "component" ? componentById(project, placement.ref) : undefined;
  const need = placement && placement.kind === "need" ? needById(graph, placement.ref) : undefined;
  const subject = node ?? component ?? need;
  if (!subject) return undefined;
  const { purpose, how, field } = blockExplanation(subject.type);
  const def = blockDef(subject.type);
  const facts: ExplanationFact[] = [];
  if (need) {
    facts.push({
      key: "need",
      text: `This is ${need.required ? "a required" : "an optional"} dependency of ${graph.name}. See the bindings below to find out what, if anything, each instance supplies.`,
    });
  } else if (field) {
    const label = def.fields.find((f) => f.key === field)?.label ?? field;
    const value = String((node ?? component)?.config[field] ?? "").trim();
    facts.push({ key: "field", text: value ? `${label}: ${value}` : `${label}: not specified.` });
  }
  if (component) {
    const count = graph.relations.filter((r) => r.from === id || r.to === id).length;
    facts.push({
      key: "placement",
      text: `This placement refers to the shared component “${component.label}”. ${count ? `${count} ${count === 1 ? "relation is" : "relations are"} drawn here.` : "No relations are drawn here."}`,
    });
  }
  if (node) {
    // Follow actual port IDs, not catalog names or port positions. At an output boundary, look upstream instead.
    const outgoing = node.outputs.length > 0;
    const ports = outgoing ? node.outputs : node.inputs;
    const side = outgoing ? "from" : "to";
    const other = outgoing ? "to" : "from";
    const byPort = new Map<string, typeof graph.edges>();
    for (const edge of graph.edges) {
      if (edge[side].node !== id) continue;
      const port = edge[side].port;
      const list = byPort.get(port);
      if (list) list.push(edge);
      else byPort.set(port, [edge]);
    }
    for (const port of ports) {
      const edges = byPort.get(port.id);
      if (!edges) {
        facts.push({ key: `port:${port.id}`, text: `No ${outgoing ? "outgoing" : "incoming"} connection is drawn for “${port.name}”.` });
        continue;
      }
      for (const edge of edges) {
        const peer = nodeById(graph, edge[other].node);
        const end = peer?.[outgoing ? "inputs" : "outputs"].find((p) => p.id === edge[other].port);
        facts.push(
          peer && end
            ? {
                key: `edge:${edge.id}`,
                text: `“${port.name}” ${outgoing ? "connects to" : "receives from"} `,
                target: { id: peer.id, label: `${peer.label} · ${end.name}` },
              }
            : { key: `edge:${edge.id}`, text: `The connection at “${port.name}” has a missing endpoint.` },
        );
      }
    }
    if (!ports.length) facts.push({ key: "ports", text: "No ports are defined here." });
  }
  return { purpose, how, facts, ...(def.mcpTools ? { mcpTools: def.mcpTools } : {}) };
}
