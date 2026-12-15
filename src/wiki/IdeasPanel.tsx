import { useEffect, useRef, useState } from "react";
import { Icon } from "../board/icons";
import { type MenuItem, PopMenu } from "../board/PopMenu";
import { isComposingKey } from "../board/uiState";
import { type End, plain, splitIdea, type Thing } from "../store/connect";
import type { Idea } from "../store/ideas";
import { THING_ICON } from "./Connections";
import type { Connect } from "./useConnect";
import type { Ideas } from "./useIdeas";

type Props = {
  /** Null while no wiki is open. */
  ideas: Ideas | null;
  /** Goes up by one each time the field is asked for (⇧⌘I). */
  asked: number;
  onPlace: ((text: string) => void) | null;
  onMakePage: (idea: Idea) => void;
  onOpenPage: (path: string) => void;
  connect: Connect | null;
  /** Leads to what an idea is about. */
  onGo: (to: Thing) => void;
  onConnect: (from: Thing) => void;
  /** What a link leads to; null when there is no such page. */
  thingOf: (end: End) => Thing | null;
  /** The idea asked for from elsewhere, and how often: it comes into view and lights up. */
  shown: { idea: Pick<Idea, "line" | "nth">; n: number } | null;
};

const keyOf = (i: Pick<Idea, "line" | "nth">) => `${i.line}\n${i.nth}`;

// Words not added yet outlive the panel: it is gone while another list, page or board is opened.
let lastShown: unknown = null;
let draft = "";

/** The left panel's third list: a field to put an idea down, the open ones, and the done ones folded away. */
export function IdeasPanel({ ideas, asked, onPlace, onMakePage, onOpenPage, connect, onGo, onConnect, thingOf, shown }: Props) {
  const [text, show] = useState(draft);
  const setText = (to: string) => {
    draft = to;
    show(to);
  };
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ idea: Idea; anchor: DOMRect } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (asked > 0) field.current?.focus();
  }, [asked]);
  const list = useRef<HTMLDivElement>(null);
  const light = shown ? keyOf(shown.idea) : null;
  const doneToo = !!light && !!ideas?.list.some((i) => i.done && keyOf(i) === light);
  useEffect(() => {
    if (doneToo && shown !== lastShown) setShowDone(true);
  }, [doneToo, shown]);
  useEffect(() => {
    const row = light ? [...(list.current?.querySelectorAll<HTMLElement>(".idea") ?? [])].find((e) => e.dataset.idea === light) : null;
    // Once for each time it is asked for, not again when the list comes back.
    if (!row || shown === lastShown) return;
    lastShown = shown;
    row.scrollIntoView({ block: "nearest" });
    row.querySelector<HTMLElement>(".idea-tick")?.focus({ preventScroll: true });
    row.animate([{ background: "var(--blue-bg)" }, { background: "transparent" }], { duration: 1400, easing: "ease-out" });
  }, [light, shown, showDone]);
  if (!ideas) return <p className="pt-note">Open your Knowledge Wiki under Pages first. Ideas are kept on a page there.</p>;
  const open = ideas.list.filter((i) => !i.done);
  const done = ideas.list.filter((i) => i.done);
  const add = async () => {
    const words = text.trim();
    if (words === "") return;
    setText("");
    // Not written: the words go back in the field, before anything typed since.
    if (!(await ideas.add(words))) setText(draft.trim() ? `${words}\n${draft}` : words);
  };
  const row = (i: Idea) => {
    const key = keyOf(i);
    const { words, about } = splitIdea(i.text);
    const said = plain(words);
    const name = said || about.map((l) => l.said).join(", ");
    const me: Thing = { kind: "idea", idea: i };
    return (
      <li key={key} data-idea={key} className={i.done ? "idea is-done" : "idea"}>
        <button type="button" role="checkbox" aria-checked={i.done} aria-label={name} className="idea-tick" onClick={() => ideas.change(i, { done: !i.done })}>
          {i.done && <Icon name="check" />}
        </button>
        {editing === key ? (
          <textarea
            className="idea-edit"
            aria-label="Idea"
            defaultValue={words}
            autoFocus
            rows={1}
            onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
            onKeyDown={(e) => {
              if (isComposingKey(e.nativeEvent)) return;
              e.stopPropagation();
              if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
              else if (e.key === "Escape") { e.preventDefault(); e.currentTarget.value = words; e.currentTarget.blur(); }
            }}
            onBlur={(e) => {
              setEditing(null);
              const now = e.currentTarget.value.trim();
              // What it is about stays; only its words are in the field.
              if (now !== "" && now !== words) ideas.change(i, { text: [now, i.text.slice(words.length).trim()].filter(Boolean).join(" ") });
            }}
          />
        ) : (
          <span className="idea-text" title={i.date ? `Added ${i.date}` : undefined} onDoubleClick={() => setEditing(key)}>{said}</span>
        )}
        <button type="button" className="ly-more" aria-label={`More for ${name}`} aria-haspopup="menu" title="More" onClick={(e) => setMenu({ idea: i, anchor: e.currentTarget.getBoundingClientRect() })}>
          <Icon name="more" />
        </button>
        {about.length > 0 && (
          <div className="idea-about">
            {about.map((l) => {
              const to = thingOf(l.end);
              return (
                <span key={l.start} className={to ? "idea-chip" : "idea-chip is-gone"}>
                  <button type="button" disabled={!to} title={to ? `Go to ${l.said}` : "There is no page with this name"} onClick={() => to && onGo(to)}>
                    <Icon name={THING_ICON[l.end.kind]} />
                    <span>{l.said}</span>
                  </button>
                  {connect && to && (
                    <button type="button" className="idea-cut" aria-label={`Remove the link to ${l.said}`} title="Remove the link" onClick={() => void connect.part(me, to)}>
                      <Icon name="close" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </li>
    );
  };
  const items = (i: Idea): MenuItem[] => [
    ...(connect ? [{ label: "Connect…", onSelect: () => onConnect({ kind: "idea", idea: i }) }] : []),
    ...(onPlace ? [{ label: "Add to board", onSelect: () => onPlace(plain(splitIdea(i.text).words || i.text)) }] : []),
    { label: "Make a page…", onSelect: () => onMakePage(i) },
    { label: "Edit", onSelect: () => setEditing(keyOf(i)) },
    "sep",
    { label: "Remove", danger: true, onSelect: () => ideas.remove(i) },
  ];
  return (
    <div className="ideas" ref={list}>
      <textarea
        ref={field}
        className="idea-new"
        aria-label="New idea"
        placeholder="New idea (⇧⌘I)"
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isComposingKey(e.nativeEvent)) return;
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); void add(); }
          else if (e.key === "Escape") { e.preventDefault(); e.currentTarget.blur(); }
        }}
      />
      {ideas.list.length === 0 && <p className="pt-note">Put down what you want to try. Enter adds it.</p>}
      <ul className="idea-list">{open.map(row)}</ul>
      {done.length > 0 && (
        <>
          <button type="button" className="idea-fold" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <Icon name="caretR" />
            Done
            <em>{done.length}</em>
          </button>
          {showDone && <ul className="idea-list">{done.map(row)}</ul>}
        </>
      )}
      {ideas.path && (
        <button type="button" className="idea-page" title={ideas.path} onClick={() => onOpenPage(ideas.path!)}>Open the Ideas page</button>
      )}
      {menu && <PopMenu anchor={menu.anchor} align="right" label={`More for ${plain(menu.idea.text)}`} onClose={() => setMenu(null)} items={items(menu.idea)} />}
    </div>
  );
}
