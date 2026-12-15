import type { Pin } from "../../store/pins";
import { Icon } from "../icons";
import { pinTimeText } from "../model/pins";
import { arrowStep, kindName, PinSign } from "./PinMarks";

type Props = { pins: Pin[]; /** The pin whose card is open. */ on: string | null; onOpen(pin: Pin): void; onPinCard(): void; onMove(pin: Pin, x: number, y: number): void; onRemove(pin: Pin): void };

/** A card's pins in the panel: video pins in time order, the rest as they were made. */
export function PinList({ pins, on, onOpen, onPinCard, onMove, onRemove }: Props) {
  const rows = [...pins].sort((a, b) => (a.t !== undefined && b.t !== undefined ? a.t - b.t : 0));
  // A focused row acts on its pin as the mark on the picture does: Tab reaches the rows.
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, p: Pin) => {
    const by = arrowStep(e);
    if (by && p.x !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      onMove(p, p.x + by[0], p.y! + by[1]);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      // Focus goes to the next row, so the list can be worked through from the keyboard.
      const li = e.currentTarget.closest("li");
      const next = (li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector("button") ?? li?.closest(".pin-list")?.querySelector<HTMLButtonElement>(".pin-add");
      onRemove(p);
      next?.focus();
    }
  };
  return (
    <div className="pin-list">
      {rows.length > 0 && (
        <div className="pin-h">
          <span>Pins</span>
          <span>{rows.length}</span>
        </div>
      )}
      <ul>
        {rows.map((p) => (
          <li key={p.id}>
            <button type="button" className={p.id === on ? "pin-row on" : "pin-row"} aria-current={p.id === on || undefined} onClick={() => onOpen(p)} onKeyDown={(e) => onKeyDown(e, p)}>
              <span className={`pin-mark inline ${p.kind}`} role="img" aria-label={kindName(p.kind)}>
                <PinSign kind={p.kind} />
              </span>
              <span className="pin-row-text">{p.text}</span>
              <time>{p.t !== undefined ? pinTimeText(p.t) : p.x === undefined ? "card" : ""}</time>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="pin-add" onClick={onPinCard}>
        <Icon name="plus" />
        Pin the whole card
      </button>
    </div>
  );
}
