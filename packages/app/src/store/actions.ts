import {
  type AgentInit,
  addNeed,
  allGraphs,
  applyTemplate,
  autoLayout,
  BLUEPRINTS,
  componentById,
  copyNodes,
  createAgent,
  createBlock,
  createComponent,
  createDefinition,
  createPackage,
  deleteAgent,
  deletePackage,
  duplicateNode,
  exampleProject,
  extractSubharness,
  forkDefinition,
  graphById,
  inlineInstance,
  insertInstance,
  insertOpaqueBlueprint,
  instantiateBlueprint,
  isBoundary,
  isOpaqueBlueprint,
  LIMITS,
  loadProjectText,
  type ModelTier,
  NODE_WIDTH,
  newProject,
  nodeById,
  type PackageInit,
  type Project,
  packageUsage,
  pasteNodes,
  placeShared,
  planExtraction,
  ROOT_ID,
  type RunsIn,
  removeNodes,
  type Size,
  type Stance,
  serializeProject,
  setTarget,
  shareNode,
  snapToGrid,
  type Target,
  type Template,
  uid,
  updateAgent,
  updatePackage,
} from "@harness/core";
import { toast } from "sonner";
import { expandFoldIds } from "@/canvas/flow-model";
import { type AddMode, applyQuickAdd, type Point, planQuickAdd } from "@/canvas/quick-add-model";
import { stem } from "@/lib/utils";
import { activeGraph, materialize, requestFit, useEditor } from "./editor";
import { forgetFile, openFile, saveFile } from "./files";
import { beginSession } from "./persistence";

type FlowApi = {
  screenToFlowPosition: (p: { x: number; y: number }) => { x: number; y: number };
  fitView: () => void;
  reveal: (p: Point) => void;
  container: () => HTMLElement | null;
  sizes: () => Map<string, Size>;
};
let flow: FlowApi | null = null;
export const registerFlow = (api: FlowApi | null) => {
  flow = api;
};

const state = () => useEditor.getState();

/** Point near the visible canvas centre, nudged so new blocks don't stack exactly. */
export function canvasCenter(): { x: number; y: number } {
  const el = flow?.container();
  if (!el || !flow) return { x: 0, y: 0 };
  const r = el.getBoundingClientRect();
  const p = flow.screenToFlowPosition({ x: r.left + r.width * 0.5, y: r.top + r.height * 0.43 });
  let x = p.x - NODE_WIDTH / 2;
  let y = p.y - 45;
  const g = activeGraph(state());
  const taken = [...g.nodes, ...g.shared];
  while (taken.some((n) => Math.abs(n.x - x) < 55 && Math.abs(n.y - y) < 55)) {
    x += 24;
    y += 30;
  }
  return { x, y };
}

export function openQuickAdd(mode: AddMode = { kind: "canvas" }, anchor?: Point, pos?: Point) {
  const s = state();
  const bounds = flow?.container()?.getBoundingClientRect();
  const at = anchor ?? {
    x: (bounds?.left ?? 0) + (bounds?.width ?? window.innerWidth) / 2,
    y: (bounds?.top ?? 0) + (bounds?.height ?? window.innerHeight) * 0.43,
  };
  s.setUi({ quickAdd: { mode, graphId: s.activeId, anchor: at, pos } });
}

export function submitQuickAdd(type: string, choice?: { input: number; output?: number }) {
  const s = state();
  const add = s.quickAdd;
  if (!add || add.graphId !== s.activeId) return false;
  if (add.mode.kind === "canvas" && (type === "subharness" || type.startsWith("ref:"))) {
    s.setUi({ quickAdd: null });
    addItem(type, add.pos);
    return true;
  }
  const plan = planQuickAdd(activeGraph(s), add.mode, type, add.pos ?? canvasCenter(), choice, flow?.sizes());
  if (!plan) return false;
  s.edit((_p, g) => applyQuickAdd(g, plan));
  s.select({ kind: "node", id: plan.node.id });
  s.setUi({ quickAdd: null });
  flow?.reveal(plan.node);
  return true;
}

