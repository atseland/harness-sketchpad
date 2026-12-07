import { z } from "zod";
import { isBlockType } from "../../catalog";
import codexJson from "../../catalog/data/targets/codex.json";
import { CONTROL_MODES, PACKAGE_SCOPES, PACKAGE_SOURCES, type RunsIn } from "../../constants";
import type { HarnessNode, Package } from "../../schema";

// Everything Codex specific lives in catalog/data/targets/codex.json: the verified source profile
// (docs/sources/codex/codex-profile.json, pinned to rust-v0.174.0; docs pages are live, not pinned) plus this repository's
// control modes, package sources, scopes and block mapping. Codex is open source, but the target models only what is
// configured around it: config.toml, hooks, rules, skills, agents, AGENTS.md, plugins, MCP and the control surfaces.

export const CODEX_ARTIFACT_KINDS = [
  "hook",
  "skill",
  "subagent",
  "mcp-server",
  "instructions-file",
  "exec-rules",
  "sandbox",
  "gateway",
  "telemetry",
  "runtime",
  "controller",
  "infrastructure",
  "design-only",
] as const;
export type CodexArtifactKind = (typeof CODEX_ARTIFACT_KINDS)[number];

const HookEvent = z
  .object({
    name: z.string().regex(/^[A-Z][A-Za-z]+$/),
    matcher: z.string().nullable(),
    effect: z.string(),
    canBlock: z.boolean(),
    blockEffect: z.string().nullable(),
    canModify: z.boolean(),
    canAddContext: z.boolean(),
    how: z.string(),
    inputFields: z.array(z.string()),
    outputFields: z.array(z.string()),
  })
  .loose();

const CodexProfileSchema = z
  .object({
    runtime: z.literal("codex"),
    revision: z.string().min(1),
    controlModes: z.array(z.enum(CONTROL_MODES)).min(1),
    packageSources: z.array(z.enum(PACKAGE_SOURCES)).min(1),
    packageScopes: z.array(z.enum(PACKAGE_SCOPES)).min(1),
    hookEvents: z.array(HookEvent).min(1),
    hookHandlerTypes: z.array(z.object({ type: z.string(), runs: z.boolean(), fields: z.array(z.string()) }).loose()).min(1),
    configKeys: z.array(z.object({ key: z.string() }).loose()),
    userOnlyKeys: z.object({ keys: z.array(z.string()) }).loose(),
    approvalPolicies: z.object({ values: z.array(z.string()), removed: z.array(z.string()) }).loose(),
    sandboxModes: z.object({ modes: z.array(z.string()) }).loose(),
    skill: z.object({ frontmatter: z.object({ required: z.array(z.string()) }).loose() }).loose(),
    agent: z.object({ requiredFields: z.array(z.string()), ignoredInAgentFile: z.array(z.string()) }).loose(),
    mapping: z.record(z.string(), z.enum(CODEX_ARTIFACT_KINDS)),
    fileKinds: z.record(z.string(), z.enum(CODEX_ARTIFACT_KINDS)),
    movingRefs: z.array(z.string()),
  })
  .loose();

export type CodexProfile = z.infer<typeof CodexProfileSchema> & {
  /** Suggested values for config fields: hook phases are the hook event names, handlers the handler types that run. */
  fieldOptions: Record<string, Record<string, string[]>>;
};
export type CodexHookEvent = z.infer<typeof HookEvent>;

const parsed = CodexProfileSchema.superRefine((p, ctx) => {
  const names = new Set<string>();
  for (const e of p.hookEvents) {
    if (names.has(e.name)) ctx.addIssue({ code: "custom", message: `Duplicate Codex hook event ${e.name}` });
    names.add(e.name);
  }
  for (const type of Object.keys(p.mapping)) if (!isBlockType(type)) ctx.addIssue({ code: "custom", message: `Unknown block ${type}` });
}).parse(codexJson);

/** The Codex profile: hook events, handler types, config keys, approval and sandbox values and the block mapping. */
export const CODEX_PROFILE: Readonly<CodexProfile> = {
  ...parsed,
  fieldOptions: {
    hook: { phase: parsed.hookEvents.map((e) => e.name), handler: parsed.hookHandlerTypes.filter((h) => h.runs).map((h) => h.type) },
    instructions: { file: ["AGENTS.md"] },
  },
};

