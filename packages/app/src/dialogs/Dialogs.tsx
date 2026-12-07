import {
  BLUEPRINTS,
  blockDef,
  buildPlan,
  buildPlanMarkdown,
  CONNECTION_KINDS,
  deleteDefinition,
  EXAMPLES,
  elementKind,
  fullMarkdown,
  type Graph,
  graphById,
  graphDiff,
  harnessCard,
  type Interface,
  instancesOf,
  isOpaqueBlueprint,
  isShareable,
  isTargetImplemented,
  LAYER_COLORS,
  type Layer,
  LIBRARY_BLOCKS,
  mermaid,
  type Project,
  placementLabel,
  planExtraction,
  projectJsonSchema,
  RELATION_KINDS,
  type RelationKind,
  ROOT_ID,
  reachable,
  recordBaseline,
  removeNeed,
  serializeProject,
  specification,
  summarize,
  syncInterface,
  TEMPLATES,
  uid,
  upsertLayer,
  upsertRelation,
  VALIDATION_MODES,
  type ValidationMode,
  VIEW_MODES,
  type ViewMode,
} from "@harness/core";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { expandFoldIds } from "@/canvas/flow-model";
import { Button } from "@/components/ui/button";
import { Card, Dialog } from "@/components/ui/dialog";
import { Checkbox, Eyebrow, Field, Hint, Input, NativeSelect, Section, Textarea } from "@/components/ui/form";
import { stem } from "@/lib/utils";
import { ReferenceLinks } from "@/panels/Inspector";
import { PortEditor } from "@/panels/PortEditor";
import {
  copySelection,
  createSubharness,
  extractSelection,
  insertBlueprint,
  insertDefinition,
  loadTemplate,
  newBlankProject,
  newNeed,
  newSharedComponent,
  openExample,
  openProject,
  pasteClipboard,
  runAutoLayout,
  saveAsCopy,
  snapGrid,
} from "@/store/actions";
import { activeGraph, type DialogName, type EdgeShape, materialize, requestFit, setEdgeShape, setFolded, useEditor } from "@/store/editor";
import { download } from "@/store/files";
import { useIssues } from "@/store/hooks";
import { deleteProject, listProjects, readProject } from "@/store/persistence";
import { AgentAccess } from "./AgentAccess";
import { AgentsDialog, PackagesDialog, TargetDialog } from "./TargetDialogs";

const close = () => useEditor.getState().setUi({ dialog: null });
const openDialog = (name: DialogName, extra: object = {}) => useEditor.getState().setUi({ dialog: { name, ...extra } });

function Shell(props: { title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={props.title}
      description={props.description}
      footer={props.footer}
      className={props.wide ? "w-[min(720px,94vw)]" : undefined}
    >
      {props.children}
    </Dialog>
  );
}

function ExportDialog() {
  const state = useEditor.getState();
  const mode = state.validationMode;
  const name = stem(state.project.root.name);
  const planAvailable = isTargetImplemented(state.project.target?.runtime ?? "pi");
  const PLAN_ITEMS: [string, string, () => void][] = [
    [
      "Build plan (Markdown)",
      `What to install and build for the target, with validation (${mode} mode) and an ordered build sequence`,
      () => download(`${name}.plan.md`, buildPlanMarkdown(buildPlan(state.project, mode)), "text/markdown"),
    ],
    [
      "Build plan (JSON)",
      "The same plan as structured data, for agents and scripts",
      () => download(`${name}.plan.json`, JSON.stringify(buildPlan(state.project, mode), null, 2), "application/json"),
    ],
  ];
  const items: [string, string, () => void][] = [
    [
      "Project (.harness.json)",
      "Editable v6 project / backup. Open it again, keep it in git, or feed it to the CLI.",
      () => download(`${name}.harness.json`, serializeProject(materialize(state)), "application/json"),
    ],
    [
      "Implementation spec",
      `Machine-readable graph contracts, validation (${mode} mode) and stable references`,
      () => download(`${name}.spec.json`, JSON.stringify(specification(state.project, mode), null, 2), "application/json"),
    ],
    ["Markdown", "Harness specification for every graph", () => download(`${name}.md`, fullMarkdown(state.project, mode), "text/markdown")],
    ["Mermaid", "Current graph diagram source", () => download(`${name}.mmd`, mermaid(activeGraph(state), state.project), "text/plain")],
    ...(planAvailable ? PLAN_ITEMS : []),
    [
      "JSON Schema",
      "Schema for .harness.json files (draft 2020-12)",
      () => download("harness.schema.json", JSON.stringify(projectJsonSchema(), null, 2), "application/json"),
    ],
  ];
  return (
    <Shell
      title="Export architecture"
      description="JSON preserves the complete editable project. Implementation spec and Markdown cover all graphs; Mermaid exports the current graph."
    >
      {items.map(([title, detail, fn]) => (
        <Card key={title} title={title} detail={detail} onClick={fn} />
      ))}
      <Hint>
        {planAvailable ? "" : "The build plan is not available: the project's target has no adapter yet. "}
        Scaffold files (extension stubs, settings, skills) are written by the CLI:{" "}
        <code>harness scaffold &lt;file&gt; --out &lt;dir&gt;</code>.
      </Hint>
    </Shell>
  );
}

