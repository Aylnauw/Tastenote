import { type CSSProperties, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Node, type NodeProps, useInternalNode, useReactFlow, useViewportStore } from "@xyflow/react";
import { bubbleFlips } from "../model/overlay";
import type { BoardNode, CommentData } from "../types";
import { clearFresh, editEnd, updateData, USER } from "../model/edit";
import { addReply, CLAUDE, unreadOf } from "../model/thread";
import { focusNode, nodeElement, onFrames } from "../dom";
import { EDIT_TEXT, OPEN_THREAD, useItemRequest } from "../events";
import { Icon } from "../icons";
import { isComposingKey } from "../uiState";
import { selectOnly } from "../model/selection";
import { focusSoon } from "../focusSoon";
import { ThreadCard } from "../ThreadCard";
import { DRAFTS, SeenContext } from "../useSeen";

const PIN = 28; // .comment .pin width
const GAP = 6; // .comment flex gap
const CARD_W = 296; // .thread width
/** Room the card keeps to the top bar, and to the toolbar with the message above it ("Claude added…"). */
const TOP = 12;
const BOTTOM = 128;

/** "3 replies", "1 reply from Claude"; who wrote it when nobody has answered. */
function metaOf(d: CommentData): string {
  const n = d.replies?.length ?? 0;
  if (n === 0) return d.author;
  return `${n === 1 ? "1 reply" : `${n} replies`}${d.replies!.every((r) => r.author === CLAUDE) ? " from Claude" : ""}`;
}

