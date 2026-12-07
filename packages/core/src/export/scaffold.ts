import type { Project } from "../schema";
import { adapterFor } from "../targets";
import { type PlanEnvelope, lockFile as sharedLockFile } from "../targets/shared";
import { buildPlan } from "./build-plan";

// Scaffold: the files an implementing agent starts from. Pure and deterministic. The files come from the target's adapter.

export { SETTINGS_PATH } from "../targets/pi/scaffold";
export { compare, GENERATED_NOTE, LOCK_PATH, type ScaffoldFile } from "../targets/shared";

/** The design fingerprint in the lock file, and what it was built from. */
export const lockFile = (p: Project, plan: PlanEnvelope = buildPlan(p)): string => sharedLockFile(p, plan);

/** The files to start an implementation from, sorted by path. Throws TargetNotImplementedError for a runtime without adapter. */
export const scaffold = (p: Project) => adapterFor(p.target).scaffold(p);
