import { registerTarget, type TargetAdapter } from "../adapter";
import { ccConform } from "./conform";
import { type ClaudeCodeBuildPlan, ccBuildPlan, ccBuildPlanMarkdown } from "./plan";
import { CC_PROFILE, ccArtifactKind, ccFieldOptions, isPinnedPlugin } from "./profile";
import { ccIssues } from "./rules";
import { ccScaffold } from "./scaffold";

export type { ClaudeCodeBuildPlan } from "./plan";
export * from "./profile";

/** Claude Code: settings, hooks, skills, subagents, MCP, memory files and plugins around an opaque runtime. */
export const claudeCodeAdapter: TargetAdapter<ClaudeCodeBuildPlan, typeof CC_PROFILE> = {
  runtime: "claude-code",
  profile: CC_PROFILE,
  rules: (p, mode) => ccIssues(p, mode === "Implementation"),
  packageUi: {
    noun: "plugin",
    specHelp: 'Third-party: "<plugin>@<marketplace>", e.g. "formatter@acme-tools". Your own plugin is built from the package name.',
    marketplaceSources: ["marketplace"],
    marketplaceHelp: 'The marketplace the plugin is listed in, pinned to a tag or commit: "github:owner/repo@v1.2.0".',
    resourceKinds: [],
    isPinned: isPinnedPlugin,
    unpinnedHint: "Not pinned. Pin the marketplace to a tag or commit (github:owner/repo@ref); a moving ref like main is not reproducible.",
  },
  artifactKind: ccArtifactKind,
  fieldOptions: ccFieldOptions,
  plan: ccBuildPlan,
  planMarkdown: ccBuildPlanMarkdown,
  scaffold: ccScaffold,
  conform: ccConform,
};

registerTarget(claudeCodeAdapter);
