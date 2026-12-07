import type { Project } from "../../schema";
import { type ConformCode, type ConformFinding, type ConformFs, type ConformReport, LOCK_PATH, parseFrontmatter } from "../shared";
import { type PiBuildPlan, type PlanPackage, piBuildPlan } from "./plan";
import { PI_PROFILE, piSkillNameProblem } from "./profile";
import { SETTINGS_PATH } from "./scaffold";

// Static conformance check of a project directory against a design. It reads files and matches text; it does not
// run Pi, load extensions or execute anything, so it can miss handlers that are registered indirectly and cannot
// prove that behavior is right. A clean report means "the planned pieces are there", not "the project works".

export const CONFORM_NOTICE =
  "Static check: files and source text were read and matched with patterns. Pi was not run, so handlers registered indirectly are not seen and behavior is not tested.";

const SOURCE_FILE = /\.(?:[cm]?[tj]s)$/;

/** Identity of a package spec without its version or ref: what stays the same when a pin changes. */
function identity(spec: string): string {
  const s = spec.trim().replace(/^(npm|git):/, "");
  const at = s.lastIndexOf("@");
  return at > 0 ? s.slice(0, at) : s.replace(/^\.\//, "");
}
const specOf = (e: unknown): string | null =>
  typeof e === "string"
    ? e
    : e && typeof e === "object" && typeof (e as { source?: unknown }).source === "string"
      ? (e as { source: string }).source
      : null;

/** Source text of a package directory: its .ts/.js files, two levels deep, without node_modules. */
function sources(fs: ConformFs, dir: string, depth = 0): string {
  let text = "";
  for (const name of fs.list(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = `${dir}/${name}`;
    if (SOURCE_FILE.test(name)) text += `\n${fs.read(path) ?? ""}`;
    else if (depth < 2 && !name.includes(".")) text += sources(fs, path, depth + 1);
  }
  return text;
}

const quoted = (s: string) => `["'\`]${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`;

/** Check a project directory against the design. Codes are prefixed `conform_`. */
export function piConform(p: Project, fs: ConformFs): ConformReport {
  const plan = piBuildPlan(p);
  const findings: ConformFinding[] = [];
  const add = (code: ConformCode, severity: "error" | "warning", message: string, path: string) =>
    findings.push({ code, severity, message, path });

  if (plan.summary.validation.errors)
    add(
      "conform_design_invalid",
      "warning",
      `The design has ${plan.summary.validation.errors} validation error(s) in Implementation mode; fix them first.`,
      "",
    );

  lock(plan, p, fs, add);
  settings(plan, fs, add);
  for (const b of plan.build) extension(b, fs, add);
  skills(plan, fs, add);
  context(plan, fs, add);
  controller(plan, fs, add);

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.length - errors;
  return {
    static: true,
    notice: CONFORM_NOTICE,
    designFingerprint: plan.summary.designFingerprint,
    summary: { errors, warnings, status: errors ? "diverges" : warnings ? "warnings" : "conforms" },
    findings,
  };
}

type Add = (code: ConformCode, severity: "error" | "warning", message: string, path: string) => void;

function lock(plan: PiBuildPlan, p: Project, fs: ConformFs, add: Add) {
  const raw = fs.read(LOCK_PATH);
  if (raw === null)
    return add(
      "conform_lock_missing",
      "warning",
      `${LOCK_PATH} is missing, so the design the project was built from is unknown.`,
      LOCK_PATH,
    );
  let lockData: { designFingerprint?: unknown; projectId?: unknown };
  try {
    lockData = JSON.parse(raw);
  } catch {
    return add("conform_lock_invalid", "error", `${LOCK_PATH} is not valid JSON.`, LOCK_PATH);
  }
  if (typeof lockData.designFingerprint !== "string")
    return add("conform_lock_invalid", "error", `${LOCK_PATH} has no designFingerprint.`, LOCK_PATH);
  if (lockData.projectId !== p.projectId)
    add("conform_fingerprint_mismatch", "error", `${LOCK_PATH} belongs to another project (${String(lockData.projectId)}).`, LOCK_PATH);
  else if (lockData.designFingerprint !== plan.summary.designFingerprint)
    add(
      "conform_fingerprint_mismatch",
      "error",
      `The design changed since the project was scaffolded (${lockData.designFingerprint} → ${plan.summary.designFingerprint}); review the new plan and update ${LOCK_PATH}.`,
      LOCK_PATH,
    );
}

function settings(plan: PiBuildPlan, fs: ConformFs, add: Add) {
  const raw = fs.read(SETTINGS_PATH);
  if (raw === null) return add("conform_settings_missing", "error", `${SETTINGS_PATH} is missing.`, SETTINGS_PATH);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an object");
  } catch {
    return add("conform_settings_invalid", "error", `${SETTINGS_PATH} is not a JSON object.`, SETTINGS_PATH);
  }
  const actual = Array.isArray(data.packages) ? (data.packages as unknown[]) : [];
  const planned = plan.install.projectSettings.packages;
  const byId = new Map(actual.map((e) => [identity(specOf(e) ?? ""), e]));
  for (const want of planned) {
    const wantSpec = specOf(want) ?? "";
    const have = byId.get(identity(wantSpec));
    if (have === undefined) {
      add("conform_package_missing", "error", `Package ${wantSpec} is in the design but not in ${SETTINGS_PATH}.`, SETTINGS_PATH);
      continue;
    }
    const haveSpec = specOf(have) ?? "";
    if (haveSpec.trim() !== wantSpec.trim())
      add(
        "conform_package_drift",
        "error",
        `Package version drift: the design pins ${wantSpec}, the project has ${haveSpec}.`,
        SETTINGS_PATH,
      );
    const strip = (e: unknown) => (typeof e === "object" && e ? { ...(e as object), source: undefined } : {});
    if (JSON.stringify(strip(want)) !== JSON.stringify(strip(have)) && (typeof want === "object" || typeof have === "object"))
      add("conform_package_filter", "warning", `Resource filters of ${wantSpec} differ from the design.`, SETTINGS_PATH);
  }
  const wantIds = new Set(planned.map((e) => identity(specOf(e) ?? "")));
  for (const e of actual) {
    const s = specOf(e);
    if (s && !wantIds.has(identity(s)))
      add("conform_package_extra", "warning", `Package ${s} is installed but not in the design.`, SETTINGS_PATH);
  }
  // Global packages live in the user's settings and are not part of the project directory.
  const keys = new Set(PI_PROFILE.settingsKeys);
  for (const k of Object.keys(data))
    if (!keys.has(k) && !keys.has(`${k}.`) && ![...keys].some((x) => x.startsWith(`${k}.`)))
      add("conform_settings_invalid", "warning", `Setting “${k}” is not a known Pi setting.`, SETTINGS_PATH);
}

function extension(b: PlanPackage, fs: ConformFs, add: Add) {
  const code = b.handlers.length || b.tools.length || b.commands.length;
  if (!code && !b.manifest) return;
  if (!fs.list(b.dir).length)
    return add("conform_extension_missing", "error", `Directory ${b.dir} for package ${b.name} is missing.`, b.dir);
  if (b.manifest) {
    const raw = fs.read(`${b.dir}/package.json`);
    let ok = false;
    try {
      ok = raw !== null && typeof (JSON.parse(raw) as { pi?: unknown }).pi === "object";
    } catch {
      ok = false;
    }
    if (!ok)
      add("conform_manifest_invalid", "error", `${b.dir}/package.json is missing or has no \`pi\` manifest.`, `${b.dir}/package.json`);
  }
  if (!code) return;
  const src = sources(fs, b.dir);
  if (!src.trim()) return add("conform_extension_missing", "error", `No extension source (.ts/.js) found in ${b.dir}.`, b.dir);
  for (const h of b.handlers)
    if (h.event && !new RegExp(`\\bpi\\.on\\(\\s*${quoted(h.event)}`).test(src))
      add(
        "conform_handler_missing",
        "error",
        `No pi.on(${JSON.stringify(h.event)}, …) found in ${b.dir} for hook “${h.label}” (static check).`,
        b.dir,
      );
  for (const t of b.tools)
    if (!/\bregisterTool\s*\(/.test(src) || !new RegExp(`\\bname\\s*:\\s*${quoted(t.name)}`).test(src))
      add(
        "conform_tool_missing",
        "error",
        `No registerTool with name ${JSON.stringify(t.name)} found in ${b.dir} for tool “${t.label}” (static check).`,
        b.dir,
      );
  for (const c of b.commands)
    if (!new RegExp(`\\bregisterCommand\\(\\s*${quoted(c.name)}`).test(src))
      add(
        "conform_command_missing",
        "error",
        `No registerCommand(${JSON.stringify(c.name)}, …) found in ${b.dir} for command “${c.label}” (static check).`,
        b.dir,
      );
}

function skills(plan: PiBuildPlan, fs: ConformFs, add: Add) {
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
      const bad = piSkillNameProblem(fm.name ?? "");
      if (bad) problems.push(bad);
      else if (fm.name !== s.name) problems.push(`name “${fm.name}” differs from the design (“${s.name}”)`);
      if (!fm.description?.trim()) problems.push("description is missing");
      else if (fm.description.length > PI_PROFILE.skillName.descriptionMaxLength) problems.push("description is too long");
    }
    if (problems.length) add("conform_skill_invalid", "error", `${path}: ${problems.join("; ")}.`, path);
  }
}

function context(plan: PiBuildPlan, fs: ConformFs, add: Add) {
  for (const f of plan.contextFiles) {
    const content = fs.read(f.path);
    if (content === null)
      add(
        "conform_context_missing",
        "error",
        `Context file ${f.path} is missing (from ${f.sources.map((x) => x.label).join(", ")}).`,
        f.path,
      );
    else if (!content.trim()) add("conform_context_empty", "warning", `Context file ${f.path} is empty.`, f.path);
  }
}

function controller(plan: PiBuildPlan, fs: ConformFs, add: Add) {
  const check = (mode: "sdk" | "rpc", marker: RegExp, what: string) => {
    if (!plan.controller.modes.includes(mode)) return;
    const path = `controller/${mode}.ts`;
    const src = fs.read(path);
    if (src === null) return add("conform_controller_missing", "error", `Controller for control mode ${mode} is missing at ${path}.`, path);
    if (!marker.test(src)) add("conform_controller_missing", "warning", `${path} does not seem to ${what} (static check).`, path);
  };
  check("sdk", /\bcreateAgentSession\b/, "call createAgentSession");
  check("rpc", /--mode["'`,\s]+rpc/, "start pi with --mode rpc");
}
