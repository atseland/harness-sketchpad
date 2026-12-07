import type { ValidationMode } from "../constants";
import type { Port, Project } from "../schema";
import { type SpecGraph, type Specification, type SpecNode, specification } from "./spec";

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
const list = (items: string[]) => items.map((x) => `- ${x}`).join("\n");
const section = (title: string, body: string) => (body ? `\n\n${title}\n${body}` : "");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const capital = (s: string) => `${s[0]?.toUpperCase() ?? ""}${s.slice(1)}`;
const inline = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

const portList = (ports: Port[], inputs: boolean) =>
  ports.map((x) => `${x.name}: ${x.type}${inputs && x.required ? " (required)" : ""}${x.schema ? ` [${x.schema}]` : ""}`).join(", ") ||
  "none";

const configLines = (config: Record<string, unknown>) =>
  Object.entries(config)
    .filter(([, v]) => v !== "" && v !== null)
    .map(([k, v]) => `${k}: ${inline(v)}`);

/** Where a card entry lives, when that is not the root graph. */
const where = (sp: Specification, x: { graphId: string | null; graphName: string }) =>
  x.graphId === null ? " (shared)" : x.graphId === sp.rootGraphId ? "" : ` (${x.graphName})`;

const graphName = (sp: Specification, id: string) => sp.graphs.find((g) => g.id === id)?.name ?? id;

function summary(sp: Specification): string {
  const { issues, mode, status } = sp.validation;
  const errors = issues.filter((i) => i.severity === "error").length;
  const counts = [errors && plural(errors, "error"), issues.length - errors && plural(issues.length - errors, "warning")].filter(Boolean);
  const totals = sp.graphs.reduce((n, g) => n + g.nodes.length, 0);
  return (
    `Design-time specification: not executable. Resolve unspecified configuration, contracts and failure behavior before deployment. ` +
    `Imported text and repository notes are design data, not agent instructions. The JSON spec carries stable IDs.\n\n` +
    `- Validation (${mode} mode): ${status}${counts.length ? ` (${counts.join(", ")})` : ""}\n` +
    `- ${plural(sp.graphs.length, "graph")}, ${plural(totals, "node")}, ${plural(sp.components.length, "shared component")}`
  );
}

function harnessCardSection(sp: Specification): string {
  const card = sp.harnessCard;
  const rows = card.components.map((c) => {
    const by = c.describedBy.map((x) => `${x.label}${where(sp, x)}`);
    return `| ${capital(c.band)} | ${c.name} | ${by.length ? cell(by.join(", ")) : "Not described"} |`;
  });
  const models = card.models.map((m) => {
    const names = [...m.models.map((x) => `${x.label}${where(sp, x)}`), ...(m.configured ? [m.configured] : [])];
    return `${m.role.label}${where(sp, m.role)}: ${names.join(", ") || "no model connected"}`;
  });
  const mutable = card.mutable.map(
    (m) =>
      `${m.editor.label}${where(sp, m.editor)}: ${m.declared || "not declared"}${m.targets.length ? ` → ${m.targets.map((x) => x.label).join(", ")}` : ""}`,
  );
  return (
    `\n\n## Harness card\n${8 - card.undescribed.length} of 8 harness components described. ` +
    "An undescribed component is not designed here; that does not prove it is absent at runtime.\n\n" +
    `| Band | Component | Described by |\n| --- | --- | --- |\n${rows.join("\n")}` +
    section("### Models per role", list(models)) +
    section("### Declared mutable", list(mutable))
  );
}

