import { isOpaqueBlock, NODE_ROLES, NODE_WIDTH } from "@harness/core";
import { Handle, type NodeProps, Position } from "@xyflow/react";
import { memo } from "react";
import { GroupGlyph } from "@/components/BlockGlyph";
import { Button } from "@/components/ui/button";
import { ROLE_LABEL, roleColor, roleOf } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { setFolded, useEditor } from "@/store/editor";
import { FOLD_IN, FOLD_OUT, type FoldedFlowNode, RELATION_SOURCE, RELATION_TARGET } from "./flow-model";

/**
 * A group folded into one node. Only the view changes: members, connections and the spec
 * stay as they are. Connections to members attach here and are merged per direction and kind.
 */
function FoldedNodeView({ data, selected }: NodeProps<FoldedFlowNode>) {
  const { layer, types, dimmed } = data;
  const setUi = useEditor((s) => s.setUi);
  const roles = NODE_ROLES.map((r) => [r, types.filter((t) => roleOf(t) === r).length] as const).filter(([, n]) => n > 0);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-click is a shortcut; the Unfold button is the accessible path.
    <div
      data-testid={`folded-${layer.name}`}
      style={{ width: NODE_WIDTH, "--group-color": layer.color } as React.CSSProperties}
      className={cn(
        "relative cursor-grab rounded-lg border bg-node shadow-[4px_4px_0_-1px_var(--sunken),4px_4px_0_0_var(--line)] transition-[border-color,box-shadow] duration-100 ease-out active:cursor-grabbing",
        selected ? "border-accent" : "border-line hover:border-outline",
        dimmed && "opacity-20",
      )}
      onDoubleClick={() => setFolded(layer.id, false)}
    >
      <div className="px-3 pt-2.5 pb-2">
        <div className="flex items-center gap-2">
          <GroupGlyph size={34} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase leading-4 tracking-[0.3px] text-muted">
              <i className="size-2 shrink-0 rounded-[3px]" style={{ background: layer.color }} />
              {layer.scope ? "Scope" : "Group"} · folded
            </div>
            <div className="truncate font-display text-sm font-medium leading-5" title={layer.name}>
              {layer.name}
            </div>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-faint">
          <span>
            {types.length} {types.length === 1 ? "node" : "nodes"}
          </span>
          {roles.map(([r, n]) => (
            <span key={r} className="flex items-center gap-1" title={ROLE_LABEL[r]}>
              <i className="size-1.5 rounded-full" style={{ background: roleColor(r) }} />
              {n}
            </span>
          ))}
        </div>
      </div>
      <div className="flex gap-1.5 px-2 pb-2">
        <Button size="sm" className="nodrag flex-1" onClick={() => setFolded(layer.id, false)}>
          Unfold
        </Button>
        {!types.some(isOpaqueBlock) && (
          <Button
            size="sm"
            className="nodrag flex-1"
            onClick={() => setUi({ dialog: { name: "extract", ids: layer.members, key: layer.name } })}
            title="Turn this group into a real subharness node with a derived interface"
          >
            Subharness…
          </Button>
        )}
      </div>
      <Handle type="target" id={FOLD_IN} position={Position.Left} className="fold-anchor" isConnectable={false} />
      <Handle type="source" id={FOLD_OUT} position={Position.Right} className="fold-anchor" isConnectable={false} />
      <Handle type="source" id={RELATION_SOURCE} position={Position.Top} className="relation-anchor" isConnectable={false} />
      <Handle type="target" id={RELATION_TARGET} position={Position.Top} className="relation-anchor" isConnectable={false} />
    </div>
  );
}

export default memo(FoldedNodeView);
