import {
  blockDef,
  isBoundary,
  isOpaqueBlock,
  type NodeRole,
  nodeById,
  type Port,
  portsCompatible,
  type Stance,
  stanceOf,
} from "@harness/core";
import { Handle, type NodeProps, Position, useConnection, useConnectionStore, useViewportStore } from "@xyflow/react";
import { Construction, Gauge, Lock, type LucideIcon, Package, Pencil, Plus, ShieldCheck } from "lucide-react";
import { type CSSProperties, memo, type ReactNode } from "react";
import { BlockGlyph } from "@/components/BlockGlyph";
import { Button } from "@/components/ui/button";
import { ROLE_HINT, ROLE_LABEL, roleColor } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { duplicateSelection, openQuickAdd, removeSelection } from "@/store/actions";
import { activeGraph, useEditor } from "@/store/editor";
import { type HarnessFlowNode, RELATION_SOURCE, RELATION_TARGET } from "./flow-model";

const ORIGIN_TONE: Record<string, string> = {
  custom: "text-ok border-ok/40",
  modified: "text-warning border-warning/40",
  upstream: "text-faint border-line",
  untracked: "text-faint border-line",
};

const STANCE_MARK: Record<Stance, { icon: LucideIcon; tone: string; hint: string }> = {
  guard: { icon: ShieldCheck, tone: "text-ok border-ok/40", hint: "Guard: stays for any model" },
  crutch: { icon: Construction, tone: "text-warning border-warning/40", hint: "Crutch: decides for the model; may go for stronger models" },
  meter: { icon: Gauge, tone: "text-muted border-line", hint: "Meter: shows the model its own state" },
};

/** Guard, crutch or meter at a glance; a crutch also shows the model tier it was built for. */
function StanceBadge({ stance, builtFor }: { stance: Stance; builtFor?: string | undefined }) {
  const { icon: Icon, tone, hint } = STANCE_MARK[stance];
  return (
    <span
      data-testid="stance-badge"
      title={builtFor ? `${hint}. Built for ${builtFor} models` : hint}
      className={cn("flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 font-mono text-[10px] leading-4", tone)}
    >
      <Icon size={10} aria-hidden="true" />
      {stance}
      {builtFor ? ` ≤${builtFor}` : ""}
    </span>
  );
}

/** Explicit role label: the coloured icon is a cue, not the only way to read the role. */
const RoleEyebrow = ({ role, children }: { role: NodeRole; children: ReactNode }) => (
  <div
    className="min-w-0 truncate text-[11px] font-medium uppercase leading-4 tracking-[0.3px] text-muted"
    title={`${ROLE_LABEL[role]}: ${ROLE_HINT[role]}`}
  >
    {children}
  </div>
);

/** The output port a connection is being dragged from, if any — used to grey out incompatible inputs. */
function useDraggedFromPort(): Port | null {
  const from = useConnection((c) => (c.inProgress && c.fromHandle.type === "source" ? `${c.fromHandle.nodeId}|${c.fromHandle.id}` : null));
  return useEditor((s) => {
    if (!from) return null;
    const [nodeId, portId] = from.split("|");
    return nodeById(activeGraph(s), nodeId ?? "")?.outputs.find((p) => p.id === portId) ?? null;
  });
}

function PortRow({
  port,
  side,
  incompatible,
  slot,
  addFrom,
}: {
  port: Port;
  side: "in" | "out";
  incompatible: boolean;
  slot: number;
  addFrom?: string;
}) {
  const title = `${port.name} : ${port.type}${port.schema ? ` / ${port.schema}` : ""}`;
  return (
    <div
      title={title}
      style={{ "--slot": slot } as CSSProperties}
      className={cn(
        "port-row relative flex h-6 min-w-0 items-center gap-1 font-mono text-[11px] text-muted",
        side === "in" ? "pl-3" : "justify-end pr-3",
      )}
    >
      <span className="min-w-0 truncate">{port.name}</span>
      {side === "in" && port.required && <span className="shrink-0 text-faint">*</span>}
      {addFrom && (
        <button
          type="button"
          className="nodrag nopan size-[18px] shrink-0 rounded border border-line bg-panel text-muted hover:border-accent hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          title={`Add a block after ${port.name}`}
          aria-label={`Add after ${port.name}`}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            openQuickAdd({ kind: "output", from: { node: addFrom, port: port.id } }, { x: r.right, y: r.top + r.height / 2 });
          }}
        >
          <Plus size={12} className="m-auto" aria-hidden="true" />
        </button>
      )}
      <Handle
        type={side === "in" ? "target" : "source"}
        position={side === "in" ? Position.Left : Position.Right}
        id={port.id}
        className={cn("port", incompatible && "incompatible")}
        title={title}
      />
    </div>
  );
}

/** Ports stay open while a connection is drawn, by drag or click-to-connect. */
const useConnecting = () => {
  const dragging = useConnection((c) => c.inProgress);
  const clicking = useConnectionStore((s) => !!s.connectionClickStartHandle);
  return dragging || clicking;
};