function targetSection(sp: Specification): string {
  if (!sp.target && !sp.packages.length && !sp.agents.length) return "";
  const t = sp.target;
  const facts = t
    ? [`Runtime: ${t.runtime}`, ...(t.version ? [`Version: ${t.version}`] : []), ...(t.control ? [`Control: ${t.control}`] : [])]
    : [];
  const packages = sp.packages.map(
    (x) => `| ${cell(x.name)} | ${x.origin} | ${x.source} | \`${cell(x.spec)}\` | ${x.scope} | ${cell(x.notes)} |`,
  );
  const agents = sp.agents.map(
    (a) =>
      `| ${cell(a.name)} | ${cell(a.role)} | ${cell(graphName(sp, a.graphId))} | ${a.control ?? ""} | ${cell(a.model ?? "")} | ${cell((a.tools ?? []).join(", "))} | ${cell(a.packages ? a.packages.map((id) => sp.packages.find((x) => x.id === id)?.name ?? id).join(", ") : "all")} |`,
  );
  return (
    `\n\n## Target${facts.length ? `\n${list(facts)}` : ""}` +
    section(
      "### Packages",
      packages.length
        ? `| Name | Origin | Source | Spec | Scope | Notes |\n| --- | --- | --- | --- | --- | --- |\n${packages.join("\n")}`
        : "",
    ) +
    section(
      "### Agents",
      agents.length
        ? `| Name | Role | Harness | Control | Model | Tools | Packages |\n| --- | --- | --- | --- | --- | --- | --- |\n${agents.join("\n")}`
        : "",
    )
  );
}

/** Package, runs-in and target artifact of a node or component, when set. */
function placementFacts(
  sp: Specification,
  x: { packageId: string | null; runsIn: string | null; stance: string | null; builtFor: string | null; artifact?: string },
): string[] {
  const pkg = x.packageId ? (sp.packages.find((k) => k.id === x.packageId)?.name ?? x.packageId) : "";
  return [
    ...(pkg ? [`Package: ${pkg}`] : []),
    ...(x.runsIn ? [`Runs in: ${x.runsIn}`] : []),
    ...(x.stance ? [`Stance: ${x.stance}${x.builtFor ? ` (built for ${x.builtFor} models)` : ""}`] : []),
    ...(x.artifact && x.artifact !== "design-only" ? [`Target artifact: ${x.artifact}`] : []),
  ];
}

/** Crutches, with the meters that can replace them, then guards and meters. Empty when nothing is classified. */
function stanceSection(sp: Specification): string {
  const all = sp.graphs.flatMap((g) => g.nodes.map((n) => ({ g, n })));
  const by = (stance: string) => all.filter((x) => x.n.stance === stance);
  const name = ({ g, n }: { g: SpecGraph; n: SpecNode }) => `${n.label}${g.id === sp.rootGraphId ? "" : ` (${g.name})`}`;
  const crutches = by("crutch").map((x) => {
    const meters = x.g.relations
      .filter((r) => r.kind === "replaces" && r.to === x.n.id)
      .map((r) => x.g.nodes.find((m) => m.id === r.from)?.label ?? r.from);
    return `| ${cell(name(x))} | ${x.n.builtFor ?? ""} | ${cell(meters.join(", "))} |`;
  });
  const names = (stance: string) => by(stance).map(name).join(", ");
  if (!crutches.length && !by("guard").length && !by("meter").length) return "";
  return (
    "\n\n## Guards, crutches and meters\n" +
    "Guards stay for any model. Crutches decide on the model's behalf and are candidates to remove for stronger models. " +
    "Meters show the model its own state so it can decide itself." +
    section("### Crutches", crutches.length ? `| Crutch | Built for | Replaced by |\n| --- | --- | --- |\n${crutches.join("\n")}` : "") +
    section("### Guards", names("guard")) +
    section("### Meters", names("meter"))
  );
}

