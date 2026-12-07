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
  CC_PROFILE,
  type CcArtifactKind,
  ccArtifactKind,
  ccEvent,
  ccPluginSpec,
  ccSkillNameProblem,
  ccSlug,
  isPinnedPlugin,
} from "./profile";
import { permissionLines, permissionRuleProblem } from "./rules";

// The Claude Code build plan: the implementation brief derived from a design. Plain JSON (planVersion 1) and
// deterministic. Claude Code is closed source, so the plan only uses documented extension points: settings,
// hooks, skills, subagents, MCP, memory files, plugins, the Agent SDK and `claude -p`. What the docs do not state
// goes into the open questions instead of the files.

export const LOCAL_MARKETPLACE = "local-plugins";
export const SETTINGS_PATH = ".claude/settings.json";
export const MCP_PATH = ".mcp.json";
export const MARKETPLACE_PATH = ".claude-plugin/marketplace.json";

export type CcHookHandler =
  | { type: "command"; command: string; args: string[] }
  | { type: "http"; url: string }
  | { type: "mcp_tool"; server: string; tool: string }
  | { type: "prompt"; prompt: string }
  | { type: "agent"; prompt: string };
export type CcHookEntry = { matcher?: string; hooks: CcHookHandler[] };
export type CcMcpEntry = { type: "http"; url: string } | { command: string; args?: string[] };

/** What `.claude/settings.json` holds (documented keys only). */
export type CcSettings = {
  hooks?: Record<string, CcHookEntry[]>;
  permissions?: { allow?: string[]; ask?: string[]; deny?: string[] };
  sandbox?: { enabled: true; network?: { allowedDomains: string[] } };
  env?: Record<string, string>;
  enabledPlugins?: Record<string, boolean>;
  extraKnownMarketplaces?: Record<string, { source: { source: "github"; repo: string; ref?: string } }>;
};

export type CcInstall = {
  packageId: string;
  name: string;
  origin: Package["origin"];
  source: Package["source"];
  spec: string;
  /** Plugin name and marketplace name from `<plugin>@<marketplace>`; null for an own plugin. */
  plugin: string | null;
  marketplace: string | null;
  /** The marketplace as written in the design (e.g. github:owner/repo@ref). */
  marketplaceSource: string | null;
  scope: Package["scope"];
  pinned: boolean;
  version: string | null;
  license: string | null;
  repo: string | null;
  /** `claude plugin …` commands for this package; empty when the CLI cannot install it (managed scope) or the spec is incomplete. */
  commands: string[];
  /** True when the entry is written into the project's .claude/settings.json by the scaffold. */
  inProjectSettings: boolean;
  provides: { nodeId: string; label: string; type: string }[];
  notes: string;
};

export type CcHook = {
  nodeId: string;
  label: string;
  event: string | null;
  knownEvent: boolean;
  effect: string | null;
  canBlock: boolean;
  /** Matcher as written; "" for none. */
  matcher: string;
  handler: CcHookHandler["type"] | null;
  /** The handler written into settings or hooks.json; null when the design does not say enough. */
  entry: CcHookHandler | null;
  /** Script path for a command handler, relative to the project root. */
  script: string | null;
  /** The event's documented behaviour, from the Claude Code docs. */
  how: string | null;
  behavior: string;
  order: string;
  /** "project" or the slug of the own plugin that carries it. */
  owner: string;
};

export type CcSkill = {
  nodeId: string;
  label: string;
  name: string;
  /** Directory name under skills/. */
  dirName: string;
  description: string;
  whenToUse: string;
  /** Command blocks become skills only a person invokes. */
  userOnly: boolean;
  /** Directory of the SKILL.md in the scaffold; null when a third-party plugin provides it. */
  dir: string | null;
  owner: string | null;
  problem: string | null;
  notes: string;
};

export type CcSubagent = {
  nodeId: string;
  label: string;
  name: string;
  description: string;
  tools: string[];
  model: string | null;
  /** Free text from the scope field that is not a tool list. */
  scopeNote: string;
  file: string | null;
  owner: string | null;
  notes: string;
};

export type CcMcpServer = {
  nodeId: string;
  label: string;
  name: string;
  entry: CcMcpEntry | null;
  capabilities: string;
  owner: string;
  notes: string;
};

export type CcMemoryFile = {
  path: string;
  kind: CcArtifactKind;
  sources: { nodeId: string; label: string; text: string }[];
};

export type CcPluginPlan = {
  /** Package id of the own plugin. */
  id: string;
  name: string;
  slug: string;
  dir: string;
  scope: Package["scope"];
  hooks: string[];
  skills: string[];
  subagents: string[];
  mcpServers: string[];
  acceptance: string[];
  notes: string;
};

