// Going to a heading of a page, and putting things on it: at once when the page is open, else as soon as it opens.

/** `nth`: which of the headings that read the same, for the outline; a link names the first. */
export type Spot = { part: string; nth?: number };

let waiting: { path: string; spot?: Spot; pieces?: string[] } | null = null;
let open: { path: string; go: (spot: Spot) => void; put: ((pieces: string[]) => void) | null } | null = null;

export function jumpTo(path: string, spot: Spot) {
  if (open?.path === path) open.go(spot);
  else waiting = { path, spot };
}

/** Puts texts on a page, each in a place of its own: at once when the page is open, else as soon as it opens. */
export function putOn(path: string, pieces: string[]) {
  if (open?.path === path) open.put?.(pieces);
  else waiting = { path, pieces };
}

/** The open page's way to go to a spot. Returns the way to leave; `spot` is what waited for this page. */
export function jumpable(path: string, go: (spot: Spot) => void, put: ((pieces: string[]) => void) | null): { spot: Spot | null; pieces: string[] | null; leave: () => void } {
  const mine = { path, go, put };
  open = mine;
  const was = waiting?.path === path ? waiting : null;
  waiting = null;
  return { spot: was?.spot ?? null, pieces: was?.pieces ?? null, leave: () => { if (open === mine) open = null; } };
}
