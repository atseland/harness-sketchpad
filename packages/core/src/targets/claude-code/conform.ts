import type { Project } from "../../schema";
import { type ConformCode, type ConformFinding, type ConformFs, type ConformReport, LOCK_PATH, parseFrontmatter } from "../shared";
import { type CcHook, type ClaudeCodeBuildPlan, ccBuildPlan, hooksFor, MARKETPLACE_PATH, MCP_PATH, SETTINGS_PATH } from "./plan";
import { CC_PROFILE, ccSkillNameProblem, ccSubagentNameProblem } from "./profile";

// Static conformance check of a project directory against a design. It reads files and matches text; it never runs
// Claude Code, loads a plugin or calls a model, so a clean report means "the planned pieces are there", not "the
// project works". `claude plugin validate` (offline) is the complementary check for the plugin and marketplace files.

export const CC_CONFORM_NOTICE =
  "Static check: files were read and matched. Claude Code was not run, so behavior is not tested; hook scripts and the controller are only checked for being present.";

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

/** Check a project directory against the design. Codes are prefixed `conform_`. */
export function ccConform(p: Project, fs: ConformFs): ConformReport {
  const plan = ccBuildPlan(p);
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
  settings(plan, fs, add);
  hookScripts(plan.hooks, fs, add);
  pluginFiles(plan, fs, add);
  skills(plan, fs, add);
  subagents(plan, fs, add);
  mcp(plan, fs, add);
  memory(plan, fs, add);
  controller(plan, fs, add);

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.length - errors;
  return {
    static: true,
    notice: CC_CONFORM_NOTICE,
    designFingerprint: plan.summary.designFingerprint,
    summary: { errors, warnings, status: errors ? "diverges" : warnings ? "warnings" : "conforms" },
    findings,
  };
}

