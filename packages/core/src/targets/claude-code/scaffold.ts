import type { Project } from "../../schema";
import { compare, GENERATED_NOTE, json, LOCK_PATH, lockFile, type ScaffoldFile } from "../shared";
import {
  type CcHook,
  type CcSkill,
  type CcSubagent,
  type ClaudeCodeBuildPlan,
  ccBuildPlan,
  ccBuildPlanMarkdown,
  hooksFor,
  MARKETPLACE_PATH,
  MCP_PATH,
  SETTINGS_PATH,
} from "./plan";
import { CC_PROFILE } from "./profile";

// Scaffold: the files an implementing agent starts from. Pure and deterministic: no timestamps, stable ordering.
// Only documented file formats are written. Free text from the design goes into generated files only as JSON
// values, quoted YAML values or comments (line terminators, also U+2028/2029, are neutralised).

export { MARKETPLACE_PATH, MCP_PATH, SETTINGS_PATH };

const EOL = /\r\n|[\n\r\u2028\u2029]/;
const oneLine = (v: string) => v.replace(/[\r\n\u2028\u2029]+/g, " ").trim();

/** Comment lines for free text in a `prefix`-commented file. */
function comment(textValue: string, prefix = "//", indent = ""): string {
  return textValue
    .replaceAll("*/", "* /")
    .split(EOL)
    .map((l) => `${indent}${prefix} ${l.trimEnd()}`.trimEnd())
    .join("\n");
}
const todo = (label: string, textValue: string, prefix = "//", indent = "") =>
  `${indent}${prefix} TODO: ${oneLine(label)}${textValue.trim() ? `\n${comment(textValue.trim(), prefix, indent)}` : ""}`;

