import { ROOT_ID } from "../../constants";
import { allGraphs, nodeById } from "../../model/graph";
import type { Graph, HarnessNode, Project } from "../../schema";
import type { Issue, IssueCode, Severity } from "../../validate";
import {
  CC_PROFILE,
  ccArtifactKind,
  ccEvent,
  ccPluginNameProblem,
  ccPluginSpec,
  ccSkillNameProblem,
  ccSlug,
  isPinnedPlugin,
} from "./profile";

const SANDBOX_NOTE = "Claude Code's sandbox is off by default; add a sandbox block (it writes sandbox.enabled to the settings)";

/** The permission lines of a policy or guardrail block: only lines with an allow:/ask:/deny: prefix count, the rest is prose. */
export function permissionLines(n: Pick<HarnessNode, "config">): { effect: "allow" | "ask" | "deny"; rule: string }[] {
  const out: { effect: "allow" | "ask" | "deny"; rule: string }[] = [];
  const text = [n.config.rules, n.config.threats, n.config.action].map((x) => String(x ?? "")).join("\n");
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(allow|ask|deny)\s*:\s*(.+?)\s*$/i.exec(raw);
    if (m?.[1] && m[2]) out.push({ effect: m[1].toLowerCase() as "allow" | "ask" | "deny", rule: m[2] });
  }
  return out;
}

/** Why a permission rule is not valid (`Tool` or `Tool(specifier)`, documented tool names), or null. */
export function permissionRuleProblem(rule: string): string | null {
  const m = /^([A-Za-z][A-Za-z0-9_*]*)(?:\(([\s\S]*)\))?$/.exec(rule);
  if (!m?.[1]) return "must be Tool or Tool(specifier)";
  const tool = m[1];
  if (tool.startsWith("mcp__"))
    return m[2] !== undefined ? "mcp__ rules take no parentheses; Claude Code skips them in settings files" : null;
  if (!CC_PROFILE.builtinTools.includes(tool)) return `“${tool}” is not a documented Claude Code tool`;
  return null;
}

