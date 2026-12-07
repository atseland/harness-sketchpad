import { stringify } from "smol-toml";
import { blockDef } from "../../catalog";
import type { ControlMode, RunsIn, ValidationMode } from "../../constants";
import { allGraphs, isBoundary } from "../../model/graph";
import type { Graph, Package, Project } from "../../schema";
import { summarize, validateArchitecture } from "../../validate";
import {
  bullets,
  CRITERIA_FIELDS,
  cell,
  cfg,
  designFingerprint,
  EVAL_TYPES,
  neighbours,
  type PlanAgent,
  type PlanConfig,
  type PlanEnvelope,
  type PlanStep,
  quote,
  text,
  topo,
} from "../shared";
import {
  type CodexArtifactKind,
  codexArtifactKind,
  codexEvent,
  codexHandlerType,
  codexMarketplace,
  codexPluginSpec,
  codexSkillNameProblem,
  codexSlug,
  isPinnedCodexPlugin,
} from "./profile";
import {
  approvalProblem,
  declaredSettings,
  execPattern,
  execRuleLines,
  execRuleProblem,
  matcherProblem,
  type RuleDecision,
  sandboxProblem,
} from "./rules";

// The Codex build plan: the implementation brief derived from a design. Plain JSON (planVersion 1) and deterministic.
// Only facts from the pinned profile (rust-v0.174.0) are encoded as files; what is documented only on live docs pages or
// not at all goes into the open questions. Nothing here runs Codex or calls a model.

export const LOCAL_MARKETPLACE = "local-plugins";
export const CONFIG_PATH = ".codex/config.toml";
export const HOOKS_PATH = ".codex/hooks.json";
export const RULES_PATH = ".codex/rules/default.rules";
export const MARKETPLACE_PATH = ".agents/plugins/marketplace.json";
export const INSTRUCTIONS_PATH = "AGENTS.md";
export const USER_CONFIG_WHERE = "$CODEX_HOME/config.toml (default ~/.codex/config.toml)";

export type CodexHookHandler = { type: "command"; command: string } | { type: "mcp_tool"; server: string; tool: string };
export type CodexHookGroup = { matcher?: string; hooks: CodexHookHandler[] };
export type CodexMcpEntry = { url: string } | { command: string; args?: string[] };

/** What the project's `.codex/config.toml` holds: only keys the project layer honours (never the user-only keys). */
export type CodexProjectConfig = {
  sandbox_mode?: string;
  approval_policy?: string;
  sandbox_workspace_write?: { network_access: boolean };
  mcp_servers?: Record<string, CodexMcpEntry>;
  plugins?: Record<string, { enabled: true }>;
};

export type CodexInstall = {
  packageId: string;
  name: string;
  origin: Package["origin"];
  source: Package["source"];
  spec: string;
  plugin: string | null;
  marketplace: string | null;
  /** The marketplace as written in the design. */
  marketplaceSource: string | null;
  /** The git source and ref passed to `codex plugin marketplace add`. */
  gitSource: string | null;
  ref: string | null;
  scope: Package["scope"];
  pinned: boolean;
  version: string | null;
  license: string | null;
  repo: string | null;
  commands: string[];
  provides: { nodeId: string; label: string; type: string }[];
  notes: string;
};

export type CodexHook = {
  nodeId: string;
  label: string;
  event: string | null;
  knownEvent: boolean;
  effect: string | null;
  canBlock: boolean;
  canModify: boolean;
  matcher: string;
  handler: CodexHookHandler["type"] | null;
  /** The handler written into hooks.json; null when the design does not say enough. */
  entry: CodexHookHandler | null;
  /** Script path for a command handler, relative to the project root. */
  script: string | null;
  how: string | null;
  behavior: string;
  order: string;
  /** "project" or the slug of the own plugin that carries it. */
  owner: string;
};

export type CodexSkill = {
  nodeId: string;
  label: string;
  name: string;
  dirName: string;
  description: string;
  /** Command blocks become skills a person invokes: allow_implicit_invocation is false in agents/openai.yaml. */
  userOnly: boolean;
  dir: string | null;
  owner: string | null;
  problem: string | null;
  notes: string;
};

export type CodexSubagent = {
  nodeId: string;
  label: string;
  name: string;
  description: string;
  model: string | null;
  /** Free text from the scope field; agent files have no tool allowlist. */
  scopeNote: string;
  file: string;
  notes: string;
};

export type CodexMcpServer = {
  nodeId: string;
  label: string;
  name: string;
  entry: CodexMcpEntry | null;
  capabilities: string;
  notes: string;
};

export type CodexRule = {
  nodeId: string;
  label: string;
  decision: RuleDecision;
  pattern: string[][];
  justification: string;
  /** An example command taken from the pattern; the file's `match` list checks it at load. */
  example: string;
};
/** What `codex execpolicy check` must answer for a command: the strictest matching decision, or null for no match. */
export type CodexRuleCase = { command: string; decision: RuleDecision | null };

export type CodexInstructionsFile = { path: string; sources: { nodeId: string; label: string; text: string }[] };

export type CodexPluginPlan = {
  id: string;
  name: string;
  slug: string;
  dir: string;
  scope: Package["scope"];
  hooks: string[];
  skills: string[];
  acceptance: string[];
  notes: string;
};

export type CodexStage = { nodeId: string; label: string; type: string; graph: string; notes: string; config: PlanConfig };
export type CodexEdge = { from: string; to: string; kind: string; label: string };
export type CodexController = {
  modes: ControlMode[];
  stages: CodexStage[];
  edges: CodexEdge[];
  guidance: string[];
  /** The sandbox mode passed to `codex exec --sandbox` / the SDK `sandboxMode`; null when the design declares none. */
  sandboxMode: string | null;
};
export type CodexInfra = {
  nodeId: string;
  label: string;
  type: string;
  graph: string;
  kind: CodexArtifactKind;
  effect: string;
  config: PlanConfig;
  notes: string;
};
export type CodexEval = { nodeId: string; label: string; type: string; graph: string; notes: string };

