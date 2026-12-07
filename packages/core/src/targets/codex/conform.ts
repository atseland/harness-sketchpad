import { parse } from "smol-toml";
import type { Project } from "../../schema";
import { type ConformCode, type ConformFinding, type ConformFs, type ConformReport, LOCK_PATH, parseFrontmatter } from "../shared";
import {
  CONFIG_PATH,
  type CodexBuildPlan,
  type CodexHook,
  codexBuildPlan,
  HOOKS_PATH,
  hooksFor,
  MARKETPLACE_PATH,
  RULES_PATH,
  rulesFileText,
} from "./plan";
import { CODEX_PROFILE, codexEvent, codexSkillNameProblem } from "./profile";

// Static conformance check of a project directory against a design. It reads files and matches text; it never runs
// Codex, trusts a hook or calls a model, so a clean report means "the planned pieces are there", not "the project
// works". `pnpm --filter @harness/core verify:codex` is the complementary offline check against the real binary.

export const CODEX_CONFORM_NOTICE =
  "Static check: files were read and matched. Codex was not run, so behavior is not tested. Codex skips every hook until a person trusts its hash in /hooks, and loads project .codex/ layers only for a trusted project; neither can be seen from files.";

type Add = (code: ConformCode, severity: "error" | "warning", message: string, path: string) => void;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function readJson(fs: ConformFs, path: string): { data: Obj } | { error: "missing" | "invalid" } {
  const raw = fs.read(path);
  if (raw === null) return { error: "missing" };
  try {
    const data = JSON.parse(raw);
    return isObj(data) ? { data } : { error: "invalid" };
  } catch {
    return { error: "invalid" };
  }
}

function readToml(fs: ConformFs, path: string): { data: Obj } | { error: "missing" | "invalid" } {
  const raw = fs.read(path);
  if (raw === null) return { error: "missing" };
  try {
    return { data: parse(raw) as Obj };
  } catch {
    return { error: "invalid" };
  }
}

/** Check a project directory against the design. Codes are prefixed `conform_`. */
export function codexConform(p: Project, fs: ConformFs): ConformReport {
  const plan = codexBuildPlan(p);
  const findings: ConformFinding[] = [];
  const add: Add = (code, severity, message, path) => findings.push({ code, severity, message, path });

  if (plan.summary.validation.errors)
    add(
      "conform_design_invalid",
      "warning",
      `The design has ${plan.summary.validation.errors} validation error(s) in Implementation mode; fix them first.`,
      "",
    );

  lock(plan, p, fs, add);
  config(plan, fs, add);
  hooksFile(plan, fs, add);
  hookScripts(plan.hooks, fs, add);
  rules(plan, fs, add);
  pluginFiles(plan, fs, add);
  skills(plan, fs, add);
  subagents(plan, fs, add);
  instructions(plan, fs, add);
  controller(plan, fs, add);

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.length - errors;
  return {
    static: true,
    notice: CODEX_CONFORM_NOTICE,
    designFingerprint: plan.summary.designFingerprint,
    summary: { errors, warnings, status: errors ? "diverges" : warnings ? "warnings" : "conforms" },
    findings,
  };
}

function lock(plan: CodexBuildPlan, p: Project, fs: ConformFs, add: Add) {
  const r = readJson(fs, LOCK_PATH);
  if ("error" in r) {
    if (r.error === "missing")
      return add(
        "conform_lock_missing",
        "warning",
        `${LOCK_PATH} is missing, so the design the project was built from is unknown.`,
        LOCK_PATH,
      );
    return add("conform_lock_invalid", "error", `${LOCK_PATH} is not valid JSON.`, LOCK_PATH);
  }
  const data = r.data;
  if (typeof data.designFingerprint !== "string")
    return add("conform_lock_invalid", "error", `${LOCK_PATH} has no designFingerprint.`, LOCK_PATH);
  if (data.projectId !== p.projectId)
    add("conform_fingerprint_mismatch", "error", `${LOCK_PATH} belongs to another project (${String(data.projectId)}).`, LOCK_PATH);
  else if (data.designFingerprint !== plan.summary.designFingerprint)
    add(
      "conform_fingerprint_mismatch",
      "error",
      `The design changed since the project was scaffolded (${data.designFingerprint} → ${plan.summary.designFingerprint}); review the new plan and update ${LOCK_PATH}.`,
      LOCK_PATH,
    );
}

