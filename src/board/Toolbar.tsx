import { Icon, type IconName } from "./icons";
import type { Tool } from "./uiState";
import { SlideThumb } from "./SlideThumb";
import { FormIcon } from "./nodes/shapeForms";
import { SHAPE_FORMS, type ShapeForm } from "./types";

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
  ],
  [
    { id: "comment", label: "Comment", key: "C" },
    { id: "pin", label: "Pin", key: "I" },
  ],
];

type Props = { tool: Tool; onTool: (t: Tool) => void; form: ShapeForm; onForm: (f: ShapeForm) => void };

const FORM_NAME: Record<ShapeForm, string> = { rect: "Box", ellipse: "Ellipse", diamond: "Diamond", triangle: "Triangle", hexagon: "Hexagon", star: "Star", arrow: "Arrow", bubble: "Speech bubble" };

export function Toolbar({ tool, onTool, form, onForm }: Props) {
  return (
    <div className="toolbar-wrap">
      {tool === "shape" && (
        <div className="shape-pick" role="radiogroup" aria-label="Shape to draw">
          <SlideThumb selector="button.is-on" className="ring" />
          {SHAPE_FORMS.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={f === form} aria-label={FORM_NAME[f]} title={FORM_NAME[f]} className={f === form ? "is-on" : undefined} onClick={() => onForm(f)}>
              <FormIcon form={f} />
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