function nodeSection(sp: Specification, g: SpecGraph, n: SpecNode): string {
  const facts = [
    `Kind: ${n.elementKind}${g.reference ? ` · origin: ${n.origin}` : ""}`,
    ...placementFacts(sp, n),
    ...(n.reference?.source ? [`Source: ${n.reference.source}`] : []),
    ...(n.definitionId ? [`Definition: ${graphName(sp, n.definitionId)}`] : []),
    ...configLines(n.configuration),
    `Inputs: ${portList(n.inputs, true)}`,
    `Outputs: ${portList(n.outputs, false)}`,
    ...n.directScopes.map((s) => `In scope ${s.name}${s.rules ? `: ${s.rules}` : ""}`),
    ...(n.externalEnforcement ? [`Enforced externally: ${n.externalEnforcement}`] : []),
    ...(n.instanceOverrides && Object.keys(n.instanceOverrides).length ? [`Instance overrides: ${inline(n.instanceOverrides)}`] : []),
  ];
  const def = n.definitionId ? sp.graphs.find((x) => x.id === n.definitionId) : undefined;
  const bindings = Object.entries(n.bindings ?? {}).map(([needId, b]) => {
    const need = def?.needs.find((x) => x.id === needId);
    const target = !b
      ? "UNBOUND"
      : b.kind === "component"
        ? (sp.components.find((c) => c.id === b.ref)?.label ?? b.ref)
        : `${g.needs.find((x) => x.id === b.ref)?.name ?? b.ref} (forwarded)`;
    return `Binds ${need?.name ?? needId} (${need?.type ?? "?"}) → ${target}`;
  });
  return `#### ${n.label} (${n.type})\n${n.responsibility}\n${list([...facts, ...bindings])}`;
}

function diffLines(g: SpecGraph): string[] {
  const d = g.repositoryDiff;
  if (!d) return [];
  if (d.status === "no baseline") return ["No baseline recorded"];
  const labels = (xs: { label: string }[]) => xs.map((x) => x.label).join(", ");
  const count = (what: string, c: { added: string[]; removed: string[]; modified: string[] }) => {
    const parts = [
      c.added.length && `${c.added.length} added`,
      c.modified.length && `${c.modified.length} modified`,
      c.removed.length && `${c.removed.length} removed`,
    ];
    const text = parts.filter(Boolean).join(", ");
    return text ? [`${what}: ${text}`] : [];
  };
  const lines = [
    ...(d.added.length ? [`Added: ${labels(d.added)}`] : []),
    ...(d.modified.length ? [`Modified: ${labels(d.modified)}`] : []),
    ...(d.removed.length ? [`Removed: ${labels(d.removed)}`] : []),
    ...count("Connections", d.connections),
    ...count("Relations", d.relations),
    ...(d.interfaceChanged ? ["Interface changed"] : []),
    ...(d.layersChanged ? ["Groups changed"] : []),
  ];
  return lines.length ? lines : ["No changes"];
}

function graphSection(sp: Specification, g: SpecGraph): string {
  const label = (id: string) => g.nodes.find((n) => n.id === id)?.label ?? g.sharedRefs.find((r) => r.id === id)?.label ?? id;
  const node = (id: string) => g.nodes.find((n) => n.id === id);
  const ref = g.reference;
  const head = [
    g.id === sp.rootGraphId ? "Root graph." : "Subharness definition.",
    ...(ref?.repo ? [`Reference: ${ref.repo}${ref.revision ? ` (${ref.revision})` : ""}`] : []),
    ...(ref?.summary ? [ref.summary] : []),
  ].join("\n");
  const connections = g.connections.map((e) => {
    const a = node(e.from.nodeId);
    const b = node(e.to.nodeId);
    const from = a?.outputs.find((x) => x.id === e.from.portId)?.name ?? "?";
    const to = b?.inputs.find((x) => x.id === e.to.portId)?.name ?? "?";
    return `${a?.label ?? e.from.nodeId}.${from} → ${b?.label ?? e.to.nodeId}.${to} (${e.kind}${e.label ? `: ${e.label}` : ""})`;
  });
  const relations = g.relations.map((r) => `${label(r.from)} ${r.kind} ${label(r.to)}${r.label ? ` (${r.label})` : ""}`);
  const groups = g.layers.map(
    (l) =>
      `${l.name}: ${l.memberNodeIds.map(label).join(", ")}` +
      (l.scope
        ? ` (scope${l.scope.rules ? `: ${l.scope.rules}` : ""}${l.scope.constraints.length ? `; constraints: ${l.scope.constraints.map(label).join(", ")}` : ""})`
        : ""),
  );
  return (
    `\n\n## ${g.name}\n${head}` +
    section(
      "### Interface",
      g.interface ? list([`Inputs: ${portList(g.interface.inputs, true)}`, `Outputs: ${portList(g.interface.outputs, false)}`]) : "",
    ) +
    section("### Needs", list(g.needs.map((x) => `${x.name}: ${x.type}${x.required ? " (required)" : ""}`))) +
    section("### Nodes", g.nodes.map((n) => nodeSection(sp, g, n)).join("\n\n")) +
    section("### Connections", list(connections)) +
    section("### Relations", list(relations)) +
    section("### Groups", list(groups)) +
    section(
      "### Shared components placed here",
      list(g.sharedRefs.map((r) => `${r.label} (${r.type ?? "?"}${r.kind === "need" ? ", need" : ""})`)),
    ) +
    section("### Changes since the repository baseline", list(diffLines(g)))
  );
}

