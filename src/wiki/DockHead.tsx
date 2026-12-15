import { Icon } from "../board/icons";

type Props = {
  name: string;
  /** Goes back to the page shown here before; null when there is none. */
  onBack: (() => void) | null;
  onRename: (() => void) | null;
  onFull: () => void;
  onClose: () => void;
};

/** The bar over a page that stands beside the board. */
export function DockHead({ name, onBack, onRename, onFull, onClose }: Props) {
  return (
    <header className="pvd-head">
      {onBack && (
        <button type="button" className="wp-b" aria-label="Previous page" title="Previous page" onClick={onBack}>
          <Icon name="back" />
        </button>
      )}
      <span className="pvd-name" title={onRename ? "Double-click to rename" : undefined} onDoubleClick={onRename ?? undefined}>{name}</span>
      <button type="button" className="wp-b" aria-label="Open in the whole window" title="Open in the whole window" onClick={onFull}>
        <Icon name="full" />
      </button>
      <button type="button" className="wp-b" aria-label="Close page" title="Close page" onClick={onClose}>
        <Icon name="close" />
      </button>
    </header>
  );
}