function config(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  const r = readToml(fs, CONFIG_PATH);
  if ("error" in r) {
    if (r.error === "missing") return add("conform_settings_missing", "error", `${CONFIG_PATH} is missing.`, CONFIG_PATH);
    return add("conform_settings_invalid", "error", `${CONFIG_PATH} is not valid TOML.`, CONFIG_PATH);
  }
  const data = r.data;
  const want = plan.config.content;

  // User-only keys: Codex strips them from a project config, so they would silently do nothing.
  const userOnly = new Set(CODEX_PROFILE.userOnlyKeys.keys);
  for (const k of Object.keys(data))
    if (userOnly.has(k))
      add(
        "conform_user_only_key",
        "error",
        `“${k}” is a user-only key: Codex strips it from a project config. Move it to the user config.`,
        CONFIG_PATH,
      );

  const known = new Set(CODEX_PROFILE.configKeys.map((k) => k.key));
  for (const k of Object.keys(data))
    if (!userOnly.has(k) && !known.has(k))
      add(
        "conform_settings_invalid",
        "warning",
        `“${k}” is not a key of the pinned Codex config schema (the schema rejects unknown keys).`,
        CONFIG_PATH,
      );

  for (const key of ["sandbox_mode", "approval_policy"] as const)
    if (want[key] !== undefined && data[key] !== want[key])
      add(
        "conform_sandbox_missing",
        "error",
        `${key} should be ${want[key]} in ${CONFIG_PATH} (the design declares it)${data[key] !== undefined ? `; found ${String(data[key])}` : ""}.`,
        CONFIG_PATH,
      );
  if (want.sandbox_workspace_write) {
    const have = isObj(data.sandbox_workspace_write) ? data.sandbox_workspace_write : {};
    if (have.network_access !== want.sandbox_workspace_write.network_access)
      add(
        "conform_sandbox_missing",
        "error",
        `sandbox_workspace_write.network_access should be ${want.sandbox_workspace_write.network_access}.`,
        CONFIG_PATH,
      );
  }

  const havePlugins = isObj(data.plugins) ? data.plugins : {};
  for (const id of Object.keys(want.plugins ?? {})) {
    const e = havePlugins[id];
    if (!isObj(e) || e.enabled !== true)
      add("conform_package_missing", "error", `Plugin ${id} is in the design but not enabled in ${CONFIG_PATH}.`, CONFIG_PATH);
  }
  for (const id of Object.keys(havePlugins))
    if (!(id in (want.plugins ?? {})) && !id.endsWith("@local-plugins"))
      add("conform_package_extra", "warning", `Plugin ${id} is enabled but not in the design.`, CONFIG_PATH);

  const haveMcp = isObj(data.mcp_servers) ? data.mcp_servers : {};
  for (const [name, entry] of Object.entries(want.mcp_servers ?? {})) {
    const have = haveMcp[name];
    if (!isObj(have)) add("conform_mcp_missing", "error", `MCP server ${name} is missing in ${CONFIG_PATH}.`, CONFIG_PATH);
    else if (!same(have, entry))
      add("conform_mcp_missing", "error", `MCP server ${name} in ${CONFIG_PATH} differs from the design.`, CONFIG_PATH);
  }

  // Both inline hooks and hooks.json in one layer load both and warn.
  if (data.hooks !== undefined && fs.read(HOOKS_PATH) !== null)
    add(
      "conform_settings_invalid",
      "warning",
      `${CONFIG_PATH} has inline hooks and ${HOOKS_PATH} exists; Codex loads both and warns. Keep one.`,
      CONFIG_PATH,
    );
}

