import { z } from "zod";
import { isBlockType } from "../../catalog";
import piJson from "../../catalog/data/targets/pi.json";
import { CONTROL_MODES, PACKAGE_SCOPES, PACKAGE_SOURCES, type RunsIn } from "../../constants";
import type { HarnessNode, Package } from "../../schema";

// Everything Pi-specific lives in catalog/data/targets/pi.json (facts from the Pi docs at `revision`);
// this module types, checks and queries it. The schema and validate.ts stay target-neutral except for pi_* rules.

export const PI_EVENT_EFFECTS = ["block", "modify", "cancel", "observe"] as const;
export type PiEventEffect = (typeof PI_EVENT_EFFECTS)[number];

export const PI_ARTIFACT_KINDS = [
  "event-handler",
  "tool",
  "command",
  "skill",
  "context-file",
  "system-prompt",
  "prompt-template",
  "provider",
  "mcp-server",
  "controller",
  "infrastructure",
  "design-only",
] as const;
export type PiArtifactKind = (typeof PI_ARTIFACT_KINDS)[number];

const Kind = z.enum(PI_ARTIFACT_KINDS);

const PiProfileSchema = z.object({
  runtime: z.literal("pi"),
  revision: z.string().min(7),
  repo: z.url(),
  sources: z.array(z.url()).min(1),
  docs: z.array(z.string()),
  /** Control modes, package sources and scopes that exist on Pi; the rest of the shared enums does not apply. */
  controlModes: z.array(z.enum(CONTROL_MODES)).min(1),
  packageSources: z.array(z.enum(PACKAGE_SOURCES)).min(1),
  packageScopes: z.array(z.enum(PACKAGE_SCOPES)).min(1),
  events: z.array(z.object({ name: z.string().regex(/^[a-z][a-z_]*$/), effect: z.enum(PI_EVENT_EFFECTS), returns: z.string() })),
  mapping: z.record(z.string(), Kind),
  fileKinds: z.record(z.string(), Kind),
  builtinTools: z.array(z.string()),
  shellTools: z.array(z.string()),
  sandboxTypes: z.array(z.string()),
  settingsKeys: z.array(z.string()),
  skillName: z.object({ pattern: z.string(), maxLength: z.number().int(), descriptionMaxLength: z.number().int() }),
  fieldOptions: z.record(z.string(), z.record(z.string(), z.array(z.string()))),
});

export type PiProfile = z.infer<typeof PiProfileSchema>;
export type PiEvent = PiProfile["events"][number];

const parsed = PiProfileSchema.superRefine((p, ctx) => {
  const names = new Set<string>();
  for (const e of p.events) {
    if (names.has(e.name)) ctx.addIssue({ code: "custom", message: `Duplicate Pi event ${e.name}` });
    names.add(e.name);
  }
  for (const type of Object.keys(p.mapping)) if (!isBlockType(type)) ctx.addIssue({ code: "custom", message: `Unknown block ${type}` });
}).parse(piJson);

/** The Pi profile: events, artifact mapping, built-in tools, settings keys and naming rules. */
export const PI_PROFILE: Readonly<PiProfile> = {
  ...parsed,
  // Hook phases are exactly the Pi event names.
  fieldOptions: { ...parsed.fieldOptions, hook: { ...parsed.fieldOptions.hook, phase: parsed.events.map((e) => e.name) } },
};

const eventsByName = new Map(PI_PROFILE.events.map((e) => [e.name, e]));
export const piEvent = (name: string): PiEvent | undefined => eventsByName.get(name.trim());

const skillNamePattern = new RegExp(PI_PROFILE.skillName.pattern);
/** Why a skill name is not valid for Pi, or null. */
export function piSkillNameProblem(name: string): string | null {
  if (!name) return "name is empty";
  if (name.length > PI_PROFILE.skillName.maxLength) return `name is longer than ${PI_PROFILE.skillName.maxLength} characters`;
  if (!skillNamePattern.test(name)) return "name must use lowercase letters, digits and single hyphens, without leading or trailing hyphen";
  return null;
}

/** The slug a package or skill gets as a directory name. */
export const piSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "unnamed";

/** Whether a package spec pins a version (npm exact version, git ref other than a moving branch). Local/builtin always count as pinned. */
export function isPinnedPackage(pkg: Pick<Package, "source" | "spec">): boolean {
  if (pkg.source === "local" || pkg.source === "builtin") return true;
  const spec = pkg.spec.trim().replace(/^(npm|git):/, "");
  const at = spec.lastIndexOf("@");
  if (at <= 0) return false;
  const ref = spec.slice(at + 1);
  if (pkg.source === "npm") return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(ref);
  return ref !== "" && !["main", "master", "HEAD", "latest"].includes(ref);
}

/** True for block-like things that carry type, config and an optional runsIn (nodes and shared components). */
type Artifactable = { type: string; config: HarnessNode["config"]; runsIn?: RunsIn | undefined };

/** What a block becomes in a Pi project. `runsIn` controller/infrastructure wins over the block type. */
export function piArtifactKind(node: Artifactable): PiArtifactKind {
  if (node.runsIn === "controller") return "controller";
  if (node.runsIn === "infrastructure") return "infrastructure";
  if (node.type === "prompt" || node.type === "instructions") {
    const file = String(node.config.file ?? "").trim();
    const byFile = PI_PROFILE.fileKinds[file];
    if (byFile) return byFile;
    return PI_PROFILE.mapping[node.type] ?? "design-only";
  }
  return PI_PROFILE.mapping[node.type] ?? "design-only";
}

/** Block types with a Pi artifact (ignoring runsIn). */
export const isPiMapped = (type: string): boolean => type in PI_PROFILE.mapping;

/** Pi's own suggested values for a config field. */
export const piFieldOptions = (type: string, key: string): string[] => PI_PROFILE.fieldOptions[type]?.[key] ?? [];
