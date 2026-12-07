import { TARGET_RUNTIMES, type ValidationMode } from "../constants";
import type { Project } from "../schema";
import { adapterFor } from "../targets";
import type { ClaudeCodeBuildPlan } from "../targets/claude-code/plan";
import type { CodexBuildPlan } from "../targets/codex/plan";
import type { PiBuildPlan } from "../targets/pi/plan";

// The build plan is the implementation brief derived from a design: what to install, what to build, in which
// order, and how to check it. It is plain JSON (planVersion 1) and deterministic for a given design. The sections
// after the shared envelope belong to the target; this module dispatches to the target's adapter.

export type {
  PlanCommand,
  PlanContextFile,
  PlanContribution,
  PlanController,
  PlanEdge,
  PlanEval,
  PlanHandler,
  PlanInfra,
  PlanInstall,
  PlanPackage,
  PlanSkill,
  PlanStage,
  PlanTool,
} from "../targets/pi/plan";
export {
  designFingerprint,
  PLAN_VERSION,
  type PlanAgent,
  type PlanEnvelope,
  type PlanIssue,
  type PlanStep,
  type PlanSummary,
} from "../targets/shared";

/** The build plan of a project: one plan type per target. Narrow with isPiPlan / isClaudeCodePlan / isCodexPlan (a plan with no runtime is Pi's). */
export type BuildPlan = PiBuildPlan | ClaudeCodeBuildPlan | CodexBuildPlan;

export type { ClaudeCodeBuildPlan, CodexBuildPlan, PiBuildPlan };
export const isClaudeCodePlan = (plan: BuildPlan): plan is ClaudeCodeBuildPlan => plan.summary.runtime === "claude-code";
export const isCodexPlan = (plan: BuildPlan): plan is CodexBuildPlan => plan.summary.runtime === "codex";
export const isPiPlan = (plan: BuildPlan): plan is PiBuildPlan => !isClaudeCodePlan(plan) && !isCodexPlan(plan);

/** Build plan for the project's target (Pi when none is set). Throws TargetNotImplementedError for a runtime without adapter. */
export function buildPlan(p: Project, mode: ValidationMode = "Implementation"): BuildPlan {
  return adapterFor(p.target).plan(p, mode) as BuildPlan;
}

/** The plan as a Markdown brief for a person or an implementing agent. */
export function buildPlanMarkdown(plan: BuildPlan): string {
  const runtime = TARGET_RUNTIMES.find((r) => r === plan.summary.runtime);
  return adapterFor(runtime ? { runtime } : null).planMarkdown(plan);
}