export type CcStage = { nodeId: string; label: string; type: string; graph: string; notes: string; config: PlanConfig };
export type CcEdge = { from: string; to: string; kind: string; label: string };
export type CcController = {
  modes: ControlMode[];
  stages: CcStage[];
  edges: CcEdge[];
  guidance: string[];
  /** Directories of the own plugins the controller loads (SDK `plugins`, CLI `--plugin-dir`). */
  pluginDirs: string[];
  /** Environment the controller passes to Claude Code (OpenTelemetry variables; never credentials). */
  env: Record<string, string>;
};
export type CcInfra = {
  nodeId: string;
  label: string;
  type: string;
  graph: string;
  kind: CcArtifactKind;
  /** Where the block lands: settings, controller env or somewhere outside the project. */
  effect: string;
  config: PlanConfig;
  notes: string;
};
export type CcEval = { nodeId: string; label: string; type: string; graph: string; notes: string };

/** The Claude Code build plan: the shared envelope plus the Claude Code sections. */
export type ClaudeCodeBuildPlan = PlanEnvelope & {
  /** 3. Install plugins and marketplaces */
  install: {
    commands: string[];
    packages: CcInstall[];
    /** The local marketplace that lists the own plugins; null when there are none. */
    localMarketplace: { name: string; path: string; plugins: { name: string; source: string }[] } | null;
  };
  /** 4. Settings */
  settings: {
    path: string;
    content: CcSettings;
    /** Entries for scopes the scaffold does not write (user, local, managed). */
    otherScopes: {
      scope: Package["scope"];
      enabledPlugins: Record<string, boolean>;
      extraKnownMarketplaces: NonNullable<CcSettings["extraKnownMarketplaces"]>;
    }[];
  };
  /** 5. Own plugins */
  plugins: CcPluginPlan[];
  hooks: CcHook[];
  skills: CcSkill[];
  subagents: CcSubagent[];
  mcpServers: CcMcpServer[];
  memoryFiles: CcMemoryFile[];
  /** 6. Controller */
  controller: CcController;
  /** 7. Infrastructure */
  infrastructure: CcInfra[];
  evals: CcEval[];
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
  kind: CcArtifactKind;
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
        kind: ccArtifactKind(n),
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
      kind: ccArtifactKind(c),
      notes: text(c.notes),
      config: c.config,
    });
  return items;
}

/** Splits free text on commas, newlines and whitespace. */
const words = (s: string): string[] => s.split(/[\s,]+/).filter(Boolean);
const DOMAIN = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const URL_RE = /^https?:\/\/\S+$/;
const MODEL = /^(?:sonnet|opus|haiku|fable|inherit|claude-[a-z0-9.\-[\]]+)$/;

/** `github:owner/repo@ref` → { repo, ref }; other marketplace forms are passed to `claude plugin marketplace add` as written. */
function githubMarketplace(source: string): { repo: string; ref: string | null } | null {
  const m = /^github:([\w.-]+\/[\w.-]+?)(?:@(.+))?$/.exec(source.trim());
  return m?.[1] ? { repo: m[1], ref: m[2] ?? null } : null;
}

const MEMORY_PATH: Record<string, string> = {
  "CLAUDE.md": "CLAUDE.md",
  ".claude/CLAUDE.md": ".claude/CLAUDE.md",
  "AGENTS.md": "AGENTS.md",
  "CLAUDE.local.md": "CLAUDE.local.md",
};