function lock(plan: ClaudeCodeBuildPlan, p: Project, fs: ConformFs, add: Add) {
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

function settings(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
  const r = readJson(fs, SETTINGS_PATH);
  if ("error" in r) {
    if (r.error === "missing") return add("conform_settings_missing", "error", `${SETTINGS_PATH} is missing.`, SETTINGS_PATH);
    return add("conform_settings_invalid", "error", `${SETTINGS_PATH} is not a JSON object.`, SETTINGS_PATH);
  }
  const data = r.data;
  const want = plan.settings.content;

  // Hooks (project)
  const haveHooks = isObj(data.hooks) ? data.hooks : {};
  for (const [event, groups] of Object.entries(want.hooks ?? {}))
    for (const g of groups) {
      const have = Array.isArray(haveHooks[event]) ? (haveHooks[event] as unknown[]) : [];
      for (const h of g.hooks) {
        const found = have.some(
          (x) => isObj(x) && String(x.matcher ?? "") === (g.matcher ?? "") && Array.isArray(x.hooks) && x.hooks.some((y) => same(y, h)),
        );
        if (!found)
          add(
            "conform_hook_missing",
            "error",
            `No ${event} hook${g.matcher ? ` with matcher “${g.matcher}”` : ""} for the ${h.type} handler of the design in ${SETTINGS_PATH}.`,
            SETTINGS_PATH,
          );
      }
    }

  // Permissions
  const havePerm = isObj(data.permissions) ? data.permissions : {};
  for (const effect of ["allow", "ask", "deny"] as const)
    for (const rule of want.permissions?.[effect] ?? []) {
      const list = Array.isArray(havePerm[effect]) ? (havePerm[effect] as unknown[]) : [];
      if (!list.includes(rule))
        add(
          "conform_permission_missing",
          "error",
          `Permission rule ${effect}: ${rule} is in the design but not in ${SETTINGS_PATH}.`,
          SETTINGS_PATH,
        );
    }

  // Sandbox
  if (want.sandbox) {
    const sb = isObj(data.sandbox) ? data.sandbox : {};
    if (sb.enabled !== true)
      add(
        "conform_sandbox_missing",
        "error",
        `sandbox.enabled is not true in ${SETTINGS_PATH}; the design has a sandbox block.`,
        SETTINGS_PATH,
      );
    const net = isObj(sb.network) ? sb.network : {};
    const domains = Array.isArray(net.allowedDomains) ? (net.allowedDomains as unknown[]) : [];
    for (const d of want.sandbox.network?.allowedDomains ?? [])
      if (!domains.includes(d))
        add(
          "conform_sandbox_missing",
          "error",
          `Domain ${d} is in the design allowlist but not in sandbox.network.allowedDomains.`,
          SETTINGS_PATH,
        );
  }

  // Environment (only the gateway URL is written)
  const haveEnv = isObj(data.env) ? data.env : {};
  for (const [k, v] of Object.entries(want.env ?? {}))
    if (haveEnv[k] !== v) add("conform_env_missing", "error", `env.${k} should be ${v} in ${SETTINGS_PATH}.`, SETTINGS_PATH);
  // Credentials never belong in a settings file of the project.
  for (const k of Object.keys(haveEnv))
    if (/(?:TOKEN|API_KEY|SECRET|PASSWORD)/i.test(k))
      add("conform_settings_invalid", "warning", `env.${k} looks like a credential; keep credentials out of project files.`, SETTINGS_PATH);

  // Plugins and marketplaces
  const haveEnabled = isObj(data.enabledPlugins) ? data.enabledPlugins : {};
  const haveMarkets = isObj(data.extraKnownMarketplaces) ? data.extraKnownMarketplaces : {};
  for (const [id, on] of Object.entries(want.enabledPlugins ?? {}))
    if (haveEnabled[id] !== on)
      add("conform_package_missing", "error", `Plugin ${id} is in the design but not enabled in ${SETTINGS_PATH}.`, SETTINGS_PATH);
  for (const id of Object.keys(haveEnabled))
    if (!(id in (want.enabledPlugins ?? {})) && !id.endsWith("@local-plugins"))
      add("conform_package_extra", "warning", `Plugin ${id} is enabled but not in the design.`, SETTINGS_PATH);
  for (const [name, m] of Object.entries(want.extraKnownMarketplaces ?? {})) {
    const have = haveMarkets[name];
    if (!isObj(have) || !isObj(have.source)) {
      add("conform_package_missing", "error", `Marketplace ${name} is in the design but not in extraKnownMarketplaces.`, SETTINGS_PATH);
      continue;
    }
    if (have.source.repo !== m.source.repo || have.source.ref !== m.source.ref)
      add(
        "conform_package_drift",
        "error",
        `Marketplace drift: the design pins ${m.source.repo}${m.source.ref ? `@${m.source.ref}` : ""}, the project has ${String(have.source.repo)}${have.source.ref ? `@${String(have.source.ref)}` : ""}.`,
        SETTINGS_PATH,
      );
  }

  const keys = new Set(CC_PROFILE.settingsKeys);
  for (const k of Object.keys(data))
    if (!keys.has(k) && ![...keys].some((x) => x.startsWith(`${k}.`)))
      add("conform_settings_invalid", "warning", `Setting “${k}” is not a known Claude Code setting.`, SETTINGS_PATH);
}

function hookScripts(hooks: CcHook[], fs: ConformFs, add: Add) {
  for (const h of hooks) {
    if (!h.script || !h.entry) continue;
    const src = fs.read(h.script);
    if (src === null) add("conform_hook_script_missing", "error", `Hook script ${h.script} for “${h.label}” is missing.`, h.script);
    else if (!src.trim()) add("conform_hook_script_missing", "warning", `Hook script ${h.script} is empty.`, h.script);
  }
}

function pluginFiles(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
  for (const x of plan.plugins) {
    const path = `${x.dir}/.claude-plugin/plugin.json`;
    const r = readJson(fs, path);
    if ("error" in r)
      add("conform_manifest_invalid", "error", `${path} is ${r.error === "missing" ? "missing" : "not a JSON object"}.`, path);
    else if (r.data.name !== x.slug) add("conform_manifest_invalid", "error", `${path}: name should be “${x.slug}”.`, path);
    const wantHooks = hooksFor(plan.hooks, x.slug);
    if (Object.keys(wantHooks).length) {
      const hp = `${x.dir}/hooks/hooks.json`;
      const h = readJson(fs, hp);
      if ("error" in h) add("conform_hook_missing", "error", `${hp} is ${h.error === "missing" ? "missing" : "not a JSON object"}.`, hp);
      else if (!same(h.data.hooks, wantHooks)) add("conform_hook_missing", "error", `${hp} does not match the hooks of the design.`, hp);
    }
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
  if (typeof r.data.name !== "string" || !isObj(r.data.owner))
    add("conform_marketplace_invalid", "error", `${MARKETPLACE_PATH} needs name and owner.`, MARKETPLACE_PATH);
  for (const x of m.plugins)
    if (!listed.some((e) => isObj(e) && e.name === x.name && e.source === x.source))
      add("conform_marketplace_invalid", "error", `${MARKETPLACE_PATH} does not list plugin ${x.name} (${x.source}).`, MARKETPLACE_PATH);
}

function skills(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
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
      const name = fm.name ?? s.dirName;
      const bad = ccSkillNameProblem(name);
      if (bad) problems.push(bad);
      else if (fm.name !== undefined && fm.name !== s.name) problems.push(`name “${fm.name}” differs from the design (“${s.name}”)`);
      if (s.description && !fm.description?.trim()) problems.push("description is missing");
      if (s.userOnly && fm["disable-model-invocation"] !== "true") problems.push("a command should set disable-model-invocation: true");
    }
    if (problems.length) add("conform_skill_invalid", "error", `${path}: ${problems.join("; ")}.`, path);
  }
}