function TemplatesDialog() {
  return (
    <Shell
      title="Start with a pattern"
      description="Templates are editable examples, not prescriptive architectures. Loading replaces the current canvas; undo restores it."
    >
      {TEMPLATES.map((t) => (
        <Card key={t.name} title={t.name} detail={t.description} onClick={() => loadTemplate(t)} />
      ))}
      {EXAMPLES.map((x) => (
        <Card key={x.key} title={x.name} detail={`${x.description} Opens as a separate project.`} onClick={() => void openExample(x.key)} />
      ))}
    </Shell>
  );
}

function ProjectsDialog() {
  const current = useEditor((s) => s.project.projectId);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listProjects>>>([]);
  const refresh = () => void listProjects().then(setRows, () => setRows([]));
  useEffect(refresh, []);
  return (
    <Shell
      title="Local projects"
      description="Projects are stored independently in this browser (IndexedDB). Export JSON or save to a file for durable backups. A concurrent edit in another tab never overwrites the stored copy."
    >
      <div className="my-2 flex flex-wrap gap-1.5">
        <Button
          onClick={() => {
            close();
            void newBlankProject();
          }}
        >
          New project
        </Button>
        <Button
          onClick={() => {
            close();
            void saveAsCopy();
          }}
        >
          Save as copy
        </Button>
        <Button onClick={() => openDialog("export")}>Export current</Button>
      </div>
      {rows.map((r) => (
        <Card
          key={r.projectId}
          title={r.name}
          detail={r.projectId === current ? "Current project" : `Updated ${new Date(r.updatedAt).toLocaleString()}`}
        >
          {r.projectId !== current && (
            <div className="mt-2 flex gap-1.5">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await openProject(await readProject(r.projectId));
                    close();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                Open
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  if (!confirm(`Delete “${r.name}” from this browser?`)) return;
                  await deleteProject(r.projectId);
                  refresh();
                }}
              >
                Delete
              </Button>
            </div>
          )}
        </Card>
      ))}
    </Shell>
  );
}

const HELP: [string, string][] = [
  [
    "Add blocks",
    "Use Add block, press Tab on the canvas, or right-click a blank spot to open the block picker. The library still supports drag and drop.",
  ],
  [
    "Connect",
    "Select a block and use + on an output to add and connect a compatible block. Select a connection to insert a block with + or drag an endpoint to reconnect it. You can still drag between ports.",
  ],
  [
    "Edit",
    "One click selects without opening the inspector. Double-click, press Enter, or choose Edit selection to edit. Close the inspector to keep the selection.",
  ],
  [
    "Navigate",
    "Drag blank canvas to pan; scroll to zoom. Hold Space and drag to pan over nodes. Shift-drag draws a selection box. Use Fit to view or the minimap to find your way, and Tidy selection to arrange selected blocks.",
  ],
  [
    "Shortcuts",
    "Delete / Backspace: remove. Ctrl/Cmd+Z: undo. Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y: redo. Ctrl/Cmd+D: duplicate. Ctrl/Cmd+C / V: copy / paste. Ctrl/Cmd+K: design menu. Ctrl/Cmd+S: save file. Esc: close the current panel, or clear selection and focus.",
  ],
  [
    "Subharness",
    "Choose Drill in to open an instance. Parent graph returns to the previous camera and selection. Edit shared interface to synchronize every instance.",
  ],
  [
    "Groups and scopes",
    "Shift-click blocks and choose Group. Drag a group title to move its members. Configure semantic scope to declare inherited constraints.",
  ],
  [
    "Validation",
    "Validate checks all graphs for incompatible ports, required connections, duplicate names, recursive subharnesses and structural warnings. Implementation mode adds contract checks for coding agents.",
  ],
  [
    "Persistence",
    "Autosaves to this browser (IndexedDB). Save file writes a .harness.json you can keep in git. Open imports a .harness.json file as a separate project. No network calls.",
  ],
];

const HelpDialog = () => (
  <Shell title="Sketchpad guide" description={`Harness Sketchpad ${__APP_VERSION__}`}>
    {HELP.map(([h, t]) => (
      <div key={h}>
        <strong>{h}</strong>
        <p className="mt-1 mb-3 leading-relaxed text-muted">{t}</p>
      </div>
    ))}
  </Shell>
);

/** Jump to a node in its graph (the harness card lists nodes from every graph). */
function reveal(graphId: string | null, id: string) {
  const s = useEditor.getState();
  close();
  if (!graphId) return;
  if (s.activeId !== graphId) s.activate(graphId);
  s.select({ kind: "node", id });
  s.setUi({ rightOpen: true });
  requestFit(id);
}

