import { BOARD_COLORS } from "./boardColor";
import { Icon } from "./icons";
import { type InspectorView, mediaFacts } from "./inspector";
import { type ScreenName, SCREEN_NAMES, screenOf } from "../live/live";
import { PictureColors } from "./PictureColors";
import { CustomColors, Segments, StyleControls } from "./StyleControls";
import type { StylePatch } from "./model/edit";
import type { ReactNode } from "react";

export type RightPanelProps = {
  view: InspectorView;
  /** Changes a memo, text, shape or pen stroke's color, line or size. */
  onStyle: (id: string, patch: StylePatch) => void;
  /** Style rows for the selected arrows. */
  arrows?: ReactNode;
  /** What Claude did: to the selected item, or lately to the board. Last in the panel. */
  claude?: ReactNode;
  /** The selected card's Steal / Skip pins. */
  pins?: ReactNode;
  /** The pages that show the selected card, or any card of the board. */
  pages?: ReactNode;
  /** The board's color, when it can be changed. */
  color?: { is: string; set(color: string): void };
  /** Whether the selected link lives on the board as its page; absent where it cannot. */
  /** Place, size and lock of one item, or align and lock of many (1.1.5). */
  props?: ReactNode;
  /** One line above the toolbar ("Copied #AABBCC"). */
  onNotice?: (text: string) => void;
  live?: { on: boolean; set(on: boolean): void; size(screen: ScreenName): void; /** On a video's link: the video alone, or its whole page. */ video?: { whole: boolean; set(whole: boolean): void } };
};

export function RightPanel({ view, onStyle, arrows, claude, pins, pages, color, live, onNotice, props }: RightPanelProps) {
  if (view.kind === "summary") {
    return (
      <aside className="right">
        <div className="insp-kicker">Board</div>
        <dl className="facts">
          <dt>Cards</dt>
          <dd>{view.cards}</dd>
          <dt>Pins</dt>
          <dd>{view.pins}</dd>
        </dl>
        {color && (
          <>
            <div className="insp-label" id="board-color">Board color</div>
            <div className="board-colors" role="radiogroup" aria-labelledby="board-color">
              {BOARD_COLORS.map((c) => (
                <button key={c.name} type="button" role="radio" aria-checked={color.is === c.color} aria-label={c.name} title={c.name} style={{ background: c.color }} onClick={() => color.set(c.color)} />
              ))}
            </div>
            <CustomColors label="Board color" value={BOARD_COLORS.some((c) => c.color === color.is) ? undefined : color.is} onPick={color.set} />
          </>
        )}
        {pages}
        {claude}
      </aside>
    );
  }
  if (view.kind === "many") {
    return (
      <aside className="right">
        <div className="insp-kicker">{view.ids.length} selected</div>
        {props}
        {arrows}
      </aside>
    );
  }
  if (view.kind === "item") {
    return (
      <aside className="right">
        <div className="insp-kicker">Selected · {view.type}</div>
        {/* A memo or comment shows its whole text here (up to eight lines); the canvas may cut it. */}
        <div className={view.node?.type === "memo" || view.type === "Comment" ? "insp-name is-text" : "insp-name"}>{view.label}</div>
        {view.node && <StyleControls node={view.node} onStyle={onStyle} />}
        {props}
        {arrows}
        {claude}
      </aside>
    );
  }
  const d = view.node.data;
  const facts = mediaFacts(d);
  return (
    <aside className="right">
      <div className="insp-kicker">Selected · {d.kind}</div>
      {d.src && !d.copying && (
        <div className={["insp-thumb", d.flip && "is-flip", d.gray && "is-gray"].filter(Boolean).join(" ")}>
          <img src={d.src} alt="" />
        </div>
      )}
      <div className="insp-name">{d.name}</div>
      {!d.copying && pins}
      {d.source && (
        <>
          <span className="insp-label">Source</span>
          <div className="src">
            <Icon name="link" />
            <span>{d.source}</span>
          </div>
          {live && (
            <button type="button" className="insp-switch" role="switch" aria-checked={live.on} onClick={() => live.set(!live.on)}>
              <Icon name="screen" />
              <span>Live web preview</span>
              <i />
            </button>
          )}
          {live?.on && live.video && (
            <Segments label="Show" values={["video", "page"]} value={live.video.whole ? "page" : "video"} show={(v) => (v === "video" ? "Video" : "Page")} onPick={(v) => live.video!.set(v === "page")} />
          )}
          {live?.on && (!live.video || live.video.whole) && (
            <Segments label={`Size · ${d.tw} × ${Math.round(d.tw * d.ar)}`} values={SCREEN_NAMES} value={screenOf(d.tw, Math.round(d.tw * d.ar))} show={(s) => s} onPick={live.size} />
          )}
        </>
      )}
      {!d.copying && props}
      {!d.copying && pages}
      {d.src && !d.copying && !d.missing && d.kind !== "Audio" && <PictureColors src={d.src} onCopied={(t) => onNotice?.(t)} />}
      {facts.length > 0 && (
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k} style={{ display: "contents" }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {claude}
    </aside>
  );
}
