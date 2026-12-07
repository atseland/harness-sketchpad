import type { Project } from "../../schema";
import { compare, GENERATED_NOTE, json, LOCK_PATH, lockFile, type ScaffoldFile } from "../shared";
import { type PiBuildPlan, type PlanPackage, piBuildPlan, piBuildPlanMarkdown } from "./plan";

// Scaffold: the files an implementing agent starts from. Pure and deterministic: no timestamps, stable ordering.
// Free text from the design goes into generated TypeScript only as JSON string literals or as comments.

export const SETTINGS_PATH = ".pi/settings.json";

const lit = (v: string) => JSON.stringify(v);

/** Comment lines for free text: line terminators (also U+2028/2029) split lines, and a comment terminator inside the text is neutralised. */
function comment(textValue: string, indent = ""): string {
  return textValue
    .replaceAll("*/", "* /")
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map((l) => `${indent}// ${l.trimEnd()}`.trimEnd())
    .join("\n");
}
const todo = (label: string, textValue: string, indent: string) =>
  `${indent}// TODO: ${label.replaceAll("*/", "* /").replace(/[\r\n\u2028\u2029]+/g, " ")}${textValue.trim() ? `\n${comment(textValue.trim(), indent)}` : ""}`;

function extensionSource(b: PlanPackage): string {
  const out: string[] = [];
  out.push(comment(`${GENERATED_NOTE}\nPackage: ${b.name}`));
  out.push(`import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";`);
  if (b.tools.length) out.push(`import { Type } from "typebox";`);
  out.push("");
  out.push("export default function (pi: ExtensionAPI) {");
  const body: string[] = [];
  for (const h of b.handlers) {
    if (!h.event) {
      body.push(todo(`hook “${h.label}” has no Pi event; choose one and add pi.on(...)`, h.behavior, "  "));
      continue;
    }
    const lines = [
      `  // Hook: ${h.label.replace(/[\r\n\u2028\u2029]+/g, " ")}${h.effect ? ` (${h.effect})` : ""}`,
      ...(h.knownEvent ? [] : [`  // Not a known Pi event; check the name against the Pi docs.`]),
      ...(h.returns ? [comment(`Returns: ${h.returns}`, "  ")] : []),
      `  pi.on(${lit(h.event)}, async (event, ctx) => {`,
      todo("implement", [h.behavior, h.order ? `Order: ${h.order}` : ""].filter(Boolean).join("\n"), "    "),
      "  });",
    ];
    body.push(lines.join("\n"));
  }
  for (const t of b.tools) {
    body.push(
      [
        `  // Tool: ${t.label.replace(/[\r\n\u2028\u2029]+/g, " ")}`,
        `  pi.registerTool({`,
        `    name: ${lit(t.name)},`,
        `    label: ${lit(t.label)},`,
        `    description: ${lit(t.description || t.label)},`,
        `    parameters: Type.Object({`,
        todo("define the parameters", t.parameters, "      "),
        `    }),`,
        `    async execute(toolCallId, params, signal, onUpdate, ctx) {`,
        todo("implement", "", "      "),
        `      return { content: [{ type: "text", text: "TODO" }], details: {} };`,
        `    },`,
        `  });`,
      ].join("\n"),
    );
  }
  for (const c of b.commands)
    body.push(
      [
        `  // Command: ${c.label.replace(/[\r\n\u2028\u2029]+/g, " ")}`,
        `  pi.registerCommand(${lit(c.name)}, {`,
        `    description: ${lit(c.description || c.label)},`,
        `    handler: async (args, ctx) => {`,
        todo("implement", c.behavior, "      "),
        `      ctx.ui.notify("TODO", "info");`,
        `    },`,
        `  });`,
      ].join("\n"),
    );
  for (const c of b.providers)
    body.push(todo(`provider “${c.label}”: register with pi.registerProvider(name, config); see the Pi extensions docs`, c.notes, "  "));
  for (const c of b.mcpServers)
    body.push(todo(`MCP server “${c.label}”: register it as described in the Pi extensions docs`, c.notes, "  "));
  if (!body.length) body.push("  // Nothing to register yet.");
  out.push(body.join("\n\n"));
  out.push("}");
  return `${out.join("\n")}\n`;
}

