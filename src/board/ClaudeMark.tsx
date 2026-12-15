import type { ClaudeMark as Mark } from "../store/changes";
import { Icon } from "./icons";

const label = (mark: Mark) => (mark.made ? "Made by Claude" : "Changed by Claude");

/** The badge on the top right corner of an item Claude made (light) or changed (dark). Nothing on the user's own. */
export function ClaudeBadge({ mark, selected }: { mark?: Mark; selected?: boolean }) {
  if (!mark) return null;
  return (
    <span className={["by-claude", mark.made ? "" : "is-changed", selected ? "is-selected" : ""].filter(Boolean).join(" ")} role="img" aria-label={label(mark)} title={label(mark)}>
      <Icon name="claude" />
    </span>
  );
}
