import { z } from "zod";
import { isBlockType } from "../../catalog";
import claudeCodeJson from "../../catalog/data/targets/claude-code.json";
import { CONTROL_MODES, PACKAGE_SCOPES, PACKAGE_SOURCES, type RunsIn } from "../../constants";
import type { HarnessNode, Package } from "../../schema";

// Everything Claude Code specific lives in catalog/data/targets/claude-code.json: the verified source profile
// (docs/sources/claude-code/claude-code-profile.json, facts from the Claude Code docs at `revision`) plus the target's
// control modes, package sources, scopes and block mapping. Claude Code is closed source: this module only encodes
// what the docs state and never models how Claude Code works inside.

export const CC_EVENT_EFFECTS = ["block", "modify", "context", "observe"] as const;
export type CcEventEffect = (typeof CC_EVENT_EFFECTS)[number];

export const CC_ARTIFACT_KINDS = [
  "hook",
  "skill",
  "subagent",
  "mcp-server",
  "memory-file",
  "permission-rules",
  "sandbox",
  "egress",
  "gateway",
  "telemetry",
  "runtime",
  "controller",
  "infrastructure",
  "design-only",
] as const;
export type CcArtifactKind = (typeof CC_ARTIFACT_KINDS)[number];

const HookEvent = z.object({
  name: z.string().regex(/^[A-Z][A-Za-z]+$/),
  matcher: z.string().nullable(),
  effect: z.enum(CC_EVENT_EFFECTS),
  canBlock: z.boolean(),
  canModify: z.boolean(),
  canAddContext: z.boolean(),
  how: z.string(),
  inputFields: z.array(z.string()),
  source: z.url(),
});

const CcProfileSchema = z.object({
  runtime: z.literal("claude-code"),
  revision: z.string().min(1),
  sources: z.array(z.url()).min(1),
  controlModes: z.array(z.enum(CONTROL_MODES)).min(1),
  packageSources: z.array(z.enum(PACKAGE_SOURCES)).min(1),
  packageScopes: z.array(z.enum(PACKAGE_SCOPES)).min(1),
  hookEvents: z.array(HookEvent).min(1),
  hookHandlerTypes: z.array(z.object({ type: z.string(), fields: z.array(z.string()), source: z.url() })).min(1),
  settingsKeys: z.array(z.string()),
  managedOnlyKeys: z.array(z.string()),
  permissionModes: z.array(z.string()),
  permissionRuleSyntax: z.string(),
  builtinTools: z.array(z.string()),
  absentByDefaultTools: z.array(z.string()),
  skill: z.object({ nameRule: z.string() }).loose(),
  subagent: z.object({ frontmatter: z.array(z.object({ key: z.string(), required: z.boolean(), note: z.string() })) }).loose(),
  sandbox: z.object({ settingsKeys: z.array(z.string()) }).loose(),
  mapping: z.record(z.string(), z.enum(CC_ARTIFACT_KINDS)),
  fileKinds: z.record(z.string(), z.enum(CC_ARTIFACT_KINDS)),
  shellTools: z.array(z.string()),
  reservedPluginNames: z.object({ prefixes: z.array(z.string()), names: z.array(z.string()) }),
  movingRefs: z.array(z.string()),
});

export type CcProfile = z.infer<typeof CcProfileSchema> & {
  /** Suggested values for config fields: hook phases are the hook event names, handlers the handler types. */
  fieldOptions: Record<string, Record<string, string[]>>;
};
export type CcHookEvent = z.infer<typeof HookEvent>;

const parsed = CcProfileSchema.superRefine((p, ctx) => {
  const names = new Set<string>();
  for (const e of p.hookEvents) {
    if (names.has(e.name)) ctx.addIssue({ code: "custom", message: `Duplicate Claude Code hook event ${e.name}` });
    names.add(e.name);
  }
  for (const type of Object.keys(p.mapping)) if (!isBlockType(type)) ctx.addIssue({ code: "custom", message: `Unknown block ${type}` });
}).parse(claudeCodeJson);

/** The Claude Code profile: hook events, handler types, settings keys, built-in tools and the block mapping. */
export const CC_PROFILE: Readonly<CcProfile> = {
  ...parsed,
  fieldOptions: {
    hook: { phase: parsed.hookEvents.map((e) => e.name), handler: parsed.hookHandlerTypes.map((h) => h.type) },
    instructions: { file: ["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md", "CLAUDE.local.md"] },
  },
};

