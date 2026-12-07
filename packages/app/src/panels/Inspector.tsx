import {
  activeScopes,
  artifactKind,
  type Binding,
  bindingCandidates,
  bindNeed,
  blockDef,
  componentById,
  componentUsage,
  containsOpaque,
  deleteComponent,
  EDGE_KINDS,
  type EdgeKind,
  ELEMENT_KINDS,
  type ElementKind,
  explainSelection,
  fieldOptions,
  type Graph,
  graphById,
  type HarnessNode,
  inputPort,
  instanceBindings,
  instancesOf,
  isBoundary,
  isOpaqueBlock,
  isShareable,
  LAYER_COLORS,
  type Layer,
  MODEL_TIERS,
  type ModelTier,
  nodeById,
  outputPort,
  PORT_PRESETS,
  placementLabel,
  portsCompatible,
  provenance,
  type Reference,
  ROOT_ID,
  RUNS_IN,
  type RunsIn,
  replacePorts,
  elementKind as resolveElementKind,
  STANCES,
  type Stance,
  stanceOf,
} from "@harness/core";
import { Lock } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { expandFoldIds, FOLD_PREFIX, isFoldId } from "@/canvas/flow-model";
import { BlockGlyph, GroupGlyph } from "@/components/BlockGlyph";
import { Button } from "@/components/ui/button";
import { Eyebrow, Field, Hint, Input, NativeSelect, Section, Textarea } from "@/components/ui/form";
import { ROLE_LABEL, RUNTIME_LABEL, roleColor } from "@/lib/roles";
import { assignBlock, duplicateSelection, makeUnique, removeSelection, shareSelectedNode, unpackInstance } from "@/store/actions";
import { activeGraph, foldedLayers, requestFit, setFolded, useEditor } from "@/store/editor";
import { NodeGuide } from "./NodeGuide";
import { PortEditor } from "./PortEditor";

