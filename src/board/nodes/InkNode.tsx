import type { Node, NodeProps } from "@xyflow/react";
import type { InkData } from "../types";
import { ClaudeBadge } from "../ClaudeMark";
import { inkLook } from "../model/color";

/** SVG path through the stroke's points, smoothed with midpoints. */
export function inkPath(points: number[]): string {
  if (points.length < 4) return "";
  let d = `M${points[0]} ${points[1]}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const mx = (points[i] + points[i + 2]) / 2;
    const my = (points[i + 1] + points[i + 3]) / 2;
    d += ` Q${points[i]} ${points[i + 1]} ${mx} ${my}`;
  }
  d += ` L${points[points.length - 2]} ${points[points.length - 1]}`;
  return d;
}

export function InkNode({ data, selected }: NodeProps<Node<InkData, "ink">>) {
  const ink = inkLook(data.ink);
  return (
    <div style={ink.style} className={["ink", ink.className, data.width && `w-${data.width}`, selected && "is-selected"].filter(Boolean).join(" ")}>
      <svg aria-hidden="true" viewBox={`0 0 ${data.vw} ${data.vh}`} preserveAspectRatio="none" width="100%" height="100%" overflow="visible">
        <path d={inkPath(data.points)} vectorEffect="non-scaling-stroke" />
      </svg>
      <ClaudeBadge mark={data.claude} selected={selected} />
    </div>
  );
}
