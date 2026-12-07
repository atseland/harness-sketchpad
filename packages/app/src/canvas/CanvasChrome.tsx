import { Panel, useReactFlow, useViewport } from "@xyflow/react";
import { Maximize, Minus, Pencil, Plus, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { openQuickAdd, tidySelection } from "@/store/actions";
import { activeGraph, useEditor } from "@/store/editor";
import { fitPadding } from "./flow-model";

const pill = "flex items-center rounded-full border border-line bg-panel shadow-panel";

/** Save state and what the current graph holds. */
function StatusPill() {
  const g = useEditor(activeGraph);
  const status = useEditor((s) => s.saveStatus);
  const ok = status.startsWith("Saved");
  return (
    <div className={cn(pill, "min-w-0 gap-3 px-3 py-1.5 font-mono text-[11px] text-muted")}>
      <span className="flex shrink-0 items-center gap-1.5" data-testid="save-status">
        <i className={cn("size-1.5 rounded-full", ok ? "bg-ok" : "bg-warning")} />
        {status}
      </span>
      <span className="truncate text-faint max-[960px]:hidden" data-testid="stats">
        {g.nodes.length} nodes · {g.edges.length} connections · {g.relations.length} relations · {g.layers.length} groups
        {g.shared.length ? ` · ${g.shared.length} shared` : ""}
      </span>
    </div>
  );
}

export function ZoomControls() {
  const rf = useReactFlow();
  const { zoom } = useViewport();
  const inspectorOpen = useEditor((s) => s.rightOpen);
  const selection = useEditor((s) => s.selection);
  const multiple = useEditor((s) => s.selectedNodes.length > 1);
  return (
    <Panel
      position="bottom-left"
      className="!m-3 !ml-[calc(var(--inset-left)+12px)] flex max-w-[calc(100%-var(--inset-left)-var(--inset-right)-24px)] items-center gap-1.5"
    >
      <div className={cn(pill, "shrink-0 p-1")}>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 rounded-full"
          onClick={() => rf.zoomOut()}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <Minus size={14} />
        </Button>
        <span className="min-w-[46px] text-center font-mono text-[11px] text-muted" data-testid="zoom">
          {Math.round(zoom * 100)}%
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 rounded-full"
          onClick={() => rf.zoomIn()}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <Plus size={14} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 rounded-full"
          onClick={() => rf.fitView({ padding: fitPadding(inspectorOpen), maxZoom: 1.2 })}
          title="Fit to view"
          aria-label="Fit to view"
        >
          <Maximize size={14} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 rounded-full px-2 font-mono text-[11px]"
          onClick={() => rf.setViewport({ x: 90, y: 90, zoom: 1 })}
          title="Reset camera"
        >
          1:1
        </Button>
      </div>
      <div className={cn(pill, "shrink-0 gap-1 p-1")}>
        <Button size="sm" className="rounded-full" onClick={() => openQuickAdd()} title="Add a block (Tab on the canvas)">
          <Plus size={14} aria-hidden="true" /> <span className="max-[700px]:sr-only">Add block</span>
        </Button>
        {selection && !inspectorOpen && (
          <Button
            size="sm"
            variant="ghost"
            className="rounded-full"
            onClick={() => useEditor.getState().setUi({ rightOpen: true })}
            title="Edit selection (Enter)"
          >
            <Pencil size={13} aria-hidden="true" /> <span className="max-[700px]:sr-only">Edit selection</span>
          </Button>
        )}
        {multiple && (
          <Button size="sm" variant="ghost" className="rounded-full" onClick={() => void tidySelection()}>
            <WandSparkles size={14} aria-hidden="true" /> <span className="max-[700px]:sr-only">Tidy selection</span>
          </Button>
        )}
      </div>
      <StatusPill />
    </Panel>
  );
}
