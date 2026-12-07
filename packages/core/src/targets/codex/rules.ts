import { ROOT_ID } from "../../constants";
import { allGraphs, nodeById } from "../../model/graph";
import type { Graph, HarnessNode, Project } from "../../schema";
import type { Issue, IssueCode, Severity } from "../../validate";
import {
  CODEX_PROFILE,
  codexArtifactKind,
  codexEvent,
  codexEventNear,
  codexHandlerType,
  codexMarketplace,
  codexPluginNameProblem,
  codexPluginSpec,
  codexSkillNameProblem,
  isPinnedCodexPlugin,
} from "./profile";

// Text conventions in block fields are a proposal by Claude: a line `prompt: git push` in a policy or guardrail block
// becomes a prefix_rule; a line `sandbox_mode: workspace-write` or `approval_policy: on-request` in a policy, guardrail
// or sandbox block becomes a project config key. Lines without such a prefix are prose and are never written anywhere.

export type RuleDecision = "allow" | "prompt" | "forbidden";
export type ExecRuleLine = { decision: RuleDecision; command: string; justification: string; raw: string };

const DECISIONS: Record<string, RuleDecision> = { allow: "allow", prompt: "prompt", forbid: "forbidden", forbidden: "forbidden" };
const WRONG_DECISION: Record<string, string> = { deny: "forbid", ask: "prompt" };

const textOf = (n: Pick<HarnessNode, "config">, keys: string[]) => keys.map((k) => String(n.config[k] ?? "")).join("\n");
const RULE_FIELDS = ["rules", "threats", "action"];
const SETTING_FIELDS = ["rules", "threats", "action", "environment", "limits"];

