import claudeCodeProjectJson from "./catalog/data/examples/claude-code-project.harness.json";
import codexProjectJson from "./catalog/data/examples/codex-project.harness.json";
import piProjectJson from "./catalog/data/examples/pi-project.harness.json";
import { loadProject } from "./file";
import type { Project } from "./schema";

/** Complete example projects shipped with the app. The JSON files are the single source (the CLI tests read the same files). */
export const EXAMPLES: readonly { key: string; name: string; description: string }[] = [
  {
    key: "pi-project",
    name: "Example: Pi project",
    description:
      "A complete Pi design: target, packages (third-party and own), three agents, hooks, a tool and a command, with a controller. Open it, then try Validate, Build plan and Agents.",
  },
  {
    key: "claude-code-project",
    name: "Example: Claude Code project",
    description:
      "Claude Code as one opaque node (closed source) with hooks, skills, subagents, an MCP server, permission rules, the built-in sandbox, a model gateway and OpenTelemetry around it, plus an Agent SDK controller. Open it, then try Validate, Build plan and Agents.",
  },
  {
    key: "codex-project",
    name: "Example: Codex project",
    description:
      "Codex as one opaque node with hooks, a rules file, skills, subagents, an MCP server, an own plugin and a pinned third-party plugin, a sandbox, a model gateway and OpenTelemetry (user-level config) around it, plus a codex exec controller. Open it, then try Validate, Build plan and Agents.",
  },
];

const FILES: Record<string, unknown> = {
  "pi-project": piProjectJson,
  "claude-code-project": claudeCodeProjectJson,
  "codex-project": codexProjectJson,
};

/** A fresh, validated copy of an example project (new objects on every call). */
export function exampleProject(key: string): Project {
  if (!Object.hasOwn(FILES, key)) throw new Error(`Unknown example: ${key}`);
  return loadProject(structuredClone(FILES[key]));
}
