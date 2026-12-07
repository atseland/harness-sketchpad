import { ROOT_ID } from "../constants";
import { uid } from "../ids";
import type { Agent, Package, Project, Target } from "../schema";
import { allGraphs } from "./graph";

// Packages, agents and the target are optional project data. Like the graph operations, these mutate
// the project they receive (an Immer draft in the app, plain objects in tests and the CLI).

export type PackageInit = Partial<Omit<Package, "id">>;
export type AgentInit = Partial<Omit<Agent, "id">>;

export const packageById = (p: Project, id: string): Package | undefined => p.packages?.find((x) => x.id === id);
export const agentById = (p: Project, id: string): Agent | undefined => p.agents?.find((x) => x.id === id);

/** Set or clear (undefined) the implementation target. */
export function setTarget(p: Project, target: Target | undefined): void {
  if (target) p.target = target;
  else delete p.target;
}

export function createPackage(p: Project, init: PackageInit = {}): Package {
  const pkg: Package = { name: "New package", origin: "own", source: "local", spec: "", scope: "project", notes: "", ...init, id: uid() };
  p.packages = [...(p.packages ?? []), pkg];
  return pkg;
}

/** Merge `patch` into a package. An explicit `undefined` removes an optional field. Returns null for an unknown id. */
export function updatePackage(p: Project, id: string, patch: PackageInit): Package | null {
  const pkg = packageById(p, id);
  if (!pkg) return null;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (pkg as Record<string, unknown>)[k];
    else (pkg as Record<string, unknown>)[k] = v;
  }
  return pkg;
}

/** Remove a package and every reference to it: node and component packageId, and agent package lists. */
export function deletePackage(p: Project, id: string): boolean {
  if (!packageById(p, id)) return false;
  p.packages = p.packages?.filter((x) => x.id !== id);
  if (!p.packages?.length) delete p.packages;
  for (const g of allGraphs(p)) for (const n of g.nodes) if (n.packageId === id) delete n.packageId;
  for (const c of p.components) if (c.packageId === id) delete c.packageId;
  for (const a of p.agents ?? []) if (a.packages) a.packages = a.packages.filter((x) => x !== id);
  return true;
}

export type PackageUsage = {
  nodes: { graphId: string; nodeId: string }[];
  components: string[];
  agents: string[];
  /** Nodes + components + agents that reference the package. */
  count: number;
};

/** Where a package is referenced. An agent with no package list (all packages) is not counted. */
export function packageUsage(p: Project, id: string): PackageUsage {
  const nodes = allGraphs(p).flatMap((g) => g.nodes.filter((n) => n.packageId === id).map((n) => ({ graphId: g.id, nodeId: n.id })));
  const components = p.components.filter((c) => c.packageId === id).map((c) => c.id);
  const agents = (p.agents ?? []).filter((a) => a.packages?.includes(id)).map((a) => a.id);
  return { nodes, components, agents, count: nodes.length + components.length + agents.length };
}

export function createAgent(p: Project, init: AgentInit = {}): Agent {
  const agent: Agent = { name: "New agent", role: "", graphId: ROOT_ID, notes: "", ...init, id: uid() };
  p.agents = [...(p.agents ?? []), agent];
  return agent;
}

/** Merge `patch` into an agent. An explicit `undefined` removes an optional field. Returns null for an unknown id. */
export function updateAgent(p: Project, id: string, patch: AgentInit): Agent | null {
  const agent = agentById(p, id);
  if (!agent) return null;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (agent as Record<string, unknown>)[k];
    else (agent as Record<string, unknown>)[k] = v;
  }
  return agent;
}

export function deleteAgent(p: Project, id: string): boolean {
  if (!agentById(p, id)) return false;
  p.agents = p.agents?.filter((x) => x.id !== id);
  if (!p.agents?.length) delete p.agents;
  return true;
}
