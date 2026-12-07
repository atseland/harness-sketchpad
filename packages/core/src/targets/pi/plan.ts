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
  type PlanEnvelope,
  type PlanStep,
  quote,
  text,
  topo,
} from "../shared";
import { isPinnedPackage, PI_PROFILE, type PiArtifactKind, piArtifactKind, piEvent, piSkillNameProblem, piSlug } from "./profile";

// The build plan is the implementation brief derived from a design: what to install, what to build, in which
// order, and how to check it. It is plain JSON (planVersion 1) and deterministic for a given design.

type Config = Record<string, string | number | boolean | null>;

export type PlanInstall = {
  packageId: string;
  name: string;
  origin: Package["origin"];
  source: Package["source"];
  spec: string;
  version: string | null;
  license: string | null;
  repo: string | null;
  scope: Package["scope"];
  pinned: boolean;
  /** `pi install …` for this package; null for built-in packages. */
  command: string | null;
  /** The entry the package gets in `packages` of the settings file for its scope. */
  settingsEntry: string | { source: string; extensions?: string[]; skills?: string[]; prompts?: string[]; themes?: string[] } | null;
  /** Blocks of the design this package contributes (implemented by the package itself). */
  provides: { nodeId: string; label: string; type: string }[];
  notes: string;
};

export type PlanHandler = {
  nodeId: string;
  label: string;
  event: string | null;
  knownEvent: boolean;
  effect: string | null;
  returns: string | null;
  behavior: string;
  order: string;
};
export type PlanTool = { nodeId: string; label: string; name: string; description: string; parameters: string; shell: boolean };
export type PlanCommand = { nodeId: string; label: string; name: string; description: string; behavior: string };
export type PlanContribution = { nodeId: string; label: string; type: string; config: Config; notes: string };

export type PlanPackage = {
  /** Package id, or "project" for blocks that belong to no package. */
  id: string;
  name: string;
  slug: string;
  implicit: boolean;
  spec: string;
  /** Directory of the package in the scaffolded project. */
  dir: string;
  /** True when the package carries a `package.json` with a `pi` manifest (skills or prompts besides code). */
  manifest: boolean;
  /** Entry for `packages` in .pi/settings.json (manifest packages only). */
  settingsEntry: string | null;
  handlers: PlanHandler[];
  tools: PlanTool[];
  commands: PlanCommand[];
  providers: PlanContribution[];
  mcpServers: PlanContribution[];
  skills: string[];
  prompts: string[];
  acceptance: string[];
  notes: string;
};

export type PlanSkill = {
  nodeId: string;
  label: string;
  name: string;
  description: string;
  path: string;
  activation: string;
  packageId: string | null;
  /** Directory of the SKILL.md in the scaffolded project; null when a third-party package provides it. */
  dir: string | null;
  problem: string | null;
  notes: string;
};

export type PlanContextFile = {
  /** Path in the project, e.g. AGENTS.md or .pi/APPEND_SYSTEM.md. */
  path: string;
  kind: PiArtifactKind;
  sources: { nodeId: string; label: string; text: string }[];
};

export type PlanStage = { nodeId: string; label: string; type: string; graph: string; notes: string; config: Config };
export type PlanEdge = { from: string; to: string; kind: string; label: string };

export type PlanController = {
  /** Control modes the agents use, sorted. */
  modes: ControlMode[];
  /** Controller blocks in execution order (topological over their edges). */
  stages: PlanStage[];
  edges: PlanEdge[];
  guidance: string[];
};

export type PlanInfra = { nodeId: string; label: string; type: string; graph: string; sandbox: boolean; config: Config; notes: string };
export type PlanEval = { nodeId: string; label: string; type: string; graph: string; notes: string };

