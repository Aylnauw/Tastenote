import { useCallback, useContext, useRef, useState } from "react";
import { type Node, NodeResizer, type NodeProps, useReactFlow } from "@xyflow/react";
import type { BoardNode, FrameData } from "../types";
import { MIN_SIZE, updateData } from "../model/edit";
import { onFrames } from "../dom";
import { askItem, RENAME_FRAME, useItemRequest } from "../events";
import { frameName } from "../layers";
import { isComposingKey } from "../uiState";
import { DropContext, Handles, useShowHandles } from "./Handles";
import { ClaudeBadge } from "../ClaudeMark";

/** A new frame opens its name field at once (a new FigJam section), so typing names it instead of switching tools. */
export function askFrameName(frameId: string) {
  onFrames(() => {
    askItem(RENAME_FRAME, frameId);
    return !!document.querySelector(".frame-label-edit");
  });
}

export function FrameNode({ id, data, selected, draggable }: NodeProps<Node<FrameData, "frame">>) {
  const dropId = useContext(DropContext);
  const showHandles = useShowHandles(selected);
  const { setNodes } = useReactFlow<BoardNode>();
  // Double-click the label to rename, as in Figma and FigJam. Enter or leaving keeps it, Esc puts the old name back.
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const titleRef = useRef(data.title);
  titleRef.current = data.title;
  useItemRequest(RENAME_FRAME, id, useCallback(() => {
    cancelled.current = false;
    setDraft(titleRef.current);
  }, []));
  const commit = () => {
    if (draft === null) return;
    if (cancelled.current) { cancelled.current = false; setDraft(null); return; }
    const title = draft.replace(/\s+/g, " ").trim();
    setDraft(null);
    if (title && title !== data.title) setNodes((ns) => updateData<FrameData>(ns, id, { title }));
  };
  return (
    <div className={["frame", selected ? "is-selected" : "", dropId === id ? "is-drop" : "", draft !== null ? "is-renaming" : ""].filter(Boolean).join(" ")}>
      {draft === null ? (
        <span className="frame-label" title="Double-click to rename" onDoubleClick={(e) => { e.stopPropagation(); cancelled.current = false; setDraft(data.title); }}>
          {frameName(data.title)}
        </span>
      ) : (
        <input
          className="frame-label frame-label-edit nodrag nopan"
          aria-label="Frame name"
          autoFocus
          value={draft}
          size={Math.max(8, draft.length + 1)}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (isComposingKey(e.nativeEvent)) return;
            if (e.key === "Enter") e.currentTarget.blur();
            // Esc cancels the rename and keeps the old name (user, 2026-12-11).
            if (e.key === "Escape") { cancelled.current = true; e.currentTarget.blur(); }
          }}
        />
      )}
      <NodeResizer isVisible={selected && draggable !== false} autoScale={false} minWidth={MIN_SIZE.frame} minHeight={MIN_SIZE.frame} handleClassName="h" lineClassName="sel-line" />
      <ClaudeBadge mark={data.claude} selected={selected} />
      <Handles show={showHandles} />
    </div>
  );
}
