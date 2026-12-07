import { blockDef } from "../catalog";
import {
  CONTROL_MODES,
  type ControlMode,
  PACKAGE_SCOPES,
  PACKAGE_SOURCES,
  type RunsIn,
  type TargetRuntime,
  type ValidationMode,
} from "../constants";
import type { HarnessNode, Package, Project, Target } from "../schema";
import type { Issue } from "../validate";
import type { ConformFs, ConformReport, PlanEnvelope, ScaffoldFile } from "./shared";

// A target adapter is everything one runtime (Pi, Claude Code, ...) contributes: its profile data, design rules,
// artifact mapping, build plan, scaffold and conformance check. The public functions (buildPlan, scaffold,
// conform, fieldOptions, artifactKind, validate's rules hook) dispatch on `target.runtime` through the registry.

/** What the adapter says about the shared enums: which values exist on this runtime. The UI and the rules derive from it. */
export type TargetProfile = {
  runtime: TargetRuntime;
  controlModes: readonly ControlMode[];
  packageSources: readonly Package["source"][];
  packageScopes: readonly Package["scope"][];
};

/** Block-like things that carry type, config and an optional runsIn (nodes and shared components). */
export type Artifactable = { type: string; config: HarnessNode["config"]; runsIn?: RunsIn | undefined };

/** How the packages dialog talks about packages on a runtime. Generic fields drive the UI; the texts and the pin check come from the adapter. */
export type PackageUi = {
  /** What a package is called on this runtime, e.g. "plugin". */
  noun: string;
  specHelp: string;
  /** Sources that need a `marketplace` field. Empty: the field is never shown. */
  marketplaceSources: readonly Package["source"][];
  marketplaceHelp: string;
  /** Which resource filters (`Package.resources`) exist on this runtime. Empty: the section is not shown. */
  resourceKinds: readonly (keyof NonNullable<Package["resources"]>)[];
  /** Whether a third-party package is pinned on this runtime. */
  isPinned(pkg: Pick<Package, "source" | "spec" | "marketplace" | "origin">): boolean;
  unpinnedHint: string;
};

export interface TargetAdapter<Plan extends PlanEnvelope = PlanEnvelope, Profile extends TargetProfile = TargetProfile> {
  readonly runtime: TargetRuntime;
  readonly profile: Readonly<Profile>;
  /** Target-specific design checks. Called for every project that targets this runtime. */
  rules(p: Project, mode: ValidationMode): Issue[];
  /** Texts and the pin check for the packages dialog. */
  readonly packageUi: PackageUi;
  /** What a block becomes in a project for this target. */
  artifactKind(node: Artifactable): string;
  /** The target's own suggested values for a config field (before the catalog's). */
  fieldOptions(type: string, key: string): string[];
  plan(p: Project, mode?: ValidationMode): Plan;
  planMarkdown(plan: Plan): string;
  scaffold(p: Project): ScaffoldFile[];
  conform(p: Project, fs: ConformFs): ConformReport;
}

/** A runtime that is in TARGET_RUNTIMES but has no adapter yet. */
export class TargetNotImplementedError extends Error {
  readonly runtime: string;
  constructor(runtime: string) {
    super(`Target "${runtime}" is not implemented yet: no build plan, scaffold or conformance check exists for it.`);
    this.name = "TargetNotImplementedError";
    this.runtime = runtime;
  }
}

const registry = new Map<TargetRuntime, TargetAdapter>();

/** Register an adapter for its runtime. */
export function registerTarget<P extends PlanEnvelope>(adapter: TargetAdapter<P>): void {
  registry.set(adapter.runtime, adapter as unknown as TargetAdapter);
}

/** The adapter for a runtime, or undefined when there is none (yet). */
export const adapterOf = (runtime: string | null | undefined): TargetAdapter | undefined => registry.get(runtime as TargetRuntime);

/** True when the runtime has an adapter. */
export const isTargetImplemented = (runtime: string | null | undefined): boolean => adapterOf(runtime) !== undefined;

/** The adapter for a project's target. No target means Pi (today's behaviour); a runtime without adapter throws TargetNotImplementedError. */
export function adapterFor(target: Pick<Target, "runtime"> | null | undefined): TargetAdapter {
  const runtime = target?.runtime ?? "pi";
  const adapter = registry.get(runtime);
  if (!adapter) throw new TargetNotImplementedError(runtime);
  return adapter;
}

/**
 * Control modes, package sources and scopes that exist for a target, derived from the adapter's profile.
 * With no target, or a runtime without adapter, every value of the shared enums is offered.
 */
export function targetOptions(target: Pick<Target, "runtime"> | null | undefined): {
  controlModes: readonly ControlMode[];
  packageSources: readonly Package["source"][];
  packageScopes: readonly Package["scope"][];
} {
  const profile = target ? adapterOf(target.runtime)?.profile : undefined;
  return {
    controlModes: profile?.controlModes ?? CONTROL_MODES,
    packageSources: profile?.packageSources ?? PACKAGE_SOURCES,
    packageScopes: profile?.packageScopes ?? PACKAGE_SCOPES,
  };
}

/** The packages dialog's texts for a target. No target, or a runtime without adapter, uses Pi's (today's behaviour). */
export function packageUi(target: Pick<Target, "runtime"> | null | undefined): PackageUi {
  const adapter = (target ? adapterOf(target.runtime) : undefined) ?? adapterOf("pi");
  if (!adapter) throw new TargetNotImplementedError("pi");
  return adapter.packageUi;
}

/** What a block becomes on the project's target, or undefined when the project has no target or its runtime has no adapter. */
export const artifactKind = (target: Pick<Target, "runtime"> | null | undefined, node: Artifactable): string | undefined =>
  target ? adapterOf(target.runtime)?.artifactKind(node) : undefined;

/** Suggested values for a config field: the target's options first, then the catalog's. Free text stays allowed. */
export function fieldOptions(type: string, key: string, project?: Pick<Project, "target">): string[] {
  const target = project?.target ? (adapterOf(project.target.runtime)?.fieldOptions(type, key) ?? []) : [];
  const catalog = blockDef(type).fields.find((f) => f.key === key)?.options ?? [];
  return [...new Set([...target, ...catalog])];
}