/** A frontmatter value: bare when plain, JSON-quoted (valid YAML) otherwise. */
function fmValue(v: string): string {
  const one = v.replace(/\s+/g, " ").trim();
  return /^[A-Za-z0-9][^:#"'[\]{}&*!|>%@`,]*$/.test(one) && !/\s$/.test(one) ? one : JSON.stringify(one);
}

function skillFile(name: string, description: string, label: string, activation: string, notes: string): string {
  return [
    "---",
    `name: ${fmValue(name)}`,
    `description: ${fmValue(description)}`,
    "---",
    "",
    `# ${label.replace(/[\r\n]+/g, " ")}`,
    "",
    activation ? `Use when: ${activation}` : "",
    activation ? "" : undefined,
    notes ? `${notes}\n` : undefined,
    "TODO: write the instructions for this skill. Name any bundled files with paths relative to this directory.",
    "",
  ]
    .filter((l) => l !== undefined)
    .join("\n");
}

function controllerSdk(plan: PiBuildPlan): string {
  const agents = plan.agents.map((a) => ({ id: a.id, name: a.name, role: a.role, model: a.model, tools: a.tools }));
  const stages = plan.controller.stages.map((s) => ({ label: s.label, type: s.type, notes: s.notes }));
  return `${comment(`${GENERATED_NOTE}\nController skeleton, SDK mode (see PLAN.md section 7).`)}
import { createAgentSession, SessionManager } from "@earendil-works/pi-coding-agent";

export type AgentSpec = { id: string; name: string; role: string; model: string | null; tools: string[] };
export type Stage = { label: string; type: string; notes: string };

export const AGENTS: AgentSpec[] = ${JSON.stringify(agents, null, 2)};

/** Controller blocks in execution order. */
export const STAGES: Stage[] = ${JSON.stringify(stages, null, 2)};

/** Run one prompt in a fresh in-memory session and return the last assistant text. */
export async function runAgent(agent: AgentSpec, message: string, cwd: string = process.cwd()): Promise<string> {
  // TODO: apply agent.model ("provider/model" or a bare model id) and agent.tools (see the SDK docs for how a session selects them).
  const { session } = await createAgentSession({ cwd, sessionManager: SessionManager.inMemory() });
  try {
    await session.prompt(message);
    return String(session.getLastAssistantText() ?? "");
  } finally {
    session.dispose();
  }
}

export async function main(): Promise<void> {
  for (const stage of STAGES) {
    // TODO: implement this stage (gates, approvals, retries, merges).
    console.log(\`stage: \${stage.label} (\${stage.type})\`);
  }
}
`;
}

function controllerRpc(plan: PiBuildPlan): string {
  const agents = plan.agents.map((a) => ({ id: a.id, name: a.name, role: a.role, model: a.model, tools: a.tools }));
  const stages = plan.controller.stages.map((s) => ({ label: s.label, type: s.type, notes: s.notes }));
  return `${comment(`${GENERATED_NOTE}\nController skeleton, RPC mode (see PLAN.md section 7).`)}
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export type AgentSpec = { id: string; name: string; role: string; model: string | null; tools: string[] };
export type Stage = { label: string; type: string; notes: string };

export const AGENTS: AgentSpec[] = ${JSON.stringify(agents, null, 2)};

/** Controller blocks in execution order. */
export const STAGES: Stage[] = ${JSON.stringify(stages, null, 2)};

type PiEvent = { type: string; [key: string]: unknown };

/** Start \`pi --mode rpc\` for an agent. Records are JSON objects, one per LF-terminated line. */
export function startPi(agent: AgentSpec, cwd: string = process.cwd()): ChildProcessByStdio<Writable, Readable, null> {
  const args = ["--mode", "rpc", "--no-session"];
  if (agent.model) args.push("--model", agent.model);
  if (agent.tools.length) args.push("--tools", agent.tools.join(","));
  return spawn("pi", args, { cwd, stdio: ["pipe", "pipe", "inherit"] });
}

/** Send one prompt and resolve when Pi emits agent_settled (no automatic work remains). */
export function promptAndWait(pi: ChildProcessByStdio<Writable, Readable, null>, message: string): Promise<PiEvent[]> {
  return new Promise((resolve, reject) => {
    const events: PiEvent[] = [];
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      // Split on LF only: U+2028 and U+2029 are valid inside JSON strings.
      let at = buffer.indexOf("\\n");
      while (at >= 0) {
        const line = buffer.slice(0, at).replace(/\\r$/, "");
        buffer = buffer.slice(at + 1);
        if (line) {
          const record = JSON.parse(line) as PiEvent;
          events.push(record);
          if (record.type === "agent_settled") {
            pi.stdout.off("data", onData);
            resolve(events);
          }
        }
        at = buffer.indexOf("\\n");
      }
    };
    pi.stdout.on("data", onData);
    pi.once("error", reject);
    pi.stdin.write(\`\${JSON.stringify({ id: "prompt-1", type: "prompt", message })}\\n\`);
  });
}

export async function main(): Promise<void> {
  for (const stage of STAGES) {
    // TODO: implement the stage deterministically (gates, approvals, retries, merges).
    console.log(\`stage: \${stage.label} (\${stage.type})\`);
  }
}
`;
}

function controllerReadme(plan: PiBuildPlan): string {
  const c = plan.controller;
  return [
    "# Controller",
    "",
    GENERATED_NOTE,
    "",
    `Control modes: ${c.modes.join(", ") || "none"}`,
    "",
    "## How to drive Pi",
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
export function piScaffold(p: Project): ScaffoldFile[] {
  const plan = piBuildPlan(p);
  const files: ScaffoldFile[] = [];
  const add = (path: string, content: string) => files.push({ path, content });

  add("PLAN.md", piBuildPlanMarkdown(plan));
  add(SETTINGS_PATH, json(plan.install.projectSettings));
  add(LOCK_PATH, lockFile(p, plan));

  for (const b of plan.build) {
    const code = b.handlers.length || b.tools.length || b.commands.length || b.providers.length || b.mcpServers.length;
    if (code) add(`${b.dir}/index.ts`, extensionSource(b));
    if (b.manifest) {
      const pi: Record<string, string[]> = {};
      if (code) pi.extensions = ["./index.ts"];
      if (b.skills.length) pi.skills = ["./skills"];
      if (b.prompts.length) pi.prompts = ["./prompts"];
      add(
        `${b.dir}/package.json`,
        json({
          name: b.slug,
          version: "0.0.0",
          private: true,
          keywords: ["pi-package"],
          pi,
          peerDependencies: { "@earendil-works/pi-coding-agent": "*", ...(b.tools.length ? { typebox: "*" } : {}) },
        }),
      );
    }
  }

  for (const s of plan.skills) {
    if (!s.dir || s.problem) continue;
    add(`${s.dir}/SKILL.md`, skillFile(s.name, s.description, s.label, s.activation, s.notes));
  }

  for (const f of plan.contextFiles) {
    const prompt = f.kind === "prompt-template";
    const body = f.sources
      .map((x) => `${prompt ? "" : `## ${x.label.replace(/[\r\n]+/g, " ")}\n\n`}${x.text || "TODO: write this section."}\n`)
      .join("\n");
    add(
      f.path,
      prompt ? `---\ndescription: ${fmValue(f.sources[0]?.label ?? "Prompt")}\n---\n${body}` : `# ${f.path.split("/").pop()}\n\n${body}`,
    );
  }

  const modes = plan.controller.modes;
  if (plan.controller.stages.length || modes.some((m) => m === "sdk" || m === "rpc" || m === "json")) {
    add("controller/README.md", controllerReadme(plan));
    if (modes.includes("sdk")) add("controller/sdk.ts", controllerSdk(plan));
    if (modes.includes("rpc")) add("controller/rpc.ts", controllerRpc(plan));
  }

  return files.sort((a, b) => compare(a.path, b.path));
}