/** The Codex build plan: the shared envelope plus the Codex sections. */
export type CodexBuildPlan = PlanEnvelope & {
  /** 3. Install plugins and marketplaces */
  install: {
    commands: string[];
    packages: CodexInstall[];
    localMarketplace: { name: string; path: string; plugins: { name: string; source: string }[] } | null;
  };
  /** 4. Project config (.codex/config.toml); only keys a project may set */
  config: { path: string; content: CodexProjectConfig };
  /** 5. User-level config: keys Codex strips from a project config (model_provider(s), otel, user-scope plugins) */
  userConfig: { where: string; content: Record<string, unknown>; reasons: string[] } | null;
  /** 6. Trust: what only a person can approve */
  trust: string[];
  hooksFile: { path: string; content: { hooks: Record<string, CodexHookGroup[]> } } | null;
  plugins: CodexPluginPlan[];
  hooks: CodexHook[];
  skills: CodexSkill[];
  subagents: CodexSubagent[];
  mcpServers: CodexMcpServer[];
  rules: { path: string; rules: CodexRule[]; cases: CodexRuleCase[] };
  instructions: CodexInstructionsFile[];
  controller: CodexController;
  infrastructure: CodexInfra[];
  evals: CodexEval[];
};

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

type Item = {
  id: string;
  label: string;
  type: string;
  graph: Graph | null;
  graphName: string;
  runsIn: RunsIn | null;
  packageId: string | null;
  kind: CodexArtifactKind;
  notes: string;
  config: PlanConfig;
};

function gatherItems(p: Project): Item[] {
  const items: Item[] = [];
  for (const g of allGraphs(p))
    for (const n of g.nodes) {
      if (isBoundary(n)) continue;
      items.push({
        id: n.id,
        label: n.label,
        type: n.type,
        graph: g,
        graphName: g.name,
        runsIn: n.runsIn ?? null,
        packageId: n.packageId ?? null,
        kind: codexArtifactKind(n),
        notes: text(n.notes),
        config: n.config,
      });
    }
  for (const c of p.components)
    items.push({
      id: c.id,
      label: c.label,
      type: c.type,
      graph: null,
      graphName: "shared",
      runsIn: c.runsIn ?? null,
      packageId: c.packageId ?? null,
      kind: codexArtifactKind(c),
      notes: text(c.notes),
      config: c.config,
    });
  return items;
}

const URL_RE = /^https?:\/\/\S+$/;

