import {
  type Clipboard,
  CONNECTION_KINDS,
  type ConnectionKind,
  DEFAULT_VIEW,
  type Graph,
  graphById,
  newProject,
  type Project,
  ROOT_ID,
  type ValidationMode,
  type View,
  type ViewMode,
} from "@harness/core";
import { temporal } from "zundo";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { foldId, isFoldId } from "@/canvas/flow-model";
import type { QuickAddState } from "@/canvas/quick-add-model";

export type Selection = { kind: "node" | "edge" | "relation" | "layer"; id: string } | null;
type TrailEntry = { graphId: string; selection: Selection; selectedNodes: string[] };

export type DialogName =
  | "export"
  | "templates"
  | "projects"
  | "help"
  | "validation"
  | "subharness"
  | "interface"
  | "group"
  | "scope"
  | "relation"
  | "repo"
  | "blueprint"
  | "search"
  | "design"
  | "registry"
  | "component"
  | "need"
  | "extract"
  | "agent-access"
  | "target"
  | "packages"
  | "agents";

export type DialogState = {
  name: DialogName;
  graphId?: string;
  layerId?: string;
  relationId?: string;
  needId?: string;
  /** Node/placement ids for "extract"; for "group", fold the new group right away. */
  ids?: string[];
  fold?: boolean;
  key?: string;
  pos?: { x: number; y: number };
} | null;

export type EditorState = {
  /** The document. Only this is tracked by undo/redo. Graph views live in `views`. */
  project: Project;
  activeId: string;
  trail: TrailEntry[];
  views: Record<string, View>;
  selection: Selection;
  selectedNodes: string[];
  focusId: string | null;
  viewMode: ViewMode;
  /** View only: leave crutches off the canvas to see the harness a stronger model would get. */
  hideCrutches: boolean;
  kinds: ConnectionKind[];
  validationMode: ValidationMode;
  dialog: DialogState;
  quickAdd: QuickAddState | null;
  clipboard: Clipboard | null;
  leftOpen: boolean;
  rightOpen: boolean;
  /** How connections are drawn; a per-viewer preference kept in localStorage. */
  edgeShape: EdgeShape;
  saveStatus: string;
  /** Bumped when the canvas should fit the view (template load, graph search…), optionally around one node. */
  fitRequest: number;
  fitNodeId: string | null;

  /** Mutate the project (records one undo step). `g` is the active graph. */
  edit: (recipe: (p: Project, g: Graph) => void) => void;
  setUi: (patch: Partial<Omit<EditorState, "project" | "edit" | "setUi" | "activate" | "back" | "replaceProject" | "select">>) => void;
  select: (selection: Selection, nodes?: string[]) => void;
  activate: (id: string, remember?: boolean) => void;
  back: (index?: number) => void;
  replaceProject: (project: Project) => void;
};

export const EDGE_SHAPES = ["orthogonal", "curved"] as const;
export type EdgeShape = (typeof EDGE_SHAPES)[number];
const EDGE_SHAPE_KEY = "harness-sketchpad-edge-shape";
function readEdgeShape(): EdgeShape {
  try {
    return localStorage.getItem(EDGE_SHAPE_KEY) === "curved" ? "curved" : "orthogonal";
  } catch {
    return "orthogonal";
  }
}
/** Change how connections are drawn and remember it for this viewer. */
export function setEdgeShape(shape: EdgeShape) {
  useEditor.getState().setUi({ edgeShape: shape });
  try {
    localStorage.setItem(EDGE_SHAPE_KEY, shape);
  } catch {
    // per-viewer convenience only
  }
}

const viewsOf = (p: Project): Record<string, View> => Object.fromEntries([p.root, ...p.subgraphs].map((g) => [g.id, { ...g.view }]));

const initial = newProject();

