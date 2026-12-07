import { placementLabel } from "../model/components";
import { outputPort } from "../model/graph";
import type { Graph, Project } from "../schema";

const clean = (x: unknown) =>
  String(x)
    .replace(/["\n\r]/g, " ")
    .replace(/[<>]/g, "");

/**
 * Mermaid flowchart source for one graph.
 * Pass the project to label placements with their component or need name.
 */
export function mermaid(g: Graph, p?: Project): string {
  const names = new Map([...g.nodes.map((n, i) => [n.id, `N${i + 1}`] as const), ...g.shared.map((r, i) => [r.id, `S${i + 1}`] as const)]);
  const shared = g.shared
    .map((r) => {
      const label = clean(p ? placementLabel(p, g, r) : r.ref);
      return r.kind === "component" ? `  ${names.get(r.id)}[("${label}")]` : `  ${names.get(r.id)}(["${label} (need)"])`;
    })
    .join("\n");
  return (
    "flowchart LR\n" +
    g.nodes.map((n) => `  ${names.get(n.id)}["${clean(n.label)}"]`).join("\n") +
    "\n" +
    (shared ? `${shared}\n` : "") +
    g.edges
      .map(
        (e) =>
          `  ${names.get(e.from.node)} ${e.kind === "flow" ? "-->" : "-.->"}|"${clean(e.label || outputPort(g, e)?.name).replace(/\|/g, "/")}"| ${names.get(e.to.node)}`,
      )
      .join("\n") +
    "\n" +
    g.relations.map((r) => `  ${names.get(r.from)} -. ${r.kind} .-> ${names.get(r.to)}`).join("\n") +
    "\n"
  );
}
