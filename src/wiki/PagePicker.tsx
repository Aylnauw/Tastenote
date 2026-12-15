import { pageName, searchPages } from "../store/wiki";
import { cleanName, nameProblem } from "../store/wikiEdit";
import { Picker, type PickRow } from "./Picker";
import type { WikiData } from "./useWiki";

type Props = {
  wiki: WikiData;
  onPick: (path: string) => void;
  onNew: (name: string) => void;
  onClose: () => void;
};

/** The pages that can be written to: the ones changed last, or those the words find. */
export function pagesFor({ index, mtimes }: Pick<WikiData, "index" | "mtimes">, query: string, most = 20): string[] {
  const can = (p: string) => p.startsWith("wiki/");
  return query.trim() === "" ? [...index!.pages.keys()].filter(can).sort((a, b) => (mtimes.get(b) ?? 0) - (mtimes.get(a) ?? 0)).slice(0, 12) : searchPages(index!, query, 200).map((h) => h.path).filter(can).slice(0, most);
}

/** Which page something goes on, or a new one. */
export function PagePicker({ wiki, onPick, onNew, onClose }: Props) {
  const index = wiki.index!;
  const rowsFor = (query: string): PickRow[] => [
    ...pagesFor(wiki, query).map((path): PickRow => ({ key: path, icon: "file", title: pageName(path), detail: index.pages.get(path)!.summary, pick: () => onPick(path) })),
    ...(query.trim() !== "" && nameProblem(query, index) === null ? [{ key: "new", icon: "plus", title: `New page “${cleanName(query)}”`, detail: "", pick: () => onNew(cleanName(query)) } as PickRow] : []),
  ];
  return <Picker label="Add to page" placeholder="Add to which page?" icon="file" rowsFor={rowsFor} onClose={onClose} />;
}