export function CommentNode({ id, data, selected }: NodeProps<Node<CommentData, "comment">>) {
  const { setNodes, deleteElements, getNode } = useReactFlow<BoardNode>();
  // Same editing flow as a memo: a fresh comment mounts in edit mode and is dropped if left blank.
  const [editing, setEditing] = useState(data.fresh === true);
  useItemRequest(EDIT_TEXT, id, useCallback(() => setEditing(true), []));
  // The thread opens on a click (a drag only moves the pin) or Enter, and closes once something else is selected.
  const [open, setOpen] = useState(false);
  const shown = open && !!selected && !editing;
  useEffect(() => { if (!selected) setOpen(false); }, [selected]);
  useItemRequest(OPEN_THREAD, id, useCallback(() => setOpen(true), []));
  const [draft, setDraftState] = useState(() => DRAFTS.get(id) ?? "");
  const setDraft = (text: string) => {
    setDraftState(text);
    if (text) DRAFTS.set(id, text);
    else DRAFTS.delete(id);
  };
  const read = useContext(SeenContext);
  const unread = read ? unreadOf(data, read.seen[id]) : null;
  useEffect(() => { if (shown && unread !== null) read?.mark(id, unread); }, [shown, unread, read, id]);
  const close = () => {
    setOpen(false);
    focusNode(id);
  };
  const reply = () => {
    const next = addReply(data, USER, draft).replies?.slice(-1)[0];
    if (!next || draft.trim() === "") return;
    setNodes((ns) => ns.map((n) => (n.id === id && n.type === "comment" ? { ...n, data: { ...n.data, replies: [...(n.data.replies ?? []), next] } } : n)));
    setDraft("");
  };
  const resolve = () => {
    setNodes((ns) => ns.map((n) => {
      if (n.id !== id || n.type !== "comment") return n;
      const { resolved, ...rest } = n.data;
      return { ...n, data: resolved ? rest : { ...rest, resolved: true as const } };
    }));
    if (!data.resolved) close();
  };

  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => (editing ? focusSoon(() => area.current) : undefined), [editing]);

  // Near the canvas right edge the bubble opens to the left of the pin, so typing stays visible.
  const bubble = useRef<HTMLDivElement>(null);
  const [bubbleSize, setBubbleSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const b = bubble.current;
    if (!b) return;
    const measure = () => setBubbleSize({ w: b.offsetWidth, h: b.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [editing, data.resolved, shown]);
  const pinX = useInternalNode(id)?.internals.positionAbsolute.x ?? 0;
  // The right panel floats over the canvas, so the room on the right ends at the panel, not the window.
  const panel = parseFloat(getComputedStyle(document.querySelector("main.canvas") ?? document.body).getPropertyValue("--pr")) || 0;
  const flip = useViewportStore(({ transform: [tx, , k], width }) =>
    bubbleSize.w > 0 && bubbleFlips(pinX * k + tx + PIN * k, bubbleSize.w * k, GAP * k, width - panel),
  );

  // The open thread keeps its size on screen at any zoom, opens left of the pin when the right has no
  // room, and slides up when the toolbar would cover its end.
  const pinY = useInternalNode(id)?.internals.positionAbsolute.y ?? 0;
  const zoom = useViewportStore(({ transform }) => transform[2]);
  const cardFlip = useViewportStore(({ transform: [tx, , k], width }) => bubbleFlips(pinX * k + tx + PIN * k, CARD_W, GAP, width - panel));
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(0);
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const measure = () => setCardH(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown]);
  const lift = useViewportStore(({ transform: [, ty, k], height }) => {
    const top = pinY * k + ty;
    return Math.round(Math.max(0, Math.min(top + cardH - (height - BOTTOM), top - TOP, cardH - PIN)));
  });

  // Esc on a comment that was never posted throws the draft away (clicking away still posts it, so nothing is lost by accident).
  const discard = useRef(false);
  // Esc on a posted comment puts back the text it had when editing began (user, 2026-12-11).
  const before = useRef<string | null>(null);
  useEffect(() => { before.current = editing ? data.text : null; }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const finish = () => {
    setEditing(false);
    const cancel = discard.current;
    const drop = cancel && data.fresh === true;
    discard.current = false;
    if (cancel && !drop && before.current !== null && before.current !== data.text) {
      const text = before.current;
      setNodes((ns) => updateData<CommentData>(ns, id, { text }));
      return;
    }
    if (drop || editEnd(data.fresh === true, data.text) === "remove") {
      // A cancelled comment hands selection and focus back to the card it was on, never to a neighbour.
      const host = getNode(id)?.parentId;
      void deleteElements({ nodes: [{ id }] }).then(() => {
        if (!host) return;
        setNodes((ns) => selectOnly(ns, host));
        onFrames(() => {
          focusNode(host);
          const el = nodeElement(host);
          return !!el && document.activeElement === el;
        }, 10);
      });
      return;
    }
    if (data.fresh) setNodes((ns) => updateData<CommentData>(clearFresh(ns, id), id, { at: new Date().toISOString() }));
  };

  // Claude's words are not the user's to rewrite.
  const edit = () => { if (data.author !== CLAUDE) setEditing(true); };
  const flipped = flip && !shown && !(data.resolved && !editing);
  return (
    <div
      className={["comment", selected && !shown && "is-selected", flipped && "is-flip"].filter(Boolean).join(" ")}
      style={flipped ? ({ "--bw": `${bubbleSize.w}px`, "--bh": `${bubbleSize.h}px` } as CSSProperties) : undefined}
      onClick={(e) => { if (!editing && !e.shiftKey && !e.metaKey && !e.ctrlKey) setOpen(true); }}
    >
      <span className="pin-box">
        <span className={["pin", data.resolved && !editing ? "is-done" : data.author === CLAUDE && "is-claude"].filter(Boolean).join(" ")}>
          {data.resolved && !editing ? <Icon name="check" /> : data.author === CLAUDE ? <Icon name="claude" /> : data.author.slice(0, 1)}
        </span>
        {unread !== null && !shown && <i className="unread" role="img" aria-label="New reply from Claude" />}
      </span>
      {shown ? (
        <div
          ref={card}
          className="thread-at"
          style={{ transform: `translateY(${-lift / zoom}px) scale(${1 / zoom})`, ...(cardFlip ? { right: PIN + GAP / zoom, transformOrigin: "100% 0" } : { left: PIN + GAP / zoom, transformOrigin: "0 0" }) }}
        >
          <ThreadCard data={data} draft={draft} onDraft={setDraft} onReply={reply} onResolve={resolve} onClose={close} onEdit={edit} />
        </div>
      ) : data.resolved && !editing ? null : (
      <div className={editing ? "bubble" : "bubble is-closed"} ref={bubble}>
        {editing && <b>{data.author}</b>}
        {editing ? (
          <textarea
            className="comment-edit nodrag nowheel"
            ref={area}
            rows={2}
            placeholder={data.fresh ? "Comment. Enter posts, Esc cancels" : "Comment. Enter saves, Esc cancels"}
            aria-label="Comment, Enter to post, Shift+Enter for a new line, Esc to cancel"
            value={data.text}
            onChange={(e) => {
              const text = e.target.value;
              setNodes((ns) => updateData<CommentData>(ns, id, { text }));
            }}
            onBlur={finish}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") { discard.current = true; e.currentTarget.blur(); }
              // Enter posts (FigJam); Shift+Enter is a new line. Not while a Korean syllable is still being composed.
              if (e.key === "Enter" && !e.shiftKey && !isComposingKey(e.nativeEvent)) {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <>
            <span>{data.text}</span>
            <em>{metaOf(data)}</em>
          </>
        )}
      </div>
      )}
    </div>
  );
}
