import {
  BLUEPRINTS,
  connect,
  DEFAULT_VIEW,
  focusSet,
  type Graph,
  isBlockType,
  NODE_WIDTH,
  nodeById,
  portsCompatible,
  withoutCrutches,
} from "@harness/core";
import {
  Background,
  BackgroundVariant,
  type Connection,
  type EdgeChangeset,
  type FinalConnectionState,
  MiniMap,
  type NodeChangeset,
  ReactFlow,
  useKeyPress,
  useNodesInitialized,
  useReactFlow,
  ViewportPortal,
} from "@xyflow/react";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { roleColor, roleOf } from "@/lib/roles";
import { addItem, openQuickAdd, registerFlow } from "@/store/actions";
import { activeGraph, foldedLayers, setFolded, useEditor } from "@/store/editor";
import { ZoomControls } from "./CanvasChrome";
import { edgeTypes } from "./edges";
import FoldedNodeView from "./FoldedNodeView";
import {
  type CanvasNode,
  emphasize,
  fitPadding,
  foldMap,
  type HarnessFlowEdge,
  isFoldId,
  routeBackEdges,
  toFlowEdges,
  toFlowNodes,
} from "./flow-model";
import HarnessNodeView from "./HarnessNodeView";
import SharedNodeView from "./SharedNodeView";

const nodeTypes = { harness: HarnessNodeView, shared: SharedNodeView, folded: FoldedNodeView };

/** Anything with a canvas position: a node or a shared placement. */
const movable = (g: Graph, id: string): { x: number; y: number } | undefined => nodeById(g, id) ?? g.shared.find((r) => r.id === id);

/** Library drag payloads: block types, blueprints, and shared components or needs. */
const isDroppable = (type: string, g: Graph, components: readonly { id: string }[]) =>
  isBlockType(type) ||
  (type.startsWith("ref:") && Object.hasOwn(BLUEPRINTS, type.slice(4))) ||
  (type.startsWith("component:") && components.some((c) => c.id === type.slice(10))) ||
  (type.startsWith("need:") && g.needs.some((x) => x.id === type.slice(5)));
const DRAG_MIME = "application/x-harness-node";

type LayerDrag = {
  layerId: string;
  startX: number;
  startY: number;
  zoom: number;
  start: Map<string, { x: number; y: number }>;
  /** Members hidden in a folded group: not on the canvas, moved in the model by the final delta. */
  hiddenMembers: string[];
  dx: number;
  dy: number;
  moved: boolean;
};

/** The model ports behind a React Flow connection (read from the live store, so callbacks stay stable). */
function portsOf(c: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }) {
  const g = activeGraph(useEditor.getState());
  return {
    from: nodeById(g, c.source)?.outputs.find((p) => p.id === c.sourceHandle),
    to: nodeById(g, c.target)?.inputs.find((p) => p.id === c.targetHandle),
  };
}

