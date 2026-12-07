import { ROOT_ID } from "../../constants";
import { allGraphs, isBoundary, nodeById } from "../../model/graph";
import type { Graph, HarnessNode, Project } from "../../schema";
import type { Issue, IssueCode, Severity } from "../../validate";
import { isPiMapped, isPinnedPackage, PI_PROFILE, piArtifactKind, piEvent, piSkillNameProblem } from "./profile";

const toolName = (n: HarnessNode) => String(n.config.name ?? "").trim();
const isShell = (name: string) => PI_PROFILE.shellTools.includes(name.toLowerCase());
const SANDBOX_NOTE = "Pi has no built-in sandbox; add a sandbox, provision or workspace block that runs in infrastructure";

/** Pi-specific design checks. Silent unless the project targets Pi. `strict` is Implementation mode. */
export function piIssues(p: Project, strict: boolean): Issue[] {
  if (p.target?.runtime !== "pi") return [];
  const issues: Issue[] = [];
  const push = (g: Graph | null, severity: Severity, code: IssueCode, message: string, nodeId: string | null = null) =>
    issues.push({ graphId: g?.id ?? ROOT_ID, severity, code, message, nodeId, edgeId: null });
  const level: Severity = strict ? "error" : "warning";
  const graphs = allGraphs(p);

  // Values of the shared enums that Pi does not have (they exist for other targets).
  const { controlModes, packageSources, packageScopes } = PI_PROFILE;
  const control = p.target.control;
  if (control && !controlModes.includes(control))
    push(null, level, "pi_control_unsupported", `Target control “${control}” does not exist on Pi (use ${controlModes.join(", ")})`);
  for (const a of p.agents ?? []) {
    if (a.control && !controlModes.includes(a.control))
      push(
        graphs.find((x) => x.id === a.graphId) ?? null,
        level,
        "pi_control_unsupported",
        `Agent ${a.name}: control “${a.control}” does not exist on Pi (use ${controlModes.join(", ")})`,
      );
  }
  for (const pk of p.packages ?? []) {
    if (!packageSources.includes(pk.source))
      push(
        null,
        level,
        "pi_source_unsupported",
        `Package ${pk.name}: source “${pk.source}” is not a Pi package source (use ${packageSources.join(", ")})`,
      );
    if (!packageScopes.includes(pk.scope))
      push(
        null,
        level,
        "pi_scope_unsupported",
        `Package ${pk.name}: scope “${pk.scope}” does not exist on Pi (use ${packageScopes.join(", ")})`,
      );
  }

  for (const pk of p.packages ?? []) {
    if (pk.origin === "third-party" && (pk.source === "npm" || pk.source === "git") && !isPinnedPackage(pk))
      push(null, level, "pi_unpinned_package", `Package ${pk.name}: pin a version in the spec (${pk.spec || "empty"})`);
    const used = graphs.some((g) => g.nodes.some((n) => n.packageId === pk.id)) || p.components.some((c) => c.packageId === pk.id);
    const r = pk.resources;
    const listed = !!r && [r.extensions, r.skills, r.prompts, r.themes].some((x) => x?.length);
    if (!used && !listed) push(null, "warning", "pi_package_unused", `Package ${pk.name} has no blocks and lists no resources`);
  }

  const sandboxed = [...graphs.flatMap((g) => g.nodes), ...p.components].some(
    (x) => x.runsIn === "infrastructure" && PI_PROFILE.sandboxTypes.includes(x.type),
  );
  const toolNames = new Set<string>(PI_PROFILE.builtinTools);
  for (const g of graphs) for (const n of g.nodes) if (n.type === "tool" && toolName(n)) toolNames.add(toolName(n));

  for (const g of graphs) {
    for (const n of g.nodes) {
      const kind = piArtifactKind(n);
      if (strict && !n.runsIn && !isBoundary(n) && isPiMapped(n.type))
        push(g, "warning", "pi_runs_in_missing", `${n.label}: set where it runs (agent, controller or infrastructure)`, n.id);
      if (kind === "event-handler") hookIssues(g, n, level, push);
      if (kind === "skill") skillIssues(g, n, strict, push);
      if (kind === "tool") {
        const name = toolName(n);
        if (!name && strict) push(g, "error", "pi_tool_name_missing", `${n.label}: tool name is required`, n.id);
        if (isShell(name) && !sandboxed)
          push(g, level, "pi_unsandboxed_bash", `${n.label}: ${name} can run shell commands. ${SANDBOX_NOTE}`, n.id);
      }
    }
  }

  for (const a of p.agents ?? []) {
    const g = graphs.find((x) => x.id === a.graphId) ?? null;
    for (const raw of a.tools ?? []) {
      const name = raw.trim().replace(/^[+-]/, "");
      if (!name || name.includes("*") || name.startsWith("mcp__")) continue;
      if (!toolNames.has(name))
        push(g, "warning", "pi_agent_unknown_tool", `Agent ${a.name}: tool “${name}” is neither a Pi built-in nor defined by a tool block`);
      if (isShell(name) && !sandboxed) push(g, level, "pi_unsandboxed_bash", `Agent ${a.name}: allows ${name}. ${SANDBOX_NOTE}`);
    }
  }
  return issues;
}

type Push = (g: Graph | null, severity: Severity, code: IssueCode, message: string, nodeId?: string | null) => void;

function hookIssues(g: Graph, n: HarnessNode, level: Severity, push: Push) {
  const phase = String(n.config.phase ?? "").trim();
  if (!phase) {
    if (level === "error") push(g, "error", "pi_unknown_event", `${n.label}: set the Pi event this hook handles`, n.id);
    return;
  }
  const event = piEvent(phase);
  if (!event) {
    push(g, level, "pi_unknown_event", `${n.label}: “${phase}” is not a Pi extension event`, n.id);
    return;
  }
  if (event.effect !== "observe") return;
  for (const e of g.edges) {
    if (e.from.node !== n.id) continue;
    const port = nodeById(g, n.id)
      ?.outputs.find((x) => x.id === e.from.port)
      ?.name.toLowerCase();
    if (port === "block" || port === "modify")
      push(g, "error", "pi_block_on_observe", `${n.label}: ${event.name} is observe-only; its “${port}” output has no effect in Pi`, n.id);
  }
}

function skillIssues(g: Graph, n: HarnessNode, strict: boolean, push: Push) {
  const name = String(n.config.name ?? "").trim();
  const problem = piSkillNameProblem(name);
  if (problem) push(g, name || strict ? "error" : "warning", "pi_skill_name", `${n.label}: skill ${problem}`, n.id);
  const description = String(n.config.description ?? "").trim();
  if (!description)
    push(g, "warning", "pi_skill_description", `${n.label}: skill description is missing; Pi does not load skills without one`, n.id);
  else if (description.length > PI_PROFILE.skillName.descriptionMaxLength)
    push(
      g,
      "error",
      "pi_skill_description",
      `${n.label}: skill description exceeds ${PI_PROFILE.skillName.descriptionMaxLength} characters`,
      n.id,
    );
}