/** Text field that commits once on blur/Enter, so each edit is one undo step. */
export function TextField({
  label,
  value,
  onCommit,
  multiline,
  id,
  help,
  options,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  multiline?: boolean;
  id?: string;
  help?: string;
  /** Suggested values (free text stays allowed). Single-line fields only. */
  options?: readonly string[];
}) {
  return (
    <Field label={label} help={help}>
      {(fid) =>
        multiline ? (
          <Textarea id={id ?? fid} key={value} defaultValue={value} onBlur={(e) => e.target.value !== value && onCommit(e.target.value)} />
        ) : (
          <>
            <Input
              id={id ?? fid}
              key={value}
              defaultValue={value}
              list={options?.length ? `${id ?? fid}-options` : undefined}
              onBlur={(e) => e.target.value !== value && onCommit(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            {!!options?.length && (
              <datalist id={`${id ?? fid}-options`}>
                {options.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            )}
          </>
        )
      }
    </Field>
  );
}

const Row = ({ children }: { children: ReactNode }) => <div className="my-2 flex flex-wrap gap-1.5">{children}</div>;

/** Label of a node or shared placement in `g`. */
function endpointLabel(g: Graph, id: string): string {
  const n = nodeById(g, id);
  if (n) return n.label;
  const r = g.shared.find((x) => x.id === id);
  return r ? placementLabel(useEditor.getState().project, g, r) : id;
}

/** Open a graph and select (and fit to) one of its nodes or placements. */
function jumpTo(graphId: string, id: string) {
  const s = useEditor.getState();
  if (s.activeId !== graphId) s.activate(graphId);
  s.select({ kind: "node", id });
  requestFit(id);
}

const bindingKey = (b: Binding | undefined) => (b ? `${b.kind}:${b.ref}` : "");

/** Per-instance bindings for the needs its definition declares. */
function Bindings({ graph, nodeId, def }: { graph: Graph; nodeId: string; def: Graph }) {
  const project = useEditor((s) => s.project);
  const edit = useEditor((s) => s.edit);
  const n = nodeById(graph, nodeId);
  if (!n || !def.needs.length) return null;
  return (
    <Section>
      <Eyebrow>Needs · bindings</Eyebrow>
      <Hint>
        {def.name} expects these shared components. Bind each to a component
        {graph.id === ROOT_ID ? "" : ", or forward it to a need of this graph"}.
      </Hint>
      {def.needs.map((need) => {
        const current = n.bindings?.[need.id];
        const candidates = bindingCandidates(project, graph, need);
        const known = candidates.some((c) => bindingKey(c.binding) === bindingKey(current));
        const currentLabel =
          current &&
          (current.kind === "component" ? componentById(project, current.ref)?.label : graph.needs.find((x) => x.id === current.ref)?.name);
        const options: (readonly [string, string])[] = [
          ["", need.required ? "— unbound (required) —" : "— unbound (optional) —"],
          ...candidates.map((c) => [bindingKey(c.binding), c.label] as const),
          ...(current && !known ? [[bindingKey(current), `${currentLabel ?? current.ref} (type mismatch)`] as const] : []),
        ];
        return (
          <Field key={need.id} label={`${need.name} · ${blockDef(need.type).name}`}>
            {(id) => (
              <NativeSelect
                id={id}
                data-testid={`binding-${need.name}`}
                options={options}
                value={bindingKey(current)}
                onChange={(e) => {
                  const [kind, ...rest] = e.target.value.split(":");
                  const binding = e.target.value ? ({ kind, ref: rest.join(":") } as Binding) : null;
                  edit((_p, g) => {
                    const x = nodeById(g, nodeId);
                    if (x) bindNeed(x, need.id, binding);
                  });
                }}
              />
            )}
          </Field>
        );
      })}
      {!project.components.some((c) => def.needs.some((x) => x.type === c.type)) && (
        <Hint>No shared component of a matching type yet. Create one under Shared components in the library.</Hint>
      )}
    </Section>
  );
}

/** A placement of a shared component, or of a need of this definition. */
function SharedInspector({ graph, placementId }: { graph: Graph; placementId: string }) {
  const project = useEditor((s) => s.project);
  const { edit, setUi } = useEditor.getState();
  const r = graph.shared.find((x) => x.id === placementId);
  if (!r) return null;
  const graphName = (id: string) => graphById(project, id)?.name ?? id;
  const labelOf = (id: string) => [project.root, ...project.subgraphs].flatMap((g) => g.nodes).find((n) => n.id === id)?.label ?? id;
  const related = graph.relations.filter((x) => x.from === r.id || x.to === r.id);
  const relationList = related.length > 0 && (
    <Section>
      <Eyebrow>Relations here</Eyebrow>
      {related.map((x) => (
        <Hint key={x.id}>
          {endpointLabel(graph, x.from)} {x.kind} {endpointLabel(graph, x.to)}
        </Hint>
      ))}
    </Section>
  );
  const actions = (
    <Row>
      <Button onClick={() => setUi({ dialog: { name: "relation" } })}>Add semantic relation</Button>
      <Button onClick={() => setUi({ focusId: r.id })}>Focus dependencies</Button>
      <Button onClick={removeSelection}>Remove from this graph</Button>
    </Row>
  );

  if (r.kind === "need") {
    const need = graph.needs.find((x) => x.id === r.ref);
    if (!need) return <Hint>Missing need</Hint>;
    const def = blockDef(need.type);
    return (
      <>
        <div className="mt-4 mb-5 flex items-center gap-3">
          <BlockGlyph block={def} size={40} />
          <div>
            <strong className="block font-display text-base leading-[22px] font-semibold">{need.name}</strong>
            <small className="mt-0.5 block text-xs text-muted">
              Need · {def.name}
              {need.required ? "" : " · optional"}
            </small>
          </div>
        </div>
        <NodeGuide guide={explainSelection(project, graph, r.id)} onFollow={(id) => jumpTo(graph.id, id)} />
        <Button onClick={() => setUi({ dialog: { name: "need", needId: need.id } })}>Edit need</Button>
        <Section>
          <Eyebrow>Bound per instance</Eyebrow>
          {instanceBindings(project, graph.id).map(({ graph: owner, instance }) => {
            const b = instance.bindings?.[need.id];
            const target = !b
              ? "unbound"
              : b.kind === "component"
                ? (componentById(project, b.ref)?.label ?? "missing")
                : `${owner.needs.find((x) => x.id === b.ref)?.name ?? "missing"} (forwarded)`;
            return (
              <Card
                key={instance.id}
                owner={owner.name}
                label={instance.label}
                target={target}
                warn={!b && need.required}
                onClick={() => jumpTo(owner.id, instance.id)}
              />
            );
          })}
          {!instanceBindings(project, graph.id).length && <Hint>No instances yet.</Hint>}
        </Section>
        {relationList}
        {actions}
      </>
    );
  }

  const c = componentById(project, r.ref);
  if (!c) return <Hint>Missing shared component</Hint>;
  const def = blockDef(c.type);
  const set = (recipe: (x: NonNullable<typeof c>) => void) =>
    edit((p) => {
      const x = componentById(p, c.id);
      if (x) recipe(x);
    });
  const uses = componentUsage(project).get(c.id) ?? [];
  const boundBy = [project.root, ...project.subgraphs].flatMap((g) =>
    g.nodes.filter((n) => Object.values(n.bindings ?? {}).some((b) => b.kind === "component" && b.ref === c.id)).map((n) => ({ g, n })),
  );
  return (
    <>
      <div className="mt-4 mb-5 flex items-center gap-3">
        <BlockGlyph block={def} size={40} />
        <div>
          <strong className="block font-display text-base leading-[22px] font-semibold">{c.label}</strong>
          <small className="mt-0.5 block text-xs text-muted">
            {c.label !== def.name && `${def.name} · `}Shared component · edits apply everywhere
          </small>
        </div>
      </div>
      <NodeGuide guide={explainSelection(project, graph, r.id)} onFollow={(id) => jumpTo(graph.id, id)} />
      <TextField label="Display name" id="node-label" value={c.label} onCommit={(v) => set((x) => (x.label = v || def.name))} />
      <TextField
        label="Project note"
        help="Why is this component used this way? Shared across its placements."
        multiline
        value={c.notes}
        onCommit={(v) => set((x) => (x.notes = v))}
      />
      <Section>
        <Eyebrow>Configuration</Eyebrow>
        {def.fields.map((f) => (
          <TextField
            key={f.key}
            label={f.label}
            multiline={f.multiline}
            options={fieldOptions(c.type, f.key, project)}
            value={String(c.config[f.key] ?? f.default)}
            onCommit={(v) => set((x) => (x.config[f.key] = v))}
          />
        ))}
      </Section>
      <Implementation id={c.id} block={c} />
      <Section>
        <Eyebrow>Used by</Eyebrow>
        {uses.map((u) => (
          <Card
            key={`${u.path.join("/")}:${u.placementId}`}
            owner={u.path.length ? graphName(u.startId) : ""}
            label={u.path.length ? u.path.map(labelOf).join(" › ") : graphName(u.graphId)}
            target={u.via === "binding" ? "via need binding" : "placed directly"}
            onClick={() => jumpTo(u.graphId, u.placementId)}
          />
        ))}
        {boundBy.map(({ g, n }) => (
          <Card key={`bind:${n.id}`} owner={g.name} label={n.label} target="binds a need" onClick={() => jumpTo(g.id, n.id)} />
        ))}
        {!uses.length && !boundBy.length && <Hint>Not used anywhere yet.</Hint>}
      </Section>
      {relationList}
      {actions}
      <Button
        variant="danger"
        onClick={() => {
          if (!confirm(`Delete shared component “${c.label}”? All placements, their relations and every binding to it are removed.`))
            return;
          edit((p) => deleteComponent(p, c.id));
          useEditor.getState().select(null);
        }}
      >
        Delete component everywhere
      </Button>
    </>
  );
}

/** The two ways to abstract a set of nodes: fold (view only) or make a subharness (architecture). */
function AbstractionChoice({ ids, layerId, name }: { ids: string[]; layerId?: string; name?: string }) {
  const setUi = useEditor((s) => s.setUi);
  const sealed = useEditor((s) => containsOpaque(activeGraph(s), expandFoldIds(activeGraph(s), ids)));
  return (
    <Section>
      <Eyebrow>Abstract</Eyebrow>
      <div className="grid gap-2">
        <Button
          data-testid="choose-fold"
          onClick={() => (layerId ? setFolded(layerId, true) : setUi({ dialog: { name: "group", fold: true } }))}
          className="h-auto w-full min-w-0 flex-col items-start whitespace-normal py-2 text-left"
        >
          <strong>Fold into one node</strong>
          <span className="text-[11px] font-normal text-muted">View only. Hides the detail here; architecture and spec stay the same.</span>
        </Button>
        {sealed ? (
          <Hint>A closed-source block cannot be wrapped in a subharness. Fold the group to hide detail instead.</Hint>
        ) : (
          <Button
            data-testid="choose-subharness"
            onClick={() => setUi({ dialog: { name: "extract", ids, ...(name ? { key: name } : {}) } })}
            className="h-auto w-full min-w-0 flex-col items-start whitespace-normal py-2 text-left"
          >
            <strong>Make subharness…</strong>
            <span className="text-[11px] font-normal text-muted">
              A real node with an interface derived from its connections. Reusable; shows up in the spec.
            </span>
          </Button>
        )}
      </div>
    </Section>
  );
}

function FoldedInspector({ graph, layerId }: { graph: Graph; layerId: string }) {
  const project = useEditor((s) => s.project);
  const l = graph.layers.find((x) => x.id === layerId);
  if (!l) return <Hint>This group no longer exists.</Hint>;
  return (
    <>
      <div className="mt-4 mb-3 flex items-center gap-3">
        <GroupGlyph size={40} />
        <div>
          <Eyebrow>{l.scope ? "Folded scope" : "Folded group"}</Eyebrow>
          <strong className="block font-display text-base leading-[22px] font-semibold">{l.name}</strong>
        </div>
      </div>
      <Hint>Shown as one node in this view. Connections to its members are drawn to it and merged.</Hint>
      <Row>
        <Button variant="primary" onClick={() => setFolded(l.id, false)}>
          Unfold
        </Button>
        {!containsOpaque(graph, expandFoldIds(graph, l.members)) && (
          <Button onClick={() => useEditor.getState().setUi({ dialog: { name: "extract", ids: l.members, key: l.name } })}>
            Make subharness…
          </Button>
        )}
      </Row>
      <Section>
        <Eyebrow>Members</Eyebrow>
        {l.members.map((id) => {
          const r = graph.shared.find((x) => x.id === id);
          return (
            <Card
              key={id}
              owner=""
              label={nodeById(graph, id)?.label ?? (r ? placementLabel(project, graph, r) : id)}
              target="Unfold and select"
              onClick={() => jumpTo(graph.id, id)}
            />
          );
        })}
      </Section>
    </>
  );
}

function Card({
  owner,
  label,
  target,
  warn,
  onClick,
}: {
  owner: string;
  label: string;
  target: string;
  warn?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`my-1 block w-full rounded-md border-l-[3px] bg-raised px-2 py-1.5 text-left text-[11px] hover:bg-line ${warn ? "border-l-danger" : "border-l-accent"}`}
    >
      <strong className="block">{label}</strong>
      <span className="text-muted">{owner ? `${owner} · ${target}` : target}</span>
    </button>
  );
}

export function ReferenceLinks({ meta }: { meta: Reference | undefined | null }) {
  if (!meta) return null;
  const urls = [...new Set([meta.repo, meta.source, ...(meta.sources ?? [])].filter((u): u is string => typeof u === "string"))].filter(
    (u) => /^https:\/\/(github\.com|opencode\.ai)\//.test(u),
  );
  return (
    <Section>
      <Eyebrow>Reference source</Eyebrow>
      <Hint>{meta.summary || meta.revision || "Logical source mapping, not executable code."}</Hint>
      {urls.map((u) => (
        <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="my-1.5 block text-[11px] break-all text-accent">
          {u.replace(/^https:\/\//, "")}
        </a>
      ))}
      {meta.revision && <Hint>{meta.revision}</Hint>}
    </Section>
  );
}

function Overrides({ nodeId, value }: { nodeId: string; value: Record<string, unknown> | undefined }) {
  const edit = useEditor((s) => s.edit);
  const [text, setText] = useState(JSON.stringify(value ?? {}, null, 2));
  return (
    <>
      <Eyebrow className="mt-3">Instance overrides</Eyebrow>
      <Hint>JSON object; implementer applies these overrides to this instance only. No runtime effect.</Hint>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-xs" aria-label="Instance overrides" />
      <Row>
        <Button
          onClick={() => {
            try {
              const o: unknown = JSON.parse(text);
              if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("Expected JSON object");
              edit((_p, g) => {
                const n = nodeById(g, nodeId);
                if (n) n.overrides = o as Record<string, unknown>;
              });
            } catch (e) {
              toast.error(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          Apply overrides
        </Button>
      </Row>
    </>
  );
}

const RUNS_IN_LABEL: Record<RunsIn, string> = {
  agent: "Agent process",
  controller: "Controller (code around the agent)",
  infrastructure: "Infrastructure (outside both)",
};

const STANCE_HINT: Record<Stance | "none", string> = {
  guard: "Guard: protects something outside the task; stays for any model",
  crutch: "Crutch: decides on the model's behalf; a candidate to remove for stronger models",
  meter: "Meter: shows the model its own state so it can decide itself",
  none: "Unclassified: neither guard, crutch nor meter",
};

/** Which package contributes a block and where it runs. Both are optional; the target's artifact kind is derived. */
function Implementation({
  id,
  block,
}: {
  id: string;
  block: {
    type: string;
    config: Record<string, unknown>;
    packageId?: string | undefined;
    runsIn?: RunsIn | undefined;
    stance?: Stance | undefined;
    builtFor?: ModelTier | undefined;
  };
}) {
  const project = useEditor((s) => s.project);
  const packages = project.packages ?? [];
  const known = !block.packageId || packages.some((x) => x.id === block.packageId);
  const artifact = artifactKind(project.target, { type: block.type, config: block.config as HarnessNode["config"], runsIn: block.runsIn });
  return (
    <Section>
      <Eyebrow>Implementation</Eyebrow>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Package">
          {(fid) => (
            <NativeSelect
              id={fid}
              data-testid="inspector-package"
              options={[
                ["", "None"],
                ...packages.map((x) => [x.id, x.name] as const),
                ...(known ? [] : [[block.packageId ?? "", "Missing package"] as const]),
              ]}
              value={block.packageId ?? ""}
              onChange={(e) => assignBlock(id, { packageId: e.target.value || null })}
            />
          )}
        </Field>
        <Field label="Runs in">
          {(fid) => (
            <NativeSelect
              id={fid}
              data-testid="inspector-runs-in"
              options={[["", "Not set"], ...RUNS_IN.map((r) => [r, r] as const)]}
              value={block.runsIn ?? ""}
              title={block.runsIn ? RUNS_IN_LABEL[block.runsIn] : "Where this block runs"}
              onChange={(e) => assignBlock(id, { runsIn: (e.target.value || null) as RunsIn | null })}
            />
          )}
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Stance">
          {(fid) => (
            <NativeSelect
              id={fid}
              data-testid="inspector-stance"
              options={[["", `Default (${blockDef(block.type).stance ?? "none"})`], ...STANCES.map((x) => [x, x] as const)]}
              value={block.stance ?? ""}
              title={STANCE_HINT[stanceOf(block) ?? "none"]}
              onChange={(e) => assignBlock(id, { stance: (e.target.value || null) as Stance | null })}
            />
          )}
        </Field>
        {stanceOf(block) === "crutch" && (
          <Field label="Built for">
            {(fid) => (
              <NativeSelect
                id={fid}
                data-testid="inspector-built-for"
                options={[["", "Not set"], ...MODEL_TIERS.map((x) => [x, `${x} models`] as const)]}
                value={block.builtFor ?? ""}
                title="The strongest model tier this crutch is meant to help"
                onChange={(e) => assignBlock(id, { builtFor: (e.target.value || null) as ModelTier | null })}
              />
            )}
          </Field>
        )}
      </div>
      {artifact && (
        <p className="text-xs leading-[18px] text-muted" data-testid="target-artifact">
          {RUNTIME_LABEL[project.target?.runtime ?? ""] ?? "Target"} artifact: <span className="font-mono">{artifact}</span>
        </p>
      )}
    </Section>
  );
}

function Semantics({ graph, nodeId }: { graph: Graph; nodeId: string }) {
  const { edit, setUi, project } = useEditor.getState();
  const n = nodeById(graph, nodeId);
  if (!n) return null;
  const scopes = activeScopes(graph, n);
  const sub = n.type === "subharness" && n.subgraphId ? graphById(project, n.subgraphId) : undefined;
  const set = (recipe: (node: NonNullable<typeof n>) => void) =>
    edit((_p, g) => {
      const x = nodeById(g, nodeId);
      if (x) recipe(x);
    });
  return (
    <Section>
      <Eyebrow>Architecture semantics</Eyebrow>
      <Field label="Element kind">
        {(id) => (
          <NativeSelect
            id={id}
            options={ELEMENT_KINDS}
            value={resolveElementKind(n)}
            onChange={(e) => set((x) => (x.elementKind = e.target.value as ElementKind))}
          />
        )}
      </Field>
      <Row>
        <Button onClick={() => setUi({ dialog: { name: "relation" } })}>Add semantic relation</Button>
        <Button onClick={() => setUi({ focusId: n.id })}>Focus dependencies</Button>
      </Row>
      {["tool_dispatch", "tool", "sandbox"].includes(n.type) && (
        <TextField
          label="External enforcement (if outside graph)"
          multiline
          value={n.externalEnforcement ?? ""}
          help="Describe the actual enforcement mechanism. This is a declaration, not proof."
          onCommit={(v) => set((x) => (x.externalEnforcement = v))}
        />
      )}
      {scopes.length > 0 && <Hint>Direct scopes: {scopes.map((s) => s.name).join(", ")}</Hint>}
      {graph.reference && (
        <>
          <Hint>Origin: {provenance(graph, n)}</Hint>
          <Button onClick={() => setUi({ dialog: { name: "repo", graphId: graph.id } })}>Repository diff</Button>
        </>
      )}
      {sub && (
        <>
          <Overrides key={`${n.id}:${JSON.stringify(n.overrides ?? {})}`} nodeId={n.id} value={n.overrides} />
          {sub.reference && <Button onClick={() => setUi({ dialog: { name: "repo", graphId: sub.id } })}>Definition provenance</Button>}
        </>
      )}
    </Section>
  );
}

/** What an opaque block looks like from outside: no inside to open, only the documented extension points. */
function ClosedSource({ type }: { type: string }) {
  const points = (PORT_PRESETS[type]?.inputs ?? []).filter((p) => p.name !== "task").map((p) => p.name);
  return (
    <section
      className="my-3 rounded-md border border-line bg-sunken px-3 py-2 text-[13px] leading-5"
      aria-label="Closed source"
      data-testid="closed-source-note"
    >
      <strong className="flex items-center gap-1.5 font-semibold">
        <Lock size={13} aria-hidden="true" /> Closed source: build around it
      </strong>
      <p className="mt-1 text-muted">It has no inside to open. Wire its documented extension points instead:</p>
      <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Documented extension points">
        {points.map((p) => (
          <li key={p} className="rounded border border-line bg-raised px-1.5 font-mono text-[11px] text-muted">
            {p}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NodeInspector({ graph, nodeId }: { graph: Graph; nodeId: string }) {
  const { edit, setUi, activate, project } = useEditor.getState();
  const n = nodeById(graph, nodeId);
  if (!n) return null;
  const def = blockDef(n.type);
  const set = (recipe: (node: NonNullable<typeof n>, g: Graph) => void) =>
    edit((_p, g) => {
      const x = nodeById(g, nodeId);
      if (x) recipe(x, g);
    });
  const sub = n.type === "subharness" && n.subgraphId ? graphById(project, n.subgraphId) : undefined;
  const sealed = isOpaqueBlock(n.type);
  return (
    <>
      <div className="mt-4 mb-5 flex items-center gap-3">
        <BlockGlyph block={def} size={40} />
        <div>
          <strong className="block font-display text-base leading-[22px] font-semibold">{n.label}</strong>
          <small className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <i className="size-2 rounded-full" style={{ background: roleColor(def.role) }} />
            {n.label !== def.name && `${def.name} · `}
            {ROLE_LABEL[def.role]} · {def.group}
          </small>
        </div>
      </div>
      <TextField label="Display name" id="node-label" value={n.label} onCommit={(v) => set((x) => (x.label = v || def.name))} />
      <TextField
        label="Project note"
        help="Why is this node used this way?"
        multiline
        value={n.notes}
        onCommit={(v) => set((x) => (x.notes = v))}
      />
      {isBoundary(n) ? (
        <>
          <Hint>This interface is synchronized from the shared subharness definition.</Hint>
          <Button onClick={() => setUi({ dialog: { name: "interface", graphId: graph.id } })}>Edit graph interface</Button>
        </>
      ) : n.type === "subharness" ? (
        <>
          <Hint>
            {sub
              ? instancesOf(project, sub.id).length > 1
                ? `Definition “${sub.name}” · ${instancesOf(project, sub.id).length} instances share it, so edits inside apply to all.`
                : `Definition “${sub.name}”`
              : "Missing subharness definition"}
          </Hint>
          {sub && (
            <Row>
              <Button onClick={() => activate(sub.id)}>Open graph</Button>
              <Button onClick={() => setUi({ dialog: { name: "interface", graphId: sub.id } })}>Edit shared interface</Button>
              <Button onClick={() => unpackInstance(n.id)} title="Replace this node with its contents, wired through the interface">
                Unpack here
              </Button>
              {instancesOf(project, sub.id).length > 1 && (
                <Button onClick={() => makeUnique(n.id)} title="Give this instance its own copy of the definition">
                  Make unique
                </Button>
              )}
            </Row>
          )}
          {sub && <Bindings graph={graph} nodeId={nodeId} def={sub} />}
          <ReferenceLinks meta={sub?.reference} />
        </>
      ) : (
        <>
          <Section>
            <Eyebrow>Configuration</Eyebrow>
            {def.fields.map((f) => (
              <TextField
                key={f.key}
                label={f.label}
                multiline={f.multiline}
                options={fieldOptions(n.type, f.key, project)}
                value={String(n.config[f.key] ?? f.default)}
                onCommit={(v) => set((x) => (x.config[f.key] = v))}
              />
            ))}
          </Section>
          {sealed && <ClosedSource type={n.type} />}
          <Implementation id={n.id} block={n} />
          <NodeGuide guide={explainSelection(project, graph, n.id)} onFollow={(id) => jumpTo(graph.id, id)} />
          <Section>
            <details>
              <summary className="mb-2 cursor-pointer text-sm font-semibold">Typed interface</summary>
              <Hint>Any accepts all types. Schema references are optional opaque identifiers. Required inputs must be connected.</Hint>
              <strong>Inputs</strong>
              <PortEditor ports={n.inputs} input onChange={(next) => set((x, g) => replacePorts(g, x, "inputs", next))} />
              <div className="mt-3">
                <strong>Outputs</strong>
              </div>
              <PortEditor ports={n.outputs} input={false} onChange={(next) => set((x, g) => replacePorts(g, x, "outputs", next))} />
            </details>
          </Section>
          <Section>
            <Row>
              <Button onClick={duplicateSelection}>Duplicate</Button>
              {!sealed && (
                <Button
                  onClick={() => setUi({ dialog: { name: "extract", ids: [n.id], key: n.label } })}
                  title="Wrap this block in a subharness"
                >
                  Wrap in subharness…
                </Button>
              )}
              {isShareable(n.type) && (
                <Button
                  onClick={shareSelectedNode}
                  title="One component for the whole project, placed in any graph. Typed connections are replaced by relations."
                >
                  Make shared component
                </Button>
              )}
              <Button variant="danger" onClick={removeSelection}>
                Delete
              </Button>
            </Row>
          </Section>
          <ReferenceLinks meta={n.reference} />
        </>
      )}
      {(sub || isBoundary(n)) && <NodeGuide guide={explainSelection(project, graph, n.id)} onFollow={(id) => jumpTo(graph.id, id)} />}
      {!isBoundary(n) && <Semantics graph={graph} nodeId={nodeId} />}
    </>
  );
}

export function Inspector({ close }: { close?: ReactNode }) {
  const graph = useEditor(activeGraph);
  const selection = useEditor((s) => s.selection);
  const selectedNodes = useEditor((s) => s.selectedNodes);
  const folded = useEditor(foldedLayers);
  const { edit, setUi, select } = useEditor.getState();

  let body: ReactNode;
  let label = selection ? selection.kind : "No selection";
  if (selectedNodes.length > 1) {
    label = `${selectedNodes.length} selected`;
    body = (
      <>
        <Hint>
          Selected:{" "}
          {selectedNodes
            .map((id) => (isFoldId(id) ? graph.layers.find((l) => FOLD_PREFIX + l.id === id)?.name : endpointLabel(graph, id)))
            .join(", ")}
        </Hint>
        <AbstractionChoice ids={selectedNodes} />
        <Row>
          <Button onClick={() => setUi({ dialog: { name: "group" } })}>Group (frame only)</Button>
          <Button onClick={() => select(null)}>Clear selection</Button>
        </Row>
      </>
    );
  } else if (!selection) {
    body = (
      <>
        <div className="my-5 leading-relaxed text-muted">
          <strong className="text-text">Nothing selected</strong>
          <p>
            Select a block or connection. Shift-click nodes to select multiple. Group defines a visual layer; Subharness defines a reusable
            nested graph.
          </p>
        </div>
        <ReferenceLinks meta={graph.reference} />
        {graph.reference && (
          <Button onClick={() => setUi({ dialog: { name: "repo", graphId: graph.id } })}>Repository diff / revision</Button>
        )}
      </>
    );
  } else if (selection.kind === "layer") {
    const l = graph.layers.find((x) => x.id === selection.id);
    const setLayer = (recipe: (l: Layer) => void) =>
      edit((_p, g) => {
        const x = g.layers.find((y) => y.id === selection.id);
        if (x) recipe(x);
      });
    body = l && (
      <>
        <Eyebrow>Visual layer</Eyebrow>
        <TextField label="Name" value={l.name} onCommit={(v) => setLayer((x) => (x.name = v || "Layer"))} />
        <Field label="Color">
          {(id) => (
            <NativeSelect id={id} options={LAYER_COLORS} value={l.color} onChange={(e) => setLayer((x) => (x.color = e.target.value))} />
          )}
        </Field>
        <Hint>{l.members.length} member nodes</Hint>
        <Hint>{l.scope ? `Semantic scope · ${l.scope.rules}` : "Visual group only"}</Hint>
        {folded.includes(l.id) ? (
          <Button onClick={() => setFolded(l.id, false)}>Unfold</Button>
        ) : (
          <AbstractionChoice ids={l.members} layerId={l.id} name={l.name} />
        )}
        <Row>
          <Button onClick={() => setUi({ dialog: { name: "group", layerId: l.id } })}>Edit membership</Button>
          <Button onClick={() => setUi({ dialog: { name: "scope", layerId: l.id } })}>Configure semantic scope</Button>
          <Button variant="danger" onClick={removeSelection}>
            Remove group (keep nodes)
          </Button>
        </Row>
      </>
    );
  } else if (selection.kind === "edge") {
    const e = graph.edges.find((x) => x.id === selection.id);
    const a = e && nodeById(graph, e.from.node);
    const b = e && nodeById(graph, e.to.node);
    const op = e && outputPort(graph, e);
    const ip = e && inputPort(graph, e);
    const setEdge = (recipe: (x: NonNullable<typeof e>) => void) =>
      edit((_p, g) => {
        const x = g.edges.find((y) => y.id === selection.id);
        if (x) recipe(x);
      });
    body = e && (
      <>
        <Eyebrow>Connection</Eyebrow>
        <p>
          {a?.label} → {b?.label}
        </p>
        <Hint>
          {op?.name} : {op?.type} → {ip?.name} : {ip?.type}
        </Hint>
        {!portsCompatible(op, ip) && <p className="text-danger">Port contract mismatch</p>}
        <TextField label="Label / payload" value={e.label} onCommit={(v) => setEdge((x) => (x.label = v))} />
        <Field label="Connection type">
          {(id) => (
            <NativeSelect
              id={id}
              options={EDGE_KINDS}
              value={e.kind}
              onChange={(ev) => setEdge((x) => (x.kind = ev.target.value as EdgeKind))}
            />
          )}
        </Field>
        <Button variant="danger" onClick={removeSelection}>
          Delete connection
        </Button>
      </>
    );
  } else if (selection.kind === "relation") {
    const r = graph.relations.find((x) => x.id === selection.id);
    label = "Relation";
    body = r && (
      <>
        <Eyebrow>Semantic relation</Eyebrow>
        <p>
          {endpointLabel(graph, r.from)} {r.kind} {endpointLabel(graph, r.to)}
        </p>
        <Hint>{r.label}</Hint>
        <Row>
          <Button onClick={() => setUi({ dialog: { name: "relation", relationId: r.id } })}>Edit relation</Button>
          <Button variant="danger" onClick={removeSelection}>
            Delete relation
          </Button>
        </Row>
      </>
    );
  } else if (isFoldId(selection.id) && folded.includes(selection.id.slice(FOLD_PREFIX.length))) {
    label = "Folded";
    body = <FoldedInspector key={selection.id} graph={graph} layerId={selection.id.slice(FOLD_PREFIX.length)} />;
  } else if (graph.shared.some((r) => r.id === selection.id)) {
    label = "Shared";
    body = <SharedInspector key={selection.id} graph={graph} placementId={selection.id} />;
  } else {
    body = <NodeInspector key={selection.id} graph={graph} nodeId={selection.id} />;
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-line py-2 pr-2 pl-4">
        <span className="font-display text-base font-semibold">Inspector</span>
        <span className="ml-auto text-[11px] font-medium tracking-[0.8px] text-muted uppercase">{label}</span>
        {close}
      </div>
      <div className="scrollbar-thin flex-1 overflow-auto px-4 pb-4" data-testid="inspector">
        {body}
      </div>
      <div className="border-t border-line px-4 py-2.5 text-xs leading-[18px] text-faint">
        Design-time only. Nodes describe responsibilities, not executable workflows.
      </div>
    </>
  );
}