/** Coverage of the eight harness components, and model pairing per role. */
function HarnessCardSection({ project }: { project: Project }) {
  const card = useMemo(() => harnessCard(project), [project]);
  const bands = [...new Set(card.components.map((c) => c.band))];
  return (
    <Section>
      <Eyebrow>Harness card · {8 - card.undescribed.length} of 8 components described</Eyebrow>
      <Hint>
        After “Towards Portable Specification of the Agent Harness”. An undescribed component is not designed here; it is not proof that it
        is absent at runtime.
      </Hint>
      <div className="grid gap-3 md:grid-cols-3" data-testid="harness-card">
        {bands.map((band) => (
          <div key={band}>
            <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">{band}</div>
            {card.components
              .filter((c) => c.band === band)
              .map((c) => (
                <div key={c.key} className="my-1.5 rounded-[5px] bg-raised px-2.5 py-1.5" data-testid={`card-${c.key}`}>
                  <div className="text-xs font-semibold">
                    {c.describedBy.length ? "✔" : "·"} {c.name}
                  </div>
                  {c.describedBy.length ? (
                    <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px]">
                      {c.describedBy.slice(0, 6).map((x) => (
                        <button
                          key={x.id}
                          type="button"
                          className="cursor-pointer text-accent hover:underline"
                          onClick={() => reveal(x.graphId, x.id)}
                        >
                          {x.label}
                        </button>
                      ))}
                      {c.describedBy.length > 6 && <span className="text-muted">+{c.describedBy.length - 6}</span>}
                    </div>
                  ) : (
                    <div className="text-[11px] text-muted">Not described</div>
                  )}
                </div>
              ))}
          </div>
        ))}
      </div>
      {card.models.length > 0 && (
        <>
          <Eyebrow className="mt-3">Models per role</Eyebrow>
          {card.models.map((m) => (
            <Hint key={m.role.id}>
              {m.role.label}:{" "}
              {[...m.models.map((x) => x.label), ...(m.configured ? [m.configured] : [])].join(", ") || "no model connected"}
            </Hint>
          ))}
        </>
      )}
      {card.mutable.length > 0 && (
        <>
          <Eyebrow className="mt-3">Declared mutable</Eyebrow>
          {card.mutable.map((m) => (
            <Hint key={m.editor.id}>
              {m.editor.label}: {m.declared || "not declared"}
              {m.targets.length ? ` → ${m.targets.map((x) => x.label).join(", ")}` : ""}
            </Hint>
          ))}
        </>
      )}
    </Section>
  );
}

function ValidationDialog() {
  const issues = useIssues();
  const project = useEditor((s) => s.project);
  const mode = useEditor((s) => s.validationMode);
  const { errors, warnings } = summarize(issues);
  return (
    <Shell
      title="Architecture validation"
      wide
      description={`${errors} errors · ${warnings} warnings across ${project.subgraphs.length + 1} graphs (${mode} mode). Structural validation only; this does not prove runtime safety or correctness.`}
    >
      <div className="max-h-[45vh] overflow-auto">
        {!issues.length && <p>No structural issues found.</p>}
        {issues.map((i, idx) => (
          <button
            type="button"
            // biome-ignore lint/suspicious/noArrayIndexKey: issues have no id and can repeat; the list is rebuilt, never reordered.
            key={`${i.code}-${idx}`}
            className={`my-1.5 block w-full cursor-pointer rounded-[5px] border-l-[3px] bg-raised px-2.5 py-2 text-left ${i.severity === "error" ? "border-l-danger" : "border-l-warning"}`}
            onClick={() => {
              const s = useEditor.getState();
              close();
              if (s.activeId !== i.graphId) s.activate(i.graphId);
              if (i.nodeId) s.select({ kind: "node", id: i.nodeId });
              else if (i.edgeId) s.select({ kind: "edge", id: i.edgeId });
              requestFit(i.nodeId);
            }}
          >
            <strong>
              {i.severity.toUpperCase()} · {i.message}
            </strong>
            <small className="mt-1 block text-muted">
              {graphById(project, i.graphId)?.name} / {i.code}
            </small>
          </button>
        ))}
      </div>
      <HarnessCardSection project={project} />
    </Shell>
  );
}