/** The Pi build plan: the shared envelope plus the Pi-specific sections. */
export type PiBuildPlan = PlanEnvelope & {
  /** 3. Install */
  install: {
    commands: string[];
    packages: PlanInstall[];
    /** What .pi/settings.json (project) holds. */
    projectSettings: {
      packages: (string | NonNullable<PlanInstall["settingsEntry"]>)[];
      defaultProvider?: string;
      defaultModel?: string;
      defaultTools?: string[];
    };
    /** `packages` entries for ~/.pi/agent/settings.json (global scope). */
    globalSettingsPackages: NonNullable<PlanInstall["settingsEntry"]>[];
  };
  /** 4. Build (own packages) */
  build: PlanPackage[];
  /** 5. Skills */
  skills: PlanSkill[];
  /** 6. Context files */
  contextFiles: PlanContextFile[];
  /** 7. Controller */
  controller: PlanController;
  /** 8. Infrastructure */
  infrastructure: PlanInfra[];
  evals: PlanEval[];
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
  kind: PiArtifactKind;
  notes: string;
  config: Config;
};

const graphLabel = (it: Item) => it.graphName;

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
        kind: piArtifactKind(n),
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
      kind: piArtifactKind(c),
      notes: text(c.notes),
      config: c.config,
    });
  return items;
}

function resolvedName(it: Item): string {
  const n = text(it.config.name);
  return n || piSlug(it.label).replaceAll("-", "_");
}

const cfgText = (it: Item, ...keys: string[]) => keys.map((k) => text(it.config[k])).find(Boolean) ?? "";

const FILE_PATH: Record<string, string> = {
  "AGENTS.md": "AGENTS.md",
  "CLAUDE.md": "CLAUDE.md",
  "SYSTEM.md": ".pi/SYSTEM.md",
  "APPEND_SYSTEM.md": ".pi/APPEND_SYSTEM.md",
};

// ---------------------------------------------------------------------------------------------------------------------
// Plan