/** A frontmatter value: bare when plain, JSON-quoted (valid YAML) otherwise. */
function fmValue(v: string): string {
  const one = v.replace(/\s+/g, " ").trim();
  return /^[A-Za-z0-9][^:#"'[\]{}&*!|>%@`,]*$/.test(one) && !/\s$/.test(one) ? one : JSON.stringify(one);
}

/** A single-quoted shell word. */
const sq = (v: string) => `'${v.replaceAll("'", "'\\''")}'`;

function skillFile(s: CcSkill): string {
  return [
    "---",
    `name: ${fmValue(s.name)}`,
    ...(s.description ? [`description: ${fmValue(s.description)}`] : []),
    ...(s.whenToUse ? [`when_to_use: ${fmValue(s.whenToUse)}`] : []),
    ...(s.userOnly ? ["disable-model-invocation: true"] : []),
    "---",
    "",
    `# ${oneLine(s.label)}`,
    "",
    ...(s.notes ? [s.notes, ""] : []),
    "TODO: write the instructions for this skill. Name any bundled files with paths relative to this directory.",
    "",
  ].join("\n");
}

function subagentFile(a: CcSubagent): string {
  return [
    "---",
    `name: ${fmValue(a.name)}`,
    `description: ${fmValue(a.description || a.label)}`,
    ...(a.tools.length ? [`tools: ${fmValue(a.tools.join(", "))}`] : []),
    ...(a.model ? [`model: ${fmValue(a.model)}`] : []),
    "---",
    "",
    `# ${oneLine(a.label)}`,
    "",
    ...(a.notes ? [a.notes, ""] : []),
    ...(a.scopeNote ? [`Scope from the design: ${oneLine(a.scopeNote)}`, ""] : []),
    "TODO: write the system prompt for this subagent.",
    "",
  ].join("\n");
}

function hookScript(h: CcHook): string {
  const event = CC_PROFILE.hookEvents.find((e) => e.name === h.event);
  const lines = [
    "#!/usr/bin/env bash",
    comment(GENERATED_NOTE, "#"),
    comment(`Hook: ${oneLine(h.label)}`, "#"),
    comment(`Event: ${h.event ?? "?"}${h.matcher ? `, matcher: ${oneLine(h.matcher)}` : ""}`, "#"),
    comment(
      `This event can block: ${event?.canBlock ? "yes" : "no"}; can modify: ${event?.canModify ? "yes" : "no"}; can add context: ${event?.canAddContext ? "yes" : "no"}.`,
      "#",
    ),
    ...(h.how ? [comment(`Documented behaviour: ${h.how}`, "#")] : []),
    comment(`Input: one JSON object on stdin${event ? ` with ${event.inputFields.join(", ")}` : ""}.`, "#"),
    todo("implement", [h.behavior, h.order ? `Order: ${h.order}` : ""].filter(Boolean).join("\n"), "#"),
    'input="$(cat)"',
    "exit 0",
    "",
  ];
  return lines.join("\n");
}

function controllerData(plan: ClaudeCodeBuildPlan) {
  return {
    agents: plan.agents.map((a) => ({ id: a.id, name: a.name, role: a.role, model: a.model, tools: a.tools })),
    stages: plan.controller.stages.map((s) => ({ label: s.label, type: s.type, notes: s.notes })),
  };
}

function controllerSdk(plan: ClaudeCodeBuildPlan): string {
  const { agents, stages } = controllerData(plan);
  const plugins = plan.controller.pluginDirs.map((path) => ({ type: "local", path }));
  return `${comment(`${GENERATED_NOTE}\nController skeleton, Agent SDK mode (see PLAN.md section 7).`)}
import { query } from "@anthropic-ai/claude-agent-sdk";

export type AgentSpec = { id: string; name: string; role: string; model: string | null; tools: string[] };
export type Stage = { label: string; type: string; notes: string };

export const AGENTS: AgentSpec[] = ${JSON.stringify(agents, null, 2)};

/** Controller blocks in execution order. */
export const STAGES: Stage[] = ${JSON.stringify(stages, null, 2)};

/** Own plugins of this project. */
export const PLUGINS = ${JSON.stringify(plugins, null, 2)} as const;

/**
 * OpenTelemetry variables. Claude Code ignores them in a repository's settings files, so the controller passes them.
 * Credentials never go here; they come from the environment this process was started with.
 */
export const TELEMETRY_ENV: Record<string, string> = ${JSON.stringify(plan.controller.env, null, 2)};

/** Run one prompt as one agent and return the final result text. */
export async function runAgent(agent: AgentSpec, prompt: string, cwd: string = process.cwd()): Promise<string> {
  // Names without a specifier restrict the built-in tools; rules such as Bash(git *) and mcp__ tools are pre-approved instead.
  const builtin = agent.tools.filter((t) => !t.includes("(") && !t.startsWith("mcp__"));
  const approved = agent.tools.filter((t) => t.includes("(") || t.startsWith("mcp__"));
  let result = "";
  for await (const message of query({
    prompt,
    options: {
      cwd,
      // Only the project's settings: the job should not depend on the user's own settings.
      settingSources: ["project"],
      plugins: [...PLUGINS],
      // \`env\` replaces the process environment, so spread it.
      env: { ...process.env, ...TELEMETRY_ENV },
      ...(agent.model ? { model: agent.model } : {}),
      ...(builtin.length ? { tools: builtin } : {}),
      ...(approved.length ? { allowedTools: approved } : {}),
    },
  })) {
    if (message.type === "result" && message.subtype === "success") result = message.result;
  }
  return result;
}

export async function main(): Promise<void> {
  for (const stage of STAGES) {
    // TODO: implement this stage (gates, approvals, retries, merges).
    console.log(\`stage: \${stage.label} (\${stage.type})\`);
  }
}
`;
}

function controllerHeadless(plan: ClaudeCodeBuildPlan): string {
  const { stages } = controllerData(plan);
  const plugins = plan.controller.pluginDirs.flatMap((d) => ["--plugin-dir", sq(d)]);
  const env = Object.entries(plan.controller.env).map(([k, v]) => `export ${k}=${sq(v)}`);
  const cases = plan.agents.map((a) => {
    const builtin = a.tools.filter((t) => !t.includes("(") && !t.startsWith("mcp__"));
    const approved = a.tools.filter((t) => t.includes("(") || t.startsWith("mcp__"));
    const flags = [
      ...(a.model ? ["--model", sq(a.model)] : []),
      ...(builtin.length ? ["--tools", sq(builtin.join(","))] : []),
      ...(approved.length ? ["--allowedTools", sq(approved.join(","))] : []),
      ...plugins,
    ];
    const slug =
      a.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "agent";
    return `    ${slug}) claude -p "$prompt" --output-format stream-json --verbose${flags.length ? ` ${flags.join(" ")}` : ""} ;;`;
  });
  return [
    "#!/usr/bin/env bash",
    comment(`${GENERATED_NOTE}\nController skeleton, headless mode (see PLAN.md section 7).`, "#"),
    "set -euo pipefail",
    "",
    comment("OpenTelemetry variables are ignored in project settings; set them here. Credentials come from the caller's environment.", "#"),
    ...(env.length ? env : ["# (no telemetry blocks in the design)"]),
    "",
    comment("Controller blocks in execution order:", "#"),
    ...stages.map((s, i) => comment(`${i + 1}. ${oneLine(s.label)} (${oneLine(s.type)})`, "#")),
    "",
    comment(
      "Usage: run_agent <agent> <prompt>. Prints the stream-json lines; the last one should be the result message (check headless.md).",
      "#",
    ),
    "run_agent() {",
    '  local agent="$1" prompt="$2"',
    '  case "$agent" in',
    ...cases,
    '    *) echo "unknown agent: $agent" >&2; return 1 ;;',
    "  esac",
    "}",
    "",
    "# TODO: implement the stages (gates, approvals, retries, merges) around run_agent.",
    'echo "controller skeleton: nothing to run yet" >&2',
    "",
  ].join("\n");
}

function controllerReadme(plan: ClaudeCodeBuildPlan): string {
  const c = plan.controller;
  return [
    "# Controller",
    "",
    GENERATED_NOTE,
    "",
    `Control modes: ${c.modes.join(", ") || "none"}`,
    "",
    "## How to drive Claude Code",
    "",
    ...(c.guidance.length ? c.guidance.map((g) => `- ${g}`) : ["- No code-driven control mode."]),
    "",
    "## Stages (in order)",
    "",
    ...(c.stages.length
      ? c.stages.map((s, i) => `${i + 1}. ${s.label} (${s.type})${s.notes ? `: ${s.notes.replace(/\s+/g, " ")}` : ""}`)
      : ["None."]),
    "",
    "## Agents",
    "",
    ...(plan.agents.length
      ? plan.agents.map(
          (a) =>
            `- ${a.name} (${a.control}): ${a.role || "no role"}; model ${a.model ?? "default"}; tools ${a.tools.join(", ") || "defaults"}`,
        )
      : ["None."]),
    "",
  ].join("\n");
}

/** The files to start an implementation from. Sorted by path. */
export function ccScaffold(p: Project): ScaffoldFile[] {
  const plan = ccBuildPlan(p);
  const files: ScaffoldFile[] = [];
  const add = (path: string, content: string) => files.push({ path, content });

  add("PLAN.md", ccBuildPlanMarkdown(plan));
  add(SETTINGS_PATH, json(plan.settings.content));
  add(LOCK_PATH, lockFile(p, plan));

  const mcpFor = (owner: string) => {
    const servers = plan.mcpServers.filter((m) => m.owner === owner && m.entry);
    return servers.length ? json({ mcpServers: Object.fromEntries(servers.map((m) => [m.name, m.entry])) }) : null;
  };
  const projectMcp = mcpFor("project");
  if (projectMcp) add(MCP_PATH, projectMcp);

  for (const h of plan.hooks) if (h.script && h.entry) add(h.script, hookScript(h));
  for (const s of plan.skills) if (s.dir) add(`${s.dir}/SKILL.md`, skillFile(s));
  for (const a of plan.subagents) if (a.file) add(a.file, subagentFile(a));

  for (const f of plan.memoryFiles) {
    const body = f.sources.map((x) => `## ${oneLine(x.label)}\n\n${x.text || "TODO: write this section."}\n`).join("\n");
    add(f.path, `# ${f.path.split("/").pop()}\n\n${body}`);
  }

  for (const x of plan.plugins) {
    add(`${x.dir}/.claude-plugin/plugin.json`, json({ name: x.slug, ...(x.notes ? { description: oneLine(x.notes) } : {}) }));
    const hooks = hooksFor(plan.hooks, x.slug);
    if (Object.keys(hooks).length) add(`${x.dir}/hooks/hooks.json`, json({ hooks }));
    const mcp = mcpFor(x.slug);
    if (mcp) add(`${x.dir}/.mcp.json`, mcp);
  }
  if (plan.install.localMarketplace) {
    const m = plan.install.localMarketplace;
    add(m.path, json({ name: m.name, owner: { name: plan.summary.name }, plugins: m.plugins }));
  }

  const modes = plan.controller.modes;
  if (plan.controller.stages.length || modes.some((m) => m === "sdk" || m === "headless")) {
    add("controller/README.md", controllerReadme(plan));
    if (modes.includes("sdk")) add("controller/sdk.ts", controllerSdk(plan));
    if (modes.includes("headless")) add("controller/headless.sh", controllerHeadless(plan));
  }

  return files.sort((a, b) => compare(a.path, b.path));
}
