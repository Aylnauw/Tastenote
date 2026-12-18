import { PATHS } from "./iconPaths";

// Phosphor icons: Regular, and Fill for what is switched on. scripts/phosphor-icons.mjs picks them.
// Regular's lines are 16 units wide and Bold's 24: under 13px the stylesheet adds a stroke of 8, which makes the one the other.

export type IconName = keyof typeof PATHS | "claude" | "sidebarR";
export type IconWeight = "regular" | "fill";

/** Claude's mark: ours, not one of the family. */
const CLAUDE = "M12 3.5v17M4.6 7.75l14.8 8.5M19.4 7.75L4.6 16.25";

/** For places React does not draw (the page editor). */
export const iconSvg = (name: keyof typeof PATHS, weight: IconWeight = "regular") => `<svg viewBox="0 0 256 256" aria-hidden="true"><path d="${PATHS[name][weight]}"/></svg>`;

export function Icon({ name, className = "", weight = "regular" }: { name: IconName; className?: string; weight?: IconWeight }) {
  if (name === "claude") {
    return (
      <svg className={`ic is-mark ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true">
        <path d={CLAUDE} />
      </svg>
    );
  }
  // The right panel's button is the left one's, mirrored.
  const mirrored = name === "sidebarR";
  return (
    <svg className={`ic ${mirrored ? "is-mirrored " : ""}${className}`.trim()} viewBox="0 0 256 256" aria-hidden="true">
      <path d={PATHS[mirrored ? "sidebar" : name][weight]} />
    </svg>
  );
}