function hooksFile(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  const check = (path: string, want: Record<string, { matcher?: string; hooks: unknown[] }[]>) => {
    const r = readJson(fs, path);
    if ("error" in r)
      return add("conform_hook_missing", "error", `${path} is ${r.error === "missing" ? "missing" : "not a JSON object"}.`, path);
    const have = isObj(r.data.hooks) ? r.data.hooks : {};
    // Codex drops a misspelt or wrongly cased event name silently.
    for (const event of Object.keys(have))
      if (!codexEvent(event))
        add("conform_event_unknown", "error", `${path}: “${event}” is not a Codex hook event; Codex drops it silently.`, path);
    for (const [event, groups] of Object.entries(want))
      for (const g of groups)
        for (const h of g.hooks) {
          const list = Array.isArray(have[event]) ? (have[event] as unknown[]) : [];
          const found = list.some(
            (x) => isObj(x) && String(x.matcher ?? "") === (g.matcher ?? "") && Array.isArray(x.hooks) && x.hooks.some((y) => same(y, h)),
          );
          if (!found)
            add(
              "conform_hook_missing",
              "error",
              `No ${event} hook${g.matcher ? ` with matcher “${g.matcher}”` : ""} for the handler of the design in ${path}.`,
              path,
            );
        }
  };
  if (plan.hooksFile) check(plan.hooksFile.path, plan.hooksFile.content.hooks);
  else if (fs.read(HOOKS_PATH) !== null) {
    // No hooks wanted, but a file exists: still check its event names.
    const r = readJson(fs, HOOKS_PATH);
    if (!("error" in r) && isObj(r.data.hooks))
      for (const event of Object.keys(r.data.hooks))
        if (!codexEvent(event))
          add(
            "conform_event_unknown",
            "error",
            `${HOOKS_PATH}: “${event}” is not a Codex hook event; Codex drops it silently.`,
            HOOKS_PATH,
          );
  }
  for (const x of plan.plugins) {
    const want = hooksFor(plan.hooks, x.slug);
    if (Object.keys(want).length) check(`${x.dir}/hooks/hooks.json`, want);
  }
}

function hookScripts(hooks: CodexHook[], fs: ConformFs, add: Add) {
  for (const h of hooks) {
    if (!h.script || !h.entry) continue;
    const src = fs.read(h.script);
    if (src === null) add("conform_hook_script_missing", "error", `Hook script ${h.script} for “${h.label}” is missing.`, h.script);
    else if (!src.trim()) add("conform_hook_script_missing", "warning", `Hook script ${h.script} is empty.`, h.script);
  }
}