const eventsByName = new Map(CC_PROFILE.hookEvents.map((e) => [e.name, e]));
export const ccEvent = (name: string): CcHookEvent | undefined => eventsByName.get(name.trim());
export const ccHandlerFields = (type: string): readonly string[] | undefined =>
  CC_PROFILE.hookHandlerTypes.find((h) => h.type === type)?.fields;

/** The slug a plugin, skill, subagent or hook script gets as a name. Lowercase letters, digits and single hyphens. */
export const ccSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "unnamed";

/** Why a plugin name fails `claude plugin validate`, or null. */
export function ccPluginNameProblem(name: string): string | null {
  const { prefixes, names } = CC_PROFILE.reservedPluginNames;
  if (!name) return "name is empty";
  if (names.includes(name)) return `“${name}” is a reserved name`;
  const prefix = prefixes.find((x) => name.startsWith(x));
  if (prefix) return `names starting with “${prefix}” are reserved`;
  return null;
}

/** Why a skill name is refused by Claude Code (only the documented refusals), or null. */
export function ccSkillNameProblem(name: string): string | null {
  if (!name) return "name is empty";
  if (/[<>]/.test(name)) return "name must not contain < or >";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: documented refusal of control characters
  if (/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩-]/.test(name)) return "name contains zero-width, control, bidi or private-use characters";
  if (/\s/.test(name.replace(/ /g, "")) || / {2,}|^ | $/.test(name)) return "name may contain only single plain spaces between words";
  return null;
}

/** Why a subagent name is invalid (documented: at most 256 characters, no colon, not starting with a hyphen), or null. */
export function ccSubagentNameProblem(name: string): string | null {
  if (!name) return "name is empty";
  if (name.length > 256) return "name is longer than 256 characters";
  if (name.includes(":")) return "name must not contain a colon";
  if (name.startsWith("-")) return "name must not start with a hyphen";
  return null;
}

const GITHUB_MARKETPLACE = /^github:([\w.-]+\/[\w.-]+)(?:@(.+))?$/;
/** The ref of a package's marketplace (`github:owner/repo@ref`), or null. */
export function ccMarketplaceRef(pkg: Pick<Package, "marketplace">): string | null {
  const m = GITHUB_MARKETPLACE.exec((pkg.marketplace ?? "").trim());
  return m?.[2] ?? null;
}

/** Whether a package is pinned: own and local packages always are; a marketplace plugin needs a marketplace ref that is not a moving name. */
export function isPinnedPlugin(pkg: Pick<Package, "source" | "marketplace" | "origin">): boolean {
  if (pkg.origin === "own" || pkg.source === "local") return true;
  const ref = ccMarketplaceRef(pkg);
  return ref !== null && ref !== "" && !CC_PROFILE.movingRefs.includes(ref);
}

/** Splits `plugin@marketplace`; null when the spec has no marketplace part. */
export function ccPluginSpec(spec: string): { plugin: string; marketplace: string } | null {
  const at = spec.trim().lastIndexOf("@");
  if (at <= 0 || at === spec.trim().length - 1) return null;
  return { plugin: spec.trim().slice(0, at), marketplace: spec.trim().slice(at + 1) };
}

/** Block-like things that carry type, config and an optional runsIn (nodes and shared components). */
type Artifactable = { type: string; config: HarnessNode["config"]; runsIn?: RunsIn | undefined };

/** What a block becomes in a Claude Code project. `runsIn` controller/infrastructure wins over the block type, except for the sandbox and gateway blocks. */
export function ccArtifactKind(node: Artifactable): CcArtifactKind {
  if (node.runsIn === "controller") return "controller";
  if (node.runsIn === "infrastructure") {
    const kind = CC_PROFILE.mapping[node.type];
    return kind === "sandbox" || kind === "egress" || kind === "gateway" || kind === "telemetry" ? kind : "infrastructure";
  }
  if (node.type === "prompt" || node.type === "instructions") {
    const file = String(node.config.file ?? "").trim();
    return CC_PROFILE.fileKinds[file] ?? CC_PROFILE.mapping[node.type] ?? "design-only";
  }
  return CC_PROFILE.mapping[node.type] ?? "design-only";
}

/** Block types with a Claude Code artifact (ignoring runsIn). */
export const isCcMapped = (type: string): boolean => type in CC_PROFILE.mapping;

/** Claude Code's own suggested values for a config field. */
export const ccFieldOptions = (type: string, key: string): string[] => CC_PROFILE.fieldOptions[type]?.[key] ?? [];
