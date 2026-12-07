import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  getSmoothStepPath,
  useInternalNode,
  useViewportStore,
} from "@xyflow/react";
import { Plus } from "lucide-react";
import { openQuickAdd } from "@/store/actions";
import { useEditor } from "@/store/editor";
import type { HarnessFlowEdge, TypedEdgeData } from "./flow-model";

/** Below this zoom, labels of edges nobody is looking at are noise. */
const LABEL_ZOOM = 0.75;
const RADIUS = 10;

/** Label text; connections merged by folding show how many they stand for. */
const labelOf = (data: TypedEdgeData | undefined) => {
  const count = data?.count ?? 1;
  if (count > 1) return `${count} × ${data?.kind}`;
  return data?.label ?? "";
};

/** Labels show for the edges in focus, the selected edge, or everything once zoomed in. */
function useShowLabel(data: TypedEdgeData | undefined, selected: boolean | undefined) {
  const zoomedIn = useViewportStore((s) => s.transform[2] >= LABEL_ZOOM);
  if (selected || data?.emphasis === "active") return true;
  if (data?.emphasis === "dim") return false;
  return zoomedIn;
}

/** An orthogonal polyline with rounded corners. */
function roundedPath(points: { x: number; y: number }[], radius: number): string {
  let d = `M ${points[0]?.x} ${points[0]?.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, n] = [points[i - 1], points[i], points[i + 1]] as [(typeof points)[0], (typeof points)[0], (typeof points)[0]];
    const r = Math.min(radius, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(n.x - c.x, n.y - c.y) / 2);
    const a = { x: c.x - Math.sign(c.x - p.x) * r, y: c.y - Math.sign(c.y - p.y) * r };
    const b = { x: c.x + Math.sign(n.x - c.x) * r, y: c.y + Math.sign(n.y - c.y) * r };
    d += ` L ${a.x} ${a.y} Q ${c.x} ${c.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last?.x} ${last?.y}`;
}

/** A connection running backwards: out to the right, along its lane around the graph, in from the left. */
function lanePath(sx: number, sy: number, tx: number, ty: number, lane: number, radius: number): [string, number, number] {
  const out = 22;
  const points = [
    { x: sx, y: sy },
    { x: sx + out, y: sy },
    { x: sx + out, y: lane },
    { x: tx - out, y: lane },
    { x: tx - out, y: ty },
    { x: tx, y: ty },
  ];
  return [roundedPath(points, radius), (sx + tx) / 2, lane];
}

function EdgeLabel({ x, y, text }: { x: number; y: number; text: string }) {
  return (
    <EdgeLabelRenderer>
      <div className="edge-label nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
        {text}
      </div>
    </EdgeLabelRenderer>
  );
}

/** Typed port-to-port connection: orthogonal or curved, backward ones around the graph. */
export function TypedEdge(props: EdgeProps<HarnessFlowEdge>) {
  const shape = useEditor((s) => s.edgeShape);
  const data = props.data as TypedEdgeData | undefined;
  const showLabel = useShowLabel(data, props.selected);
  const [path, labelX, labelY] =
    data?.lane !== undefined
      ? lanePath(props.sourceX, props.sourceY, props.targetX, props.targetY, data.lane, shape === "curved" ? 24 : RADIUS)
      : shape === "curved"
        ? getBezierPath(props)
        : getSmoothStepPath({ ...props, borderRadius: RADIUS, offset: 20 });
  const label = labelOf(data);
  const merged = (data?.count ?? 1) > 1;
  const width = Number(props.style?.strokeWidth ?? 2);
  const style = {
    ...props.style,
    strokeWidth: merged ? Math.min(6, width + (data?.count ?? 1)) : width,
    opacity: data?.emphasis === "dim" ? 0.2 : 1,
  };
  return (
    <>
      <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={style} interactionWidth={16} />
      {label && showLabel && <EdgeLabel x={labelX} y={labelY - (props.selected ? 19 : data?.lane === undefined ? 8 : 0)} text={label} />}
      {props.selected && !merged && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="nodrag nopan pointer-events-auto absolute grid size-[22px] place-items-center rounded-full border border-accent bg-panel text-accent shadow-panel hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            aria-label="Insert block on connection"
            title="Insert block on connection"
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              openQuickAdd({ kind: "edge", id: props.id }, { x: r.right, y: r.top + r.height / 2 });
            }}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/** Semantic relation: floats between node centres, clipped to their boxes. */
export function RelationEdge(props: EdgeProps<HarnessFlowEdge>) {
  const a = useInternalNode(props.source);
  const b = useInternalNode(props.target);
  const data = props.data as TypedEdgeData | undefined;
  const showLabel = useShowLabel(data, props.selected);
  if (!a || !b) return null;
  const box = (n: NonNullable<typeof a>) => {
    const w = n.measured.width ?? 212;
    const h = n.measured.height ?? 140;
    return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, hw: w / 2, hh: h / 2 };
  };
  const ra = box(a);
  const rb = box(b);
  const dx = rb.x - ra.x;
  const dy = rb.y - ra.y;
  const scale = (r: typeof ra) => Math.min(0.46, 1 / Math.max(Math.abs(dx) / r.hw, Math.abs(dy) / r.hh, 0.001));
  const start = { x: ra.x + dx * scale(ra), y: ra.y + dy * scale(ra) };
  const end = { x: rb.x - dx * scale(rb), y: rb.y - dy * scale(rb) };
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const path = `M ${start.x} ${start.y} Q ${mid.x + 20} ${mid.y - 24} ${end.x} ${end.y}`;
  const style = { ...props.style, opacity: data?.emphasis === "dim" ? 0.15 : 1 };
  return (
    <>
      <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={style} interactionWidth={14} />
      {showLabel && (
        <EdgeLabel x={mid.x + 10} y={mid.y - 17} text={(data?.count ?? 1) > 1 ? `${data?.count} × ${data?.kind}` : (data?.label ?? "")} />
      )}
    </>
  );
}

export const edgeTypes = { typed: TypedEdge, relation: RelationEdge };
