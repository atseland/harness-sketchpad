import { registerTarget, type TargetAdapter } from "../adapter";
import { codexConform } from "./conform";
import { type CodexBuildPlan, codexBuildPlan, codexBuildPlanMarkdown } from "./plan";
import { CODEX_PROFILE, codexArtifactKind, codexFieldOptions, isPinnedCodexPlugin } from "./profile";
import { codexIssues } from "./rules";
import { codexScaffold } from "./scaffold";

export type { CodexBuildPlan } from "./plan";
export * from "./profile";

/** Codex: config.toml, hooks, rules, skills, agents, AGENTS.md, plugins and MCP around an opaque runtime. */
export const codexAdapter: TargetAdapter<CodexBuildPlan, typeof CODEX_PROFILE> = {
  runtime: "codex",
  profile: CODEX_PROFILE,
  rules: (p, mode) => codexIssues(p, mode === "Implementation"),
  packageUi: {
    noun: "plugin",
    specHelp: 'Third-party: "<plugin>@<marketplace>", e.g. "formatter@acme-tools". Your own plugin is built from the package name.',
    marketplaceSources: ["marketplace"],
    marketplaceHelp:
      'The marketplace the plugin is listed in, pinned with a ref: "github:owner/repo@v1.2.0" (becomes `codex plugin marketplace add --ref`).',
    resourceKinds: [],
    isPinned: isPinnedCodexPlugin,
    unpinnedHint:
      "Not pinned. Pin the marketplace to a tag (github:owner/repo@ref); `codex plugin add` takes no version and a moving ref like main is not reproducible.",
  },
  artifactKind: codexArtifactKind,
  fieldOptions: codexFieldOptions,
  plan: codexBuildPlan,
  planMarkdown: codexBuildPlanMarkdown,
  scaffold: codexScaffold,
  conform: codexConform,
};

registerTarget(codexAdapter);
