import { blockDef, isBlockType, SHARED_WIDTH } from "@harness/core";
import { Handle, type NodeProps, Position } from "@xyflow/react";
import { memo } from "react";
import { BlockGlyph } from "@/components/BlockGlyph";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editor";
import { RELATION_SOURCE, RELATION_TARGET, type SharedFlowNode } from "./flow-model";

/**
 * A shared component (one object, placed in many graphs) or a need of the current
 * subharness definition (filled per instance). No ports: only relations attach here.
 */
function SharedNodeView({ data, selected }: NodeProps<SharedFlowNode>) {
  const { placement, type, label, placedIn, dimmed } = data;
  const def = type && isBlockType(type) ? blockDef(type) : null;
  const setUi = useEditor((s) => s.setUi);
  const select = useEditor((s) => s.select);
  const need = placement.kind === "need";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-click is a shortcut; React Flow's node wrapper handles focus and keyboard selection.
    <div
      data-testid={`shared-${label}`}
      style={{ width: SHARED_WIDTH }}
      className={cn(
        "relative flex cursor-grab items-center gap-2 rounded-full bg-node py-1.5 pr-4 pl-1.5 transition-[border-color,box-shadow] duration-100 ease-out active:cursor-grabbing",
        need ? "border border-dashed" : "border-[3px] border-double",
        selected ? "border-accent shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_22%,transparent)]" : "border-line hover:border-outline",
        !def && "border-danger",
        dimmed && "opacity-20",
      )}
      onDoubleClick={() => {
        select({ kind: "node", id: placement.id });
        setUi({ rightOpen: true });
      }}
    >
      <BlockGlyph block={def} size={30} />
      <div className="min-w-0">
        <div className="truncate font-display text-[13px] font-medium leading-[18px]">{label}</div>
        <div className="truncate text-[10px] leading-4 tracking-[0.3px] text-muted uppercase">
          {need ? "Need" : "Shared"} · {def?.name ?? "missing"}
          {!need && placedIn > 1 ? ` · ${placedIn} graphs` : ""}
        </div>
      </div>
      <Handle type="source" id={RELATION_SOURCE} position={Position.Top} className="relation-anchor" isConnectable={false} />
      <Handle type="target" id={RELATION_TARGET} position={Position.Top} className="relation-anchor" isConnectable={false} />
    </div>
  );
}

export default memo(SharedNodeView);