/**
 * Add a library item at a canvas position: a block type, "subharness", "ref:<blueprint>",
 * or a placement of "component:<id>" / "need:<id>".
 */
export function addItem(type: string, pos = canvasCenter()) {
  const s = state();
  if (type.startsWith("ref:")) return s.setUi({ dialog: { name: "blueprint", key: type.slice(4), pos } });
  if (type === "subharness") return s.setUi({ dialog: { name: "subharness", pos } });
  if (type.startsWith("component:") || type.startsWith("need:")) {
    const at = type.indexOf(":");
    const kind = type.slice(0, at) as "component" | "need";
    const ref = type.slice(at + 1);
    let id = "";
    s.edit((_p, g) => {
      id = placeShared(g, kind, ref, pos).id;
    });
    s.select({ kind: "node", id });
    return;
  }
  const n = createBlock(type, pos.x, pos.y);
  s.edit((_p, g) => {
    g.nodes.push(n);
  });
  s.select({ kind: "node", id: n.id });
  if (window.innerWidth <= 1100) s.setUi({ leftOpen: false });
}

/** Selected nodes and placements; a selected folded group counts as all of its members. */
const selectedIds = () => {
  const s = state();
  const { selection, selectedNodes } = s;
  return new Set(expandFoldIds(activeGraph(s), selectedNodes.length ? selectedNodes : selection?.kind === "node" ? [selection.id] : []));
};

export function removeSelection() {
  const s = state();
  const ids = selectedIds();
  const g = activeGraph(s);
  if ([...ids].some((id) => ((n) => n && isBoundary(n))(nodeById(g, id)))) {
    toast("Interface nodes are managed by the subharness definition");
    return;
  }
  const sel = s.selection;
  if (!ids.size && !sel) return;
  s.edit((_p, g) => {
    if (ids.size) removeNodes(g, ids);
    else if (sel?.kind === "relation") g.relations = g.relations.filter((r) => r.id !== sel.id);
    else if (sel?.kind === "layer") g.layers = g.layers.filter((l) => l.id !== sel.id);
    else if (sel?.kind === "edge") g.edges = g.edges.filter((e) => e.id !== sel.id);
  });
  s.select(null);
}

export function duplicateSelection() {
  const s = state();
  if (s.selection?.kind !== "node") return;
  const id = s.selection.id;
  let created: string | null = null;
  s.edit((_p, g) => {
    created = duplicateNode(g, id)?.id ?? null;
  });
  if (created) s.select({ kind: "node", id: created });
}

export function copySelection() {
  const s = state();
  const clip = copyNodes(activeGraph(s), selectedIds());
  if (!clip) return toast("Select non-interface nodes to copy");
  s.setUi({ clipboard: clip });
  toast(`Copied ${clip.nodes.length} nodes`);
}

export function pasteClipboard() {
  const s = state();
  const clip = s.clipboard;
  if (!clip) return toast("No copied nodes");
  let ids: string[] | null = null;
  s.edit((p, g) => {
    ids = pasteNodes(p, g, clip);
  });
  if (!ids) return toast("Cannot paste missing or recursive definitions");
  const pasted: string[] = ids;
  s.select(pasted[0] ? { kind: "node", id: pasted[0] } : null, pasted);
}

export function loadTemplate(t: Template) {
  const s = state();
  if (s.activeId !== ROOT_ID) return toast("Templates replace the root canvas only");
  if (s.project.root.nodes.length && !confirm("Replace current root canvas? Undo restores it.")) return;
  s.edit((p) => applyTemplate(p.root, t));
  s.setUi({ dialog: null, selection: null, selectedNodes: [] });
  requestFit();
  toast("Template loaded");
}

