import { stringify } from "smol-toml";
import type { Project } from "../../schema";
import { compare, GENERATED_NOTE, json, LOCK_PATH, lockFile, type ScaffoldFile } from "../shared";
import {
  CONFIG_PATH,
  type CodexBuildPlan,
  type CodexHook,
  type CodexSkill,
  type CodexSubagent,
  codexBuildPlan,
  codexBuildPlanMarkdown,
  HOOKS_PATH,
  hooksFor,
  INSTRUCTIONS_PATH,
  MARKETPLACE_PATH,
  RULES_PATH,
  rulesFileText,
} from "./plan";
import { CODEX_PROFILE } from "./profile";

// Scaffold: the files an implementing agent starts from. Pure and deterministic: no timestamps, stable ordering.
// Free text from the design goes into generated files only as TOML or JSON values (serialised by a library), quoted
// YAML values or comments (line terminators, also U+2028/2029, are neutralised). Hooks are written to hooks.json only;
// inline [hooks] tables in config.toml are never written, because both together load both and warn.
// Never written: the user-only keys, trust entries, credentials.

export { CONFIG_PATH, HOOKS_PATH, INSTRUCTIONS_PATH, MARKETPLACE_PATH, RULES_PATH };

const EOL = /\r\n|[\n\r\u2028\u2029]/;
const oneLine = (v: string) => v.replace(/[\r\n\u2028\u2029]+/g, " ").trim();

/** Comment lines for free text in a `prefix`-commented file. */
function comment(textValue: string, prefix = "#", indent = ""): string {
  return textValue
    .split(EOL)
    .map((l) => `${indent}${prefix} ${l.trimEnd()}`.trimEnd())
    .join("\n");
}
const todo = (label: string, textValue: string, prefix = "#") =>
  `${prefix} TODO: ${oneLine(label)}${textValue.trim() ? `\n${comment(textValue.trim(), prefix)}` : ""}`;