function HarnessNodeView({ id, data, selected }: NodeProps<HarnessFlowNode>) {
  const { node, origin, dimmed, subName, needs, instances, inner } = data;
  const def = blockDef(node.type);
  const dragged = useDraggedFromPort();
  const connecting = useConnecting();
  const compact = useViewportStore((s) => s.transform[2] < 0.62);
  const activate = useEditor((s) => s.activate);
  const setUi = useEditor((s) => s.setUi);
  const select = useEditor((s) => s.select);
  // A closed-source block never has a definition to open, whatever the data says.
  const sub = node.type === "subharness" && node.subgraphId && !isOpaqueBlock(node.type) ? node.subgraphId : null;
  const stance = stanceOf(node);
  const sealed = isOpaqueBlock(node.type);
  const packageName = useEditor((s) => (node.packageId ? s.project.packages?.find((x) => x.id === node.packageId)?.name : undefined));
  const editNode = () => {
    select({ kind: "node", id });
    setUi({ rightOpen: true });
  };
  const summary =
    node.notes ||
    subName ||
    Object.values(node.config).find((v): v is string => typeof v === "string" && !!v.trim() && !/^\d+$/.test(v.trim())) ||
    def.description;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-click is a shortcut; React Flow's node wrapper handles focus and keyboard selection.
    <div
      data-testid={`node-${node.label}`}
      data-opaque={sealed || undefined}
      data-open={selected || connecting}
      data-compact={compact && !selected && !connecting}
      data-role={def.role}
      className={cn(
        "hnode relative w-[212px] cursor-grab rounded-lg border bg-node transition-[border-color,box-shadow] duration-100 ease-out active:cursor-grabbing",
        selected ? "border-[var(--c)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--c)_22%,transparent)]" : "border-line hover:border-outline",
        sealed && !selected && "shadow-[inset_0_0_0_3px_var(--sunken)]",
        dimmed && "opacity-20",
      )}
      style={{ "--c": roleColor(def.role) } as CSSProperties}
      onDoubleClick={editNode}
    >
      {selected && (
        <div className="nodrag nopan absolute -top-8 right-0 flex gap-1">
          <Button
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              editNode();
            }}
          >
            <Pencil size={12} aria-hidden="true" /> Edit
          </Button>
          {!isBoundary(node) && (
            <>
              <Button
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  select({ kind: "node", id });
                  duplicateSelection();
                }}
              >
                Copy
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={(e) => {
                  e.stopPropagation();
                  select({ kind: "node", id });
                  removeSelection();
                }}
              >
                Delete
              </Button>
            </>
          )}
        </div>
      )}
      <div className="px-3 pt-2.5 pb-3">
        <div className="flex items-center gap-2">
          <BlockGlyph block={def} size={34} />
          <div className="min-w-0 flex-1">
            <div className="node-eyebrow flex items-center justify-between gap-1.5">
              <RoleEyebrow role={def.role}>
                {ROLE_LABEL[def.role]}
                {def.name !== node.label && ` · ${def.name}`}
              </RoleEyebrow>
              <span className="flex shrink-0 items-center gap-1">
                {stance && <StanceBadge stance={stance} builtFor={stance === "crutch" ? node.builtFor : undefined} />}
                {origin && (
                  <span
                    className={cn("shrink-0 rounded-full border px-1.5 font-mono text-[10px] leading-4 lowercase", ORIGIN_TONE[origin])}
                  >
                    {origin}
                  </span>
                )}
              </span>
            </div>
            <div className="truncate font-display text-sm font-medium leading-5" title={node.label}>
              {node.label}
            </div>
          </div>
        </div>
        <div className="node-summary mt-1.5 truncate text-xs leading-[18px] text-muted" title={summary}>
          {summary}
        </div>
        {packageName && (
          <div
            className="node-details mt-1.5 flex min-w-0 items-center gap-1 font-mono text-[11px] leading-4 text-faint"
            data-testid="package-badge"
            title={`Package: ${packageName}`}
          >
            <Package size={11} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{packageName}</span>
          </div>
        )}
        {sub && (
          <div className="node-details mt-2.5 flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[11px] text-faint">
              {inner} {inner === 1 ? "node" : "nodes"}
              {instances > 1 ? ` · ${instances} instances` : ""}
            </span>
            <Button
              size="sm"
              className="nodrag shrink-0 rounded-full"
              onClick={(e) => {
                e.stopPropagation();
                select({ kind: "node", id });
                activate(sub);
              }}
              title="Open the subharness definition"
            >
              Drill in →
            </Button>
          </div>
        )}
        {sealed && (
          <div
            className="node-details mt-2.5 flex items-center gap-1.5 font-mono text-[11px] text-faint"
            data-testid="sealed-note"
            title="Closed source: it has no inside to open. Build around it with its documented extension points."
          >
            <Lock size={11} aria-hidden="true" className="shrink-0" />
            <span className="truncate">closed source</span>
          </div>
        )}
        {needs && (
          <div
            className={cn(
              "node-details mt-2 rounded-md px-2 py-0.5 text-[11px]",
              needs.unbound ? "bg-danger/15 text-danger" : "bg-sunken text-muted",
            )}
            data-testid="needs-badge"
          >
            {needs.unbound
              ? `${needs.unbound} of ${needs.total} needs unbound`
              : `${needs.total} ${needs.total === 1 ? "need" : "needs"} bound`}
          </div>
        )}
      </div>
      {(node.inputs.length > 0 || node.outputs.length > 0) && (
        <div className="ports grid grid-cols-2 gap-2 border-t border-line py-1.5">
          <div className="min-w-0">
            {node.inputs.map((p, i) => (
              <PortRow
                key={p.id}
                port={p}
                side="in"
                slot={(i + 0.5) / node.inputs.length}
                incompatible={!!dragged && !portsCompatible(dragged, p)}
              />
            ))}
          </div>
          <div className="min-w-0">
            {node.outputs.map((p, i) => (
              <PortRow
                key={p.id}
                port={p}
                side="out"
                slot={(i + 0.5) / node.outputs.length}
                incompatible={false}
                addFrom={selected && !connecting ? id : undefined}
              />
            ))}
          </div>
        </div>
      )}
      <Handle type="source" id={RELATION_SOURCE} position={Position.Top} className="relation-anchor" isConnectable={false} />
      <Handle type="target" id={RELATION_TARGET} position={Position.Top} className="relation-anchor" isConnectable={false} />
    </div>
  );
}

export default memo(HarnessNodeView);