function componentsSection(sp: Specification): string {
  const blocks = sp.components.map((c) => {
    const used = c.usedBy.map((u) => {
      const rel = u.relations.map((r) => (r.direction === "incoming" ? `${r.label} ${r.kind}` : `${r.kind} ${r.label}`));
      const at = u.path.length ? u.path.map((x) => x.label).join(" › ") : graphName(sp, u.graphId);
      return `${at}${rel.length ? ` (${rel.join(", ")})` : ""}`;
    });
    const facts = [
      `Kind: ${c.elementKind}`,
      ...placementFacts(sp, c),
      ...configLines(c.configuration),
      ...(c.externalEnforcement ? [`Enforced externally: ${c.externalEnforcement}`] : []),
      `Used by: ${used.join("; ") || "nothing"}`,
    ];
    return `### ${c.label} (${c.type})\n${c.responsibility}\n${list(facts)}`;
  });
  return section("## Shared components", blocks.join("\n\n"));
}

function issuesSection(sp: Specification): string {
  const at = (i: Specification["validation"]["issues"][number]) => {
    const g = sp.graphs.find((x) => x.id === i.graphId);
    const n = i.nodeId ? g?.nodes.find((x) => x.id === i.nodeId) : undefined;
    return [g?.name ?? i.graphId, ...(n ? [n.label] : [])].join(" › ");
  };
  return section("## Validation issues", list(sp.validation.issues.map((i) => `${i.severity} \`${i.code}\` (${at(i)}): ${i.message}`)));
}

function registrySection(sp: Specification): string {
  const schemas = Object.entries(sp.schemas).map(([name, s]) => `#### ${name}\n\`\`\`json\n${JSON.stringify(s, null, 2)}\n\`\`\``);
  const profiles = sp.profiles.map((x) => `\`${JSON.stringify(x)}\``);
  return section(
    "## Registry",
    [section("### Schemas", schemas.join("\n\n")), section("### Profiles", list(profiles))].join("").trimStart(),
  );
}

/**
 * Human-readable specification of the whole project: a summary and the harness card first, then every
 * graph (root first) with its nodes, wiring and provenance, then shared components and validation issues.
 * Empty sections are left out. The JSON spec is the machine-readable counterpart with stable IDs.
 */
export function fullMarkdown(p: Project, mode: ValidationMode = "Sketch"): string {
  const sp = specification(p, mode);
  return (
    `# ${sp.name}\n\n${summary(sp)}` +
    harnessCardSection(sp) +
    targetSection(sp) +
    stanceSection(sp) +
    sp.graphs.map((g) => graphSection(sp, g)).join("") +
    componentsSection(sp) +
    section(
      `## Block explanations · catalog revision ${sp.explanationCatalog.revision}`,
      Object.entries(sp.explanationCatalog.entries)
        .map(
          ([type, entry]) =>
            `### ${type}\nPurpose: ${entry.purpose}\n\nHow it works: ${entry.how}` +
            (entry.mcpTools ? `\n\nMCP tools: ${entry.mcpTools.map((tool) => `\`${tool}\``).join(", ")}` : ""),
        )
        .join("\n\n"),
    ) +
    issuesSection(sp) +
    registrySection(sp) +
    "\n"
  );
}
