import { registerTarget, type TargetAdapter } from "../adapter";
import { piConform } from "./conform";
import { type PiBuildPlan, piBuildPlan, piBuildPlanMarkdown } from "./plan";
import { isPinnedPackage, PI_PROFILE, piArtifactKind, piFieldOptions } from "./profile";
import { piIssues } from "./rules";
import { piScaffold } from "./scaffold";

export * from "./profile";

/** Pi: extensions, skills and context files under .pi/. */
export const piAdapter: TargetAdapter<PiBuildPlan, typeof PI_PROFILE> = {
  runtime: "pi",
  profile: PI_PROFILE,
  rules: (p, mode) => piIssues(p, mode === "Implementation"),
  packageUi: {
    noun: "package",
    specHelp: 'Install spec, e.g. "npm:@scope/pkg@1.2.3", "git:github.com/user/repo@v1" or "./extensions/guard".',
    marketplaceSources: ["marketplace"],
    marketplaceHelp: 'Where the package is listed, e.g. "github:owner/repo@ref".',
    resourceKinds: ["extensions", "skills", "prompts", "themes"],
    isPinned: isPinnedPackage,
    unpinnedHint: "Not pinned. Add @version to the spec so installs are reproducible.",
  },
  artifactKind: piArtifactKind,
  fieldOptions: piFieldOptions,
  plan: piBuildPlan,
  planMarkdown: piBuildPlanMarkdown,
  scaffold: piScaffold,
  conform: piConform,
};

registerTarget(piAdapter);