/** A frontmatter value: bare when plain, JSON-quoted (valid YAML) otherwise. */
function fmValue(v: string): string {
  const one = v.replace(/\s+/g, " ").trim();
  return /^[A-Za-z0-9][^:#"'[\]{}&*!|>%@`,]*$/.test(one) && !/\s$/.test(one) ? one : JSON.stringify(one);
}

/** A single-quoted shell word. */
const sq = (v: string) => `'${v.replaceAll("'", "'\\''")}'`;

export const tomlText = (v: object): string => `${stringify(v).trimEnd()}\n`;

function skillFile(s: CodexSkill): string {
  return [
    "---",
    `name: ${fmValue(s.name)}`,
    `description: ${fmValue(s.description || s.label)}`,
    "---",
    "",
    `# ${oneLine(s.label)}`,
    "",
    ...(s.notes ? [s.notes, ""] : []),
    "TODO: write the instructions for this skill. Name any bundled files with paths relative to this directory.",
    "",
  ].join("\n");
}

/** agents/openai.yaml of a skill a person invokes explicitly (a command block): no implicit invocation. */
const skillMeta = (): string => "policy:\n  allow_implicit_invocation: false\n";

function agentFile(a: CodexSubagent): string {
  const instructions = [
    `TODO: write the developer instructions for ${oneLine(a.label)}.`,
    ...(a.notes ? [a.notes] : []),
    ...(a.scopeNote
      ? [`Scope from the design (Codex agent files have no tool allowlist; this is guidance only): ${oneLine(a.scopeNote)}`]
      : []),
  ].join("\n\n");
  return `${comment(GENERATED_NOTE)}\n${tomlText({
    name: a.name,
    description: a.description || a.label,
    developer_instructions: instructions,
    ...(a.model ? { model: a.model } : {}),
  })}`;
}

function hookScript(h: CodexHook): string {
  const event = CODEX_PROFILE.hookEvents.find((e) => e.name === h.event);
  return [
    "#!/usr/bin/env bash",
    comment(GENERATED_NOTE),
    comment(`Hook: ${oneLine(h.label)}`),
    comment(`Event: ${h.event ?? "?"}${h.matcher ? `, matcher: ${oneLine(h.matcher)}` : ""}`),
    comment(
      `This event can block: ${event?.canBlock ? "yes" : "no"}; can modify: ${event?.canModify ? "yes" : "no"}; can add context: ${event?.canAddContext ? "yes" : "no"}.`,
    ),
    ...(h.how ? [comment(`Documented behaviour: ${h.how}`)] : []),
    comment(`Input: one JSON object on stdin${event ? ` with ${event.inputFields.join(", ")}` : ""}.`),
    ...(event?.outputFields.length ? [comment(`Output fields: ${event.outputFields.join(", ")}.`)] : []),
    comment("Codex runs this hook only after a person has trusted its hash in /hooks, and again after every change to it."),
    todo("implement", [h.behavior, h.order ? `Order: ${h.order}` : ""].filter(Boolean).join("\n")),
    'input="$(cat)"',
    "exit 0",
    "",
  ].join("\n");
}

function controllerData(plan: CodexBuildPlan) {
  return {
    agents: plan.agents.map((a) => ({ id: a.id, name: a.name, role: a.role, model: a.model })),
    stages: plan.controller.stages.map((s) => ({ label: s.label, type: s.type, notes: s.notes })),
  };
}

function controllerSdk(plan: CodexBuildPlan): string {
  const { agents, stages } = controllerData(plan);
  const sandbox = plan.controller.sandboxMode;
  return `${comment(`${GENERATED_NOTE}\nController skeleton, SDK mode (see PLAN.md section 9).`, "//")}
import { Codex } from "@openai/codex-sdk";

export type AgentSpec = { id: string; name: string; role: string; model: string | null };
export type Stage = { label: string; type: string; notes: string };

export const AGENTS: AgentSpec[] = ${JSON.stringify(agents, null, 2)};

/** Controller blocks in execution order. */
export const STAGES: Stage[] = ${JSON.stringify(stages, null, 2)};

const codex = new Codex();

/** Run one prompt as one agent and return the final response text. */
export async function runAgent(agent: AgentSpec, prompt: string, workingDirectory: string = process.cwd()): Promise<string> {
  const thread = codex.startThread({
    workingDirectory,
    ...(agent.model ? { model: agent.model } : {}),
    ${sandbox ? `sandboxMode: ${JSON.stringify(sandbox)},` : "// sandboxMode: not set in the design"}
  });
  const result = await thread.run(prompt);
  return result.finalResponse;
}

export async function main(): Promise<void> {
  for (const stage of STAGES) {
    // TODO: implement this stage (gates, approvals, retries, merges).
    console.log(\`stage: \${stage.label} (\${stage.type})\`);
  }
}
`;
}

function controllerHeadless(plan: CodexBuildPlan): string {
  const { stages } = controllerData(plan);
  const sandbox = plan.controller.sandboxMode;
  return [
    "#!/usr/bin/env bash",
    comment(`${GENERATED_NOTE}\nController skeleton, headless mode (see PLAN.md section 9).`),
    "set -euo pipefail",
    "",
    comment("Credentials come from the caller's environment (CODEX_API_KEY); nothing is written here."),
    "",
    comment("Controller blocks in execution order:"),
    ...stages.map((s, i) => comment(`${i + 1}. ${oneLine(s.label)} (${oneLine(s.type)})`)),
    "",
    comment("Usage: run_agent <prompt>. Prints the JSONL events of `codex exec --json`; read the item.* events and turn.completed."),
    "run_agent() {",
    '  local prompt="$1"',
    `  codex exec --json --strict-config --cd "$PWD"${sandbox ? ` --sandbox ${sq(sandbox)}` : ""} "$prompt"`,
    "}",
    "",
    "# TODO: implement the stages (gates, approvals, retries, merges) around run_agent.",
    'echo "controller skeleton: nothing to run yet" >&2',
    "",
  ].join("\n");
}

function controllerRpc(plan: CodexBuildPlan): string {
  const { stages } = controllerData(plan);
  return `${comment(`${GENERATED_NOTE}\nController skeleton, rpc mode (see PLAN.md section 9).`, "//")}
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

// \`codex app-server\` speaks JSON-RPC 2.0 as JSON lines on stdio. It is marked experimental in \`codex --help\`.
// Order: initialize request, initialized notification, thread/start, turn/start, then read notifications until turn/completed.
// The parameter shapes are in the app-server docs and in codex-rs/app-server-protocol/schema/json (not copied here).

export const STAGES = ${JSON.stringify(stages, null, 2)};

export function start() {
  const child = spawn("codex", ["app-server"], { stdio: ["pipe", "pipe", "inherit"] });
  let id = 0;
  const send = (method: string, params?: unknown) => child.stdin.write(\`\${JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })}\\n\`);
  const notify = (method: string, params?: unknown) => child.stdin.write(\`\${JSON.stringify({ jsonrpc: "2.0", method, params })}\\n\`);
  const lines = createInterface({ input: child.stdout });
  return { child, send, notify, lines };
}

// TODO: send initialize, then notify initialized, then thread/start and turn/start for each stage.
`;
}

function controllerReadme(plan: CodexBuildPlan): string {
  const c = plan.controller;
  return [
    "# Controller",
    "",
    GENERATED_NOTE,
    "",
    `Control modes: ${c.modes.join(", ") || "none"}`,
    "",
    "## How to drive Codex",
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
      ? plan.agents.map((a) => `- ${a.name} (${a.control}): ${a.role || "no role"}; model ${a.model ?? "default"}`)
      : ["None."]),
    "",
  ].join("\n");
}