export function Canvas({ theme }: { theme: "dark" | "light" }) {
  const rf = useReactFlow<CanvasNode, HarnessFlowEdge>();
  const spacePanning = useKeyPress("Space");
  const wrapper = useRef<HTMLElement>(null);
  const project = useEditor((s) => s.project);
  const activeId = useEditor((s) => s.activeId);
  const selection = useEditor((s) => s.selection);
  const selectedNodes = useEditor((s) => s.selectedNodes);
  const focusId = useEditor((s) => s.focusId);
  const viewMode = useEditor((s) => s.viewMode);
  const kinds = useEditor((s) => s.kinds);
  const fitRequest = useEditor((s) => s.fitRequest);
  const folded = useEditor(foldedLayers);
  const { edit, select, setUi } = useEditor.getState();
  const graph = activeGraph({ project, activeId });
  const hideCrutches = useEditor((s) => s.hideCrutches);
  const shown = useMemo(() => (hideCrutches ? withoutCrutches(graph) : graph), [graph, hideCrutches]);

  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const pointerOnCanvas = useRef<{ x: number; y: number } | null>(null);
  const pickerOpen = useEditor((s) => !!s.quickAdd);
  const dialogOpen = useEditor((s) => !!s.dialog);
  const panning = spacePanning && !dialogOpen && !pickerOpen;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || e.defaultPrevented || pickerOpen || dialogOpen) return;
      if (e.target !== wrapper.current) return;
      e.preventDefault();
      const point = pointerOnCanvas.current;
      if (point) {
        const p = rf.screenToFlowPosition(point);
        openQuickAdd({ kind: "canvas" }, point, p);
      } else openQuickAdd();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen, pickerOpen, rf]);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const selectedSet = useMemo(() => new Set(selectedNodes), [selectedNodes]);
  const focus = useMemo(() => focusSet(graph, focusId), [graph, focusId]);
  const hidden = useMemo(() => foldMap(graph, folded), [graph, folded]);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  // How many flow nodes the current graph renders as (folding hides members), for the fit check.
  const expected = useRef(0);
  useEffect(() => {
    const next = toFlowNodes(project, shown, nodesRef.current, selectedSet, focus, hidden);
    expected.current = next.length;
    setNodes(next);
  }, [shown, selectedSet, focus, project, hidden]);

  // The node under the pointer, or else the selection, is in focus: its connections stand out.
  const [hovered, setHovered] = useState<string | null>(null);
  const reconnecting = useRef(false);
  const [portNotice, setPortNotice] = useState<{ graph: string; x: number; y: number; message: string } | null>(null);
  useEffect(() => {
    if (!portNotice) return;
    const timer = window.setTimeout(() => setPortNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [portNotice]);
  const routed = useMemo(
    () => routeBackEdges(toFlowEdges(shown, selection, { view: viewMode, kinds: new Set(kinds), focusId }, hidden), nodes),
    [shown, selection, viewMode, kinds, focusId, hidden, nodes],
  );
  const edges = useMemo(() => {
    // A hovered node that has gone (deleted, graph switched) must not dim everything.
    const hover = hovered && nodes.some((n) => n.id === hovered) ? hovered : null;
    const inFocus = new Set(hover ? [hover] : selectedNodes);
    const edge = selection?.kind === "edge" || selection?.kind === "relation" ? selection.id : null;
    return emphasize(routed, inFocus, edge);
  }, [routed, hovered, selectedNodes, selection, nodes]);

  // Selecting something hidden in a folded group (search, validation, inspector links) unfolds it.
  useEffect(() => {
    if (!selection) return;
    const g = activeGraph(useEditor.getState());
    const ends =
      selection.kind === "node"
        ? [selection.id]
        : selection.kind === "edge"
          ? ((e) => (e ? [e.from.node, e.to.node] : []))(g.edges.find((e) => e.id === selection.id))
          : selection.kind === "relation"
            ? ((r) => (r ? [r.from, r.to] : []))(g.relations.find((r) => r.id === selection.id))
            : [];
    for (const layer of new Set(ends.map((id) => hidden.get(id)))) if (layer) setFolded(layer.id, false);
  }, [selection, hidden]);

  // Each graph remembers its own camera.
  useEffect(() => {
    const v = useEditor.getState().views[activeId] ?? DEFAULT_VIEW;
    rf.setViewport({ x: v.x, y: v.y, zoom: v.zoom });
  }, [activeId, rf]);

  // Fit only once the active graph's nodes are rendered and measured, otherwise bounds are wrong.
  const initialized = useNodesInitialized();
  const pendingFit = useRef(0);
  useEffect(() => {
    if (fitRequest) pendingFit.current = fitRequest;
  }, [fitRequest]);
  useEffect(() => {
    // An empty graph has nothing to fit; don't let the request zoom in on the first block dropped later.
    if (pendingFit.current && !expected.current) pendingFit.current = 0;
    if (!pendingFit.current || !initialized) return;
    if (nodes.length !== expected.current || nodes.some((n) => !n.measured?.width)) return;
    pendingFit.current = 0;
    const nodeId = useEditor.getState().fitNodeId;
    requestAnimationFrame(
      () =>
        void rf.fitView({
          padding: fitPadding(useEditor.getState().rightOpen),
          minZoom: 0.2,
          maxZoom: nodeId ? 1 : 1.2,
          ...(nodeId ? { nodes: [{ id: nodeId }] } : {}),
        }),
    );
  }, [initialized, nodes, rf]);

  useEffect(() => {
    registerFlow({
      screenToFlowPosition: (p) => rf.screenToFlowPosition(p),
      fitView: () => void rf.fitView({ padding: fitPadding(useEditor.getState().rightOpen), maxZoom: 1.2 }),
      reveal: (p) => {
        const bounds = wrapper.current?.getBoundingClientRect();
        if (!bounds) return;
        const v = rf.getViewport();
        const right = useEditor.getState().rightOpen && bounds.width > 650 ? 360 : 0;
        const available = bounds.width - right;
        const left = v.x + p.x * v.zoom;
        const top = v.y + p.y * v.zoom;
        const maxX = Math.max(28, available - NODE_WIDTH * v.zoom - 36);
        const maxY = Math.max(82, bounds.height - 112 * v.zoom - 72);
        const dx = Math.max(28, Math.min(maxX, left)) - left;
        const dy = Math.max(82, Math.min(maxY, top)) - top;
        if (dx || dy) void rf.setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom }, { duration: 150 });
      },
      container: () => wrapper.current,
      sizes: () =>
        new Map(nodesRef.current.map((n) => [n.id, { width: n.measured?.width ?? NODE_WIDTH, height: n.measured?.height ?? 140 }])),
    });
    return () => registerFlow(null);
  }, [rf]);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<CanvasNode>) => {
      const next = changes.applyTo(nodesRef.current);
      nodesRef.current = next;
      setNodes(next);
      const selects = changes.getByType("select");
      if (!selects.length) return;
      const ids = next.filter((n) => n.selected).map((n) => n.id);
      const s = useEditor.getState();
      if (ids.length === s.selectedNodes.length && ids.every((id) => s.selectedNodes.includes(id))) return;
      if (!ids.length) {
        if (s.selection?.kind === "node") select(null);
        return;
      }
      const added = selects.filter((c) => c.selected).map((c) => c.id);
      const primary = added.at(-1) ?? (s.selection?.kind === "node" && ids.includes(s.selection.id) ? s.selection.id : ids.at(-1));
      select(primary ? { kind: "node", id: primary } : null, ids);
    },
    [select],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<HarnessFlowEdge>) => {
      for (const c of changes.getByType("select")) {
        const s = useEditor.getState();
        if (c.selected) {
          const g = activeGraph(s);
          select({ kind: g.relations.some((r) => r.id === c.id) ? "relation" : "edge", id: c.id });
        } else if (s.selection?.id === c.id) select(null);
      }
    },
    [select],
  );

  const onNodeDragStop = useCallback(
    (_e: unknown, _n: CanvasNode, dragged: CanvasNode[]) => {
      const g = activeGraph(useEditor.getState());
      const hidden = hiddenRef.current;
      // New position per model id. A folded node moves the members it shows (a member shared with
      // another folded group belongs to the one that shows it), all by the same delta.
      const targets = new Map<string, { x: number; y: number }>();
      for (const d of dragged) {
        if (d.type === "folded") {
          const dx = Math.round(d.position.x - d.data.origin.x);
          const dy = Math.round(d.position.y - d.data.origin.y);
          if (!dx && !dy) continue;
          for (const id of d.data.layer.members) {
            const n = movable(g, id);
            if (n && hidden.get(id)?.id === d.data.layer.id) targets.set(id, { x: n.x + dx, y: n.y + dy });
          }
        } else if (!isFoldId(d.id)) {
          const n = movable(g, d.id);
          const to = { x: Math.round(d.position.x), y: Math.round(d.position.y) };
          if (n && (n.x !== to.x || n.y !== to.y)) targets.set(d.id, to);
        }
      }
      if (!targets.size) return;
      // One undo step for the whole drag.
      edit((_p, g) => {
        for (const [id, to] of targets) {
          const n = movable(g, id);
          if (n) Object.assign(n, to);
        }
      });
    },
    [edit],
  );

  const isValidConnection = useCallback((c: Connection | HarnessFlowEdge) => {
    const { from, to } = portsOf(c);
    return portsCompatible(from, to);
  }, []);

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.sourceHandle || !c.targetHandle) return;
      let created: string | null = null;
      let message = "";
      edit((_p, g) => {
        const r = connect(g, { node: c.source, port: c.sourceHandle ?? "" }, { node: c.target, port: c.targetHandle ?? "" });
        if (r.ok) created = r.edge.id;
        else message = r.message;
      });
      if (created) select({ kind: "edge", id: created });
      else if (message) toast(message);
    },
    [edit, select],
  );

  const onReconnect = useCallback((edge: HarnessFlowEdge, c: Connection) => {
    if (!c.sourceHandle || !c.targetHandle) return;
    const from = { node: c.source, port: c.sourceHandle };
    const to = { node: c.target, port: c.targetHandle };
    const s = useEditor.getState();
    const graph = activeGraph(s);
    const old = graph.edges.find((e) => e.id === edge.id);
    if (!old || (old.from.node === from.node && old.from.port === from.port && old.to.node === to.node && old.to.port === to.port)) return;
    const draft = { ...graph, edges: graph.edges.filter((e) => e.id !== edge.id) };
    const result = connect(draft, from, to, old.kind, old.label);
    if (!result.ok) return toast(`${result.message}. Original connection kept.`);
    s.edit((_p, g) => {
      const live = g.edges.find((item) => item.id === edge.id);
      if (live) Object.assign(live, { from, to });
    });
  }, []);

  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent, state: FinalConnectionState, reconnect = false) => {
    if (!state.toHandle || state.isValid !== false || !state.fromHandle) return;
    const [a, b] = state.fromHandle.type === "source" ? [state.fromHandle, state.toHandle] : [state.toHandle, state.fromHandle];
    const { from, to } = portsOf({ source: a.nodeId, sourceHandle: a.id, target: b.nodeId, targetHandle: b.id });
    if (!from || !to || portsCompatible(from, to)) return;
    const point = "clientX" in event ? event : event.changedTouches[0];
    if (!point) return;
    setPortNotice({
      graph: useEditor.getState().activeId,
      x: Math.max(12, Math.min(window.innerWidth - 258, point.clientX + 12)),
      y: Math.max(12, Math.min(window.innerHeight - 92, point.clientY + 12)),
      message: `Incompatible ports: ${from.type} → ${to.type}. ${reconnect ? "Original connection kept." : "Choose another port or add a transform."}`,
    });
  }, []);

  // Layer frames: bounds follow live node positions; dragging the title moves every member.
  const drag = useRef<LayerDrag | null>(null);
  const startLayerDrag = (layerId: string, e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select({ kind: "layer", id: layerId });
    const layer = graph.layers.find((l) => l.id === layerId);
    if (!layer) return;
    const members = new Set(layer.members);
    drag.current = {
      layerId,
      startX: e.clientX,
      startY: e.clientY,
      zoom: rf.getViewport().zoom,
      start: new Map(nodesRef.current.filter((n) => members.has(n.id)).map((n) => [n.id, { ...n.position }])),
      hiddenMembers: layer.members.filter((id) => hidden.has(id)),
      dx: 0,
      dy: 0,
      moved: false,
    };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveLayer = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / d.zoom;
    const dy = (e.clientY - d.startY) / d.zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    d.dx = Math.round(dx);
    d.dy = Math.round(dy);
    setNodes((nds) =>
      nds.map((n) => {
        const s = d.start.get(n.id);
        return s ? { ...n, position: { x: Math.round(s.x + dx), y: Math.round(s.y + dy) } } : n;
      }),
    );
  };
  const endLayerDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    const positions = new Map(nodesRef.current.map((n) => [n.id, n.position]));
    edit((_p, g) => {
      for (const id of d.start.keys()) {
        const n = movable(g, id);
        const pos = positions.get(id);
        if (n && pos) Object.assign(n, { x: pos.x, y: pos.y });
      }
      for (const id of d.hiddenMembers) {
        const n = movable(g, id);
        if (n) Object.assign(n, { x: n.x + d.dx, y: n.y + d.dy });
      }
    });
  };

  const frames = graph.layers.flatMap((l) => {
    if (folded.includes(l.id)) return [];
    // Members hidden in another folded group are drawn by that group's node, so the frame includes it.
    const members = nodes.filter(
      (n) => l.members.includes(n.id) || (n.type === "folded" && l.members.some((m) => hidden.get(m)?.id === n.data.layer.id)),
    );
    if (!members.length) return [];
    const x = Math.min(...members.map((n) => n.position.x));
    const y = Math.min(...members.map((n) => n.position.y));
    const r = Math.max(...members.map((n) => n.position.x + (n.measured?.width ?? NODE_WIDTH)));
    const b = Math.max(...members.map((n) => n.position.y + (n.measured?.height ?? 130)));
    return [{ layer: l, count: l.members.length, x: x - 22, y: y - 44, w: r - x + 44, h: b - y + 66 }];
  });

  return (
    <section
      ref={wrapper}
      tabIndex={-1}
      aria-label="Canvas workspace"
      data-panning={panning}
      className="relative h-full min-h-0 bg-canvas outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      data-testid="canvas"
    >
      <ReactFlow<CanvasNode, HarnessFlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onConnectStart={() => setPortNotice(null)}
        onConnectEnd={(e, state) => {
          if (!reconnecting.current) onConnectEnd(e, state);
        }}
        onReconnect={onReconnect}
        onReconnectStart={() => {
          reconnecting.current = true;
        }}
        onReconnectEnd={(e, _edge, _side, state) => {
          reconnecting.current = false;
          onConnectEnd(e, state, true);
        }}
        reconnectRadius={10}
        isValidConnection={isValidConnection}
        onPaneClick={() => {
          select(null);
          setPortNotice(null);
          wrapper.current?.focus({ preventScroll: true });
        }}
        onPaneMouseMove={(e) => {
          pointerOnCanvas.current = { x: e.clientX, y: e.clientY };
        }}
        onPaneMouseLeave={() => {
          pointerOnCanvas.current = null;
        }}
        onPaneContextMenu={(e) => {
          e.preventDefault();
          const anchor = { x: e.clientX, y: e.clientY };
          const p = rf.screenToFlowPosition(anchor);
          openQuickAdd({ kind: "canvas" }, anchor, { x: p.x, y: p.y });
        }}
        onEdgeDoubleClick={(e, edge) => {
          e.stopPropagation();
          select({ kind: edge.type === "relation" ? "relation" : "edge", id: edge.id });
          setUi({ rightOpen: true });
        }}
        onNodeMouseEnter={(_e, n) => setHovered(n.id)}
        onNodeMouseLeave={() => setHovered(null)}
        onMoveStart={() => setPortNotice(null)}
        onMoveEnd={(_e, v) => {
          const views = useEditor.getState().views;
          setUi({ views: { ...views, [activeId]: { ...views[activeId], x: v.x, y: v.y, zoom: v.zoom } } });
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(e) => {
          e.preventDefault();
          const type = e.dataTransfer.getData(DRAG_MIME) || e.dataTransfer.getData("text/plain");
          if (!isDroppable(type, graph, project.components)) return;
          const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          addItem(type, { x: p.x - 106, y: p.y - 25 });
        }}
        defaultViewport={DEFAULT_VIEW}
        minZoom={0.2}
        maxZoom={2.5}
        className={theme === "dark" ? "dark" : undefined}
        deleteKeyCode={null}
        nodesDraggable={!panning}
        nodesConnectable={!panning}
        noPanClassName={panning ? "canvas-pan-through" : "nopan"}
        panActivationKeyCode={null}
        selectionKeyCode={panning ? null : "Shift"}
        multiSelectionKeyCode={["Shift", "Meta", "Control"]}
        // Edges stay under nodes: lifted edges of a selected node would cover its neighbours and take their clicks.
        elevateEdgesOnSelect={false}
        zoomOnDoubleClick={false}
        onNodeContextMenu={(e, n) => {
          e.preventDefault();
          select({ kind: "node", id: n.id });
          setUi({ rightOpen: true });
        }}
        nodeDragThreshold={3}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          {frames.map((f) => (
            <div
              key={f.layer.id}
              className="layer-frame"
              data-selected={selection?.kind === "layer" && selection.id === f.layer.id}
              style={{ "--group-color": f.layer.color, left: f.x, top: f.y, width: f.w, height: f.h, zIndex: -1 } as React.CSSProperties}
            >
              {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer drag handle; the group dialog is the keyboard path. */}
              <div
                className="layer-title nodrag nopan flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold"
                data-testid={`layer-${f.layer.name}`}
                onPointerDown={(e) => startLayerDrag(f.layer.id, e)}
                onPointerMove={moveLayer}
                onPointerUp={endLayerDrag}
                onPointerCancel={endLayerDrag}
                onDoubleClick={() => setUi({ dialog: { name: "group", layerId: f.layer.id } })}
              >
                {f.layer.scope ? "Scope: " : ""}
                {f.layer.name} · {f.count}
              </div>
            </div>
          ))}
        </ViewportPortal>
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
        <MiniMap<CanvasNode>
          pannable
          zoomable
          nodeColor={(n) => {
            if (n.type === "folded") return n.data.layer.color;
            const type = n.type === "shared" ? n.data.type : n.data.node.type;
            return roleColor(roleOf(type));
          }}
          nodeStrokeWidth={0}
          style={{ width: 150, height: 100 }}
          className="!m-3 !mr-[calc(var(--inset-right)+12px)] transition-[margin] duration-200 ease-[var(--ease-enter)] max-[650px]:!hidden"
        />
        <ZoomControls />
      </ReactFlow>
      {portNotice?.graph === activeId && (
        <div
          role="status"
          className="pointer-events-none fixed z-30 w-[246px] rounded-lg border border-danger/45 bg-panel px-3 py-2 text-xs text-text shadow-panel"
          style={{ left: portNotice.x, top: portNotice.y }}
        >
          {portNotice.message}
        </div>
      )}
      {!graph.nodes.length && !graph.shared.length && (
        <div className="pointer-events-none absolute top-[48%] left-1/2 w-[90%] max-w-[320px] -translate-x-1/2 -translate-y-1/2 text-center leading-relaxed text-muted">
          <strong className="text-base text-text">Start with a building block</strong>
          <br />
          Choose Add block or press Tab on the canvas. Load a template if you want a starting point.
        </div>
      )}
    </section>
  );
}
