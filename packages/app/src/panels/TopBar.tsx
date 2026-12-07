import { graphById, ROOT_ID, summarize } from "@harness/core";
import { ChevronRight, CornerLeftUp, Redo2, Undo2 } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { openFromFile, saveToFile } from "@/store/actions";
import { activeGraph, redo, undo, useEditor } from "@/store/editor";
import { useHistory, useIssues } from "@/store/hooks";

const pill = "pointer-events-auto flex items-center rounded-full border border-line bg-panel shadow-panel";

/** The current graph's name: text until clicked, then edited in place. */
function GraphName() {
  const graph = useEditor(activeGraph);
  const [editing, setEditing] = useState(false);
  const commit = (value: string) => {
    setEditing(false);
    const name = value.trim() || "Untitled harness";
    if (name !== graph.name)
      useEditor.getState().edit((_p, g) => {
        g.name = name;
      });
  };
  if (!editing)
    return (
      <button
        type="button"
        className="max-w-[280px] min-w-0 cursor-text truncate rounded-full border border-transparent px-2 py-1 font-display text-sm font-medium hover:border-line"
        title="Rename graph"
        onClick={() => setEditing(true)}
      >
        {graph.name}
      </button>
    );
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the field appears because the user clicked the name to edit it.
      autoFocus
      aria-label="Graph name"
      className="field-sizing-content max-w-[280px] min-w-16 rounded-full border border-accent bg-transparent px-2 py-1 font-display text-sm font-medium outline-none"
      defaultValue={graph.name}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setEditing(false);
      }}
    />
  );
}

/** Depth trail: earlier graphs are links back, the current graph's name is editable in place. */
function Breadcrumbs() {
  const project = useEditor((s) => s.project);
  const trail = useEditor((s) => s.trail);
  const activeId = useEditor((s) => s.activeId);
  const { back } = useEditor.getState();
  return (
    <div className={cn(pill, "min-w-0 gap-0.5 py-1 pr-1 pl-1")} data-testid="breadcrumbs">
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 rounded-full"
        disabled={activeId === ROOT_ID}
        onClick={() => back()}
        aria-label="Parent graph"
        title="Return to parent graph"
      >
        <CornerLeftUp size={15} strokeWidth={1.75} />
      </Button>
      {trail.map(({ graphId }, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the trail is a stack; repeated visits can have identical graph IDs.
        <Fragment key={`${graphId}:${i}`}>
          <button
            type="button"
            className="max-w-[160px] shrink cursor-pointer truncate rounded-full px-2 py-1 text-[13px] text-muted hover:bg-raised hover:text-text"
            onClick={() => back(i)}
          >
            {graphById(project, graphId)?.name ?? "…"}
          </button>
          <ChevronRight size={14} className="shrink-0 text-faint" />
        </Fragment>
      ))}
      <GraphName />
      <span className="mr-2 shrink-0 font-mono text-[11px] text-faint" title="Depth: how many subharnesses deep this graph is">
        {trail.length ? `depth ${trail.length}` : "root"}
      </span>
    </div>
  );
}

/** Floating top bar over the canvas: where you are on the left, what you can do on the right. */
export function TopBar() {
  const viewMode = useEditor((s) => s.viewMode);
  const setUi = useEditor((s) => s.setUi);
  const { canUndo, canRedo } = useHistory();
  const issues = useIssues();
  const { errors, warnings } = useMemo(() => summarize(issues), [issues]);
  return (
    <header className="pointer-events-none absolute top-3 right-3 left-[calc(var(--inset-left)+12px)] z-10 flex items-start justify-between gap-2 max-[650px]:flex-wrap">
      <Breadcrumbs />
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
        <div className={cn(pill, "gap-0.5 p-1")}>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 rounded-full px-2.5 text-[13px] tracking-normal"
            onClick={() => setUi({ dialog: { name: "validation" } })}
            title="Validate all graphs (including nested definitions)"
            data-testid="validate"
          >
            <i className={cn("size-2 rounded-full", errors ? "bg-danger" : warnings ? "bg-warning" : "bg-ok")} />
            {errors || warnings ? `Validate · ${errors}E / ${warnings}W` : "Validate · ✓"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 rounded-full px-2.5 text-[13px] tracking-normal"
            onClick={() => setUi({ dialog: { name: "design" } })}
            title="Views, filters and design tools (Ctrl/Cmd+K)"
          >
            {viewMode === "All" ? "Design ▾" : `${viewMode} ▾`}
          </Button>
        </div>
        <div className={cn(pill, "gap-0.5 p-1")}>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-full"
            title="Undo (Ctrl/Cmd+Z)"
            aria-label="Undo"
            disabled={!canUndo}
            onClick={undo}
          >
            <Undo2 size={15} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-full"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            aria-label="Redo"
            disabled={!canRedo}
            onClick={redo}
          >
            <Redo2 size={15} strokeWidth={1.75} />
          </Button>
        </div>
        <div className={cn(pill, "gap-1 p-1")}>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 rounded-full px-3 text-[13px] tracking-normal"
            onClick={openFromFile}
            title="Open a .harness.json file as a separate project"
          >
            Open
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 rounded-full px-3 text-[13px] tracking-normal"
            onClick={() => saveToFile()}
            title="Save to a .harness.json file (Ctrl/Cmd+S)"
          >
            Save file
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="h-7 rounded-full px-3.5 text-[13px] tracking-normal"
            onClick={() => setUi({ dialog: { name: "export" } })}
          >
            Export
          </Button>
        </div>
      </div>
    </header>
  );
}
