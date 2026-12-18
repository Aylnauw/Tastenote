import { Icon, type IconName } from "./icons";
import type { Tool } from "./uiState";
import { SlideThumb } from "./SlideThumb";

type Entry = { id: Tool & IconName; label: string; key: string };
const GROUPS: Entry[][] = [
  [
    { id: "select", label: "Select", key: "V" },
    { id: "hand", label: "Hand", key: "H" },
  ],
  [
    { id: "text", label: "Text", key: "T" },
    { id: "frame", label: "Frame", key: "F" },
    { id: "memo", label: "Memo", key: "N" },
    { id: "pen", label: "Pen", key: "P" },
    { id: "connector", label: "Connector", key: "L" },
    { id: "shape", label: "Shape", key: "R" },
    { id: "emoji", label: "Emoji", key: "E" },
  ],
  [
    { id: "comment", label: "Comment", key: "C" },
    { id: "pin", label: "Pin", key: "I" },
  ],
];

export const EMOJIS = ["👍", "👎", "❤️", "🔥", "✨", "👀", "💡", "⭐", "✅", "❌", "❓", "🎯", "🎬", "🎨", "😍", "🤔"];

type Props = { tool: Tool; onTool: (t: Tool) => void; emoji: string; onEmoji: (e: string) => void };

export function Toolbar({ tool, onTool, emoji, onEmoji }: Props) {
  return (
    <div className="toolbar-wrap">
      {tool === "emoji" && (
        <div className="emoji-pick" role="listbox" aria-label="Emoji to place">
          <SlideThumb selector="button.is-on" className="ring" />
          {EMOJIS.map((e) => (
            <button key={e} type="button" role="option" aria-selected={e === emoji} className={e === emoji ? "is-on" : undefined} onClick={() => onEmoji(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="toolbar">
        <SlideThumb selector=".tool.is-on" />
        {GROUPS.map((group, gi) => (
          <span key={gi} style={{ display: "contents" }}>
            {gi > 0 && <i className="sep" />}
            {group.map((t) => (
              <button
                key={t.id}
                type="button"
                className={tool === t.id ? "tool is-on" : "tool"}
                aria-label={t.label}
                aria-pressed={tool === t.id}
                title={`${t.label} (${t.key})`}
                onClick={() => onTool(t.id)}
              >
                <Icon name={t.id} weight={tool === t.id ? "fill" : "regular"} />
              </button>
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}
