import { Icon } from "./icons";
import { type InspectorView, mediaFacts } from "./inspector";
import { StyleControls } from "./StyleControls";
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
};

export function RightPanel({ view, onStyle, arrows, claude, pins, pages }: RightPanelProps) {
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
        {pages}
        {claude}
      </aside>
    );
  }
  if (view.kind === "many") {
    return (
      <aside className="right">
        <div className="insp-kicker">{view.ids.length} selected</div>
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
        <div className="insp-thumb">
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
        </>
      )}
      {!d.copying && pages}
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