/** The files to start an implementation from. Sorted by path. */
export function codexScaffold(p: Project): ScaffoldFile[] {
  const plan = codexBuildPlan(p);
  const files: ScaffoldFile[] = [];
  const add = (path: string, content: string) => files.push({ path, content });

  add("PLAN.md", codexBuildPlanMarkdown(plan));
  add(
    CONFIG_PATH,
    `${comment(`${GENERATED_NOTE}\nOnly keys a project config may set. Trust, model providers and telemetry are in PLAN.md (user-level).`)}\n${tomlText(plan.config.content)}`,
  );
  add(LOCK_PATH, lockFile(p, plan));
  if (plan.hooksFile) add(plan.hooksFile.path, json(plan.hooksFile.content));
  if (plan.rules.rules.length) add(plan.rules.path, `${comment(GENERATED_NOTE)}\n${rulesFileText(plan.rules.rules)}`);

  for (const h of plan.hooks) if (h.script && h.entry) add(h.script, hookScript(h));
  for (const s of plan.skills)
    if (s.dir) {
      add(`${s.dir}/SKILL.md`, skillFile(s));
      if (s.userOnly) add(`${s.dir}/agents/openai.yaml`, skillMeta());
    }
  for (const a of plan.subagents) add(a.file, agentFile(a));

  for (const f of plan.instructions) {
    const body = f.sources.map((x) => `## ${oneLine(x.label)}\n\n${x.text || "TODO: write this section."}\n`).join("\n");
    add(f.path, `# ${f.path}\n\n${body}`);
  }

  for (const x of plan.plugins) {
    add(
      `${x.dir}/.codex-plugin/plugin.json`,
      json({ name: x.slug, version: "0.1.0", ...(x.notes ? { description: oneLine(x.notes) } : {}) }),
    );
    const hooks = hooksFor(plan.hooks, x.slug);
    if (Object.keys(hooks).length) add(`${x.dir}/hooks/hooks.json`, json({ hooks }));
  }
  if (plan.install.localMarketplace) {
    const m = plan.install.localMarketplace;
    add(
      m.path,
      json({
        name: m.name,
        plugins: m.plugins.map((x) => ({
          name: x.name,
          source: { source: "local", path: x.source },
          policy: { installation: "AVAILABLE" },
        })),
      }),
    );
  }

  const modes = plan.controller.modes;
  if (plan.controller.stages.length || modes.some((m) => m === "sdk" || m === "headless" || m === "rpc")) {
    add("controller/README.md", controllerReadme(plan));
    if (modes.includes("sdk")) add("controller/sdk.ts", controllerSdk(plan));
    if (modes.includes("headless")) add("controller/headless.sh", controllerHeadless(plan));
    if (modes.includes("rpc")) add("controller/rpc.ts", controllerRpc(plan));
  }

  return files.sort((a, b) => compare(a.path, b.path));
}
