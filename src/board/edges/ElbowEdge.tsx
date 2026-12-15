import { BaseEdge, getBezierPath, getSmoothStepPath, getStraightPath, type ConnectionLineComponentProps, type EdgeProps } from "@xyflow/react";
import { arrowLook } from "../model/arrowStyle";
import { INK_COLORS, STROKE_WIDTHS, type ArrowPath, type InkColor, type StrokeWidth } from "../types";

const arrowId = (color: InkColor, weight: StrokeWidth) => `tn-arrow-${color}-${weight}`;
const HEAD_PX = { thin: 10, medium: 14, thick: 21 } as const;

// Open arrowheads, same geometry as design/surface.html edgeDefs: one per color and weight. Defined once on the canvas.
export function EdgeDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        {INK_COLORS.flatMap((color) => STROKE_WIDTHS.map((weight) => (
          <marker key={arrowId(color, weight)} id={arrowId(color, weight)} className={`ink-${color}`} viewBox="0 0 14 14" refX="11" refY="7" markerWidth={HEAD_PX[weight]} markerHeight={HEAD_PX[weight]} markerUnits="userSpaceOnUse" orient="auto">
            <path className="arrow-head" d="M4 2.5L11 7L4 11.5" />
          </marker>
        )))}
      </defs>
    </svg>
  );
}

const HANDLE = 9;

type Ends = Pick<EdgeProps, "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition" | "targetPosition">;

function pathOf(kind: ArrowPath, ends: Ends): string {
  if (kind === "straight") return getStraightPath(ends)[0];
  if (kind === "curved") return getBezierPath(ends)[0];
  return getSmoothStepPath({ ...ends, borderRadius: 12 })[0];
}

/** An arrow between two cards. Its stored type is still "elbow"; `data` says how it looks. */
export function ElbowEdge({ id, selected, data, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }: EdgeProps) {
  const look = arrowLook({ data });
  const path = pathOf(look.path, { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const line = `w-${look.weight}`;
  return (
    <>
      {/* Under the line, so a selected arrow still shows the color being picked for it. */}
      {selected && <path className={`edge-halo ${line}`} d={path} />}
      <BaseEdge id={id} path={path} interactionWidth={28} className={`edge ink-${look.color} ${line} d-${look.dash}${selected ? " is-selected" : ""}`} markerEnd={`url(#${arrowId(look.color, look.weight)})`} />
      {selected &&
        [[sourceX, sourceY], [targetX, targetY]].map(([x, y], i) => (
          <rect key={i} className="edge-handle" x={x - HANDLE / 2} y={y - HANDLE / 2} width={HANDLE} height={HANDLE} rx={2} />
        ))}
    </>
  );
}

/** Live line while dragging a new connector: the default arrow. */
export function ConnectionLine({ fromX, fromY, toX, toY, fromPosition, toPosition }: ConnectionLineComponentProps) {
  const look = arrowLook({});
  const path = pathOf(look.path, { sourceX: fromX, sourceY: fromY, targetX: toX, targetY: toY, sourcePosition: fromPosition, targetPosition: toPosition });
  return <path className={`edge w-${look.weight}`} d={path} markerEnd={`url(#${arrowId(look.color, look.weight)})`} />;
}