export function createSubharness(name: string, pos = canvasCenter()) {
  const s = state();
  let defId = "";
  let nodeId = "";
  s.edit((p, g) => {
    const def = createDefinition(p, name || "New subharness");
    defId = def.id;
    nodeId = insertInstance(p, g, def, pos)?.id ?? "";
  });
  s.setUi({ dialog: null });
  if (nodeId) s.select({ kind: "node", id: nodeId });
  s.activate(defId);
  requestFit();
}

export function insertDefinition(defId: string, pos = canvasCenter()): boolean {
  const s = state();
  let nodeId: string | null = null;
  s.edit((p, g) => {
    const def = graphById(p, defId);
    if (def) nodeId = insertInstance(p, g, def, pos)?.id ?? null;
  });
  if (!nodeId) {
    toast("Recursive subharness references are not allowed");
    return false;
  }
  s.select({ kind: "node", id: nodeId });
  s.setUi({ dialog: null });
  return true;
}

export function insertBlueprint(key: string, pos: { x: number; y: number }, open: boolean) {
  const s = state();
  const b = BLUEPRINTS[key];
  if (!b) return;
  let defId = "";
  let nodeId = "";
  if (isOpaqueBlueprint(key)) {
    // One closed-source block: placed bare, with no subharness and nothing to open.
    s.edit((_p, g) => {
      nodeId = insertOpaqueBlueprint(g, key, pos).id;
    });
    s.setUi({ dialog: null });
    s.select({ kind: "node", id: nodeId });
    return;
  }
  s.edit((p, g) => {
    const def = instantiateBlueprint(p, key);
    defId = def.id;
    const n = insertInstance(p, g, def, pos);
    if (n) {
      n.notes = `Editable ${b.name} reference blueprint; open to inspect or adapt.`;
      nodeId = n.id;
    }
  });
  s.setUi({ dialog: null });
  s.select({ kind: "node", id: nodeId });
  if (open) {
    s.activate(defId);
    requestFit();
  }
}

export async function runAutoLayout() {
  const s = state();
  const g = activeGraph(s);
  if (!g.nodes.length && !g.shared.length) return;
  const positions = await autoLayout(g, flow?.sizes());
  s.edit((_p, g) => {
    for (const n of [...g.nodes, ...g.shared]) {
      const pos = positions.get(n.id);
      if (pos) Object.assign(n, pos);
    }
  });
  requestFit();
}

/** Layout only the selected nodes, anchored at their current upper-left corner. */
export async function tidySelection() {
  const s = state();
  const g = activeGraph(s);
  const ids = selectedIds();
  const nodes = g.nodes.filter((n) => ids.has(n.id));
  const shared = g.shared.filter((n) => ids.has(n.id));
  const items = [...nodes, ...shared];
  if (items.length < 2) return;
  const anchorX = Math.min(...items.map((n) => n.x));
  const anchorY = Math.min(...items.map((n) => n.y));
  try {
    const positions = await autoLayout(
      { ...g, nodes, shared, edges: g.edges.filter((e) => ids.has(e.from.node) && ids.has(e.to.node)) },
      flow?.sizes(),
    );
    // Don't move nodes in a different graph, or overwrite edits made while the layout engine was working.
    if (state().activeId !== s.activeId || state().project !== s.project || !positions.size) return;
    const dx = anchorX - Math.min(...Array.from(positions.values(), (p) => p.x));
    const dy = anchorY - Math.min(...Array.from(positions.values(), (p) => p.y));
    if (Array.from(positions.values()).some((p) => Math.abs(p.x + dx) >= LIMITS.coordinate || Math.abs(p.y + dy) >= LIMITS.coordinate)) {
      toast("Choose a smaller selection to tidy");
      return;
    }
    s.edit((_p, graph) => {
      for (const n of [...graph.nodes, ...graph.shared]) {
        const p = positions.get(n.id);
        if (p) Object.assign(n, { x: p.x + dx, y: p.y + dy });
      }
    });
  } catch {
    toast("Could not tidy this selection");
  }
}

export const snapGrid = () => state().edit((_p, g) => snapToGrid(g));

