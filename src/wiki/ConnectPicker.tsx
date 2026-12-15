import { useEffect, useState } from "react";
import type { BoardRef } from "../board/types";
import { bondOf, places, plain, plan, splitIdea, type Thing, thingKey } from "../store/connect";
import { ideasPath } from "../store/ideas";
import { pageName } from "../store/wiki";
import { pageNameFrom, nameProblem } from "../store/wikiEdit";
import { pagesFor } from "./PagePicker";
import { Picker, type PickRow } from "./Picker";
import type { RefChoice, RefLooks } from "./refs";
import { type Connect, thingName } from "./useConnect";
import type { Ideas } from "./useIdeas";
import type { WikiData } from "./useWiki";
import { fold } from "../store/text";

type Props = {
  from: Thing;
  /** Joined to `from` through what is picked: neither holds a text. */
  and?: Thing;
  /** Joins `from` to one that holds no text either. */
  onBond: (to: Thing) => void;
  wiki: WikiData;
  ideas: Ideas;
  boards: BoardRef[];
  cards: RefLooks | null;
  connect: Connect;
  onClose: () => void;
};

/** What `from` is joined to: a board, page, card or idea, or a new idea or page with the typed words. */
export function ConnectPicker({ from, and, onBond, wiki, ideas, boards, cards, connect, onClose }: Props) {
  const index = wiki.index!;
  const [all, setAll] = useState<RefChoice[]>([]);
  useEffect(() => {
    let live = true;
    void cards?.all().then((c) => live && setAll(c), (e: unknown) => console.error("could not read the cards", e));
    return () => {
      live = false;
    };
  }, [cards]);
  const own = ideasPath(index);
  const rowsFor = (query: string): PickRow[] => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const says = (s: string) => words.every((w) => fold(s).includes(w));
    // Only what can be joined, and is not yet.
    const both = and ? [from, and] : [from];
    const can = (to: Thing) => (and ? both.every((t) => !("no" in plan(t, to, index))) && to.kind !== "board" && to.kind !== "card" : typeof bondOf(from, to, index) === "string") && !both.every((t) => places(index, t, to).length > 0);
    const row = (to: Thing, icon: PickRow["icon"], title: string, detail: string): PickRow[] => (can(to) ? [{ key: thingKey(to), icon, title, detail, pick: () => (and ? void connect.through(to, from, and) : bondOf(from, to, index) === "text" ? void connect.join(from, to) : onBond(to)) }] : []);
    const name = pageNameFrom(query);
    const pair = and && `${thingName(from)} + ${thingName(and)}`;
    return [
      ...(pair && words.length === 0 ? [{ key: "new idea", icon: "plus", title: `New idea “${pair}”`, detail: "Or type your own words", pick: () => void connect.idea(pair, both) } as PickRow] : []),
      ...boards.filter((b) => says(b.name)).slice(0, words.length ? 8 : 4).flatMap((b) => row({ kind: "board", board: b.id }, "board", b.name, "Board")),
      ...ideas.list.filter((i) => !i.done && says(plain(i.text))).slice(0, words.length ? 8 : 4).flatMap((i) => row({ kind: "idea", idea: i }, "idea", plain(splitIdea(i.text).words), "Idea")),
      ...pagesFor(wiki, query, 12).filter((p) => p !== own).flatMap((p) => row({ kind: "page", path: p }, "file", pageName(p), ["Page", plain(index.pages.get(p)!.summary ?? "")].filter(Boolean).join(" · "))),
      ...(words.length ? all.filter((c) => says(`${c.card.name} ${c.board}`)).slice(0, 12) : []).flatMap((c) => row({ kind: "card", board: c.board, file: c.card.file }, c.card.kind === "Video" ? "video" : c.card.kind === "Audio" ? "audio" : c.card.kind === "Link" ? "link" : "image", c.card.name, `Card on ${c.board}`)),
      ...(words.length && from.kind !== "idea" ? [{ key: "new idea", icon: "plus", title: `New idea “${query.trim()}”`, detail: "", pick: () => void connect.idea(query.trim(), both) } as PickRow] : []),
      ...(words.length && nameProblem(name, index) === null ? [{ key: "new page", icon: "plus", title: `New page “${name}”`, detail: "", pick: () => connect.page(name, both) } as PickRow] : []),
    ];
  };
  const asks = and ? `Connect ${thingName(from)} and ${thingName(and)} through…` : `Connect ${thingName(from)} to…`;
  return <Picker label={asks} placeholder={asks} icon="graph" rowsFor={rowsFor} onClose={onClose} />;
}
