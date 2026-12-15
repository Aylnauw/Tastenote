// Find by look (M15): what looks like a card, or carries a color, over all boards or the open one.

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../board/icons";
import type { BoardRef } from "../board/types";
import type { BoardFs } from "../store/fs";
import { boardLooks, byColor, COLORS, type Seen, similar, type Wanted } from "../store/look";
import { lookHost } from "./host";
import { lookStore, type LookView } from "./state";
import "../speech/speech.css";
import "./look.css";

type Props = {
  view: LookView;
  /** The open board. */
  board: string;
  boards: BoardRef[];
  fs: BoardFs;
  onGo: (board: string, file: string) => void;
  onClose: () => void;
};

/** What was found last, so that a board switch does not blank the list while it is read again. */
let last: Seen[] = [];
const MOST = 60;

const wide = (c: string) => (c.charCodeAt(0) > 0x2e80 ? 2 : 1);
/** A long name keeps its start and, mostly, its end: boards often differ only there. Hangul counts double. */
export function shortName(name: string, most = 28): string {
  const all = [...name];
  if (all.reduce((n, c) => n + wide(c), 0) <= most) return name;
  const take = (from: string[], room: number) => {
    let out = 0;
    for (let w = 0; out < from.length && w + wide(from[out]) <= room; out++) w += wide(from[out]);
    return out;
  };
  const head = take(all, Math.floor(most * 0.3));
  const tail = take([...all].reverse(), Math.floor(most * 0.62));
  return `${all.slice(0, head).join("").trimEnd()}…${all.slice(all.length - tail).join("").trimStart()}`;
}
const colorText = (w: Wanted) => ("name" in w ? w.name[0].toUpperCase() + w.name.slice(1) : w.hex);

export function LookPanel({ view, board, boards, fs, onGo, onClose }: Props) {
  const [seen, setSeen] = useState<Seen[]>(last);
  const [reading, setReading] = useState<string | null>("Looking at your pictures…");
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);

  // The open board first: its cards are what is on screen.
  const names = view.scope === "board" ? [board] : [...new Set([view.source.board, board, ...boards.map((b) => b.id)])];
  const key = names.join("\n");
  useEffect(() => {
    const run = lookHost();
    if (!run) return;
    let live = true;
    void (async () => {
      setFailed(false);
      setReading("Looking at your pictures…");
      const all: Seen[] = [];
      const read = view.scope === "board" ? [...new Set([view.source.board, board])] : names;
      for (const name of read) {
        if (!live) return;
        try {
          all.push(...(await boardLooks(fs, run, name, (done, of) => live && setReading(`Looking at ${name}: ${done} of ${of}`))));
        } catch (e) {
          console.warn("could not look at the board", name, e);
          if (live) setFailed(true);
        }
      }
      if (!live) return;
      last = all;
      setSeen(all);
      setReading(null);
    })();
    return () => {
      live = false;
    };
  }, [fs, key, view.source.board, view.scope, again]);

  const from = seen.find((s) => s.board === view.source.board && s.file === view.source.file);
  const found = useMemo(() => {
    const here = view.scope === "board" ? seen.filter((s) => s.board === board) : seen;
    if (view.color) return byColor(view.color, here).slice(0, MOST);
    return from ? similar(from, here).slice(0, MOST) : [];
  }, [seen, from, view.color, view.scope, board]);

  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.focus({ preventScroll: true }), [view.source.board, view.source.file]);

  const swatch = (label: string, fill: string, wanted: Wanted) => {
    const on = !!view.color && ("name" in wanted ? "name" in view.color && view.color.name === wanted.name : "hex" in view.color && view.color.hex === wanted.hex);
    return <button key={label} type="button" className="lk-swatch" style={{ background: fill }} aria-label={label} title={label} aria-pressed={on} onClick={() => lookStore.change({ color: on ? null : wanted })} />;
  };
  const url = (s: Seen) => fs.fileUrl(`${s.board}/${s.picture}`);

  return (
    <aside
      ref={panel}
      className="right tx"
      aria-label="Similar pictures"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (view.color) lookStore.change({ color: null });
        else onClose();
      }}
    >
      <div className="tx-head">
        <div className="tx-row">
          <span className="tx-name" title={view.source.name}>{view.color ? `Pictures with ${colorText(view.color).toLowerCase()}` : `Similar to ${view.source.name}${view.source.board === board ? "" : ` · ${shortName(view.source.board, 18)}`}`}</span>
          <button type="button" className="tx-btn ico" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {from && <div className="lk-label">In this picture</div>}
        {from && (
          <div className="tx-row lk-own">
            <img className="lk-from" src={url(from)} alt="" />
            <div className="lk-swatches" role="group" aria-label="This picture's colors">
              {from.look.colors.slice(0, 5).filter(([, share]) => share >= 0.05).map(([hex]) => swatch(`This picture's color ${hex}`, hex, { hex }))}
            </div>
          </div>
        )}
        <div className="lk-label">Any color</div>
        <div className="lk-swatches" role="group" aria-label="Find by color">
          {COLORS.map((c) => swatch(c.name[0].toUpperCase() + c.name.slice(1), c.swatch, { name: c.name }))}
        </div>
        <div className="tx-seg" role="radiogroup" aria-label="Where to look">
          {(["all", "board"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={view.scope === s} onClick={() => lookStore.change({ scope: s })}>
              {s === "all" ? "All boards" : "This board"}
            </button>
          ))}
        </div>
        <div className="lk-caption">
          <span role="status">{reading ?? `${found.length} ${found.length === 1 ? "picture" : "pictures"}, ${view.color ? `most ${"name" in view.color ? view.color.name : view.color.hex} first` : "closest first"}`}</span>
          {view.color && <button type="button" className="tx-btn" onClick={() => lookStore.change({ color: null })}>Show similar</button>}
        </div>
      </div>
      {failed && (
        <div className="tx-body" style={{ flex: "none" }}>
          <p className="tx-note bad" role="alert">Some pictures could not be looked at.</p>
          <button type="button" className="tx-btn wide" onClick={() => setAgain((n) => n + 1)}>Try again</button>
        </div>
      )}
      {!reading && !view.color && !from ? (
        <div className="tx-body"><p className="tx-note">This card has no picture to look from yet. Pick a color instead.</p></div>
      ) : !reading && found.length === 0 ? (
        <div className="tx-body"><p className="tx-note">{view.color ? "No picture has much of this color." : "There is no other picture to compare with."}</p></div>
      ) : (
        <ul className="lk-grid">
          {found.map((s) => {
            const name = s.file.replace(/\.md$/, "");
            const share = "share" in s ? `${Math.round((s as { share: number }).share * 100)}%` : "";
            return (
              <li key={`${s.board}/${s.file}`}>
                <button type="button" className="lk-item" title={s.board === board ? name : `${name} on ${s.board}`} onClick={() => onGo(s.board, s.file)}>
                  <img className="lk-pic" src={url(s)} alt="" loading="lazy" />
                  <b>{name}</b>
                  {share && <small>{share}</small>}
                  {s.board !== board && <small title={s.board}>{shortName(s.board)}</small>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