/** Create a shared component and place it on the active graph. */
export function newSharedComponent(type: string, label: string, pos = canvasCenter()) {
  const s = state();
  let id = "";
  s.edit((p, g) => {
    const c = createComponent(p, type, label.trim() || undefined);
    id = placeShared(g, "component", c.id, pos).id;
  });
  s.setUi({ dialog: null });
  s.select({ kind: "node", id });
}

/** Declare a need on the active subharness definition and place it. */
export function newNeed(type: string, name: string, required: boolean, pos = canvasCenter()) {
  const s = state();
  let id = "";
  s.edit((_p, g) => {
    const need = addNeed(g, name.trim(), type, required);
    id = placeShared(g, "need", need.id, pos).id;
  });
  s.setUi({ dialog: null });
  s.select({ kind: "node", id });
}

/** Turn the selected node into a shared component, placed where the node was. */
export function shareSelectedNode() {
  const s = state();
  const sel = s.selection;
  if (sel?.kind !== "node") return;
  let placement = "";
  let dropped = 0;
  s.edit((p, g) => {
    const r = shareNode(p, g, sel.id);
    placement = r?.placement.id ?? "";
    dropped = r?.droppedEdges ?? 0;
  });
  if (!placement) return toast("This block cannot be shared");
  s.select({ kind: "node", id: placement });
  toast(dropped ? `Now a shared component · ${dropped} typed connection(s) removed; use relations instead` : "Now a shared component");
}

async function switchTo(project: Project) {
  await beginSession(project.projectId);
  state().replaceProject(project);
  requestFit();
}

export async function newBlankProject() {
  if (!confirm("Open a new project? The current one stays in your local projects.")) return;
  forgetFile();
  await switchTo(newProject());
}

export async function saveAsCopy() {
  const p = materialize(state());
  p.projectId = uid();
  p.root.name += " (copy)";
  forgetFile();
  await switchTo(p);
  toast("Saved as a separate copy");
}

export async function openProject(project: Project) {
  forgetFile();
  await switchTo(project);
}