/** The execpolicy lines of a policy or guardrail block: `allow|prompt|forbid: <command prefix> [# justification]`. */
export function execRuleLines(n: Pick<HarnessNode, "config">): ExecRuleLine[] {
  const out: ExecRuleLine[] = [];
  for (const raw of textOf(n, RULE_FIELDS).split(/\r?\n/)) {
    const m = /^\s*(allow|prompt|forbid|forbidden)\s*:\s*(.*?)\s*$/i.exec(raw);
    const decision = m?.[1] ? DECISIONS[m[1].toLowerCase()] : undefined;
    if (!m || !decision) continue;
    const [command = "", ...why] = (m[2] ?? "").split(/\s+#\s+/);
    out.push({ decision, command: command.trim(), justification: why.join(" # ").trim(), raw: raw.trim() });
  }
  return out;
}

/** Lines that use another tool's keywords (deny:, ask:); reported so they are not mistaken for rules. */
export function foreignRuleLines(n: Pick<HarnessNode, "config">): string[] {
  return textOf(n, RULE_FIELDS)
    .split(/\r?\n/)
    .filter((l) => {
      const k = /^\s*([a-z]+)\s*:/i.exec(l)?.[1]?.toLowerCase();
      return k !== undefined && k in WRONG_DECISION;
    })
    .map((l) => l.trim());
}

/** The pattern of a rule line: one entry per word; `a|b` is a union at that position. Null when the command is empty or malformed. */
export function execPattern(command: string): string[][] | null {
  const words = command.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pattern = words.map((w) => w.split("|"));
  return pattern.every((alts) => alts.every((a) => a.length > 0 && !/["'\\]/.test(a))) ? pattern : null;
}

/** Why a rule line is not valid, or null. */
export function execRuleProblem(line: ExecRuleLine): string | null {
  if (!line.command) return "has no command to match";
  if (!execPattern(line.command))
    return "has an empty alternative or a quote or backslash in the command; use plain words, with | between alternatives";
  return null;
}

export type SettingKey = "sandbox_mode" | "approval_policy" | "network_access";
const SETTING_KEYS = new Set<string>(["sandbox_mode", "approval_policy", "network_access"]);

/** `sandbox_mode`, `approval_policy` and `network_access` lines of a policy, guardrail or sandbox block. */
export function settingLines(n: Pick<HarnessNode, "config">): { key: SettingKey; value: string }[] {
  const out: { key: SettingKey; value: string }[] = [];
  for (const raw of textOf(n, SETTING_FIELDS).split(/\r?\n/)) {
    const m = /^\s*([a-z_]+)\s*:\s*(\S+)\s*$/.exec(raw);
    if (m?.[1] && m[2] && SETTING_KEYS.has(m[1])) out.push({ key: m[1] as SettingKey, value: m[2] });
  }
  return out;
}

const SETTING_KINDS = new Set(["exec-rules", "sandbox"]);

/** The declared values of a setting across a project's blocks, in order of appearance. */
export function declaredSettings(items: { type: string; config: HarnessNode["config"]; runsIn?: HarnessNode["runsIn"] | null }[]) {
  const out: { key: SettingKey; value: string; node: (typeof items)[number] }[] = [];
  for (const i of items) if (SETTING_KINDS.has(codexArtifactKind(i))) for (const s of settingLines(i)) out.push({ ...s, node: i });
  return out;
}

/** Why an approval_policy value does not work in project config, or null. `granular` is a table, not a plain value. */
export function approvalProblem(value: string): string | null {
  const { values, removed } = CODEX_PROFILE.approvalPolicies;
  if (values.includes(value)) return value === "granular" ? "granular is a table (granular = { … }); write on-request or never here" : null;
  if (removed.includes(value))
    return `“${value}” is no longer supported: Codex rejects it at startup (use ${values.filter((v) => v !== "granular").join(" or ")})`;
  return `“${value}” is not an approval policy (use ${values.filter((v) => v !== "granular").join(" or ")})`;
}

export const sandboxProblem = (value: string): string | null =>
  CODEX_PROFILE.sandboxModes.modes.includes(value)
    ? null
    : `“${value}” is not a sandbox mode (use ${CODEX_PROFILE.sandboxModes.modes.join(", ")})`;

/** Whether a matcher is a valid pattern: only [A-Za-z0-9_|] is an exact list, anything else is a regex that must compile. */
export function matcherProblem(matcher: string): string | null {
  if (!matcher || matcher === "*" || /^[A-Za-z0-9_|]+$/.test(matcher)) return null;
  try {
    new RegExp(matcher);
    return null;
  } catch {
    return `“${matcher}” is not a valid regular expression; Codex skips the hook group with a warning`;
  }
}

/** Codex design checks. Silent unless the project targets Codex. `strict` is Implementation mode. */
export function codexIssues(p: Project, strict: boolean): Issue[] {
  if (p.target?.runtime !== "codex") return [];
  const issues: Issue[] = [];
  const push = (g: Graph | null, severity: Severity, code: IssueCode, message: string, nodeId: string | null = null) =>
    issues.push({ graphId: g?.id ?? ROOT_ID, severity, code, message, nodeId, edgeId: null });
  const level: Severity = strict ? "error" : "warning";
  const graphs = allGraphs(p);
  const { controlModes, packageSources, packageScopes } = CODEX_PROFILE;

  const control = p.target.control;
  if (control && !controlModes.includes(control))
    push(null, level, "codex_control_unsupported", `Target control “${control}” does not exist on Codex (use ${controlModes.join(", ")})`);
  for (const a of p.agents ?? [])
    if (a.control && !controlModes.includes(a.control))
      push(
        graphs.find((x) => x.id === a.graphId) ?? null,
        level,
        "codex_control_unsupported",
        `Agent ${a.name}: control “${a.control}” does not exist on Codex (use ${controlModes.join(", ")})`,
      );

  for (const pk of p.packages ?? []) {
    if (!packageSources.includes(pk.source))
      push(
        null,
        level,
        "codex_source_unsupported",
        `Package ${pk.name}: source “${pk.source}” is not a Codex plugin source (use ${packageSources.join(", ")})`,
      );
    if (!packageScopes.includes(pk.scope))
      push(
        null,
        level,
        "codex_scope_unsupported",
        `Package ${pk.name}: scope “${pk.scope}” does not exist on Codex (use ${packageScopes.join(", ")})`,
      );
    if (pk.origin === "third-party" && pk.source === "marketplace") {
      const spec = codexPluginSpec(pk.spec);
      if (!spec) push(null, level, "codex_plugin_name", `Package ${pk.name}: spec must be <plugin>@<marketplace> (${pk.spec || "empty"})`);
      else {
        const problem = codexPluginNameProblem(spec.plugin);
        if (problem) push(null, level, "codex_plugin_name", `Package ${pk.name}: plugin ${problem}`);
      }
      if (pk.marketplace?.trim() && !codexMarketplace(pk.marketplace))
        push(
          null,
          level,
          "codex_unpinned_package",
          `Package ${pk.name}: marketplace “${pk.marketplace}” must be github:owner/repo@ref or <git url>#ref`,
        );
      else if (!isPinnedCodexPlugin(pk))
        push(
          null,
          level,
          "codex_unpinned_package",
          `Package ${pk.name}: pin the marketplace to a tag or commit (marketplace “${pk.marketplace || "empty"}”); \`codex plugin add\` takes no version`,
        );
    }
  }

  const nodes = graphs.flatMap((g) => g.nodes.map((n) => [g, n] as const));
  const all = [...nodes.map(([, n]) => n), ...p.components];
  const settings = declaredSettings(all);
  const approval = settings.find((s) => s.key === "approval_policy")?.value;
  const sandbox = settings.find((s) => s.key === "sandbox_mode")?.value;

  for (const [g, n] of nodes) {
    const kind = codexArtifactKind(n);
    if (kind === "hook") hookIssues(g, n, level, push);
    if (kind === "skill") skillIssues(g, n, push);
    if (kind === "subagent" && !String(n.config.role ?? "").trim())
      push(
        g,
        level,
        "codex_agent_description",
        `${n.label}: a subagent needs a description (the role field); Codex requires it in the agent file`,
        n.id,
      );
    if (kind === "exec-rules") {
      for (const line of execRuleLines(n)) {
        const problem = execRuleProblem(line);
        if (problem) push(g, level, "codex_rule_syntax", `${n.label}: rule “${line.raw}” ${problem}`, n.id);
      }
      for (const line of foreignRuleLines(n))
        push(g, level, "codex_rule_syntax", `${n.label}: “${line}” is not a Codex rule keyword (use allow, prompt or forbid)`, n.id);
    }
    if (kind === "exec-rules" || kind === "sandbox") {
      for (const s of settingLines(n)) {
        const problem = s.key === "approval_policy" ? approvalProblem(s.value) : s.key === "sandbox_mode" ? sandboxProblem(s.value) : null;
        if (problem)
          push(
            g,
            level,
            s.key === "approval_policy" ? "codex_approval_unsupported" : "codex_sandbox_unsupported",
            `${n.label}: ${s.key} ${problem}`,
            n.id,
          );
      }
    }
    if ((kind === "gateway" || kind === "telemetry") && n.runsIn !== "infrastructure")
      push(
        g,
        level,
        "codex_user_only_key",
        `${n.label}: ${kind === "gateway" ? "model_provider(s) and openai_base_url" : "otel"} are user-only keys; Codex strips them from a project's .codex/config.toml. Set “runs in” to infrastructure so the plan puts them in user-level config`,
        n.id,
      );
    if (n.type === "tool" && n.runsIn !== "controller" && n.runsIn !== "infrastructure")
      push(
        g,
        level,
        "codex_tool_registration",
        `${n.label}: Codex has no API to register a tool. Provide it from an MCP server (an mcp block) or a skill with scripts`,
        n.id,
      );
    if (kind === "instructions-file" || n.type === "instructions" || n.type === "prompt") {
      const file = String(n.config.file ?? "").trim();
      if (
        file &&
        file !== "AGENTS.md" &&
        (n.type === "instructions" || n.type === "prompt") &&
        n.runsIn !== "controller" &&
        n.runsIn !== "infrastructure"
      )
        push(
          g,
          "warning",
          "codex_context_file",
          `${n.label}: Codex reads AGENTS.md; “${file}” is not read (the plan uses AGENTS.md)`,
          n.id,
        );
    }
  }

  if (approval === "never" && (!sandbox || sandbox === "danger-full-access"))
    push(
      null,
      level,
      "codex_unsandboxed_shell",
      `approval_policy never ${sandbox ? "with sandbox_mode danger-full-access" : "and no sandbox_mode"}: Codex runs shell commands with no approval and no boundary. Declare sandbox_mode workspace-write (or read-only) in a sandbox block`,
    );
  return issues;
}

type Push = (g: Graph | null, severity: Severity, code: IssueCode, message: string, nodeId?: string | null) => void;

function hookIssues(g: Graph, n: HarnessNode, level: Severity, push: Push) {
  const phase = String(n.config.phase ?? "").trim();
  const event = codexEvent(phase);
  if (!phase) push(g, level, "codex_unknown_event", `${n.label}: set the Codex hook event this hook handles`, n.id);
  else if (!event) {
    const near = codexEventNear(phase);
    push(
      g,
      level,
      "codex_unknown_event",
      `${n.label}: “${phase}” is not a Codex hook event${near ? ` (did you mean ${near}?)` : ""}; Codex drops an unknown event silently, without a warning`,
      n.id,
    );
  }

  const handler = String(n.config.handler ?? "").trim();
  const types = CODEX_PROFILE.hookHandlerTypes;
  const target = String(n.config.target ?? "").trim();
  const info = codexHandlerType(handler);
  if (!handler)
    push(
      g,
      level,
      "codex_handler_missing",
      `${n.label}: set the handler type (${types
        .filter((t) => t.runs)
        .map((t) => t.type)
        .join(", ")})`,
      n.id,
    );
  else if (!info)
    push(
      g,
      level,
      "codex_handler_missing",
      `${n.label}: “${handler}” is not a Codex hook handler type (use ${types.map((t) => t.type).join(", ")})`,
      n.id,
    );
  else if (!info.runs)
    push(
      g,
      level,
      "codex_handler_skipped",
      `${n.label}: Codex skips ${handler} hooks at load (“not supported yet”); use a command or mcp_tool handler`,
      n.id,
    );
  else if (handler === "mcp_tool" && !/^[^:\s]+:[^:\s]+$/.test(target))
    push(g, level, "codex_handler_missing", `${n.label}: an mcp_tool handler needs server:tool in the target field`, n.id);
  else if (handler === "mcp_tool" && phase === "SessionEnd")
    push(
      g,
      level,
      "codex_handler_skipped",
      `${n.label}: Codex does not run mcp_tool hooks on SessionEnd (warned and skipped); use a command handler`,
      n.id,
    );

  if (!event) return;
  const matcher = String(n.config.matcher ?? "").trim();
  if (event.matcher === null && matcher)
    push(g, level, "codex_matcher_unsupported", `${n.label}: ${event.name} has no matcher; Codex ignores it`, n.id);
  else {
    const bad = matcherProblem(matcher);
    if (bad) push(g, level, "codex_matcher_unsupported", `${n.label}: matcher ${bad}`, n.id);
  }
  for (const e of g.edges) {
    if (e.from.node !== n.id) continue;
    const port = nodeById(g, n.id)
      ?.outputs.find((x) => x.id === e.from.port)
      ?.name.toLowerCase();
    if (port === "block" && !event.canBlock)
      push(
        g,
        "error",
        "codex_block_unsupported",
        `${n.label}: ${event.name} cannot block${event.blockEffect === "feedback-after-action" ? " (it only replaces the tool result with feedback after the tool ran)" : ""}; its “block” output has no effect in Codex`,
        n.id,
      );
    if (port === "modify" && !event.canModify && !event.canAddContext)
      push(
        g,
        "error",
        "codex_block_unsupported",
        `${n.label}: ${event.name} cannot change or add to anything; its “modify” output has no effect in Codex`,
        n.id,
      );
  }
}

function skillIssues(g: Graph, n: HarnessNode, push: Push) {
  const name = String(n.config.name ?? "").trim();
  const problem = name ? codexSkillNameProblem(name) : null;
  if (problem) push(g, "error", "codex_skill_name", `${n.label}: skill ${problem}`, n.id);
  if (!String(n.config.description ?? "").trim())
    push(
      g,
      "warning",
      "codex_skill_description",
      `${n.label}: SKILL.md needs a description; Codex requires name and description and matches skills by it`,
      n.id,
    );
}