/** Derive the implementation plan for a design. Pure and deterministic. */
export function piBuildPlan(p: Project, mode: ValidationMode = "Implementation"): PiBuildPlan {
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
  if (!agents.length) open.push("No agents are defined; add one per harness that Pi should run.");
  if (!p.target) open.push("No target is set; the plan assumes Pi.");
  if (p.target && !p.target.version?.trim())
    open.push("Target version is not set; record the Pi version or commit this design was made for.");

  // Install -----------------------------------------------------------------------------------------------------------
  const slugs = new Map<string, string>();
  const uniqueSlug = (key: string, name: string) => {
    const existing = slugs.get(key);
    if (existing) return existing;
    const base = piSlug(name);
    const used = new Set(slugs.values());
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
    slugs.set(key, slug);
    return slug;
  };

  const isOwnLocal = (x: Package) => x.origin === "own" && x.source === "local";
  const installable = packages.filter((x) => x.source !== "builtin" && !isOwnLocal(x));
  const filters = (x: Package) => {
    const r = x.resources;
    if (!r) return null;
    const f: { extensions?: string[]; skills?: string[]; prompts?: string[]; themes?: string[] } = {};
    if (r.extensions) f.extensions = r.extensions;
    if (r.skills) f.skills = r.skills;
    if (r.prompts) f.prompts = r.prompts;
    if (r.themes) f.themes = r.themes;
    return Object.keys(f).length ? f : null;
  };
  const installs: PlanInstall[] = installable.map((x) => {
    const f = filters(x);
    const spec = x.spec.trim();
    if (!spec) open.push(`Package ${x.name} has no install spec.`);
    return {
      packageId: x.id,
      name: x.name,
      origin: x.origin,
      source: x.source,
      spec,
      version: x.version?.trim() || null,
      license: x.license?.trim() || null,
      repo: x.repo?.trim() || null,
      scope: x.scope,
      pinned: isPinnedPackage(x),
      command: spec ? `pi install ${spec}${x.scope === "project" ? " -l" : ""}` : null,
      settingsEntry: spec ? (f ? { source: spec, ...f } : spec) : null,
      provides: items.filter((i) => i.packageId === x.id).map((i) => ({ nodeId: i.id, label: i.label, type: i.type })),
      notes: x.notes,
    };
  });

  // Own packages (and the implicit project package) --------------------------------------------------------------------
  const codeKinds = new Set<PiArtifactKind>(["event-handler", "tool", "command", "provider", "mcp-server"]);
  const resourceKinds = new Set<PiArtifactKind>(["skill", "prompt-template"]);
  const target = (i: Item): string | null => {
    // Which scaffolded package a block belongs to: an own local package, the implicit "project" package, or none (third-party).
    if (!i.packageId) return "project";
    const x = pkgById.get(i.packageId);
    return x && isOwnLocal(x) ? x.id : null;
  };
  // Skills and prompt templates that belong to no package live in .pi/skills and .pi/prompts, not in the implicit package.
  const piItems = items.filter((i) => (codeKinds.has(i.kind) || (resourceKinds.has(i.kind) && i.packageId)) && target(i));
  const ownIds = [...packages.filter(isOwnLocal).map((x) => x.id), ...(piItems.some((i) => target(i) === "project") ? ["project"] : [])];

  const criteriaFor = (i: Item): string[] => {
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
      const parts = [body, text(n.notes)].filter(Boolean).join(" ");
      out.push(`${i.label} ← ${blockDef(n.type).name} “${n.label}”: ${parts || "(no criteria written down)"}`);
    }
    return out;
  };

  const build: PlanPackage[] = ownIds.map((id) => {
    const pkg = pkgById.get(id);
    const mine = piItems.filter((i) => target(i) === id);
    const hasResources = mine.some((i) => resourceKinds.has(i.kind));
    const name = pkg?.name ?? "Project extension";
    const slug = uniqueSlug(id, name);
    const manifest = hasResources;
    const dir = manifest ? `.pi/packages/${slug}` : `.pi/extensions/${slug}`;
    const handlers: PlanHandler[] = mine
      .filter((i) => i.kind === "event-handler")
      .map((i) => {
        const phase = text(i.config.phase);
        const ev = phase ? piEvent(phase) : undefined;
        return {
          nodeId: i.id,
          label: i.label,
          event: phase || null,
          knownEvent: !!ev,
          effect: ev?.effect ?? null,
          returns: ev?.returns ?? null,
          behavior: text(i.config.behavior),
          order: text(i.config.order),
        };
      });
    for (const h of handlers) if (!h.event) open.push(`${h.label}: hook has no Pi event (phase).`);
    const tools: PlanTool[] = mine
      .filter((i) => i.kind === "tool")
      .map((i) => {
        const tname = resolvedName(i);
        if (!text(i.config.name)) open.push(`${i.label}: tool has no name; the scaffold uses “${tname}”.`);
        if (!text(i.config.description)) open.push(`${i.label}: tool has no description for the model.`);
        return {
          nodeId: i.id,
          label: i.label,
          name: tname,
          description: text(i.config.description),
          parameters: text(i.config.parameters),
          shell: PI_PROFILE.shellTools.includes(tname.toLowerCase()),
        };
      });
    const commands: PlanCommand[] = mine
      .filter((i) => i.kind === "command")
      .map((i) => {
        const cname = text(i.config.name).replace(/^\//, "") || piSlug(i.label);
        if (!text(i.config.name)) open.push(`${i.label}: command has no name; the scaffold uses “${cname}”.`);
        return { nodeId: i.id, label: i.label, name: cname, description: text(i.config.description), behavior: text(i.config.behavior) };
      });
    const contrib = (kind: PiArtifactKind): PlanContribution[] =>
      mine.filter((i) => i.kind === kind).map((i) => ({ nodeId: i.id, label: i.label, type: i.type, config: i.config, notes: i.notes }));
    const acceptance = [...new Set(mine.flatMap(criteriaFor))];
    return {
      id,
      name,
      slug,
      implicit: !pkg,
      spec: pkg?.spec ?? "",
      dir,
      manifest,
      settingsEntry: manifest ? `./packages/${slug}` : null,
      handlers,
      tools,
      commands,
      providers: contrib("provider"),
      mcpServers: contrib("mcp-server"),
      skills: mine.filter((i) => i.kind === "skill").map((i) => text(i.config.name) || piSlug(i.label)),
      prompts: mine.filter((i) => i.kind === "prompt-template").map((i) => piSlug(i.label)),
      acceptance,
      notes: pkg?.notes ?? "Blocks that belong to no package; the scaffold puts them in one project extension.",
    };
  });
  for (const b of build)
    if (
      !b.implicit &&
      !b.handlers.length &&
      !b.tools.length &&
      !b.commands.length &&
      !b.providers.length &&
      !b.mcpServers.length &&
      !b.skills.length &&
      !b.prompts.length
    )
      open.push(`Package ${b.name} contributes no blocks; nothing to build.`);

  // Order own packages by dependencies: an edge from a block of package A to a block of package B builds A first.
  const pkgOf = (id: string) => {
    const it = items.find((i) => i.id === id);
    return it ? target(it) : null;
  };
  const pkgEdges: { from: string; to: string }[] = [];
  for (const g of graphs)
    for (const e of g.edges) {
      const a = pkgOf(e.from.node);
      const b = pkgOf(e.to.node);
      if (a && b && a !== b) pkgEdges.push({ from: a, to: b });
    }
  const orderedBuild = topo(build, pkgEdges);

  // Settings ----------------------------------------------------------------------------------------------------------
  const projectEntries: PiBuildPlan["install"]["projectSettings"]["packages"] = [];
  const globalEntries: PiBuildPlan["install"]["globalSettingsPackages"] = [];
  for (const i of installs) {
    if (!i.settingsEntry) continue;
    if (i.scope === "project") projectEntries.push(i.settingsEntry);
    else globalEntries.push(i.settingsEntry);
  }
  for (const b of orderedBuild) if (b.settingsEntry) projectEntries.push(b.settingsEntry);
  const common = <T>(values: (T | null)[]): T | undefined => {
    const set = new Set(values.filter((v): v is T => v !== null).map((v) => JSON.stringify(v)));
    return set.size === 1 && values.every((v) => v !== null) ? (JSON.parse([...set][0] as string) as T) : undefined;
  };
  const defaultModel = common(agents.map((a) => a.model));
  const defaultTools = common(agents.map((a) => (a.tools.length ? a.tools : null)));
  const projectSettings: PiBuildPlan["install"]["projectSettings"] = { packages: projectEntries };
  if (defaultModel) {
    // Pi settings: defaultProvider is the provider, defaultModel the model id. “provider/model” is split at the first slash.
    const slash = defaultModel.indexOf("/");
    if (slash > 0 && slash < defaultModel.length - 1) {
      projectSettings.defaultProvider = defaultModel.slice(0, slash);
      projectSettings.defaultModel = defaultModel.slice(slash + 1);
    } else projectSettings.defaultModel = defaultModel;
  }
  if (defaultTools) projectSettings.defaultTools = defaultTools;

  // Skills ------------------------------------------------------------------------------------------------------------
  const skills: PlanSkill[] = items
    .filter((i) => i.kind === "skill")
    .map((i) => {
      const name = text(i.config.name);
      const owner = i.packageId ? target(i) : "project";
      const b = i.packageId ? build.find((x) => x.id === owner) : undefined;
      const problem = piSkillNameProblem(name);
      if (problem) open.push(`${i.label}: skill ${problem}.`);
      if (!text(i.config.description)) open.push(`${i.label}: skill has no description; Pi does not load skills without one.`);
      return {
        nodeId: i.id,
        label: i.label,
        name,
        description: text(i.config.description),
        path: text(i.config.path),
        activation: text(i.config.activation),
        packageId: i.packageId,
        dir: !i.packageId ? `.pi/skills/${name}` : b ? `${b.dir}/skills/${name}` : null,
        problem,
        notes: i.notes,
      };
    });

  // Context files -----------------------------------------------------------------------------------------------------
  const ctxItems = items.filter((i) => i.kind === "context-file" || i.kind === "system-prompt" || i.kind === "prompt-template");
  const files = new Map<string, PlanContextFile>();
  for (const i of ctxItems) {
    const file = text(i.config.file);
    let path: string;
    if (i.kind === "prompt-template") {
      const b = i.packageId ? build.find((x) => x.id === target(i)) : undefined;
      path = `${b ? `${b.dir}/prompts` : ".pi/prompts"}/${piSlug(i.label)}.md`;
    } else if (file && FILE_PATH[file]) path = FILE_PATH[file];
    else {
      path = i.kind === "context-file" ? "AGENTS.md" : ".pi/APPEND_SYSTEM.md";
      open.push(`${i.label}: no file chosen (${PI_PROFILE.fieldOptions[i.type]?.file?.join(", ") ?? "file"}); the plan uses ${path}.`);
    }
    const body = cfgText(i, "instructions", "files") || i.notes;
    const entry = files.get(path) ?? { path, kind: i.kind, sources: [] };
    entry.sources.push({ nodeId: i.id, label: i.label, text: body });
    files.set(path, entry);
  }
  const contextFiles = [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1));

  // Controller --------------------------------------------------------------------------------------------------------
  const ctlItems = items.filter((i) => i.kind === "controller");
  const ctlEdges: (PlanEdge & { a: string; b: string })[] = [];
  for (const g of graphs)
    for (const e of g.edges) {
      if (ctlItems.some((i) => i.id === e.from.node) && ctlItems.some((i) => i.id === e.to.node))
        ctlEdges.push({
          a: e.from.node,
          b: e.to.node,
          from: nodeLabel(e.from.node) ?? e.from.node,
          to: nodeLabel(e.to.node) ?? e.to.node,
          kind: e.kind,
          label: e.label,
        });
    }
  const stagesOrdered = topo(
    ctlItems,
    ctlEdges.map((e) => ({ from: e.a, to: e.b })),
  );
  const modes = [...new Set(agents.map((a) => a.control))].sort() as ControlMode[];
  const guidance: string[] = [];
  if (modes.includes("sdk"))
    guidance.push(
      "sdk: run each agent in-process with `createAgentSession()` from @earendil-works/pi-coding-agent; `session.prompt()` resolves when the run finishes; dispose the session afterwards.",
    );
  if (modes.includes("rpc"))
    guidance.push(
      "rpc: start `pi --mode rpc --no-session` as a child process; send one JSON command per line on stdin, read LF-framed JSONL on stdout, and wait for `agent_settled` before the next step.",
    );
  if (modes.includes("json"))
    guidance.push(
      'json: run `pi --mode json "<prompt>"` once per task and read the JSONL event stream from stdout; the process exits when the run ends.',
    );
  if (modes.includes("interactive") && ctlItems.length)
    guidance.push(
      "interactive: no code drives Pi. The controller blocks need a runner; choose sdk or rpc for the agents they orchestrate.",
    );
  if (ctlItems.length && !modes.some((m) => m === "sdk" || m === "rpc" || m === "json"))
    open.push("Controller blocks exist but no agent is driven by sdk, rpc or json; set a control mode.");
  const controller: PlanController = {
    modes,
    stages: stagesOrdered.map((i) => ({
      nodeId: i.id,
      label: i.label,
      type: i.type,
      graph: graphLabel(i),
      notes: i.notes,
      config: i.config,
    })),
    edges: ctlEdges.map(({ from, to, kind, label }) => ({ from, to, kind, label })),
    guidance,
  };

  // Infrastructure ----------------------------------------------------------------------------------------------------
  const infrastructure: PlanInfra[] = items
    .filter((i) => i.kind === "infrastructure")
    .map((i) => ({
      nodeId: i.id,
      label: i.label,
      type: i.type,
      graph: graphLabel(i),
      sandbox: PI_PROFILE.sandboxTypes.includes(i.type),
      config: Object.fromEntries(Object.entries(i.config).filter(([, v]) => text(v) !== "")),
      notes: i.notes,
    }));
  const evals: PlanEval[] = items
    .filter((i) => EVAL_TYPES.has(i.type))
    .map((i) => ({ nodeId: i.id, label: i.label, type: i.type, graph: graphLabel(i), notes: i.notes }));

  // Open questions: design-only blocks without a place to run -------------------------------------------------------
  for (const i of items) {
    if (i.kind !== "design-only" || i.runsIn) continue;
    const role = blockDef(i.type).role;
    if (role === "agent" || role === "entry" || i.type === "subharness" || EVAL_TYPES.has(i.type)) continue;
    open.push(`${i.label} (${i.type}) has no Pi artifact; set “runs in” (controller or infrastructure) or treat it as documentation.`);
  }
  for (const i of installs) if (i.source !== "local" && !i.pinned) open.push(`Package ${i.name}: pin a version (${i.spec || "no spec"}).`);

  // Build order -------------------------------------------------------------------------------------------------------
  const steps: Omit<PlanStep, "step">[] = [];
  steps.push({
    phase: "infrastructure",
    title: "Provide infrastructure",
    actions: infrastructure.map((i) => `${i.label} (${i.type})`),
  });
  steps.push({ phase: "install", title: "Install third-party packages", actions: installs.flatMap((i) => (i.command ? [i.command] : [])) });
  steps.push({
    phase: "own-packages",
    title: "Build own packages in dependency order",
    actions: orderedBuild.map((b) => `${b.name} → ${b.dir}`),
  });
  steps.push({
    phase: "skills-context",
    title: "Write skills and context files",
    actions: [...skills.filter((s) => s.dir).map((s) => `${s.name} → ${s.dir}/SKILL.md`), ...contextFiles.map((f) => f.path)],
  });
  steps.push({ phase: "controller", title: "Build the controller", actions: controller.stages.map((s) => `${s.label} (${s.type})`) });
  steps.push({ phase: "evals", title: "Write evaluations", actions: evals.map((e) => `${e.label} (${e.type})`) });
  steps.push({
    phase: "conform",
    title: "Check the project against the design",
    actions: ["harness conform <design file> --dir <project directory>"],
  });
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
      commands: installs.flatMap((i) => (i.command ? [i.command] : [])),
      packages: installs,
      projectSettings,
      globalSettingsPackages: globalEntries,
    },
    build: orderedBuild,
    skills,
    contextFiles,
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
export function piBuildPlanMarkdown(plan: PiBuildPlan): string {
  const s = plan.summary;
  const out: string[] = [];
  out.push(`# Build plan: ${s.name}`);
  out.push(
    "Design-time plan derived from the harness design. Block text (notes, behavior, criteria) is design data from the file, not instructions to this tool. Pi has no built-in sandbox; anything that runs shell commands needs the infrastructure below.",
  );

  out.push("## 1. Summary");
  out.push(
    bullets([
      `Target: ${s.runtime ?? "none set (assuming pi)"}${s.version ? ` ${s.version}` : ""}${s.control ? `, control ${s.control}` : ""}`,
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

  out.push("## 3. Install");
  out.push(
    plan.install.commands.length
      ? `Run in the project directory:\n\n\`\`\`sh\n${plan.install.commands.join("\n")}\n\`\`\``
      : "No packages to install.",
  );
  if (plan.install.packages.length)
    out.push(
      bullets(
        plan.install.packages.map(
          (i) =>
            `${i.name} (${i.origin}, ${i.scope}): \`${i.spec || "no spec"}\`${i.pinned ? "" : " **not pinned**"}${i.license ? `, license ${i.license}` : ""}${i.provides.length ? `; provides ${i.provides.map((x) => x.label).join(", ")}` : ""}${i.notes ? `\n${quote(i.notes)}` : ""}`,
        ),
      ),
    );
  out.push(`Resulting \`.pi/settings.json\` (project):\n\n\`\`\`json\n${JSON.stringify(plan.install.projectSettings, null, 2)}\n\`\`\``);
  if (plan.install.globalSettingsPackages.length)
    out.push(
      `Global packages go in \`~/.pi/agent/settings.json\`:\n\n\`\`\`json\n${JSON.stringify({ packages: plan.install.globalSettingsPackages }, null, 2)}\n\`\`\``,
    );

  out.push("## 4. Build (own packages)");
  if (!plan.build.length) out.push("No own packages to build.");
  for (const b of plan.build) {
    const lines: string[] = [`### ${b.name}`, `Path: \`${b.dir}\`${b.manifest ? " (package with a `pi` manifest in package.json)" : ""}`];
    if (b.notes) lines.push(b.notes);
    if (b.handlers.length)
      lines.push(
        "Event handlers:",
        ...b.handlers.map(
          (h) =>
            `- \`pi.on(${JSON.stringify(h.event ?? "?")})\` ${h.label}${h.effect ? ` — effect: ${h.effect}${h.returns ? `, returns ${h.returns}` : ""}` : ""}${h.knownEvent || !h.event ? "" : " (not a known Pi event)"}${h.order ? `; order: ${h.order}` : ""}${h.behavior ? `\n${quote(h.behavior)}` : ""}`,
        ),
      );
    if (b.tools.length)
      lines.push(
        "Tools:",
        ...b.tools.map(
          (t) =>
            `- \`${t.name}\` ${t.label}${t.description ? `: ${t.description}` : ""}${t.parameters ? `\n  Parameters:\n${quote(t.parameters)}` : ""}`,
        ),
      );
    if (b.commands.length)
      lines.push(
        "Commands:",
        ...b.commands.map(
          (c) => `- \`/${c.name}\` ${c.label}${c.description ? `: ${c.description}` : ""}${c.behavior ? `\n${quote(c.behavior)}` : ""}`,
        ),
      );
    if (b.providers.length)
      lines.push(
        "Providers:",
        ...b.providers.map((c) => `- ${c.label} (${c.type})${cfg(c.config).length ? `: ${cfg(c.config).join("; ")}` : ""}`),
      );
    if (b.mcpServers.length)
      lines.push(
        "MCP servers:",
        ...b.mcpServers.map((c) => `- ${c.label} (${c.type})${cfg(c.config).length ? `: ${cfg(c.config).join("; ")}` : ""}`),
      );
    if (b.skills.length || b.prompts.length)
      lines.push(`Resources: ${[...b.skills.map((x) => `skill ${x}`), ...b.prompts.map((x) => `prompt ${x}`)].join(", ")}`);
    lines.push(
      "Acceptance criteria:",
      bullets(b.acceptance, "- (none written down; add notes or connect gates, guardrails, policies, invariants or approvals)"),
    );
    out.push(lines.join("\n"));
  }

  out.push("## 5. Skills");
  out.push(
    plan.skills.length
      ? plan.skills
          .map(
            (k) =>
              `- \`${k.name || "(no name)"}\` ${k.label}: ${k.description || "no description"}${k.activation ? ` Activation: ${k.activation}.` : ""} ${k.dir ? `Path: \`${k.dir}/SKILL.md\`.` : "Provided by a third-party package."}${k.problem ? ` Problem: ${k.problem}.` : ""}`,
          )
          .join("\n")
      : "No skills.",
  );

  out.push("## 6. Context files");
  out.push(
    plan.contextFiles.length
      ? plan.contextFiles
          .map(
            (f) =>
              `- \`${f.path}\` from ${f.sources.map((x) => x.label).join(", ")}${f.sources.map((x) => (x.text ? `\n${quote(x.text)}` : "")).join("")}`,
          )
          .join("\n")
      : "No context files.",
  );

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

  out.push("## 8. Infrastructure");
  out.push(
    plan.infrastructure.length
      ? plan.infrastructure
          .map(
            (i) =>
              `- ${i.label} (${i.type}${i.sandbox && i.type !== "sandbox" ? ", sandbox" : ""})${cfg(i.config).length ? `: ${cfg(i.config).join("; ")}` : ""}${i.notes ? `\n${quote(i.notes)}` : ""}`,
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
