import { BaseEdge, getBezierPath, getSmoothStepPath, getStraightPath, type ConnectionLineComponentProps, type EdgeProps } from "@xyflow/react";
import { arrowLook } from "../model/arrowStyle";
import { type Hex, inkLook, isHex } from "../model/color";
import { INK_COLORS, STROKE_WIDTHS, type ArrowPath, type InkColor, type StrokeWidth } from "../types";

const arrowId = (color: InkColor | Hex, weight: StrokeWidth) => `tn-arrow-${isHex(color) ? `x${color.slice(1)}` : color}-${weight}`;
const HEAD_PX = { thin: 10, medium: 14, thick: 21 } as const;

// Open arrowheads, same geometry as design/surface.html edgeDefs: one per color and weight. Defined once on the canvas.
export function EdgeDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        {INK_COLORS.flatMap((color) => STROKE_WIDTHS.map((weight) => <Head key={arrowId(color, weight)} color={color} weight={weight} />))}
      </defs>
    </svg>
  );
}

/** One arrowhead marker; a custom color's is drawn beside its arrow, the named ones once on the canvas. */
function Head({ color, weight }: { color: InkColor | Hex; weight: StrokeWidth }) {
  const ink = inkLook(color);
  return (
    <marker id={arrowId(color, weight)} className={ink.className} style={ink.style} viewBox="0 0 14 14" refX="11" refY="7" markerWidth={HEAD_PX[weight]} markerHeight={HEAD_PX[weight]} markerUnits="userSpaceOnUse" orient="auto">
      <path className="arrow-head" d="M4 2.5L11 7L4 11.5" />
    </marker>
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
  const ink = inkLook(look.color);
  return (
    <>
      {isHex(look.color) && <defs><Head color={look.color} weight={look.weight} /></defs>}
      {/* Under the line, so a selected arrow still shows the color being picked for it. */}
      {selected && <path className={`edge-halo ${line}`} d={path} />}
      <BaseEdge id={id} path={path} interactionWidth={28} className={`edge ${ink.className} ${line} d-${look.dash}${selected ? " is-selected" : ""}`} style={ink.style} markerEnd={`url(#${arrowId(look.color, look.weight)})`} />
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