/** Import a .harness.json file as a separate local project. */
export async function importText(text: string, source: string) {
  try {
    const project = loadProjectText(text);
    project.projectId = uid();
    await switchTo(project);
    toast(`Imported ${source}`);
  } catch (e) {
    toast.error(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Open a bundled example as its own local project (like opening a file, it leaves the current project in the local list). */
export async function openExample(key: string) {
  if (!confirm("Open this example? The current project stays in your local projects.")) return;
  try {
    const project = exampleProject(key);
    project.projectId = uid();
    forgetFile();
    await switchTo(project);
    state().setUi({ dialog: null, selection: null, selectedNodes: [] });
    toast("Example opened");
  } catch (e) {
    toast.error(`Could not open the example: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function openFromFile() {
  const file = await openFile();
  if (!file) return;
  await importText(file.text, file.name);
}

export async function saveToFile(saveAs = false) {
  const s = state();
  const name = await saveFile(serializeProject(materialize(s)), `${stem(s.project.root.name)}.harness.json`, saveAs);
  if (name) toast(`Saved ${name}`);
}

/** Turn nodes of the active graph into a new subharness with one instance in their place. */
export function extractSelection(ids: readonly string[], name: string, names: Record<string, string>) {
  const s = state();
  let instanceId = "";
  let removed = 0;
  // Folded layers that move inside keep their fold in the view state, so undo brings them back folded.
  s.edit((p, g) => {
    const plan = planExtraction(p, g, ids);
    if (!plan) return;
    const r = extractSubharness(p, g, plan, name, names);
    instanceId = r.instance.id;
    removed = r.removedPlacements.length;
  });
  if (!instanceId) return toast("Select at least one block (interface nodes stay where they are)");
  s.setUi({ dialog: null });
  s.select({ kind: "node", id: instanceId });
  toast(
    `Made subharness “${name.trim() || "Subharness"}”${removed ? ` · ${removed} shared placement(s) now reached through a need` : ""}. Open it to see inside.`,
  );
}

/** Replace an instance with its definition's contents. */
export function unpackInstance(instanceId: string) {
  const s = state();
  const before = nodeById(activeGraph(s), instanceId);
  const lost = [before?.notes?.trim() ? "notes" : "", before?.overrides && Object.keys(before.overrides).length ? "overrides" : ""].filter(
    Boolean,
  );
  let result: ReturnType<typeof inlineInstance> = null;
  s.edit((p, g) => {
    result = inlineInstance(p, g, instanceId);
  });
  const r = result as ReturnType<typeof inlineInstance>;
  if (!r) return;
  s.select(r.ids[0] ? { kind: "node", id: r.ids[0] } : null, r.ids);
  const notes = [
    r.definitionDeleted ? "definition removed (no other instances)" : "definition kept for its other instances",
    r.droppedRelations ? `${r.droppedRelations} relation(s) to the instance removed` : "",
    r.droppedPlacements ? `${r.droppedPlacements} unbound need placement(s) dropped` : "",
    lost.length ? `the instance's ${lost.join(" and ")} were discarded (undo to keep them)` : "",
  ].filter(Boolean);
  toast(`Unpacked · ${notes.join(" · ")}`);
}

/** Give one instance its own copy of a shared definition. */
export function makeUnique(instanceId: string) {
  const s = state();
  let name = "";
  s.edit((p, g) => {
    name = forkDefinition(p, g, instanceId)?.name ?? "";
  });
  if (name) toast(`This instance now has its own definition “${name}”. The others are unchanged.`);
}

// Target, packages and agents. Each action is one undo step.

export const setProjectTarget = (target: Target | undefined) =>
  state().edit((p) => setTarget(p, target && (Object.fromEntries(Object.entries(target).filter(([, v]) => v !== undefined)) as Target)));

/** Add a package and return its id. */
export function addPackage(init: PackageInit = {}): string {
  let id = "";
  state().edit((p) => {
    id = createPackage(p, init).id;
  });
  return id;
}

/** Change a package; `undefined` values remove optional fields. */
export const editPackage = (id: string, patch: PackageInit) =>
  state().edit((p) => {
    updatePackage(p, id, patch);
  });

/** Delete a package and every reference to it (nodes, components, agents). Returns how many references were removed. */
export function removePackage(id: string): number {
  let count = 0;
  state().edit((p) => {
    count = packageUsage(p, id).count;
    deletePackage(p, id);
  });
  return count;
}

export function addAgent(init: AgentInit = {}): string {
  let id = "";
  state().edit((p) => {
    id = createAgent(p, init).id;
  });
  return id;
}

export const editAgent = (id: string, patch: AgentInit) =>
  state().edit((p) => {
    updateAgent(p, id, patch);
  });

export const removeAgent = (id: string) =>
  state().edit((p) => {
    deleteAgent(p, id);
  });

/**
 * Assign a node or shared component (`id`, searched in every graph) to a package and/or set where it runs.
 * `null` clears a value; `undefined` leaves it alone.
 */
export function assignBlock(
  id: string,
  patch: { packageId?: string | null; runsIn?: RunsIn | null; stance?: Stance | null; builtFor?: ModelTier | null },
) {
  state().edit((p) => {
    const target =
      allGraphs(p)
        .flatMap((g) => g.nodes)
        .find((n) => n.id === id) ?? componentById(p, id);
    if (!target) return;
    if (patch.packageId !== undefined) {
      if (patch.packageId) target.packageId = patch.packageId;
      else delete target.packageId;
    }
    if (patch.runsIn !== undefined) {
      if (patch.runsIn) target.runsIn = patch.runsIn;
      else delete target.runsIn;
    }
    if (patch.stance !== undefined) {
      if (patch.stance) target.stance = patch.stance;
      else delete target.stance;
    }
    if (patch.builtFor !== undefined) {
      if (patch.builtFor) target.builtFor = patch.builtFor;
      else delete target.builtFor;
    }
  });
}