/** The `hooks` map of a hooks.json for the hooks one owner carries (project or an own plugin slug). */
export function hooksFor(hooks: readonly CodexHook[], owner: string): Record<string, CodexHookGroup[]> {
  const byEvent: Record<string, CodexHookGroup[]> = {};
  for (const h of hooks) {
    if (h.owner !== owner || !h.entry || !h.event) continue;
    const list = byEvent[h.event] ?? [];
    const group = list.find((g) => (g.matcher ?? "") === h.matcher);
    if (group) group.hooks.push(h.entry);
    else list.push({ ...(h.matcher ? { matcher: h.matcher } : {}), hooks: [h.entry] });
    byEvent[h.event] = list;
  }
  return Object.fromEntries(Object.entries(byEvent).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const STRICTNESS: Record<RuleDecision, number> = { allow: 0, prompt: 1, forbidden: 2 };

/** The strictest decision of the rules whose pattern is a prefix of the command, or null. */
export function expectedDecision(rules: readonly Pick<CodexRule, "decision" | "pattern">[], command: string): RuleDecision | null {
  const words = command.split(/\s+/).filter(Boolean);
  let best: RuleDecision | null = null;
  for (const r of rules) {
    if (r.pattern.length > words.length) continue;
    if (!r.pattern.every((alts, i) => alts.includes(words[i] as string))) continue;
    if (best === null || STRICTNESS[r.decision] > STRICTNESS[best]) best = r.decision;
  }
  return best;
}

/** The text of a prefix_rule file for the rules. Strings are JSON-quoted, which is valid Starlark for these values. */
export function rulesFileText(rules: readonly CodexRule[]): string {
  const q = JSON.stringify;
  const one = (r: CodexRule) =>
    [
      "prefix_rule(",
      `    pattern = [${r.pattern.map((alts) => (alts.length === 1 ? q(alts[0]) : `[${alts.map((a) => q(a)).join(", ")}]`)).join(", ")}],`,
      `    decision = ${q(r.decision)},`,
      ...(r.justification ? [`    justification = ${q(r.justification)},`] : []),
      `    match = [${q(r.example)}],`,
      ")",
    ].join("\n");
  return `${rules.map(one).join("\n\n")}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan

/** Derive the implementation plan for a design. Pure and deterministic. */
export function codexBuildPlan(p: Project, mode: ValidationMode = "Implementation"): CodexBuildPlan {
  const graphs = allGraphs(p);
  const items = gatherItems(p);
  const packages = p.packages ?? [];
  const pkgById = new Map(packages.map((x) => [x.id, x]));
  const issues = validateArchitecture(p, mode);
  const sum = summarize(issues);
  const nameOfGraph = (id: string) => graphs.find((g) => g.id === id)?.name ?? id;
  const nodeLabel = (id: string | null) => (id ? (items.find((i) => i.id === id)?.label ?? null) : null);
  const open: string[] = [];

  // Agents ------------------------------------------------------------------------------------------------------------
  const agents: PlanAgent[] = (p.agents ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    role: a.role,
    graphId: a.graphId,
    graph: nameOfGraph(a.graphId),
    control: a.control ?? p.target?.control ?? "interactive",
    model: a.model?.trim() || null,
    tools: (a.tools ?? []).map((t) => t.trim()).filter(Boolean),
    packages: a.packages ? a.packages.map((id) => pkgById.get(id)?.name ?? id) : packages.map((x) => x.name),
    allPackages: !a.packages,
    notes: a.notes,
  }));
  if (!agents.length) open.push("No agents are defined; add one per role that Codex should play (subagents are blocks, not agents).");
  if (p.target && !p.target.version?.trim())
    open.push("Target version is not set; record the Codex version this design was made for (the profile is pinned to rust-v0.174.0).");
  if (agents.some((a) => a.tools.length))
    open.push(
      "Agent tool lists are not written anywhere: Codex has no tool allowlist in config.toml or agent files; restrict with sandbox_mode, rules and approval_policy.",
    );

  // Slugs -------------------------------------------------------------------------------------------------------------
  const slugs = new Map<string, string>();
  const uniqueSlug = (scope: string, key: string, name: string) => {
    const k = `${scope}:${key}`;
    const existing = slugs.get(k);
    if (existing) return existing;
    const base = codexSlug(name);
    const used = new Set([...slugs].filter(([x]) => x.startsWith(`${scope}:`)).map(([, v]) => v));
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
    slugs.set(k, slug);
    return slug;
  };

  // Own plugins -------------------------------------------------------------------------------------------------------
  const ownPackages = packages.filter((x) => x.origin === "own");
  const ownSlug = new Map(ownPackages.map((x) => [x.id, uniqueSlug("plugin", x.id, x.name)]));
  /** Where a block lives: "project", the slug of an own plugin, or null for a third-party plugin (it provides the block itself). */
  const ownerOf = (i: Item): string | null => (i.packageId ? (ownSlug.get(i.packageId) ?? null) : "project");
  /** Own plugins carry hooks and skills; other blocks stay in the project even when assigned to a package. */
  const pluginOwner = (i: Item): string | null => {
    const o = ownerOf(i);
    return i.kind === "hook" || i.kind === "skill" ? o : "project";
  };

  // Hooks -------------------------------------------------------------------------------------------------------------
  const hooks: CodexHook[] = items
    .filter((i) => i.kind === "hook")
    .map((i) => {
      const owner = pluginOwner(i);
      const phase = text(i.config.phase);
      const ev = phase ? codexEvent(phase) : undefined;
      const declared = text(i.config.handler);
      const info = declared ? codexHandlerType(declared) : undefined;
      const handlerType = (declared ? (info?.runs ? declared : null) : "command") as CodexHookHandler["type"] | null;
      const behavior = text(i.config.behavior);
      const target = text(i.config.target);
      const matcher = text(i.config.matcher);
      let script: string | null = null;
      let entry: CodexHookHandler | null = null;
      if (!ev)
        open.push(
          `${i.label}: ${phase ? `“${phase}” is not a Codex hook event (Codex drops it silently)` : "hook has no event (phase)"}; it is not written.`,
        );
      else if (!owner) {
        // A third-party plugin provides this hook itself.
      } else if (!declared) open.push(`${i.label}: hook has no handler type; the scaffold uses a command handler.`);
      else if (!handlerType) open.push(`${i.label}: “${declared}” is not a handler Codex runs (command, mcp_tool); it is not written.`);
      if (ev && owner && handlerType) {
        if (handlerType === "command") {
          const slug = uniqueSlug(`hook:${owner}`, i.id, i.label);
          script = owner === "project" ? `.codex/hooks/${slug}.sh` : `plugins/${owner}/hooks/${slug}.sh`;
          entry = {
            type: "command",
            command:
              owner === "project"
                ? `bash "$(git rev-parse --show-toplevel)/${script}"`
                : `bash "$PLUGIN_ROOT/${script.slice(`plugins/${owner}/`.length)}"`,
          };
        } else if (ev.name === "SessionEnd") open.push(`${i.label}: Codex does not run mcp_tool hooks on SessionEnd; it is not written.`);
        else {
          const m = /^([^:\s]+):([^:\s]+)$/.exec(target);
          if (m?.[1] && m[2]) entry = { type: "mcp_tool", server: m[1], tool: m[2] };
          else open.push(`${i.label}: an mcp_tool hook needs server:tool in the target field.`);
        }
      }
      if (ev && matcher && ev.matcher === null) open.push(`${i.label}: ${ev.name} has no matcher; “${matcher}” is not written.`);
      const badMatcher = ev && ev.matcher !== null ? matcherProblem(matcher) : null;
      if (badMatcher) open.push(`${i.label}: matcher ${badMatcher}.`);
      return {
        nodeId: i.id,
        label: i.label,
        event: phase || null,
        knownEvent: !!ev,
        effect: ev?.effect ?? null,
        canBlock: ev?.canBlock ?? false,
        canModify: ev?.canModify ?? false,
        matcher: ev && ev.matcher === null ? "" : matcher,
        handler: handlerType,
        entry,
        script,
        how: ev?.how ?? null,
        behavior,
        order: text(i.config.order),
        owner: owner ?? "third-party",
      };
    });
  if (hooks.some((h) => h.event === "PreToolUse"))
    open.push(
      "PreToolUse updatedInput rewrites a tool call only together with permissionDecision allow [kode]; that it is honoured at runtime was not verified (needs a model turn).",
    );

  // Skills ------------------------------------------------------------------------------------------------------------
  const skills: CodexSkill[] = items
    .filter((i) => i.kind === "skill")
    .map((i) => {
      const userOnly = i.type === "command";
      const name = text(i.config.name).replace(/^\//, "") || codexSlug(i.label);
      const owner = pluginOwner(i);
      const problem = codexSkillNameProblem(name);
      if (problem) open.push(`${i.label}: skill ${problem}.`);
      if (!text(i.config.description)) open.push(`${i.label}: skill has no description; SKILL.md requires name and description.`);
      const dirName = uniqueSlug(`skill:${owner ?? "third-party"}`, i.id, name);
      return {
        nodeId: i.id,
        label: i.label,
        name,
        dirName,
        description: text(i.config.description) || text(i.config.behavior),
        userOnly,
        dir: owner && !problem ? (owner === "project" ? `.agents/skills/${dirName}` : `plugins/${owner}/skills/${dirName}`) : null,
        owner,
        problem,
        notes: i.notes,
      };
    });

  // Subagents ---------------------------------------------------------------------------------------------------------
  const subagents: CodexSubagent[] = items
    .filter((i) => i.kind === "subagent")
    .map((i) => {
      const name = uniqueSlug("agent", i.id, i.label);
      if (!text(i.config.role)) open.push(`${i.label}: subagent has no description (role); Codex requires it in the agent file.`);
      if (text(i.config.scope))
        open.push(`${i.label}: Codex agent files have no tool allowlist; the scope text is kept as a note in developer_instructions.`);
      return {
        nodeId: i.id,
        label: i.label,
        name,
        description: text(i.config.role) || i.label,
        model: text(i.config.model) || null,
        scopeNote: text(i.config.scope),
        file: `.codex/agents/${name}.toml`,
        notes: i.notes,
      };
    });
  if (subagents.length)
    open.push(
      "sandbox_mode, approval_policy, model_provider and mcp_servers in an agent file are documented as not overriding the parent session; the agent-file loader is not in the pinned code [uverifisert in code]. The scaffold writes none of them.",
    );

  // MCP servers (always config.toml: the plugin .mcp.json shape is not in the pinned profile) --------------------
  const mcpServers: CodexMcpServer[] = items
    .filter((i) => i.kind === "mcp-server")
    .map((i) => {
      const name = uniqueSlug("mcp", i.id, i.label);
      const server = text(i.config.server);
      let entry: CodexMcpEntry | null = null;
      if (URL_RE.test(server)) entry = { url: server };
      else if (server) {
        const [command, ...args] = server.split(/\s+/);
        if (command) entry = args.length ? { command, args } : { command };
      } else open.push(`${i.label}: MCP server has no server field (URL or command); it is not written to config.toml.`);
      return { nodeId: i.id, label: i.label, name, entry, capabilities: text(i.config.capabilities), notes: i.notes };
    });
  if (items.some((i) => i.kind === "mcp-server" && i.packageId && ownSlug.has(i.packageId)))
    open.push(
      "MCP servers of an own plugin are written to the project config.toml, not to the plugin: the plugin MCP file shape is not in the pinned profile.",
    );
  if (mcpServers.some((m) => m.entry))
    open.push(
      "Project-defined MCP servers can run commands outside the sandbox and load only for a trusted project [docs: non-interactive-mode].",
    );

  // Instructions -----------------------------------------------------------------------------------------------------
  const instr = new Map<string, CodexInstructionsFile>();
  for (const i of items.filter((x) => x.kind === "instructions-file")) {
    const file = text(i.config.file);
    if (file && file !== INSTRUCTIONS_PATH) open.push(`${i.label}: “${file}” is not read by Codex; the plan uses ${INSTRUCTIONS_PATH}.`);
    const body = text(i.config.instructions) || text(i.config.files) || i.notes;
    const entry = instr.get(INSTRUCTIONS_PATH) ?? { path: INSTRUCTIONS_PATH, sources: [] };
    entry.sources.push({ nodeId: i.id, label: i.label, text: body });
    instr.set(INSTRUCTIONS_PATH, entry);
  }
  const instructions = [...instr.values()];

  // Rules and settings -----------------------------------------------------------------------------------------------
  const rules: CodexRule[] = [];
  for (const i of items.filter((x) => x.kind === "exec-rules")) {
    const lines = execRuleLines({ config: i.config });
    for (const line of lines) {
      const problem = execRuleProblem(line);
      const pattern = execPattern(line.command);
      if (problem || !pattern) {
        open.push(`${i.label}: rule “${line.raw}” ${problem ?? "is not valid"}; it is not written.`);
        continue;
      }
      const example = pattern.map((alts) => alts[0]).join(" ");
      if (!rules.some((r) => r.decision === line.decision && JSON.stringify(r.pattern) === JSON.stringify(pattern)))
        rules.push({ nodeId: i.id, label: i.label, decision: line.decision, pattern, justification: line.justification, example });
    }
    if (!lines.length && !declaredSettings([i]).length)
      open.push(`${i.label}: the rules are prose; write allow:/prompt:/forbid: lines (a command prefix) to make them Codex rules.`);
  }
  const cases: CodexRuleCase[] = [];
  for (const r of rules)
    for (const command of [r.example, `${r.example} --extra`])
      if (!cases.some((c) => c.command === command)) cases.push({ command, decision: expectedDecision(rules, command) });

  const settings = declaredSettings(items);
  const config: CodexProjectConfig = {};
  const pick = (key: "sandbox_mode" | "approval_policy" | "network_access") => {
    const found = settings.filter((s) => s.key === key);
    const first = found[0];
    if (first && found.some((s) => s.value !== first.value))
      open.push(
        `${key} is declared more than once with different values (${[...new Set(found.map((s) => s.value))].join(", ")}); the first one is used.`,
      );
    return first?.value;
  };
  const sandboxMode = pick("sandbox_mode");
  const approval = pick("approval_policy");
  const network = pick("network_access");
  if (sandboxMode) {
    const problem = sandboxProblem(sandboxMode);
    if (problem) open.push(`sandbox_mode ${problem}; it is not written.`);
    else config.sandbox_mode = sandboxMode;
  }
  if (approval) {
    const problem = approvalProblem(approval);
    if (problem) open.push(`approval_policy ${problem}; it is not written.`);
    else config.approval_policy = approval;
  }
  if (network) {
    if (config.sandbox_mode !== "workspace-write")
      open.push("network_access applies to sandbox_mode workspace-write only (sandbox_workspace_write.network_access); it is not written.");
    else if (network === "true" || network === "false") config.sandbox_workspace_write = { network_access: network === "true" };
    else open.push(`network_access must be true or false (${network}); it is not written.`);
  }
  if (!sandboxMode && !approval && items.some((i) => i.kind === "sandbox" || i.kind === "exec-rules"))
    open.push(
      "No sandbox_mode or approval_policy line was found; add `sandbox_mode: workspace-write` and `approval_policy: on-request` lines to a sandbox or policy block.",
    );
  if (items.some((i) => i.type === "egress_proxy"))
    open.push(
      "A network allowlist has no project-config key: sandbox_workspace_write.network_access is a boolean. Domain-level rules need a permission profile (permissions.<name>.network), which this scaffold does not write.",
    );

  // User-level config: gateway and telemetry --------------------------------------------------------------------------
  const userConfig: Record<string, unknown> = {};
  const reasons: string[] = [];
  for (const i of items.filter((x) => x.kind === "gateway")) {
    const url = text(i.config.routing);
    if (!URL_RE.test(url)) {
      open.push(`${i.label}: put the gateway URL (https://…) in the routing field to write a model provider.`);
      continue;
    }
    if (userConfig.model_provider) {
      open.push(`${i.label}: a second gateway; only the first becomes model_provider.`);
      continue;
    }
    const id = uniqueSlug("provider", i.id, i.label);
    userConfig.model_provider = id;
    userConfig.model_providers = {
      [id]: { name: i.label, base_url: url, wire_api: "responses", env_key: "CODEX_GATEWAY_API_KEY" },
    };
    reasons.push(
      `${i.label}: model_provider and model_providers are user-only keys (a project config cannot set them). The API key is read from the environment variable named by env_key; it is never written to a file.`,
    );
  }
  const telemetry = items.filter((x) => x.kind === "telemetry");
  if (telemetry.length) {
    const sink = telemetry.map((i) => text(i.config.sink)).find((s) => URL_RE.test(s));
    if (sink) {
      const base = sink.replace(/\/+$/, "");
      userConfig.otel = {
        environment: "dev",
        log_user_prompt: false,
        exporter: { "otlp-http": { endpoint: `${base}/v1/logs`, protocol: "binary" } },
        trace_exporter: { "otlp-http": { endpoint: `${base}/v1/traces`, protocol: "binary" } },
      };
      reasons.push(
        "otel is a user-only key (a project config cannot set it). log_user_prompt stays false. The /v1/logs and /v1/traces paths follow the OTLP/HTTP convention; check them against your collector.",
      );
    } else open.push("Telemetry blocks have no sink URL (http(s)://…); set one to write an [otel] table.");
  }

  // Install -----------------------------------------------------------------------------------------------------------
  const scopeConfigs = new Map<Package["scope"], Record<string, { enabled: true }>>();
  const enable = (scope: Package["scope"], id: string) => {
    const m = scopeConfigs.get(scope) ?? {};
    m[id] = { enabled: true };
    scopeConfigs.set(scope, m);
  };
  const installs: CodexInstall[] = [];
  for (const x of packages) {
    if (x.origin === "own") continue;
    const spec = x.spec.trim();
    const parsed = codexPluginSpec(spec);
    const marketplaceSource = x.marketplace?.trim() || null;
    const mk = codexMarketplace(marketplaceSource ?? "");
    const commands: string[] = [];
    if (!parsed) open.push(`Package ${x.name}: spec must be <plugin>@<marketplace> (${spec || "empty"}).`);
    else if (!mk) open.push(`Package ${x.name}: set the marketplace as github:owner/repo@ref or <git url>#ref; the plan cannot add it.`);
    else {
      commands.push(`codex plugin marketplace add ${mk.source}${mk.ref ? ` --ref ${mk.ref}` : ""}`);
      commands.push(`codex plugin add ${parsed.plugin}@${parsed.marketplace}`);
      enable(x.scope, `${parsed.plugin}@${parsed.marketplace}`);
    }
    installs.push({
      packageId: x.id,
      name: x.name,
      origin: x.origin,
      source: x.source,
      spec,
      plugin: parsed?.plugin ?? null,
      marketplace: parsed?.marketplace ?? null,
      marketplaceSource,
      gitSource: mk?.source ?? null,
      ref: mk?.ref ?? null,
      scope: x.scope,
      pinned: isPinnedCodexPlugin(x),
      version: x.version?.trim() || null,
      license: x.license?.trim() || null,
      repo: x.repo?.trim() || null,
      commands,
      provides: items.filter((i) => i.packageId === x.id).map((i) => ({ nodeId: i.id, label: i.label, type: i.type })),
      notes: x.notes,
    });
  }
  for (const i of installs)
    if (!i.pinned)
      open.push(
        `Package ${i.name}: pin the marketplace to a tag or commit (${i.marketplaceSource ?? "no marketplace"}); \`codex plugin add\` takes no version.`,
      );
  if (installs.some((i) => i.ref))
    open.push(
      "Whether `codex plugin marketplace add --ref` accepts a raw commit sha is undocumented [uverifisert]; a tag is documented as a Git ref.",
    );
  open.push(
    'The plugin and marketplace state that `codex plugin add` writes ([marketplaces.*] and the cache) lives in user config; the project config.toml only carries the [plugins."<plugin>@<marketplace>"] enabled entry.',
  );

  const ownedCommands: string[] = [];
  const pluginPlans: CodexPluginPlan[] = ownPackages.map((x) => {
    const slug = ownSlug.get(x.id) ?? codexSlug(x.name);
    const mine = items.filter((i) => i.packageId === x.id);
    const criteria = (i: Item): string[] => {
      const out: string[] = [];
      if (i.notes) out.push(`${i.label}: ${i.notes}`);
      if (!i.graph) return out;
      const near = neighbours(i.graph, i.id);
      for (const n of i.graph.nodes) {
        const fields = CRITERIA_FIELDS[n.type];
        if (!fields || !near.has(n.id)) continue;
        const body = fields
          .map((k) => text(n.config[k]))
          .filter(Boolean)
          .join("; ");
        out.push(
          `${i.label} ← ${blockDef(n.type).name} “${n.label}”: ${[body, text(n.notes)].filter(Boolean).join(" ") || "(no criteria written down)"}`,
        );
      }
      return out;
    };
    const plan: CodexPluginPlan = {
      id: x.id,
      name: x.name,
      slug,
      dir: `plugins/${slug}`,
      scope: x.scope,
      hooks: hooks.filter((h) => h.owner === slug).map((h) => h.label),
      skills: skills.filter((s) => s.owner === slug).map((s) => s.name),
      acceptance: [...new Set(mine.flatMap(criteria))],
      notes: x.notes,
    };
    if (!plan.hooks.length && !plan.skills.length)
      open.push(`Package ${x.name} contributes no hooks or skills; nothing to build (own plugins carry hooks and skills).`);
    return plan;
  });
  const pluginOf = (id: string) => {
    const it = items.find((i) => i.id === id);
    return it?.packageId && ownSlug.has(it.packageId) ? it.packageId : null;
  };
  const pkgEdges: { from: string; to: string }[] = [];
  for (const g of graphs)
    for (const e of g.edges) {
      const a = pluginOf(e.from.node);
      const b = pluginOf(e.to.node);
      if (a && b && a !== b) pkgEdges.push({ from: a, to: b });
    }
  const orderedPlugins = topo(pluginPlans, pkgEdges);
  const localMarketplace = orderedPlugins.length
    ? { name: LOCAL_MARKETPLACE, path: MARKETPLACE_PATH, plugins: orderedPlugins.map((x) => ({ name: x.slug, source: `./${x.dir}` })) }
    : null;
  if (localMarketplace) {
    ownedCommands.push("codex plugin marketplace add .");
    for (const x of orderedPlugins) {
      ownedCommands.push(`codex plugin add ${x.slug}@${LOCAL_MARKETPLACE}`);
      enable(x.scope, `${x.slug}@${LOCAL_MARKETPLACE}`);
    }
  }
  const projectPlugins = scopeConfigs.get("project");
  if (projectPlugins) config.plugins = projectPlugins;
  const userPlugins = scopeConfigs.get("user");
  if (userPlugins) {
    userConfig.plugins = userPlugins;
    reasons.push("Plugins with scope user are enabled in user config, not in the project.");
  }
  if (scopeConfigs.has("managed"))
    open.push(
      "Plugins with scope managed are not scaffolded: enable them in system config or requirements.toml (see the profile's managed section).",
    );

  const servers = mcpServers.filter((m) => m.entry);
  if (servers.length) config.mcp_servers = Object.fromEntries(servers.map((m) => [m.name, m.entry as CodexMcpEntry]));

  // Hooks file --------------------------------------------------------------------------------------------------------
  const projectHooks = hooksFor(hooks, "project");
  const hooksFile = Object.keys(projectHooks).length ? { path: HOOKS_PATH, content: { hooks: projectHooks } } : null;

  // Trust --------------------------------------------------------------------------------------------------------------
  const trust: string[] = [
    'Project .codex/ layers (config.toml, hooks.json, rules/) load only for a trusted project: a person adds [projects."<absolute path>"] trust_level = "trusted" to the user config. The scaffold never writes it.',
  ];
  if (hooks.some((h) => h.entry))
    trust.push(
      "Hooks (project and plugin) are non-managed: Codex skips each one until a person reviews and trusts its exact hash in /hooks, and again after any change to the hook or its script. A scaffold cannot pre-trust them. `codex exec --dangerously-bypass-hook-trust` skips the review for one run and is meant only for automation that already vets the hook sources.",
    );
  open.push("Docs pages behind the profile are live “latest” pages, not pinned to rust-v0.174.0; code claims are pinned.");

  // Controller --------------------------------------------------------------------------------------------------------
  const ctlItems = items.filter((i) => i.kind === "controller");
  const ctlEdges: (CodexEdge & { a: string; b: string })[] = [];
  for (const g of graphs)
    for (const e of g.edges)
      if (ctlItems.some((i) => i.id === e.from.node) && ctlItems.some((i) => i.id === e.to.node))
        ctlEdges.push({
          a: e.from.node,
          b: e.to.node,
          from: nodeLabel(e.from.node) ?? e.from.node,
          to: nodeLabel(e.to.node) ?? e.to.node,
          kind: e.kind,
          label: e.label,
        });
  const stagesOrdered = topo(
    ctlItems,
    ctlEdges.map((e) => ({ from: e.a, to: e.b })),
  );
  const modes = [...new Set(agents.map((a) => a.control))].sort() as ControlMode[];
  const guidance: string[] = [];
  if (modes.includes("headless"))
    guidance.push(
      "headless: run `codex exec --json` once per task and read the JSONL events on stdout (thread.started, turn.started, turn.completed, turn.failed, item.*, error). Authenticate with CODEX_API_KEY. `codex exec` runs read-only unless --sandbox says otherwise, and loads project config only for a trusted project.",
    );
  if (modes.includes("sdk"))
    guidance.push(
      'sdk: `import { Codex } from "@openai/codex-sdk"`; `codex.startThread({ model, sandboxMode })` then `await thread.run(prompt)`; the reply is `result.finalResponse`.',
    );
  if (modes.includes("rpc"))
    guidance.push(
      "rpc: spawn `codex app-server` (stdio, JSON-RPC 2.0 as JSON lines): send `initialize`, then the `initialized` notification, then `thread/start` and `turn/start`, and read notifications until `turn/completed`. The command is marked experimental in `codex --help`.",
    );
  if (modes.includes("interactive") && ctlItems.length)
    guidance.push(
      "interactive: no code drives Codex. The controller blocks need a runner; choose headless, sdk or rpc for the agents they orchestrate.",
    );
  if (ctlItems.length && !modes.some((m) => m === "sdk" || m === "headless" || m === "rpc"))
    open.push("Controller blocks exist but no agent is driven by headless, sdk or rpc; set a control mode.");
  const controller: CodexController = {
    modes,
    stages: stagesOrdered.map((i) => ({
      nodeId: i.id,
      label: i.label,
      type: i.type,
      graph: i.graphName,
      notes: i.notes,
      config: i.config,
    })),
    edges: ctlEdges.map(({ from, to, kind, label }) => ({ from, to, kind, label })),
    guidance,
    sandboxMode: config.sandbox_mode ?? null,
  };

  // Infrastructure ----------------------------------------------------------------------------------------------------
  const effectOf = (i: Item): string => {
    switch (i.kind) {
      case "sandbox":
        return "config: sandbox_mode (and sandbox_workspace_write.network_access)";
      case "gateway":
        return "user config: model_provider and model_providers (user-only keys)";
      case "telemetry":
        return "user config: [otel] (user-only key)";
      default:
        return "outside the project: provide it yourself";
    }
  };
  const infrastructure: CodexInfra[] = items
    .filter((i) => i.runsIn === "infrastructure" || i.kind === "sandbox" || i.kind === "gateway" || i.kind === "telemetry")
    .map((i) => ({
      nodeId: i.id,
      label: i.label,
      type: i.type,
      graph: i.graphName,
      kind: i.kind,
      effect: effectOf(i),
      config: Object.fromEntries(Object.entries(i.config).filter(([, v]) => text(v) !== "")),
      notes: i.notes,
    }));
  const evals: CodexEval[] = items
    .filter((i) => EVAL_TYPES.has(i.type))
    .map((i) => ({ nodeId: i.id, label: i.label, type: i.type, graph: i.graphName, notes: i.notes }));

  for (const i of items) {
    if (i.kind !== "design-only" || i.runsIn) continue;
    const role = blockDef(i.type).role;
    if (role === "agent" || role === "entry" || i.type === "subharness" || EVAL_TYPES.has(i.type)) continue;
    open.push(`${i.label} (${i.type}) has no Codex artifact; set “runs in” (controller or infrastructure) or treat it as documentation.`);
  }
  if (!items.some((i) => i.kind === "runtime"))
    open.push("The design has no agent block for Codex; add one agent block and wire its surfaces.");
  open.push("Not set by the scaffold: `model` (choose per agent in the controller) and any key outside the documented project-config set.");

  // Build order -------------------------------------------------------------------------------------------------------
  const commands = [...installs.flatMap((i) => i.commands), ...ownedCommands];
  const steps: Omit<PlanStep, "step">[] = [
    { phase: "user-config", title: "Set user-level config and trust", actions: [...reasons, ...trust] },
    { phase: "infrastructure", title: "Provide infrastructure", actions: infrastructure.map((i) => `${i.label} (${i.type}): ${i.effect}`) },
    { phase: "install", title: "Add marketplaces and install plugins", actions: commands },
    {
      phase: "config",
      title: `Write ${CONFIG_PATH}, ${HOOKS_PATH} and ${RULES_PATH}`,
      actions: [CONFIG_PATH, ...(hooksFile ? [HOOKS_PATH] : []), ...(rules.length ? [RULES_PATH] : [])],
    },
    { phase: "own-plugins", title: "Build own plugins in dependency order", actions: orderedPlugins.map((x) => `${x.name} → ${x.dir}`) },
    {
      phase: "project-components",
      title: "Write project skills, subagents, hook scripts and AGENTS.md",
      actions: [
        ...skills.filter((s) => s.dir && s.owner === "project").map((s) => `${s.name} → ${s.dir}/SKILL.md`),
        ...subagents.map((s) => s.file),
        ...hooks.filter((h) => h.script && h.owner === "project").map((h) => h.script as string),
        ...instructions.map((f) => f.path),
      ],
    },
    { phase: "controller", title: "Build the controller", actions: controller.stages.map((s) => `${s.label} (${s.type})`) },
    { phase: "evals", title: "Write evaluations", actions: evals.map((e) => `${e.label} (${e.type})`) },
    {
      phase: "conform",
      title: "Check the project against the design",
      actions: [
        "harness conform <design file> --dir <project directory>",
        "pnpm --filter @harness/core verify:codex (offline: execpolicy check on the rules, hooks/list through app-server)",
        "Review and trust the hooks in /hooks (a person)",
      ],
    },
  ];
  const buildOrder = steps.map((s, i) => ({ step: i + 1, ...s }));

  return {
    planVersion: 1,
    summary: {
      projectId: p.projectId,
      name: p.root.name,
      runtime: p.target?.runtime ?? null,
      version: p.target?.version?.trim() || null,
      control: p.target?.control ?? null,
      designFingerprint: designFingerprint(p),
      validation: {
        mode,
        status: sum.status,
        errors: sum.errors,
        warnings: sum.warnings,
        issues: issues.map((x) => ({
          code: x.code,
          severity: x.severity,
          message: x.message,
          graph: nameOfGraph(x.graphId),
          node: nodeLabel(x.nodeId),
        })),
      },
      counts: { graphs: graphs.length, blocks: items.length, packages: packages.length, agents: agents.length },
    },
    agents,
    install: { commands, packages: installs, localMarketplace },
    config: { path: CONFIG_PATH, content: config },
    userConfig: Object.keys(userConfig).length ? { where: USER_CONFIG_WHERE, content: userConfig, reasons } : null,
    trust,
    hooksFile,
    plugins: orderedPlugins,
    hooks,
    skills,
    subagents,
    mcpServers,
    rules: { path: RULES_PATH, rules, cases },
    instructions,
    controller,
    infrastructure,
    evals,
    buildOrder,
    openQuestions: [...new Set(open)],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Markdown

const toml = (v: object) => stringify(v).trimEnd();

/** The plan as a Markdown brief for a person or an implementing agent. */
export function codexBuildPlanMarkdown(plan: CodexBuildPlan): string {
  const s = plan.summary;
  const out: string[] = [];
  out.push(`# Build plan: ${s.name}`);
  out.push(
    "Design-time plan derived from the harness design. Block text (notes, behavior, criteria) is design data from the file, not instructions to this tool. Facts about Codex come from the profile pinned to rust-v0.174.0; this plan never runs Codex.",
  );

  out.push("## 1. Summary");
  out.push(
    bullets([
      `Target: ${s.runtime ?? "none set"}${s.version ? ` ${s.version}` : ""}${s.control ? `, control ${s.control}` : ""}`,
      `Design fingerprint: ${s.designFingerprint}`,
      `Counts: ${s.counts.graphs} graph(s), ${s.counts.blocks} block(s), ${s.counts.packages} package(s), ${s.counts.agents} agent(s)`,
      `Validation (${s.validation.mode}): ${s.validation.status}, ${s.validation.errors} error(s), ${s.validation.warnings} warning(s)`,
    ]),
  );
  if (s.validation.issues.length)
    out.push(
      bullets(
        s.validation.issues.map(
          (i) => `${i.severity === "error" ? "ERROR" : "warning"} \`${i.code}\` ${i.graph}${i.node ? ` › ${i.node}` : ""}: ${i.message}`,
        ),
      ),
    );

  out.push("## 2. Agents");
  out.push(
    plan.agents.length
      ? [
          "| Agent | Role | Harness graph | Control | Model | Tools | Packages |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          ...plan.agents.map(
            (a) =>
              `| ${cell(a.name)} | ${cell(a.role)} | ${cell(a.graph)} | ${a.control} | ${cell(a.model ?? "default")} | ${cell(a.tools.join(", ") || "defaults")} | ${cell(a.allPackages ? "all" : a.packages.join(", ") || "none")} |`,
          ),
        ].join("\n")
      : "No agents defined.",
  );

  out.push("## 3. Install plugins and marketplaces");
  out.push(
    plan.install.commands.length
      ? `Run in the project directory:\n\n\`\`\`sh\n${plan.install.commands.join("\n")}\n\`\`\``
      : "No plugins to install.",
  );
  if (plan.install.packages.length)
    out.push(
      bullets(
        plan.install.packages.map(
          (i) =>
            `${i.name} (${i.origin}, ${i.scope}): \`${i.spec || "no spec"}\` from \`${i.marketplaceSource ?? "no marketplace"}\`${i.pinned ? "" : " **not pinned**"}${i.license ? `, license ${i.license}` : ""}${i.provides.length ? `; provides ${i.provides.map((x) => x.label).join(", ")}` : ""}${i.notes ? `\n${quote(i.notes)}` : ""}`,
        ),
      ),
    );
  if (plan.install.localMarketplace)
    out.push(
      `Local marketplace \`${plan.install.localMarketplace.name}\` (\`${plan.install.localMarketplace.path}\`) lists: ${plan.install.localMarketplace.plugins.map((x) => `${x.name} (${x.source})`).join(", ")}`,
    );

  out.push("## 4. Project config");
  out.push(`\`${plan.config.path}\` (only keys a project may set):\n\n\`\`\`toml\n${toml(plan.config.content) || "# (empty)"}\n\`\`\``);
  if (plan.hooksFile) out.push(`\`${plan.hooksFile.path}\`:\n\n\`\`\`json\n${JSON.stringify(plan.hooksFile.content, null, 2)}\n\`\`\``);
  if (plan.rules.rules.length) out.push(`\`${plan.rules.path}\`:\n\n\`\`\`python\n${rulesFileText(plan.rules.rules).trimEnd()}\n\`\`\``);

  out.push("## 5. User-level config (not in the project)");
  out.push(
    plan.userConfig
      ? `${bullets(plan.userConfig.reasons)}\n\nAdd to \`${plan.userConfig.where}\`:\n\n\`\`\`toml\n${toml(plan.userConfig.content)}\n\`\`\``
      : "Nothing needs user-level config.",
  );

  out.push("## 6. Trust");
  out.push(bullets(plan.trust));

  out.push("## 7. Components");
  const comp: string[] = [];
  for (const h of plan.hooks)
    comp.push(
      `- Hook ${h.label}: ${h.event ?? "no event"}${h.matcher ? ` matcher \`${h.matcher}\`` : ""}, ${h.handler ?? "no handler"}${h.effect ? `, effect ${h.effect}${h.canBlock ? " (can block)" : " (cannot block)"}` : ""}${h.script ? ` → \`${h.script}\`` : ""}${h.owner === "project" ? "" : ` [${h.owner}]`}${h.behavior ? `\n${quote(h.behavior)}` : ""}`,
    );
  for (const k of plan.skills)
    comp.push(
      `- Skill \`${k.name}\` ${k.label}${k.userOnly ? " (command, explicit invocation only)" : ""}: ${k.description || "no description"} ${k.dir ? `\`${k.dir}/SKILL.md\`` : "provided by a third-party plugin"}${k.problem ? ` Problem: ${k.problem}.` : ""}`,
    );
  for (const a of plan.subagents)
    comp.push(
      `- Subagent \`${a.name}\` ${a.label}: ${a.description || "no description"}${a.model ? ` Model: ${a.model}.` : ""} \`${a.file}\``,
    );
  for (const m of plan.mcpServers)
    comp.push(
      `- MCP server \`${m.name}\` ${m.label}: ${m.entry ? `\`${JSON.stringify(m.entry)}\`` : "no entry"}${m.capabilities ? `; ${m.capabilities}` : ""}`,
    );
  for (const r of plan.rules.rules)
    comp.push(
      `- Rule ${r.decision}: \`${r.pattern.map((a) => (a.length > 1 ? `(${a.join("|")})` : a[0])).join(" ")}\` (${r.label})${r.justification ? `, ${r.justification}` : ""}`,
    );
  for (const f of plan.instructions)
    comp.push(
      `- Instructions \`${f.path}\` from ${f.sources.map((x) => x.label).join(", ")}${f.sources.map((x) => (x.text ? `\n${quote(x.text)}` : "")).join("")}`,
    );
  out.push(comp.length ? comp.join("\n") : "No components.");

  out.push("## 8. Own plugins");
  if (!plan.plugins.length) out.push("No own plugins to build.");
  for (const b of plan.plugins) {
    const lines = [`### ${b.name}`, `Path: \`${b.dir}\` (.codex-plugin/plugin.json plus skills/ and hooks/)`];
    if (b.notes) lines.push(b.notes);
    lines.push(`Components: ${[...b.hooks.map((x) => `hook ${x}`), ...b.skills.map((x) => `skill ${x}`)].join(", ") || "none"}`);
    lines.push(
      "Acceptance criteria:",
      bullets(b.acceptance, "- (none written down; add notes or connect gates, guardrails, policies, invariants or approvals)"),
    );
    out.push(lines.join("\n"));
  }

  out.push("## 9. Controller");
  out.push(bullets(plan.controller.guidance, "No code-driven control mode."));
  out.push(
    plan.controller.stages.length
      ? `Stages in order:\n${plan.controller.stages.map((x, i) => `${i + 1}. ${x.label} (${x.type})${x.notes ? ` — ${x.notes}` : ""}${cfg(x.config).length ? `\n   ${cfg(x.config).join("; ")}` : ""}`).join("\n")}`
      : "No controller blocks.",
  );
  if (plan.controller.edges.length)
    out.push(
      `Connections:\n${plan.controller.edges.map((e) => `- ${e.from} → ${e.to} (${e.kind}${e.label ? `: ${e.label}` : ""})`).join("\n")}`,
    );

  out.push("## 10. Infrastructure");
  out.push(
    plan.infrastructure.length
      ? plan.infrastructure
          .map(
            (i) =>
              `- ${i.label} (${i.type}) → ${i.effect}${cfg(i.config).length ? `: ${cfg(i.config).join("; ")}` : ""}${i.notes ? `\n${quote(i.notes)}` : ""}`,
          )
          .join("\n")
      : "No infrastructure blocks.",
  );

  out.push("## 11. Build order");
  out.push(
    plan.buildOrder
      .map(
        (s2) => `${s2.step}. ${s2.title}${s2.actions.length ? `\n${s2.actions.map((a) => `   - ${a}`).join("\n")}` : " (nothing to do)"}`,
      )
      .join("\n"),
  );
  if (plan.evals.length)
    out.push(`Evaluation blocks:\n${bullets(plan.evals.map((e) => `${e.label} (${e.type})${e.notes ? `: ${e.notes}` : ""}`))}`);

  out.push("## 12. Open questions");
  out.push(bullets(plan.openQuestions, "None."));
  return `${out.join("\n\n")}\n`;
}