/** The `hooks` map of a settings file or hooks.json for the hooks one owner carries (project or an own plugin slug). */
export function hooksFor(hooks: readonly CcHook[], owner: string): Record<string, CcHookEntry[]> {
  const byEvent: Record<string, CcHookEntry[]> = {};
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

// ---------------------------------------------------------------------------------------------------------------------
// Plan

/** Derive the implementation plan for a design. Pure and deterministic. */
export function ccBuildPlan(p: Project, mode: ValidationMode = "Implementation"): ClaudeCodeBuildPlan {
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
  if (!agents.length) open.push("No agents are defined; add one per role that Claude Code should play (subagents are blocks, not agents).");
  if (p.target && !p.target.version?.trim())
    open.push("Target version is not set; record the Claude Code version this design was made for.");

  // Slugs -------------------------------------------------------------------------------------------------------------
  const slugs = new Map<string, string>();
  const uniqueSlug = (scope: string, key: string, name: string) => {
    const k = `${scope}:${key}`;
    const existing = slugs.get(k);
    if (existing) return existing;
    const base = ccSlug(name);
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
  const ownerOf = (i: Item): string | null => {
    if (!i.packageId) return "project";
    return ownSlug.get(i.packageId) ?? null;
  };
  const dirOf = (owner: string) => (owner === "project" ? ".claude" : `plugins/${owner}`);

  // Hooks -------------------------------------------------------------------------------------------------------------
  const hooks: CcHook[] = items
    .filter((i) => i.kind === "hook")
    .map((i) => {
      const owner = ownerOf(i);
      const phase = text(i.config.phase);
      const ev = phase ? ccEvent(phase) : undefined;
      const declared = text(i.config.handler);
      const handlerType = (CC_PROFILE.hookHandlerTypes.some((h) => h.type === declared) ? declared : declared ? null : "command") as
        | CcHookHandler["type"]
        | null;
      const behavior = text(i.config.behavior);
      const target = text(i.config.target);
      const matcher = text(i.config.matcher);
      let script: string | null = null;
      let entry: CcHookHandler | null = null;
      if (!ev)
        open.push(
          `${i.label}: ${phase ? `“${phase}” is not a Claude Code hook event` : "hook has no event (phase)"}; it is not written to the settings.`,
        );
      else if (!owner) {
        // A third-party plugin provides this hook itself.
      } else if (!declared) {
        open.push(`${i.label}: hook has no handler type; the scaffold uses a command handler.`);
      } else if (!handlerType)
        open.push(`${i.label}: “${declared}” is not a hook handler type (${CC_PROFILE.hookHandlerTypes.map((h) => h.type).join(", ")}).`);
      if (ev && owner && handlerType) {
        if (handlerType === "command") {
          script = `${dirOf(owner)}/hooks/${uniqueSlug(`hook:${owner}`, i.id, i.label)}.sh`;
          entry =
            owner === "project"
              ? { type: "command", command: "bash", args: [`\${CLAUDE_PROJECT_DIR}/${script}`] }
              : { type: "command", command: "bash", args: [`\${CLAUDE_PLUGIN_ROOT}/${script.slice(`plugins/${owner}/`.length)}`] };
        } else if (handlerType === "http") {
          if (URL_RE.test(target)) entry = { type: "http", url: target };
          else open.push(`${i.label}: an http hook needs a URL in the target field.`);
        } else if (handlerType === "mcp_tool") {
          const m = /^([^:\s]+):([^:\s]+)$/.exec(target);
          if (m?.[1] && m[2]) entry = { type: "mcp_tool", server: m[1], tool: m[2] };
          else open.push(`${i.label}: an mcp_tool hook needs server:tool in the target field.`);
        } else if (behavior) entry = { type: handlerType, prompt: behavior };
        else open.push(`${i.label}: a ${handlerType} hook needs its prompt in the behavior field.`);
      }
      if (ev && matcher && ev.matcher === null) open.push(`${i.label}: ${ev.name} has no matcher; “${matcher}” is not written.`);
      return {
        nodeId: i.id,
        label: i.label,
        event: phase || null,
        knownEvent: !!ev,
        effect: ev?.effect ?? null,
        canBlock: ev?.canBlock ?? false,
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

  // Skills ------------------------------------------------------------------------------------------------------------
  const skills: CcSkill[] = items
    .filter((i) => i.kind === "skill")
    .map((i) => {
      const userOnly = i.type === "command";
      const rawName = text(i.config.name).replace(/^\//, "");
      const name = rawName || ccSlug(i.label);
      const owner = ownerOf(i);
      const problem = ccSkillNameProblem(name);
      if (problem) open.push(`${i.label}: skill ${problem}.`);
      if (!text(i.config.description)) open.push(`${i.label}: skill has no description; Claude Code lists skills by it.`);
      const dirName = uniqueSlug(`skill:${owner ?? "third-party"}`, i.id, name);
      return {
        nodeId: i.id,
        label: i.label,
        name,
        dirName,
        description: text(i.config.description),
        whenToUse: userOnly ? "" : text(i.config.activation),
        userOnly,
        dir: owner && !problem ? `${dirOf(owner)}/skills/${dirName}` : null,
        owner,
        problem,
        notes: i.notes,
      };
    });

  // Subagents ---------------------------------------------------------------------------------------------------------
  const subagents: CcSubagent[] = items
    .filter((i) => i.kind === "subagent")
    .map((i) => {
      const owner = ownerOf(i);
      const name = uniqueSlug(`agent:${owner ?? "third-party"}`, i.id, i.label);
      const scope = text(i.config.scope);
      const listed = scope ? words(scope) : [];
      const isTool = (t: string) => CC_PROFILE.builtinTools.includes(t.replace(/\(.*$/, "")) || t.startsWith("mcp__");
      const asTools = listed.length > 0 && listed.every(isTool);
      const model = text(i.config.model);
      if (!text(i.config.role)) open.push(`${i.label}: subagent has no description (role); Claude Code requires one.`);
      if (model && !MODEL.test(model))
        open.push(
          `${i.label}: model “${model}” is not an alias (sonnet, opus, haiku, fable, inherit) or a claude- model id; it is not written.`,
        );
      if (scope && !asTools)
        open.push(`${i.label}: the scope field is not a plain tool list; the subagent inherits all tools until you set one.`);
      return {
        nodeId: i.id,
        label: i.label,
        name,
        description: text(i.config.role),
        tools: asTools ? listed : [],
        model: model && MODEL.test(model) ? model : null,
        scopeNote: asTools ? "" : scope,
        file: owner ? `${dirOf(owner)}/agents/${name}.md` : null,
        owner,
        notes: i.notes,
      };
    });

  // MCP servers -------------------------------------------------------------------------------------------------------
  const mcpServers: CcMcpServer[] = items
    .filter((i) => i.kind === "mcp-server")
    .map((i) => {
      const owner = ownerOf(i) ?? "third-party";
      const name = uniqueSlug(`mcp:${owner}`, i.id, i.label);
      const server = text(i.config.server);
      let entry: CcMcpEntry | null = null;
      if (URL_RE.test(server)) entry = { type: "http", url: server };
      else if (server) {
        const [command, ...args] = server.split(/\s+/);
        if (command) entry = args.length ? { command, args } : { command };
      } else open.push(`${i.label}: MCP server has no server field (URL or command); it is not written to .mcp.json.`);
      return { nodeId: i.id, label: i.label, name, entry, capabilities: text(i.config.capabilities), owner, notes: i.notes };
    });

  // Memory files ------------------------------------------------------------------------------------------------------
  const memory = new Map<string, CcMemoryFile>();
  for (const i of items.filter((x) => x.kind === "memory-file")) {
    const file = text(i.config.file);
    let path = MEMORY_PATH[file];
    if (!path) {
      path = i.type === "instructions" ? "CLAUDE.md" : `.claude/rules/${ccSlug(i.label)}.md`;
      open.push(`${i.label}: ${file ? `“${file}” is not a Claude Code memory file` : "no file chosen"}; the plan uses ${path}.`);
    }
    const body = text(i.config.instructions) || text(i.config.files) || i.notes;
    const entry = memory.get(path) ?? { path, kind: i.kind, sources: [] };
    entry.sources.push({ nodeId: i.id, label: i.label, text: body });
    memory.set(path, entry);
  }
  const memoryFiles = [...memory.values()].sort((a, b) => (a.path < b.path ? -1 : 1));

  // Permissions, sandbox, gateway, telemetry ----------------------------------------------------------------------
  const permissions: Required<NonNullable<CcSettings["permissions"]>> = { allow: [], ask: [], deny: [] };
  for (const i of items.filter((x) => x.kind === "permission-rules")) {
    const lines = permissionLines({ config: i.config });
    for (const { effect, rule } of lines) {
      const problem = permissionRuleProblem(rule);
      if (problem) open.push(`${i.label}: rule “${rule}” ${problem}; it is not written.`);
      else if (!permissions[effect].includes(rule)) permissions[effect].push(rule);
    }
    if (!lines.length)
      open.push(`${i.label}: the rules are prose; write allow:/ask:/deny: lines (Tool or Tool(specifier)) to make them permission rules.`);
  }

  const sandboxItems = items.filter((i) => i.kind === "sandbox");
  const egressItems = items.filter((i) => i.kind === "egress");
  const domains: string[] = [];
  for (const i of egressItems) {
    const list = words(text(i.config.allowlist));
    const ok = list.filter((d) => DOMAIN.test(d));
    for (const d of ok) if (!domains.includes(d)) domains.push(d);
    if (list.length && ok.length < list.length)
      open.push(
        `${i.label}: the allowlist has entries that are not domain names (${list.filter((d) => !DOMAIN.test(d)).join(", ")}); only domains go to sandbox.network.allowedDomains.`,
      );
    if (!list.length) open.push(`${i.label}: the allowlist is empty.`);
  }
  if (domains.length && !sandboxItems.length)
    open.push("A network allowlist exists but no sandbox block: sandbox.network only applies when the built-in sandbox is on.");
  const sandbox: CcSettings["sandbox"] = sandboxItems.length
    ? { enabled: true, ...(domains.length ? { network: { allowedDomains: domains } } : {}) }
    : undefined;

  const settingsEnv: Record<string, string> = {};
  const gatewayItems = items.filter((i) => i.kind === "gateway");
  for (const i of gatewayItems) {
    const url = text(i.config.routing);
    if (URL_RE.test(url)) {
      if (settingsEnv.ANTHROPIC_BASE_URL && settingsEnv.ANTHROPIC_BASE_URL !== url)
        open.push(`${i.label}: a second gateway URL; only the first goes to ANTHROPIC_BASE_URL.`);
      else settingsEnv.ANTHROPIC_BASE_URL = url;
    } else open.push(`${i.label}: put the gateway URL (https://…) in the routing field to set ANTHROPIC_BASE_URL.`);
  }
  if (gatewayItems.length)
    open.push(
      "Gateway credentials (ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY) come from the environment of the process that starts Claude Code; they are never written to files.",
    );

  const telemetryItems = items.filter((i) => i.kind === "telemetry");
  const controllerEnv: Record<string, string> = {};
  if (telemetryItems.length) {
    controllerEnv.CLAUDE_CODE_ENABLE_TELEMETRY = "1";
    controllerEnv.OTEL_METRICS_EXPORTER = "otlp";
    controllerEnv.OTEL_LOGS_EXPORTER = "otlp";
    if (telemetryItems.some((i) => i.type === "trace")) {
      controllerEnv.CLAUDE_CODE_ENHANCED_TELEMETRY_BETA = "1";
      controllerEnv.OTEL_TRACES_EXPORTER = "otlp";
    }
    const sink = telemetryItems.map((i) => text(i.config.sink)).find((s) => URL_RE.test(s));
    if (sink) {
      controllerEnv.OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf";
      controllerEnv.OTEL_EXPORTER_OTLP_ENDPOINT = sink;
    } else open.push("Telemetry blocks have no sink URL (http(s)://…); set one to fill OTEL_EXPORTER_OTLP_ENDPOINT.");
    open.push(
      "OpenTelemetry variables are ignored in a repository's .claude/settings.json and .claude/settings.local.json. Set them in the controller's environment (this plan), managed settings, a --settings file or ~/.claude/settings.json.",
    );
  }

  // Install -----------------------------------------------------------------------------------------------------------
  const projectSettingsPlugins: Record<string, boolean> = {};
  const projectMarketplaces: NonNullable<CcSettings["extraKnownMarketplaces"]> = {};
  const other = new Map<
    Package["scope"],
    { enabledPlugins: Record<string, boolean>; extraKnownMarketplaces: NonNullable<CcSettings["extraKnownMarketplaces"]> }
  >();
  const installs: CcInstall[] = [];
  for (const x of packages) {
    if (x.origin === "own") continue;
    const spec = x.spec.trim();
    const parsed = ccPluginSpec(spec);
    const marketplaceSource = x.marketplace?.trim() || null;
    const gh = marketplaceSource ? githubMarketplace(marketplaceSource) : null;
    const commands: string[] = [];
    const scopeArg = x.scope === "user" || x.scope === "project" || x.scope === "local" ? x.scope : null;
    if (!parsed) open.push(`Package ${x.name}: spec must be <plugin>@<marketplace> (${spec || "empty"}).`);
    else if (!marketplaceSource) open.push(`Package ${x.name}: set the marketplace (e.g. github:owner/repo@ref); the plan cannot add it.`);
    else if (!scopeArg)
      open.push(`Package ${x.name}: scope “${x.scope}” cannot be installed with the plugin CLI; install it through managed settings.`);
    else {
      commands.push(
        `claude plugin marketplace add ${gh ? `${gh.repo}${gh.ref ? `@${gh.ref}` : ""}` : marketplaceSource} --scope ${scopeArg}`,
      );
      commands.push(`claude plugin install ${parsed.plugin}@${parsed.marketplace} --scope ${scopeArg}`);
      if (!gh)
        open.push(
          `Package ${x.name}: marketplace “${marketplaceSource}” is not a github:owner/repo@ref source; it is added by the command but not declared in the settings.`,
        );
    }
    let inProject = false;
    if (parsed && gh) {
      const bucket =
        x.scope === "project"
          ? { enabledPlugins: projectSettingsPlugins, extraKnownMarketplaces: projectMarketplaces }
          : (other.get(x.scope) ?? { enabledPlugins: {}, extraKnownMarketplaces: {} });
      bucket.enabledPlugins[`${parsed.plugin}@${parsed.marketplace}`] = true;
      bucket.extraKnownMarketplaces[parsed.marketplace] = {
        source: { source: "github", repo: gh.repo, ...(gh.ref ? { ref: gh.ref } : {}) },
      };
      if (x.scope === "project") inProject = true;
      else other.set(x.scope, bucket);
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
      scope: x.scope,
      pinned: isPinnedPlugin(x),
      version: x.version?.trim() || null,
      license: x.license?.trim() || null,
      repo: x.repo?.trim() || null,
      commands,
      inProjectSettings: inProject,
      provides: items.filter((i) => i.packageId === x.id).map((i) => ({ nodeId: i.id, label: i.label, type: i.type })),
      notes: x.notes,
    });
  }
  for (const i of installs)
    if (!i.pinned) open.push(`Package ${i.name}: pin the marketplace to a tag or commit (${i.marketplaceSource ?? "no marketplace"}).`);
  if (installs.some((i) => i.inProjectSettings))
    open.push(
      "extraKnownMarketplaces and enabledPlugins in .claude/settings.json apply only after the folder is trusted; a `claude -p` or SDK run in an untrusted folder ignores them silently. Install the plugins in the job image with the commands above.",
    );

  const ownedCommands: string[] = [];
  const pluginPlans: CcPluginPlan[] = ownPackages.map((x) => {
    const slug = ownSlug.get(x.id) ?? ccSlug(x.name);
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
    const plan: CcPluginPlan = {
      id: x.id,
      name: x.name,
      slug,
      dir: `plugins/${slug}`,
      scope: x.scope,
      hooks: hooks.filter((h) => h.owner === slug).map((h) => h.label),
      skills: skills.filter((s) => s.owner === slug).map((s) => s.name),
      subagents: subagents.filter((s) => s.owner === slug).map((s) => s.name),
      mcpServers: mcpServers.filter((s) => s.owner === slug).map((s) => s.name),
      acceptance: [...new Set(mine.flatMap(criteria))],
      notes: x.notes,
    };
    if (!plan.hooks.length && !plan.skills.length && !plan.subagents.length && !plan.mcpServers.length)
      open.push(`Package ${x.name} contributes no blocks; nothing to build.`);
    return plan;
  });
  // Own plugins in dependency order: an edge from a block of plugin A to a block of plugin B builds A first.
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
    ownedCommands.push(`claude plugin marketplace add ./ --scope local`);
    for (const x of orderedPlugins) {
      const scope = x.scope === "user" || x.scope === "project" || x.scope === "local" ? x.scope : "local";
      ownedCommands.push(`claude plugin install ${x.slug}@${LOCAL_MARKETPLACE} --scope ${scope}`);
      if (x.scope !== scope)
        open.push(`Plugin ${x.name}: scope “${x.scope}” cannot be installed with the plugin CLI; the plan uses local.`);
    }
    open.push(
      "Own plugins are not listed in enabledPlugins: a relative directory marketplace is not documented in settings files. They load through the commands above, the SDK `plugins` option or `--plugin-dir`.",
    );
  }

  // Settings ----------------------------------------------------------------------------------------------------------
  const hookSettings = hooksFor(hooks, "project");
  const content: CcSettings = {};
  if (Object.keys(hookSettings).length) content.hooks = hookSettings;
  const perm: NonNullable<CcSettings["permissions"]> = {};
  if (permissions.allow.length) perm.allow = permissions.allow;
  if (permissions.ask.length) perm.ask = permissions.ask;
  if (permissions.deny.length) perm.deny = permissions.deny;
  if (Object.keys(perm).length) content.permissions = perm;
  if (sandbox) content.sandbox = sandbox;
  if (Object.keys(settingsEnv).length) content.env = settingsEnv;
  if (Object.keys(projectSettingsPlugins).length) content.enabledPlugins = projectSettingsPlugins;
  if (Object.keys(projectMarketplaces).length) content.extraKnownMarketplaces = projectMarketplaces;
  const otherScopes = [...other.entries()].map(([scope, v]) => ({ scope, ...v })).sort((a, b) => (a.scope < b.scope ? -1 : 1));
  for (const o of otherScopes)
    open.push(`Settings for scope “${o.scope}” are not scaffolded: add the plugin entries by running the install commands.`);

  // Controller --------------------------------------------------------------------------------------------------------
  const ctlItems = items.filter((i) => i.kind === "controller");
  const ctlEdges: (CcEdge & { a: string; b: string })[] = [];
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
  if (modes.includes("sdk"))
    guidance.push(
      "sdk: run each agent with `query({ prompt, options })` from @anthropic-ai/claude-agent-sdk and iterate the messages; the final message has type `result` (subtype `success` carries `result`). `options.env` replaces the process environment, so spread process.env and add the telemetry variables.",
    );
  if (modes.includes("headless"))
    guidance.push(
      "headless: run `claude -p <prompt> --output-format stream-json --verbose` once per task and read the JSON lines from stdout. Every stream-json example in the docs passes --verbose; the docs do not say whether it is required.",
    );
  if (modes.includes("interactive") && ctlItems.length)
    guidance.push(
      "interactive: no code drives Claude Code. The controller blocks need a runner; choose sdk or headless for the agents they orchestrate.",
    );
  if (ctlItems.length && !modes.some((m) => m === "sdk" || m === "headless"))
    open.push("Controller blocks exist but no agent is driven by sdk or headless; set a control mode.");
  const controller: CcController = {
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
    pluginDirs: orderedPlugins.map((x) => `./${x.dir}`),
    env: controllerEnv,
  };

  // Infrastructure ----------------------------------------------------------------------------------------------------
  const effectOf = (i: Item): string => {
    switch (i.kind) {
      case "sandbox":
        return "settings: sandbox.enabled";
      case "egress":
        return "settings: sandbox.network.allowedDomains";
      case "gateway":
        return "settings: env.ANTHROPIC_BASE_URL";
      case "telemetry":
        return "controller environment: OpenTelemetry variables (ignored in project settings)";
      default:
        return "outside the project: provide it yourself";
    }
  };
  const infrastructure: CcInfra[] = items
    .filter(
      (i) => i.runsIn === "infrastructure" || i.kind === "sandbox" || i.kind === "egress" || i.kind === "gateway" || i.kind === "telemetry",
    )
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
  const evals: CcEval[] = items
    .filter((i) => EVAL_TYPES.has(i.type))
    .map((i) => ({ nodeId: i.id, label: i.label, type: i.type, graph: i.graphName, notes: i.notes }));

  // Shell tools without the sandbox ---------------------------------------------------------------------------------
  // (rules flag it; the plan restates it once as a build note)
  if (!sandboxItems.length && agents.some((a) => a.tools.some((t) => CC_PROFILE.shellTools.includes(t.replace(/\(.*$/, "")))))
    open.push("An agent may run shell commands but there is no sandbox block; Claude Code's sandbox is off by default.");

  // Blocks with no artifact ---------------------------------------------------------------------------------------
  for (const i of items) {
    if (i.kind !== "design-only" || i.runsIn) continue;
    const role = blockDef(i.type).role;
    if (role === "agent" || role === "entry" || i.type === "subharness" || EVAL_TYPES.has(i.type)) continue;
    open.push(
      `${i.label} (${i.type}) has no Claude Code artifact; set “runs in” (controller or infrastructure) or treat it as documentation.`,
    );
  }
  if (!items.some((i) => i.type === "claude_code"))
    open.push("The design has no Claude Code block; add the opaque Claude Code block and wire its surfaces.");
  open.push(
    "Not set by the scaffold: the `model` setting (choose per agent in the controller) and enabledMcpjsonServers (a project's .mcp.json servers ask for approval on first use).",
  );

  // Build order -------------------------------------------------------------------------------------------------------
  const steps: Omit<PlanStep, "step">[] = [
    { phase: "infrastructure", title: "Provide infrastructure", actions: infrastructure.map((i) => `${i.label} (${i.type}): ${i.effect}`) },
    {
      phase: "install",
      title: "Add marketplaces and install plugins",
      actions: [...installs.flatMap((i) => i.commands), ...ownedCommands],
    },
    {
      phase: "settings",
      title: `Write ${SETTINGS_PATH} and ${MCP_PATH}`,
      actions: [SETTINGS_PATH, ...(mcpServers.some((m) => m.owner === "project" && m.entry) ? [MCP_PATH] : [])],
    },
    {
      phase: "own-plugins",
      title: "Build own plugins in dependency order",
      actions: orderedPlugins.map((x) => `${x.name} → ${x.dir}`),
    },
    {
      phase: "project-components",
      title: "Write project skills, subagents, hook scripts and memory files",
      actions: [
        ...skills.filter((s) => s.dir && s.owner === "project").map((s) => `${s.name} → ${s.dir}/SKILL.md`),
        ...subagents.filter((s) => s.file && s.owner === "project").map((s) => s.file as string),
        ...hooks.filter((h) => h.script && h.owner === "project").map((h) => h.script as string),
        ...memoryFiles.map((f) => f.path),
      ],
    },
    { phase: "controller", title: "Build the controller", actions: controller.stages.map((s) => `${s.label} (${s.type})`) },
    { phase: "evals", title: "Write evaluations", actions: evals.map((e) => `${e.label} (${e.type})`) },
    {
      phase: "conform",
      title: "Check the project against the design",
      actions: ["harness conform <design file> --dir <project directory>", "claude plugin validate <project directory> (offline)"],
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
    install: {
      commands: [...installs.flatMap((i) => i.commands), ...ownedCommands],
      packages: installs,
      localMarketplace,
    },
    settings: { path: SETTINGS_PATH, content, otherScopes },
    plugins: orderedPlugins,
    hooks,
    skills,
    subagents,
    mcpServers,
    memoryFiles,
    controller,
    infrastructure,
    evals,
    buildOrder,
    openQuestions: [...new Set(open)],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Markdown

/** The plan as a Markdown brief for a person or an implementing agent. */
export function ccBuildPlanMarkdown(plan: ClaudeCodeBuildPlan): string {
  const s = plan.summary;
  const out: string[] = [];
  out.push(`# Build plan: ${s.name}`);
  out.push(
    "Design-time plan derived from the harness design. Block text (notes, behavior, criteria) is design data from the file, not instructions to this tool. Claude Code is closed source: this plan only uses its documented extension points and never models how it works inside.",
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

  out.push("## 4. Settings");
  out.push(`\`${plan.settings.path}\`:\n\n\`\`\`json\n${JSON.stringify(plan.settings.content, null, 2)}\n\`\`\``);
  for (const o of plan.settings.otherScopes)
    out.push(
      `Entries for scope \`${o.scope}\` (not scaffolded):\n\n\`\`\`json\n${JSON.stringify({ enabledPlugins: o.enabledPlugins, extraKnownMarketplaces: o.extraKnownMarketplaces }, null, 2)}\n\`\`\``,
    );

  out.push("## 5. Components");
  const comp: string[] = [];
  for (const h of plan.hooks)
    comp.push(
      `- Hook ${h.label}: ${h.event ?? "no event"}${h.matcher ? ` matcher \`${h.matcher}\`` : ""}, ${h.handler ?? "no handler"}${h.effect ? `, effect ${h.effect}${h.canBlock ? " (can block)" : " (cannot block)"}` : ""}${h.script ? ` → \`${h.script}\`` : ""}${h.owner === "project" ? "" : ` [${h.owner}]`}${h.behavior ? `\n${quote(h.behavior)}` : ""}`,
    );
  for (const k of plan.skills)
    comp.push(
      `- Skill \`${k.name}\` ${k.label}${k.userOnly ? " (command, user only)" : ""}: ${k.description || "no description"}${k.whenToUse ? ` Use when: ${k.whenToUse}.` : ""} ${k.dir ? `\`${k.dir}/SKILL.md\`` : "provided by a third-party plugin"}${k.problem ? ` Problem: ${k.problem}.` : ""}`,
    );
  for (const a of plan.subagents)
    comp.push(
      `- Subagent \`${a.name}\` ${a.label}: ${a.description || "no description"}${a.tools.length ? ` Tools: ${a.tools.join(", ")}.` : ""}${a.model ? ` Model: ${a.model}.` : ""} ${a.file ? `\`${a.file}\`` : "provided by a third-party plugin"}`,
    );
  for (const m of plan.mcpServers)
    comp.push(
      `- MCP server \`${m.name}\` ${m.label}: ${m.entry ? `\`${JSON.stringify(m.entry)}\`` : "no entry"}${m.capabilities ? `; ${m.capabilities}` : ""} [${m.owner}]`,
    );
  for (const f of plan.memoryFiles)
    comp.push(
      `- Memory file \`${f.path}\` from ${f.sources.map((x) => x.label).join(", ")}${f.sources.map((x) => (x.text ? `\n${quote(x.text)}` : "")).join("")}`,
    );
  out.push(comp.length ? comp.join("\n") : "No components.");

  out.push("## 6. Own plugins");
  if (!plan.plugins.length) out.push("No own plugins to build.");
  for (const b of plan.plugins) {
    const lines = [`### ${b.name}`, `Path: \`${b.dir}\` (.claude-plugin/plugin.json plus component directories)`];
    if (b.notes) lines.push(b.notes);
    const parts = [
      ...b.hooks.map((x) => `hook ${x}`),
      ...b.skills.map((x) => `skill ${x}`),
      ...b.subagents.map((x) => `subagent ${x}`),
      ...b.mcpServers.map((x) => `MCP server ${x}`),
    ];
    lines.push(`Components: ${parts.join(", ") || "none"}`);
    lines.push(
      "Acceptance criteria:",
      bullets(b.acceptance, "- (none written down; add notes or connect gates, guardrails, policies, invariants or approvals)"),
    );
    out.push(lines.join("\n"));
  }

  out.push("## 7. Controller");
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
  if (Object.keys(plan.controller.env).length)
    out.push(
      `Controller environment (set by the process that starts Claude Code):\n\n\`\`\`sh\n${Object.entries(plan.controller.env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")}\n\`\`\``,
    );

  out.push("## 8. Infrastructure");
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

  out.push("## 9. Build order");
  out.push(
    plan.buildOrder
      .map(
        (s2) => `${s2.step}. ${s2.title}${s2.actions.length ? `\n${s2.actions.map((a) => `   - ${a}`).join("\n")}` : " (nothing to do)"}`,
      )
      .join("\n"),
  );
  if (plan.evals.length)
    out.push(`Evaluation blocks:\n${bullets(plan.evals.map((e) => `${e.label} (${e.type})${e.notes ? `: ${e.notes}` : ""}`))}`);

  out.push("## 10. Open questions");
  out.push(bullets(plan.openQuestions, "None."));
  return `${out.join("\n\n")}\n`;
}