/** The tool name of a tool entry such as `Bash(git *)`. */
export const toolNameOf = (raw: string): string => raw.trim().replace(/^[+-]/, "").replace(/\(.*$/, "").trim();
export const isShellTool = (raw: string): boolean => CC_PROFILE.shellTools.includes(toolNameOf(raw));

/** Claude Code design checks. Silent unless the project targets Claude Code. `strict` is Implementation mode. */
export function ccIssues(p: Project, strict: boolean): Issue[] {
  if (p.target?.runtime !== "claude-code") return [];
  const issues: Issue[] = [];
  const push = (g: Graph | null, severity: Severity, code: IssueCode, message: string, nodeId: string | null = null) =>
    issues.push({ graphId: g?.id ?? ROOT_ID, severity, code, message, nodeId, edgeId: null });
  const level: Severity = strict ? "error" : "warning";
  const graphs = allGraphs(p);
  const { controlModes, packageSources, packageScopes } = CC_PROFILE;

  const control = p.target.control;
  if (control && !controlModes.includes(control))
    push(
      null,
      level,
      "cc_control_unsupported",
      `Target control “${control}” does not exist on Claude Code (use ${controlModes.join(", ")})`,
    );
  for (const a of p.agents ?? []) {
    if (a.control && !controlModes.includes(a.control))
      push(
        graphs.find((x) => x.id === a.graphId) ?? null,
        level,
        "cc_control_unsupported",
        `Agent ${a.name}: control “${a.control}” does not exist on Claude Code (use ${controlModes.join(", ")})`,
      );
  }

  for (const pk of p.packages ?? []) {
    if (!packageSources.includes(pk.source))
      push(
        null,
        level,
        "cc_source_unsupported",
        `Package ${pk.name}: source “${pk.source}” is not a Claude Code plugin source (use ${packageSources.join(", ")})`,
      );
    if (!packageScopes.includes(pk.scope))
      push(
        null,
        level,
        "cc_scope_unsupported",
        `Package ${pk.name}: scope “${pk.scope}” does not exist on Claude Code (use ${packageScopes.join(", ")})`,
      );
    if (pk.origin === "own") {
      const problem = ccPluginNameProblem(ccSlug(pk.name));
      if (problem) push(null, level, "cc_plugin_name", `Package ${pk.name}: plugin ${problem}; \`claude plugin validate\` rejects it`);
    } else if (pk.source === "marketplace") {
      const spec = ccPluginSpec(pk.spec);
      if (!spec) push(null, level, "cc_plugin_name", `Package ${pk.name}: spec must be <plugin>@<marketplace> (${pk.spec || "empty"})`);
      else {
        const problem = ccPluginNameProblem(spec.plugin);
        if (problem) push(null, level, "cc_plugin_name", `Package ${pk.name}: plugin ${problem}; \`claude plugin validate\` rejects it`);
      }
      if (!isPinnedPlugin(pk))
        push(
          null,
          level,
          "cc_unpinned_package",
          `Package ${pk.name}: pin the marketplace to a tag or commit (marketplace “${pk.marketplace || "empty"}”)`,
        );
    }
  }

  const nodes = graphs.flatMap((g) => g.nodes.map((n) => [g, n] as const));
  const sandboxed = [...nodes.map(([, n]) => n), ...p.components].some((x) => ccArtifactKind(x) === "sandbox");
  const memoryFiles = [...nodes.map(([, n]) => n), ...p.components].filter((x) => ccArtifactKind(x) === "memory-file");
  const hasClaudeMd = memoryFiles.some((x) => /CLAUDE(\.local)?\.md$/.test(String(x.config.file ?? "").trim()));

  for (const [g, n] of nodes) {
    const kind = ccArtifactKind(n);
    if (kind === "hook") hookIssues(g, n, level, push);
    if (kind === "skill") skillIssues(g, n, push);
    if (kind === "subagent" && !String(n.config.role ?? "").trim())
      push(
        g,
        level,
        "cc_subagent_description",
        `${n.label}: a subagent needs a description (the role field); Claude Code requires it`,
        n.id,
      );
    if (kind === "permission-rules") {
      for (const { rule } of permissionLines(n)) {
        const problem = permissionRuleProblem(rule);
        if (problem) push(g, level, "cc_permission_syntax", `${n.label}: rule “${rule}” ${problem}`, n.id);
      }
    }
    if (n.type === "tool" && n.runsIn !== "controller" && n.runsIn !== "infrastructure")
      push(
        g,
        level,
        "cc_tool_registration",
        `${n.label}: Claude Code has no API to register a tool. Provide it from an MCP server (an mcp block) or the Agent SDK`,
        n.id,
      );
    if (kind === "memory-file" && /AGENTS\.md$/.test(String(n.config.file ?? "").trim()) && hasClaudeMd)
      push(
        g,
        "warning",
        "cc_agents_md_hidden",
        `${n.label}: AGENTS.md is read only when no CLAUDE.md exists; the CLAUDE.md block hides it`,
        n.id,
      );
  }

  // tools-reference.md: Glob and Grep are absent by default on macOS, Linux and WSL; a subagent that lists them and leaves out Bash gets them back.
  const absentTools = (g: Graph | null, who: string, tools: readonly string[], nodeId: string | undefined) => {
    const names = tools.map((t) => toolNameOf(t));
    if (!names.includes("Bash")) return;
    for (const name of new Set(names.filter((t) => CC_PROFILE.absentByDefaultTools.includes(t))))
      push(
        g,
        "warning",
        "cc_tool_absent_by_default",
        `${who}: ${name} is absent by default on macOS, Linux and WSL and is not restored while Bash is listed. Search with Bash (find, grep) instead`,
        nodeId,
      );
  };

  for (const a of p.agents ?? []) {
    const g = graphs.find((x) => x.id === a.graphId) ?? null;
    absentTools(g, `Agent ${a.name}`, a.tools ?? [], undefined);
    for (const raw of a.tools ?? []) {
      const name = toolNameOf(raw);
      if (!name || name.includes("*") || name.startsWith("mcp__")) continue;
      if (!CC_PROFILE.builtinTools.includes(name))
        push(g, "warning", "cc_agent_unknown_tool", `Agent ${a.name}: tool “${name}” is not a documented Claude Code built-in tool`);
      if (isShellTool(name) && !sandboxed) push(g, level, "cc_unsandboxed_shell", `Agent ${a.name}: allows ${name}. ${SANDBOX_NOTE}`);
    }
  }
  for (const [g, n] of nodes) {
    if (ccArtifactKind(n) !== "subagent") continue;
    const tools = String(n.config.scope ?? "")
      .split(/[,\n]/)
      .map((x) => toolNameOf(x))
      .filter(Boolean);
    absentTools(g, n.label, tools, n.id);
    if (tools.some((t) => isShellTool(t)) && !sandboxed)
      push(g, level, "cc_unsandboxed_shell", `${n.label}: allows a shell tool. ${SANDBOX_NOTE}`, n.id);
  }
  return issues;
}

type Push = (g: Graph | null, severity: Severity, code: IssueCode, message: string, nodeId?: string | null) => void;

function hookIssues(g: Graph, n: HarnessNode, level: Severity, push: Push) {
  const phase = String(n.config.phase ?? "").trim();
  const event = ccEvent(phase);
  if (!phase) {
    if (level === "error") push(g, "error", "cc_unknown_event", `${n.label}: set the Claude Code hook event this hook handles`, n.id);
  } else if (!event) push(g, level, "cc_unknown_event", `${n.label}: “${phase}” is not a Claude Code hook event`, n.id);

  const handler = String(n.config.handler ?? "").trim();
  const handlerTypes = CC_PROFILE.hookHandlerTypes.map((h) => h.type);
  const target = String(n.config.target ?? "").trim();
  const behavior = String(n.config.behavior ?? "").trim();
  if (!handler) push(g, level, "cc_handler_missing", `${n.label}: set the handler type (${handlerTypes.join(", ")})`, n.id);
  else if (!handlerTypes.includes(handler))
    push(g, level, "cc_handler_missing", `${n.label}: “${handler}” is not a hook handler type (use ${handlerTypes.join(", ")})`, n.id);
  else if (handler === "http" && !/^https?:\/\/\S+$/.test(target))
    push(g, level, "cc_handler_missing", `${n.label}: an http handler needs a URL in the target field`, n.id);
  else if (handler === "mcp_tool" && !/^[^:\s]+:[^:\s]+$/.test(target))
    push(g, level, "cc_handler_missing", `${n.label}: an mcp_tool handler needs server:tool in the target field`, n.id);
  else if ((handler === "prompt" || handler === "agent") && !behavior)
    push(g, level, "cc_handler_missing", `${n.label}: a ${handler} handler needs its prompt in the behavior field`, n.id);

  if (!event) return;
  if (event.matcher === null && String(n.config.matcher ?? "").trim())
    push(g, level, "cc_matcher_unsupported", `${n.label}: ${event.name} has no matcher; Claude Code ignores it silently`, n.id);
  for (const e of g.edges) {
    if (e.from.node !== n.id) continue;
    const port = nodeById(g, n.id)
      ?.outputs.find((x) => x.id === e.from.port)
      ?.name.toLowerCase();
    if (port === "block" && !event.canBlock)
      push(
        g,
        "error",
        "cc_block_unsupported",
        `${n.label}: ${event.name} cannot block; its “block” output has no effect in Claude Code`,
        n.id,
      );
    if (port === "modify" && !event.canModify && !event.canAddContext)
      push(
        g,
        "error",
        "cc_block_unsupported",
        `${n.label}: ${event.name} cannot change or add to anything; its “modify” output has no effect in Claude Code`,
        n.id,
      );
  }
}

function skillIssues(g: Graph, n: HarnessNode, push: Push) {
  const name = String(n.config.name ?? "").trim();
  const problem = name ? ccSkillNameProblem(name) : null;
  if (problem) push(g, "error", "cc_skill_name", `${n.label}: skill ${problem}`, n.id);
  const description = String(n.config.description ?? "").trim();
  if (!description)
    push(g, "warning", "cc_skill_description", `${n.label}: skill description is missing; Claude Code lists skills by it`, n.id);
  else if (description.length + String(n.config.activation ?? "").trim().length > 1536)
    push(
      g,
      "warning",
      "cc_skill_description",
      `${n.label}: description and when-to-use are cut at 1,536 characters in the skill listing`,
      n.id,
    );
}