function SubharnessDialog() {
  const project = useEditor((s) => s.project);
  const activeId = useEditor((s) => s.activeId);
  const pos = useEditor((s) => s.dialog?.pos);
  const [name, setName] = useState("New subharness");
  return (
    <Shell
      title="Subharness library"
      description="Create a reusable graph or insert another instance of an existing definition. Each definition has its own canvas and typed boundary."
    >
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New subharness name" aria-label="New subharness name" />
        <Button variant="primary" onClick={() => createSubharness(name.trim(), pos)}>
          Create + insert
        </Button>
      </div>
      <Section>
        <Eyebrow>Saved definitions</Eyebrow>
        {!project.subgraphs.length && <Hint>No reusable definitions yet.</Hint>}
        {project.subgraphs.map((g) => {
          const instances = instancesOf(project, g.id).length;
          return (
            <Card
              key={g.id}
              title={g.name}
              detail={`${g.nodes.length} blocks · ${g.interface?.inputs.length ?? 0} inputs · ${g.interface?.outputs.length ?? 0} outputs · ${instances} instances`}
            >
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="sm" disabled={reachable(project, g.id, activeId)} onClick={() => insertDefinition(g.id, pos)}>
                  Insert instance
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    close();
                    useEditor.getState().activate(g.id);
                  }}
                >
                  Open
                </Button>
                <Button size="sm" onClick={() => openDialog("interface", { graphId: g.id })}>
                  Interface
                </Button>
                {!instances && g.id !== activeId && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      if (!confirm("Delete this unused definition?")) return;
                      useEditor.getState().edit((p) => {
                        deleteDefinition(p, g.id);
                      });
                    }}
                  >
                    Delete definition
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </Section>
      {activeId !== ROOT_ID && (
        <Button
          onClick={() => {
            close();
            useEditor.getState().activate(ROOT_ID);
          }}
        >
          Return to root
        </Button>
      )}
    </Shell>
  );
}

function InterfaceDialog({ graphId }: { graphId: string }) {
  const g = useEditor((s) => graphById(s.project, graphId));
  const [draft, setDraft] = useState<Interface | null>(() => (g?.interface ? structuredClone(g.interface) : null));
  if (!g || !draft) return null;
  return (
    <Shell
      title={`Shared interface · ${g.name}`}
      description="Changes apply to every instance. Existing connections survive reordering and renaming; deleting a port removes its connections."
      footer={
        <Button
          variant="primary"
          onClick={() => {
            useEditor.getState().edit((p) => {
              const target = graphById(p, graphId);
              if (target) syncInterface(p, target, draft);
            });
            close();
            toast("Shared interface updated");
          }}
        >
          Apply shared interface
        </Button>
      }
    >
      {(["inputs", "outputs"] as const).map((dir) => (
        <Section key={dir}>
          <strong>{dir === "inputs" ? "External inputs" : "External outputs"}</strong>
          <PortEditor
            ports={draft[dir]}
            input={dir === "inputs"}
            confirmRemove={false}
            onChange={(next) => setDraft({ ...draft, [dir]: next })}
          />
        </Section>
      ))}
    </Shell>
  );
}

function GroupDialog({ layerId, fold }: { layerId?: string; fold?: boolean }) {
  const graph = useEditor(activeGraph);
  const existing = graph.layers.find((l) => l.id === layerId);
  const { selection, selectedNodes } = useEditor.getState();
  const [name, setName] = useState(existing?.name ?? "Architecture layer");
  const [color, setColor] = useState(existing?.color ?? LAYER_COLORS[0]);
  const [ids, setIds] = useState(
    () =>
      new Set(
        existing?.members ?? expandFoldIds(graph, selectedNodes.length ? selectedNodes : selection?.kind === "node" ? [selection.id] : []),
      ),
  );
  useEffect(() => {
    if (!graph.nodes.length) {
      toast("Add blocks before grouping");
      close();
    }
  }, [graph.nodes.length]);
  return (
    <Shell
      title={existing ? "Edit visual layer" : fold ? "Fold into one node" : "Create visual layer"}
      description="Select members. The frame follows their positions; drag its title to move the entire layer. Layers are visual, not runtime boundaries."
      footer={
        <Button
          variant="primary"
          onClick={() => {
            if (!ids.size) return toast("Select at least one node");
            const layer: Layer = { ...existing, id: existing?.id ?? uid(), name: name.trim() || "Layer", color, members: [...ids] };
            useEditor.getState().edit((_p, g) => upsertLayer(g, layer));
            // Folding moves the selection from the members to the folded node.
            if (fold) setFolded(layer.id, true);
            else useEditor.getState().select({ kind: "layer", id: layer.id });
            close();
          }}
        >
          {existing ? "Apply changes" : fold ? "Group and fold" : "Create group"}
        </Button>
      }
    >
      <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Color">
        {(id) => <NativeSelect id={id} options={LAYER_COLORS} value={color} onChange={(e) => setColor(e.target.value)} />}
      </Field>
      <div className="max-h-[45vh] overflow-auto">
        {graph.nodes.map((n) => (
          <Checkbox
            key={n.id}
            label={n.label}
            checked={ids.has(n.id)}
            onChange={(e) => {
              const next = new Set(ids);
              e.target.checked ? next.add(n.id) : next.delete(n.id);
              setIds(next);
            }}
          />
        ))}
      </div>
    </Shell>
  );
}

function ScopeDialog({ layerId }: { layerId: string }) {
  const graph = useEditor(activeGraph);
  const l = graph.layers.find((x) => x.id === layerId);
  const [rules, setRules] = useState(l?.scope?.rules ?? "");
  const [ids, setIds] = useState(() => new Set(l?.scope?.constraints ?? []));
  if (!l) return null;
  const setScope = (scope: Layer["scope"] | undefined) => {
    useEditor.getState().edit((_p, g) => {
      const x = g.layers.find((y) => y.id === layerId);
      if (!x) return;
      if (scope) x.scope = scope;
      else delete x.scope;
    });
    close();
  };
  return (
    <Shell
      title={`Scope · ${l.name}`}
      description="Design-time constraints inherited by member nodes and their nested subharnesses. This is not runtime enforcement."
      footer={
        <>
          <Button onClick={() => setScope(undefined)}>Make visual only</Button>
          <Button variant="primary" onClick={() => setScope({ rules, constraints: [...ids] })}>
            Apply scope
          </Button>
        </>
      }
    >
      <Textarea
        value={rules}
        onChange={(e) => setRules(e.target.value)}
        placeholder="Rules, invariants, trust boundary…"
        aria-label="Scope rules"
      />
      {graph.nodes
        .filter((n) => elementKind(n) === "Constraint")
        .map((n) => (
          <Checkbox
            key={n.id}
            label={n.label}
            checked={ids.has(n.id)}
            onChange={(e) => {
              const next = new Set(ids);
              e.target.checked ? next.add(n.id) : next.delete(n.id);
              setIds(next);
            }}
          />
        ))}
    </Shell>
  );
}

function RelationDialog({ relationId }: { relationId?: string }) {
  const graph = useEditor(activeGraph);
  const existing = graph.relations.find((r) => r.id === relationId);
  const sel = useEditor.getState().selection;
  const project = useEditor((s) => s.project);
  const options = [
    ...graph.nodes.map((n) => [n.id, n.label] as const),
    ...graph.shared.map((r) => [r.id, `${placementLabel(project, graph, r)} (${r.kind === "need" ? "need" : "shared"})`] as const),
  ];
  const [from, setFrom] = useState(existing?.from ?? (sel?.kind === "node" ? sel.id : (options[0]?.[0] ?? "")));
  const [to, setTo] = useState(existing?.to ?? options[1]?.[0] ?? "");
  const [kind, setKind] = useState<RelationKind>(existing?.kind ?? "uses");
  const [label, setLabel] = useState(existing?.label ?? "");
  useEffect(() => {
    if (options.length < 2) {
      toast("Add at least two nodes");
      close();
    }
  }, [options.length]);
  return (
    <Shell
      title={existing ? "Edit semantic relation" : "Add semantic relation"}
      description="Direction matters: A constrains B means A enforces a rule on B. Relations do not transfer payloads or satisfy ports."
      footer={
        <Button
          variant="primary"
          onClick={() => {
            if (from === to) return toast("Select different nodes");
            const relation = { id: existing?.id ?? uid(), from, to, kind, label };
            useEditor.getState().edit((_p, g) => upsertRelation(g, relation));
            useEditor.getState().select({ kind: "relation", id: relation.id });
            close();
          }}
        >
          Save relation
        </Button>
      }
    >
      <Field label="Source">
        {(id) => <NativeSelect id={id} options={options} value={from} onChange={(e) => setFrom(e.target.value)} />}
      </Field>
      <Field label="Relationship">
        {(id) => <NativeSelect id={id} options={RELATION_KINDS} value={kind} onChange={(e) => setKind(e.target.value as RelationKind)} />}
      </Field>
      <Field label="Target">{(id) => <NativeSelect id={id} options={options} value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
      <Field label="Details">
        {(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Optional relationship details" />}
      </Field>
    </Shell>
  );
}

function RepoDialog({ graphId }: { graphId: string }) {
  const g = useEditor((s) => graphById(s.project, graphId));
  const [sha, setSha] = useState(String(g?.reference?.commit ?? ""));
  if (!g?.reference) return null;
  const edit = (recipe: (x: Graph) => void) =>
    useEditor.getState().edit((p) => {
      const x = graphById(p, graphId);
      if (x) recipe(x);
    });
  return (
    <Shell title={`Repository provenance · ${g.name}`} wide>
      <ReferenceLinks meta={g.reference} />
      <Hint>
        Commit pin is user-supplied; source links may still target a branch. Blueprints inserted by v3 have no reliable original baseline.
      </Hint>
      <div className="flex gap-2">
        <Input value={sha} onChange={(e) => setSha(e.target.value)} placeholder="40-character Git SHA" aria-label="Git SHA" />
        <Button
          onClick={() => {
            if (sha && !/^[0-9a-f]{40}$/i.test(sha)) return toast("Enter a full Git SHA");
            edit((x) => {
              if (x.reference) x.reference.commit = sha;
            });
            close();
          }}
        >
          Save revision reference
        </Button>
      </div>
      <pre className="mt-3 max-h-[40vh] overflow-auto rounded-md bg-raised p-3 text-[11px] text-muted">
        {JSON.stringify(graphDiff(g), null, 2)}
      </pre>
      {!g.baseline && (
        <Button
          onClick={() => {
            edit(recordBaseline);
            close();
          }}
        >
          Capture current design baseline
        </Button>
      )}
    </Shell>
  );
}

function BlueprintDialog({ blueprintKey, pos }: { blueprintKey: string; pos: { x: number; y: number } }) {
  const b = BLUEPRINTS[blueprintKey];
  const project = useEditor((s) => s.project);
  const activeId = useEditor((s) => s.activeId);
  if (!b) return null;
  const opaque = isOpaqueBlueprint(b.key);
  return (
    <Shell
      title={`${b.name} · repository blueprint`}
      description={b.summary}
      footer={
        opaque ? (
          <Button variant="primary" onClick={() => insertBlueprint(b.key, pos, false)}>
            Insert {b.name} node
          </Button>
        ) : (
          <>
            <Button onClick={() => insertBlueprint(b.key, pos, true)}>Insert + open architecture</Button>
            <Button variant="primary" onClick={() => insertBlueprint(b.key, pos, false)}>
              Insert new editable copy
            </Button>
          </>
        )
      }
    >
      <Hint>
        {opaque
          ? "Adds one closed-source block. Its internals are not modelled, so there is nothing to open."
          : `${b.nodes.length} internal components + 2 boundary nodes. Adds a normal subharness; the existing canvas is unchanged.`}
      </Hint>
      {project.subgraphs
        .filter((g) => !opaque && g.reference?.key === b.key)
        .map((g) => (
          <Card key={g.id} title={g.name} detail="Reuse an existing definition; internal changes are shared.">
            <Button size="sm" className="mt-2" disabled={reachable(project, g.id, activeId)} onClick={() => insertDefinition(g.id, pos)}>
              Insert shared instance
            </Button>
          </Card>
        ))}
      <ReferenceLinks meta={{ repo: b.repo, revision: b.revision, summary: b.subtitle, sources: b.sources }} />
    </Shell>
  );
}

function SearchDialog() {
  const project = useEditor((s) => s.project);
  const [q, setQ] = useState("");
  const query = q.toLowerCase();
  const go = (graphId: string, nodeId?: string) => {
    const s = useEditor.getState();
    close();
    s.activate(graphId);
    if (nodeId) s.select({ kind: "node", id: nodeId });
    requestFit(nodeId ?? null);
  };
  return (
    <Shell title="Find graph / component">
      <Input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search all graph names and node labels"
        aria-label="Search"
      />
      <div className="mt-2 max-h-[50vh] overflow-auto">
        {[project.root, ...project.subgraphs].map((g) => (
          <div key={g.id}>
            {g.name.toLowerCase().includes(query) && (
              <Button className="my-1" onClick={() => go(g.id)}>
                Graph · {g.name}
              </Button>
            )}
            {g.nodes
              .filter((n) => `${n.label} ${n.type} ${n.notes}`.toLowerCase().includes(query))
              .map((n) => (
                <Card key={n.id} title={n.label} detail={g.name} onClick={() => go(g.id, n.id)} />
              ))}
            {g.shared
              .filter((r) => `${placementLabel(project, g, r)} shared`.toLowerCase().includes(query))
              .map((r) => (
                <Card
                  key={r.id}
                  title={placementLabel(project, g, r)}
                  detail={`${g.name} · ${r.kind === "need" ? "need" : "shared component"}`}
                  onClick={() => go(g.id, r.id)}
                />
              ))}
          </div>
        ))}
      </div>
    </Shell>
  );
}

function DesignDialog() {
  const viewMode = useEditor((s) => s.viewMode);
  const kinds = useEditor((s) => s.kinds);
  const validationMode = useEditor((s) => s.validationMode);
  const edgeShape = useEditor((s) => s.edgeShape);
  const hideCrutches = useEditor((s) => s.hideCrutches);
  const graph = useEditor(activeGraph);
  const { setUi } = useEditor.getState();
  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  const actions: [string, () => void][] = [
    ["Add relation", () => openDialog("relation")],
    ["Search project", () => openDialog("search")],
    ["Auto-layout (ELK)", () => void runAutoLayout()],
    ["Snap to grid", snapGrid],
    ["Copy selection", copySelection],
    ["Paste selection", pasteClipboard],
    ["Clear focus", () => setUi({ focusId: null })],
    ["Schemas / profiles", () => openDialog("registry")],
    ["Target…", () => openDialog("target")],
    ["Packages…", () => openDialog("packages")],
    ["Agents…", () => openDialog("agents")],
    ["Repository diff", () => (graph.reference ? openDialog("repo", { graphId: graph.id }) : toast("Open a repository blueprint first"))],
  ];
  return (
    <Shell title="Architecture design">
      <Field label="Architecture view">
        {(id) => (
          <NativeSelect id={id} options={VIEW_MODES} value={viewMode} onChange={(e) => setUi({ viewMode: e.target.value as ViewMode })} />
        )}
      </Field>
      <Field label="Connection lines">
        {(id) => (
          <NativeSelect
            id={id}
            options={[
              ["orthogonal", "Straight, rounded corners"],
              ["curved", "Curved"],
            ]}
            value={edgeShape}
            onChange={(e) => setEdgeShape(e.target.value as EdgeShape)}
          />
        )}
      </Field>
      <div className="my-2 flex flex-wrap gap-x-3">
        {CONNECTION_KINDS.map((k) => (
          <Checkbox
            key={k}
            label={k}
            checked={kinds.includes(k)}
            onChange={(e) => setUi({ kinds: e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k) })}
          />
        ))}
      </div>
      <Checkbox
        label="Hide crutches: show the harness a stronger model would get"
        checked={hideCrutches}
        onChange={(e) => setUi({ hideCrutches: e.target.checked })}
      />
      <Field label="Validation mode">
        {(id) => (
          <NativeSelect
            id={id}
            options={VALIDATION_MODES}
            value={validationMode}
            onChange={(e) => setUi({ validationMode: e.target.value as ValidationMode })}
          />
        )}
      </Field>
      <div className="my-2 flex flex-wrap gap-1.5">
        {actions.map(([label, fn]) => (
          <Button key={label} onClick={run(fn)}>
            {label}
          </Button>
        ))}
      </div>
    </Shell>
  );
}

function RegistryDialog() {
  const project = useEditor((s) => s.project);
  const [text, setText] = useState(JSON.stringify({ schemas: project.schemas, profiles: project.profiles }, null, 2));
  return (
    <Shell
      title="Specification registry"
      wide
      description="Define named JSON Schemas and model-specific profiles. These are exported as design contracts; payload validation belongs to the runtime."
      footer={
        <Button
          variant="primary"
          onClick={() => {
            try {
              const o = JSON.parse(text) as { schemas?: unknown; profiles?: unknown };
              const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
              if (!isObj(o.schemas) || !Array.isArray(o.profiles)) throw new Error("Expected schemas object and profiles array");
              if (!Object.values(o.schemas).every((v) => isObj(v) || typeof v === "boolean"))
                throw new Error("Each schema must be a JSON object or boolean");
              if (!o.profiles.every(isObj)) throw new Error("Profiles must be objects");
              const schemas = o.schemas as Record<string, Record<string, unknown> | boolean>;
              const profiles = o.profiles as Record<string, unknown>[];
              useEditor.getState().edit((p) => {
                p.schemas = schemas;
                p.profiles = profiles;
              });
              close();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          Save registry
        </Button>
      }
    >
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-h-[240px] font-mono text-xs"
        aria-label="Registry JSON"
      />
    </Shell>
  );
}

const SHAREABLE_OPTIONS = LIBRARY_BLOCKS.filter((d) => isShareable(d.id)).map((d) => [d.id, `${d.group} · ${d.name}`] as const);

function ComponentDialog({ pos }: { pos?: { x: number; y: number } }) {
  const [type, setType] = useState("model_gateway");
  const [label, setLabel] = useState("");
  return (
    <Shell
      title="New shared component"
      description="Exists once in the project and can be placed in any graph: a model gateway, a queue, a trace sink. Relate nodes to it; typed data flow still goes through ports."
      footer={
        <Button variant="primary" onClick={() => newSharedComponent(type, label, pos)}>
          Create and place here
        </Button>
      }
    >
      <Field label="Block type">
        {(id) => <NativeSelect id={id} options={SHAREABLE_OPTIONS} value={type} onChange={(e) => setType(e.target.value)} />}
      </Field>
      <Field label="Name">
        {(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={blockDef(type).name} />}
      </Field>
    </Shell>
  );
}

function NeedDialog({ needId, pos }: { needId?: string; pos?: { x: number; y: number } }) {
  const graph = useEditor(activeGraph);
  const existing = graph.needs.find((x) => x.id === needId);
  const [type, setType] = useState(existing?.type ?? "model_gateway");
  const [name, setName] = useState(existing?.name ?? "");
  const [required, setRequired] = useState(existing?.required ?? true);
  if (graph.id === ROOT_ID) return null;
  const save = () => {
    if (!existing) return newNeed(type, name, required, pos);
    useEditor.getState().edit((_p, g) => {
      const x = g.needs.find((y) => y.id === existing.id);
      if (x) Object.assign(x, { type, name: name.trim() || blockDef(type).name, required });
    });
    close();
  };
  return (
    <Shell
      title={existing ? `Need · ${existing.name}` : `Declare a need of ${graph.name}`}
      description="A need is a shared component this definition expects. Every instance binds it to a component, or forwards it to a need of the graph it sits in."
      footer={
        <>
          {existing && (
            <Button
              variant="danger"
              onClick={() => {
                if (!confirm(`Remove need “${existing.name}”? Its placements and every instance binding for it are removed.`)) return;
                useEditor.getState().edit((p, g) => removeNeed(p, g, existing.id));
                useEditor.getState().select(null);
                close();
              }}
            >
              Remove need
            </Button>
          )}
          <Button variant="primary" onClick={save}>
            {existing ? "Apply" : "Declare and place here"}
          </Button>
        </>
      }
    >
      <Field label="Block type">
        {(id) => <NativeSelect id={id} options={SHAREABLE_OPTIONS} value={type} onChange={(e) => setType(e.target.value)} />}
      </Field>
      <Field label="Name">
        {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={blockDef(type).name} />}
      </Field>
      <Checkbox
        label="Required: an unbound instance is a validation error"
        checked={required}
        onChange={(e) => setRequired(e.target.checked)}
      />
    </Shell>
  );
}

function ExtractDialog({ ids, suggested }: { ids: string[]; suggested?: string }) {
  const project = useEditor((s) => s.project);
  const graph = useEditor(activeGraph);
  const members = expandFoldIds(graph, ids);
  const plan = planExtraction(project, graph, members);
  const [name, setName] = useState(suggested || "New subharness");
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!plan) {
      toast("Select at least one block (interface nodes stay where they are)");
      close();
    }
  }, [plan]);
  if (!plan) return null;
  const nodeCount = plan.ids.filter((id) => graph.nodes.some((n) => n.id === id)).length;
  // Same fallback as core: an empty field keeps the suggested name.
  const finalName = (x: (typeof plan.inputs)[number]) => names[x.key]?.trim() || x.name;
  const duplicates = [plan.inputs, plan.outputs].flatMap((ports) => {
    const seen = ports.map(finalName);
    return [...new Set(seen.filter((n, i) => seen.indexOf(n) !== i))];
  });
  const portRows = (ports: typeof plan.inputs, dir: "from" | "to") =>
    ports.length ? (
      ports.map((x) => (
        <div key={x.key} className="my-1.5 grid grid-cols-[1fr_auto] items-center gap-2">
          <Input
            aria-label={`Port name for ${x.outside.join(", ")}`}
            value={names[x.key] ?? x.name}
            onChange={(e) => setNames({ ...names, [x.key]: e.target.value })}
          />
          <small className="text-muted">
            {x.type}
            {x.required ? " · required" : ""} · {dir} {x.outside.join(", ")}
          </small>
        </div>
      ))
    ) : (
      <Hint>None: nothing {dir === "from" ? "enters" : "leaves"} the selection.</Hint>
    );
  const retargeted = plan.retargetedRelations.map((id) => graph.relations.find((r) => r.id === id)).filter((r) => !!r);
  const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;
  return (
    <Shell
      title="Make subharness"
      wide
      description={`${nodeCount} block(s) move into a new subharness; one instance takes their place. The interface comes from the connections that cross the boundary. Undo restores everything.`}
      footer={
        <Button
          variant="primary"
          disabled={duplicates.length > 0}
          onClick={() => extractSelection(members, name, names)}
          data-testid="confirm-extract"
        >
          Make subharness
        </Button>
      }
    >
      <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Section>
        <Eyebrow>Inputs</Eyebrow>
        {portRows(plan.inputs, "from")}
        <Eyebrow className="mt-3">Outputs</Eyebrow>
        {portRows(plan.outputs, "to")}
        {duplicates.length > 0 && (
          <p className="mt-2 text-xs text-danger" role="alert">
            Port names must be unique per side: {duplicates.join(", ")}
          </p>
        )}
      </Section>
      {plan.needs.length > 0 && (
        <Section>
          <Eyebrow>Shared components → needs</Eyebrow>
          {plan.needs.map((x) => (
            <Hint key={x.key}>
              {x.name} ({x.type}) becomes a need of the subharness, bound to{" "}
              {x.binding.kind === "component" ? "the same component" : "the same forwarded need"} on this instance.
            </Hint>
          ))}
        </Section>
      )}
      {(retargeted.length > 0 || plan.shrunkLayers.length > 0 || plan.touchesBaseline) && (
        <Section>
          <Eyebrow>Good to know</Eyebrow>
          {retargeted.map((r) => {
            const inside = plan.ids.includes(r.from);
            return (
              <Hint key={r.id}>
                {label(r.from)} {r.kind} {label(r.to)} → {inside ? name : label(r.from)} {r.kind} {inside ? label(r.to) : name}
              </Hint>
            );
          })}
          {plan.shrunkLayers.length > 0 && (
            <Hint>{plan.shrunkLayers.length} group(s) only partly selected will contain the new node instead.</Hint>
          )}
          {plan.touchesBaseline && <Hint>This graph tracks a repository baseline; the moved blocks will show as removed in its diff.</Hint>}
        </Section>
      )}
    </Shell>
  );
}

export function DialogHost() {
  const dialog = useEditor((s) => s.dialog);
  if (!dialog) return null;
  const key = JSON.stringify(dialog);
  switch (dialog.name) {
    case "agent-access":
      return <AgentAccess />;
    case "target":
      return <TargetDialog key={key} />;
    case "packages":
      return <PackagesDialog key={key} />;
    case "agents":
      return <AgentsDialog key={key} />;
    case "export":
      return <ExportDialog key={key} />;
    case "templates":
      return <TemplatesDialog key={key} />;
    case "projects":
      return <ProjectsDialog key={key} />;
    case "help":
      return <HelpDialog key={key} />;
    case "validation":
      return <ValidationDialog key={key} />;
    case "subharness":
      return <SubharnessDialog key={key} />;
    case "interface":
      return dialog.graphId ? <InterfaceDialog key={key} graphId={dialog.graphId} /> : null;
    case "group":
      return <GroupDialog key={key} layerId={dialog.layerId} fold={dialog.fold} />;
    case "scope":
      return dialog.layerId ? <ScopeDialog key={key} layerId={dialog.layerId} /> : null;
    case "relation":
      return <RelationDialog key={key} relationId={dialog.relationId} />;
    case "repo":
      return dialog.graphId ? <RepoDialog key={key} graphId={dialog.graphId} /> : null;
    case "blueprint":
      return dialog.key ? <BlueprintDialog key={key} blueprintKey={dialog.key} pos={dialog.pos ?? { x: 0, y: 0 }} /> : null;
    case "search":
      return <SearchDialog key={key} />;
    case "design":
      return <DesignDialog key={key} />;
    case "registry":
      return <RegistryDialog key={key} />;
    case "component":
      return <ComponentDialog key={key} pos={dialog.pos} />;
    case "need":
      return <NeedDialog key={key} needId={dialog.needId} pos={dialog.pos} />;
    case "extract":
      return <ExtractDialog key={key} ids={dialog.ids ?? []} suggested={dialog.key} />;
  }
}