function rules(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  if (!plan.rules.rules.length) return;
  const src = fs.read(RULES_PATH);
  if (src === null) return add("conform_rules_missing", "error", `${RULES_PATH} is missing.`, RULES_PATH);
  const blocks = src.split(/^prefix_rule\(/m).slice(1);
  for (const r of plan.rules.rules) {
    const patternLine =
      rulesFileText([r])
        .split("\n")
        .find((l) => l.trim().startsWith("pattern ="))
        ?.trim() ?? "";
    const block = blocks.find((b) => b.includes(patternLine));
    if (!block) add("conform_rules_missing", "error", `Rule ${r.decision} for “${r.example}” is not in ${RULES_PATH}.`, RULES_PATH);
    else if (!block.includes(`decision = ${JSON.stringify(r.decision)}`))
      add("conform_rules_invalid", "error", `Rule for “${r.example}” in ${RULES_PATH} should have decision ${r.decision}.`, RULES_PATH);
  }
}

function pluginFiles(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  for (const x of plan.plugins) {
    const path = `${x.dir}/.codex-plugin/plugin.json`;
    const r = readJson(fs, path);
    if ("error" in r)
      add("conform_manifest_invalid", "error", `${path} is ${r.error === "missing" ? "missing" : "not a JSON object"}.`, path);
    else if (r.data.name !== x.slug) add("conform_manifest_invalid", "error", `${path}: name should be “${x.slug}”.`, path);
  }
  const m = plan.install.localMarketplace;
  if (!m) return;
  const r = readJson(fs, MARKETPLACE_PATH);
  if ("error" in r)
    return add(
      "conform_marketplace_invalid",
      "error",
      `${MARKETPLACE_PATH} is ${r.error === "missing" ? "missing" : "not a JSON object"}.`,
      MARKETPLACE_PATH,
    );
  const listed = Array.isArray(r.data.plugins) ? (r.data.plugins as unknown[]) : [];
  if (typeof r.data.name !== "string") add("conform_marketplace_invalid", "error", `${MARKETPLACE_PATH} needs a name.`, MARKETPLACE_PATH);
  for (const x of m.plugins)
    if (!listed.some((e) => isObj(e) && e.name === x.name && isObj(e.source) && e.source.source === "local" && e.source.path === x.source))
      add("conform_marketplace_invalid", "error", `${MARKETPLACE_PATH} does not list plugin ${x.name} (${x.source}).`, MARKETPLACE_PATH);
}

function skills(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  for (const s of plan.skills) {
    if (!s.dir) continue;
    const path = `${s.dir}/SKILL.md`;
    const content = fs.read(path);
    if (content === null) {
      add("conform_skill_missing", "error", `Skill ${s.name || s.label} is missing at ${path}.`, path);
      continue;
    }
    const fm = parseFrontmatter(content);
    const problems: string[] = [];
    if (!fm) problems.push("no frontmatter block");
    else {
      const bad = codexSkillNameProblem(fm.name ?? "");
      if (bad) problems.push(bad);
      else if (fm.name !== s.name) problems.push(`name “${fm.name}” differs from the design (“${s.name}”)`);
      if (!fm.description?.trim()) problems.push("description is missing");
    }
    if (s.userOnly) {
      const meta = fs.read(`${s.dir}/agents/openai.yaml`);
      if (meta === null || !/allow_implicit_invocation:\s*false/.test(meta))
        problems.push("a command should set policy.allow_implicit_invocation: false in agents/openai.yaml");
    }
    if (problems.length) add("conform_skill_invalid", "error", `${path}: ${problems.join("; ")}.`, path);
  }
}

function subagents(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  for (const a of plan.subagents) {
    const raw = fs.read(a.file);
    if (raw === null) {
      add("conform_agent_missing", "error", `Subagent ${a.name} is missing at ${a.file}.`, a.file);
      continue;
    }
    let data: Obj = {};
    try {
      data = parse(raw) as Obj;
    } catch {
      add("conform_agent_invalid", "error", `${a.file} is not valid TOML.`, a.file);
      continue;
    }
    const problems: string[] = [];
    for (const k of CODEX_PROFILE.agent.requiredFields)
      if (typeof data[k] !== "string" || !(data[k] as string).trim()) problems.push(`${k} is required`);
    if (typeof data.name === "string" && data.name !== a.name) problems.push(`name “${data.name}” differs from the design (“${a.name}”)`);
    for (const k of CODEX_PROFILE.agent.ignoredInAgentFile) if (k in data) problems.push(`${k} is ignored in an agent file`);
    if (problems.length) add("conform_agent_invalid", "error", `${a.file}: ${problems.join("; ")}.`, a.file);
  }
}

function instructions(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  for (const f of plan.instructions) {
    const content = fs.read(f.path);
    if (content === null)
      add("conform_context_missing", "error", `${f.path} is missing (from ${f.sources.map((x) => x.label).join(", ")}).`, f.path);
    else if (!content.trim()) add("conform_context_empty", "warning", `${f.path} is empty.`, f.path);
  }
}

function controller(plan: CodexBuildPlan, fs: ConformFs, add: Add) {
  const check = (mode: "sdk" | "headless" | "rpc", path: string, marker: RegExp, what: string) => {
    if (!plan.controller.modes.includes(mode)) return;
    const src = fs.read(path);
    if (src === null) return add("conform_controller_missing", "error", `Controller for control mode ${mode} is missing at ${path}.`, path);
    if (!marker.test(src)) add("conform_controller_missing", "warning", `${path} does not seem to ${what} (static check).`, path);
  };
  check("sdk", "controller/sdk.ts", /\bstartThread\s*\(/, "call startThread()");
  check("headless", "controller/headless.sh", /\bcodex\s+exec\b/, "run codex exec");
  check("rpc", "controller/rpc.ts", /app-server/, "start codex app-server");
}