export const useEditor = create<EditorState>()(
  temporal(
    immer((set, get) => ({
      project: initial,
      activeId: ROOT_ID,
      trail: [],
      views: viewsOf(initial),
      selection: null,
      selectedNodes: [],
      focusId: null,
      viewMode: "All",
      hideCrutches: false,
      kinds: [...CONNECTION_KINDS],
      validationMode: "Sketch",
      dialog: null,
      quickAdd: null,
      clipboard: null,
      leftOpen: typeof window === "undefined" || window.innerWidth > 1100,
      edgeShape: readEdgeShape(),
      rightOpen: false,
      saveStatus: "Not saved yet",
      fitRequest: 0,
      fitNodeId: null,

      edit: (recipe) =>
        set((s) => {
          const g = graphById(s.project, s.activeId) ?? s.project.root;
          recipe(s.project, g);
        }),
      setUi: (patch) => set(patch),
      select: (selection, nodes) =>
        set((s) => {
          s.selection = selection;
          s.selectedNodes = nodes ?? (selection?.kind === "node" ? [selection.id] : []);
        }),
      activate: (id, remember = true) => {
        const { project, activeId } = get();
        if (!graphById(project, id)) return;
        set((s) => {
          if (remember && id !== activeId) s.trail.push({ graphId: activeId, selection: s.selection, selectedNodes: [...s.selectedNodes] });
          s.activeId = id;
          s.quickAdd = null;
          s.selection = null;
          s.selectedNodes = [];
          s.focusId = null;
          s.views[id] ??= { ...DEFAULT_VIEW };
        });
      },
      back: (index) => {
        const { trail, project } = get();
        const rest = trail.slice(0, index === undefined ? trail.length : index + 1);
        let entry = rest.pop();
        while (entry && !graphById(project, entry.graphId)) entry = rest.pop();
        const id = entry?.graphId ?? ROOT_ID;
        set({ trail: rest });
        get().activate(id, false);
        if (!entry?.selection) return;
        const g = graphById(project, id);
        if (!g) return;
        const nodeExists = (id: string) =>
          isFoldId(id) ? g.layers.some((l) => foldId(l.id) === id) : g.nodes.some((n) => n.id === id) || g.shared.some((p) => p.id === id);
        const selection = entry.selection;
        const exists =
          selection.kind === "node"
            ? nodeExists(selection.id)
            : (selection.kind === "edge" ? g.edges : selection.kind === "relation" ? g.relations : g.layers).some(
                (item) => item.id === selection.id,
              );
        if (exists) get().select(selection, entry.selectedNodes.filter(nodeExists));
      },
      replaceProject: (project) => {
        set((s) => {
          s.project = project;
          s.views = viewsOf(project);
          s.activeId = ROOT_ID;
          s.trail = [];
          s.quickAdd = null;
          s.selection = null;
          s.selectedNodes = [];
          s.focusId = null;
        });
        useEditor.temporal.getState().clear();
      },
    })),
    {
      limit: 100,
      partialize: (s) => ({ project: s.project }),
      equality: (a, b) => a.project === b.project,
    },
  ),
);

export const activeGraph = (s: Pick<EditorState, "project" | "activeId">): Graph => graphById(s.project, s.activeId) ?? s.project.root;

/** The project with each graph's current camera written back, for saving and export. */
export function materialize(s: Pick<EditorState, "project" | "views">): Project {
  const p = structuredClone(s.project);
  for (const g of [p.root, ...p.subgraphs]) {
    const v = s.views[g.id];
    // Folds outlive their layer in the view state so undo can bring a folded group back folded; the file only keeps live ones.
    const folded = v?.folded?.filter((id) => g.layers.some((l) => l.id === id)) ?? [];
    if (v) g.view = { x: v.x, y: v.y, zoom: v.zoom, ...(folded.length ? { folded } : {}) };
  }
  return p;
}

function afterTimeTravel() {
  const s = useEditor.getState();
  s.setUi({ selection: null, selectedNodes: [], quickAdd: null });
  if (!graphById(s.project, s.activeId)) s.activate(ROOT_ID, false);
}

/**
 * Fold (or unfold) a group of the active graph into one node. View state: not an undo step.
 * The selection follows: selected members become the folded node, and unfolding deselects it.
 */
export function setFolded(layerId: string, folded: boolean) {
  const s = useEditor.getState();
  const id = foldId(layerId);
  const selected = s.selectedNodes.length ? s.selectedNodes : s.selection?.kind === "node" ? [s.selection.id] : [];
  if (folded) {
    const members = new Set(activeGraph(s).layers.find((l) => l.id === layerId)?.members);
    if (selected.some((x) => members.has(x))) s.select({ kind: "node", id }, [...new Set(selected.map((x) => (members.has(x) ? id : x)))]);
  } else if (selected.includes(id)) {
    const rest = selected.filter((x) => x !== id);
    // With nothing else selected the group itself stays selected, so the inspector keeps its context.
    s.select(rest[0] ? { kind: "node", id: rest[0] } : { kind: "layer", id: layerId }, rest);
  }
  const v = s.views[s.activeId] ?? { ...DEFAULT_VIEW };
  const current = new Set(v.folded ?? []);
  if (folded) current.add(layerId);
  else current.delete(layerId);
  s.setUi({ views: { ...s.views, [s.activeId]: { ...v, folded: [...current] } } });
}

const NO_FOLDS: string[] = [];
/** Folded layer ids of the active graph (stable when empty, so it can be a selector). */
export const foldedLayers = (s: Pick<EditorState, "views" | "activeId">): string[] => s.views[s.activeId]?.folded ?? NO_FOLDS;

/** Fit the canvas once the active graph's nodes are measured. */
export function requestFit(nodeId: string | null = null) {
  const s = useEditor.getState();
  s.setUi({ fitRequest: s.fitRequest + 1, fitNodeId: nodeId });
}

export function undo() {
  useEditor.temporal.getState().undo();
  afterTimeTravel();
}

export function redo() {
  useEditor.temporal.getState().redo();
  afterTimeTravel();
}