function subagents(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
  for (const a of plan.subagents) {
    if (!a.file) continue;
    const content = fs.read(a.file);
    if (content === null) {
      add("conform_agent_missing", "error", `Subagent ${a.name} is missing at ${a.file}.`, a.file);
      continue;
    }
    const fm = parseFrontmatter(content);
    const problems: string[] = [];
    if (!fm) problems.push("no frontmatter block");
    else {
      const bad = ccSubagentNameProblem(fm.name ?? "");
      if (bad) problems.push(bad);
      else if (fm.name !== a.name) problems.push(`name “${fm.name}” differs from the design (“${a.name}”)`);
      if (!fm.description?.trim()) problems.push("description is required");
    }
    if (problems.length) add("conform_agent_invalid", "error", `${a.file}: ${problems.join("; ")}.`, a.file);
  }
}

function mcp(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
  const check = (path: string, owner: string) => {
    const want = plan.mcpServers.filter((m) => m.owner === owner && m.entry);
    if (!want.length) return;
    const r = readJson(fs, path);
    if ("error" in r)
      return add("conform_mcp_missing", "error", `${path} is ${r.error === "missing" ? "missing" : "not a JSON object"}.`, path);
    const servers = isObj(r.data.mcpServers) ? r.data.mcpServers : {};
    for (const m of want) {
      const have = servers[m.name];
      if (!isObj(have)) add("conform_mcp_missing", "error", `MCP server ${m.name} (“${m.label}”) is missing in ${path}.`, path);
      else if (!same(have, m.entry))
        add(
          "conform_mcp_missing",
          "error",
          `MCP server ${m.name} in ${path} differs from the design (a URL server needs "type": "http").`,
          path,
        );
    }
  };
  check(MCP_PATH, "project");
  for (const x of plan.plugins) check(`${x.dir}/.mcp.json`, x.slug);
}

function memory(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
  for (const f of plan.memoryFiles) {
    const content = fs.read(f.path);
    if (content === null)
      add(
        "conform_context_missing",
        "error",
        `Memory file ${f.path} is missing (from ${f.sources.map((x) => x.label).join(", ")}).`,
        f.path,
      );
    else if (!content.trim()) add("conform_context_empty", "warning", `Memory file ${f.path} is empty.`, f.path);
  }
}

function controller(plan: ClaudeCodeBuildPlan, fs: ConformFs, add: Add) {
  const check = (mode: "sdk" | "headless", path: string, marker: RegExp, what: string) => {
    if (!plan.controller.modes.includes(mode)) return;
    const src = fs.read(path);
    if (src === null) return add("conform_controller_missing", "error", `Controller for control mode ${mode} is missing at ${path}.`, path);
    if (!marker.test(src)) add("conform_controller_missing", "warning", `${path} does not seem to ${what} (static check).`, path);
  };
  check("sdk", "controller/sdk.ts", /\bquery\s*\(/, "call query()");
  check("headless", "controller/headless.sh", /\bclaude\s+-p\b/, "run claude -p");
}