const eventsByName = new Map(CODEX_PROFILE.hookEvents.map((e) => [e.name, e]));
/** A hook event by its exact name. Codex drops a misspelt or wrongly cased event name silently, so there is no fuzzy match. */
export const codexEvent = (name: string): CodexHookEvent | undefined => eventsByName.get(name.trim());
/** The documented event whose name differs from `name` only by case, for a hint. */
export const codexEventNear = (name: string): string | undefined =>
  CODEX_PROFILE.hookEvents.find((e) => e.name.toLowerCase() === name.trim().toLowerCase())?.name;
export const codexHandlerType = (type: string) => CODEX_PROFILE.hookHandlerTypes.find((h) => h.type === type);

/** The slug a plugin, skill, agent or hook script gets as a name. Lowercase letters, digits and single hyphens. */
export const codexSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "unnamed";

/** Why a plugin name is not accepted (the docs ask for a stable kebab-case name), or null. */
export function codexPluginNameProblem(name: string): string | null {
  if (!name) return "name is empty";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return "name must be kebab-case (lowercase letters, digits and single hyphens)";
  return null;
}

/** Why a skill name does not work as frontmatter and directory name, or null. */
export function codexSkillNameProblem(name: string): string | null {
  if (!name) return "name is empty";
  if (/[\r\n\u2028\u2029]/.test(name)) return "name must be one line";
  if (/^\s|\s$/.test(name)) return "name must not start or end with a space";
  return null;
}

/** Splits `plugin@marketplace`; null when the spec has no marketplace part. */
export function codexPluginSpec(spec: string): { plugin: string; marketplace: string } | null {
  const at = spec.trim().lastIndexOf("@");
  if (at <= 0 || at === spec.trim().length - 1) return null;
  return { plugin: spec.trim().slice(0, at), marketplace: spec.trim().slice(at + 1) };
}

/**
 * A marketplace as written in the design (proposal by Claude, same notation as the Claude Code target):
 * `github:owner/repo@ref` or `<git url>#ref`. The plan turns it into `codex plugin marketplace add <source> --ref <ref>`.
 */
export function codexMarketplace(raw: string | undefined): { source: string; ref: string | null } | null {
  const text = (raw ?? "").trim();
  const gh = /^github:([\w.-]+\/[\w.-]+?)(?:@(.+))?$/.exec(text);
  if (gh?.[1]) return { source: gh[1], ref: gh[2] ?? null };
  const git = /^((?:https?:\/\/|ssh:\/\/|git@)\S+?)(?:#(\S+))?$/.exec(text);
  if (git?.[1]) return { source: git[1], ref: git[2] ?? null };
  return null;
}

/**
 * Whether a package is pinned: own and local packages always are; a marketplace plugin needs a marketplace ref that
 * is not a moving name (`codex plugin add` takes no version; the pin lives in the marketplace, via `--ref`).
 */
export function isPinnedCodexPlugin(pkg: Pick<Package, "source" | "marketplace" | "origin">): boolean {
  if (pkg.origin === "own" || pkg.source === "local") return true;
  const ref = codexMarketplace(pkg.marketplace)?.ref ?? null;
  return ref !== null && ref !== "" && !CODEX_PROFILE.movingRefs.includes(ref);
}

/** Block-like things that carry type, config and an optional runsIn (nodes and shared components). */
type Artifactable = { type: string; config: HarnessNode["config"]; runsIn?: RunsIn | null | undefined };

/** What a block becomes in a Codex project. `runsIn` controller/infrastructure wins over the block type, except for the sandbox, gateway and telemetry blocks. */
export function codexArtifactKind(node: Artifactable): CodexArtifactKind {
  if (node.runsIn === "controller") return "controller";
  if (node.runsIn === "infrastructure") {
    const kind = CODEX_PROFILE.mapping[node.type];
    return kind === "sandbox" || kind === "gateway" || kind === "telemetry" ? kind : "infrastructure";
  }
  if (node.type === "prompt" || node.type === "instructions") {
    const file = String(node.config.file ?? "").trim();
    return CODEX_PROFILE.fileKinds[file] ?? CODEX_PROFILE.mapping[node.type] ?? "design-only";
  }
  return CODEX_PROFILE.mapping[node.type] ?? "design-only";
}

/** Codex's own suggested values for a config field. */
export const codexFieldOptions = (type: string, key: string): string[] => CODEX_PROFILE.fieldOptions[type]?.[key] ?? [];
