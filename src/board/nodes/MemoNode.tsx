import { useCallback, useState } from "react";
import { type Node, NodeResizer, type NodeProps, useReactFlow } from "@xyflow/react";
import type { BoardNode, MemoData } from "../types";
import { MIN_SIZE, editEnd, updateData, clearFresh } from "../model/edit";
import { EDIT_TEXT, useItemRequest } from "../events";
import { Handles, useShowHandles } from "./Handles";
import { ClaudeBadge } from "../ClaudeMark";
import { type Hex, inkLook, isHex, textOn } from "../model/color";
import { FORM_INSET, ShapeOutline } from "./shapeForms";
import type { CSSProperties } from "react";

/** Words on a dark custom note. */
const LIGHT_WORDS = { color: "var(--fg)", "--paper-ink-2": "var(--fg-2)" } as CSSProperties;

export function MemoNode({ id, data, selected, draggable }: NodeProps<Node<MemoData, "memo">>) {
  const showHandles = useShowHandles(selected);
  const { setNodes, deleteElements } = useReactFlow<BoardNode>();
  // A memo created this session mounts in edit mode; it is dropped if left blank.
  const [editing, setEditing] = useState(data.fresh === true);
  useItemRequest(EDIT_TEXT, id, useCallback(() => setEditing(true), []));

  const finish = () => {
    setEditing(false);
    if (editEnd(data.fresh === true, data.text, data.look) === "remove") {
      void deleteElements({ nodes: [{ id }] });
      return;
    }
    if (data.fresh) setNodes((ns) => clearFresh(ns, id));
  };

  const ink = data.look ? inkLook(data.ink) : {};
  // A custom note color is its own background; its words go dark or light by it.
  const paper = !data.look && isHex(data.color) ? { background: data.color } : null;
  const shape = data.look === "shape";
  const form = shape ? (data.form ?? "rect") : null;
  const inset = form && form !== "rect" ? FORM_INSET[form] : null;
  // A shape filled in full with a light color (every named ink is light) takes dark words.
  const darkOnFill = shape && data.fill === "solid" && (!isHex(data.ink) || textOn(data.ink) === "dark");
  const style: CSSProperties | undefined = paper
    ? { ...paper, ...(textOn(data.color as Hex) === "light" ? LIGHT_WORDS : null) }
    : inset
      ? { ...ink.style, "--in-x": `${inset.x * 100}%`, "--in-t": `${inset.top * 100}%`, "--in-b": `${inset.bottom * 100}%` } as CSSProperties
      : ink.style;
  return (
    <>
      <div
        style={style}
        className={[
          "memo",
          data.look && `look-${data.look}`,
          !data.look && data.color && !isHex(data.color) && `c-${data.color}`,
          ink.className,
          data.look && data.width && `w-${data.width}`,
          data.size && `sz-${data.size}`,
          form && form !== "rect" && `form-${form}`,
          shape && data.fill && `fill-${data.fill}`,
          darkOnFill && "on-fill",
          data.bold && "t-bold",
          data.italic && "t-italic",
          data.under && "t-under",
          data.align && `al-${data.align}`,
          data.font && `f-${data.font}`,
          selected && "is-selected",
        ].filter(Boolean).join(" ")}
        onDoubleClick={() => setEditing(true)}
      >
        {form && form !== "rect" && <ShapeOutline form={form} />}
        {editing ? (
          <textarea
            className="memo-edit nodrag nowheel"
            autoFocus
            // Editing again continues the text: the caret goes to the end (FigJam), not before the first letter.
            onFocus={(e) => { const n = e.currentTarget.value.length; e.currentTarget.setSelectionRange(n, n); }}
            value={data.text}
            onChange={(e) => {
              const text = e.target.value;
              setNodes((ns) => updateData<MemoData>(ns, id, { text }));
            }}
            onBlur={finish}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") e.currentTarget.blur();
            }}
          />
        ) : (
          <p>{data.text}</p>
        )}
        {!data.look && <span className="memo-author">{data.author}</span>}
      </div>
      <NodeResizer isVisible={selected && draggable !== false} autoScale={false} minWidth={data.look === "emoji" ? 32 : data.look ? 48 : MIN_SIZE.memo} minHeight={data.look ? 32 : MIN_SIZE.memo} handleClassName="h" lineClassName="sel-line" />
      <ClaudeBadge mark={data.claude} selected={selected} />
      <Handles show={showHandles} />
    </>
  );
}
