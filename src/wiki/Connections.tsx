import type { ReactNode } from "react";
import { Icon, type IconName } from "../board/icons";
import { allLinks, plain, places, splitIdea, type Thing, thingKey } from "../store/connect";
import type { Idea } from "../store/ideas";
import { ideasPath } from "../store/ideas";
import { pagesWith } from "../store/refLinks";
import { nameKey, openPageName, pageName, type Wiki } from "../store/wiki";
import type { Connect } from "./useConnect";
import { nfc } from "../store/text";

export const THING_ICON: Record<Thing["kind"], IconName> = { page: "file", board: "board", card: "image", idea: "idea" };

/** The ideas, open ones first, that lead to `to`; for a board, to any of its cards too. */
export function ideasAbout(ideas: readonly Idea[], to: Thing): Idea[] {
  const is = (i: Idea) =>
    allLinks(i.text).some(({ end }) =>
      to.kind === "page" ? end.kind === "page" && nameKey(end.name) === nameKey(pageName(to.path))
      : to.kind === "board" ? end.kind !== "page" && nfc(end.board) === nfc(to.board)
      : to.kind === "card" && end.kind === "card" && nfc(end.board) === nfc(to.board) && nfc(end.file) === nfc(to.file));
  return ideas.filter(is).sort((a, b) => Number(a.done) - Number(b.done));
}

type RowProps = {
  thing: Thing;
  title: string;
  of: Thing;
  wiki: Wiki;
  connect: Connect | null;
  onGo: (t: Thing) => void;
  icon?: ReactNode;
  tip?: string;
  done?: boolean;
};

/** A connected thing: a press leads to it, the cross takes the link away (only where a link can be taken away). */
export function ConnectionRow({ thing, title, of, wiki, connect, onGo, icon, tip, done }: RowProps) {
  const cut = connect !== null && places(wiki, of, thing).some((p) => !p.fixed);
  return (
    <div className={done ? "cx-row is-done" : "cx-row"}>
      <button type="button" className="pp-row" title={tip ?? title} onClick={() => onGo(thing)}>
        {icon ?? <Icon name={THING_ICON[thing.kind]} />}
        <span>{title}</span>
      </button>
      {cut && (
        <button type="button" className="cx-cut" aria-label={`Remove the link to ${title}`} title="Remove the link" onClick={() => void connect.part(of, thing)}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

export const IdeaRows = ({ ideas, ...rest }: Omit<RowProps, "thing" | "title" | "icon" | "tip" | "done"> & { ideas: Idea[] }) =>
  ideas.map((i) => <ConnectionRow key={thingKey({ kind: "idea", idea: i })} {...rest} thing={{ kind: "idea", idea: i }} title={plain(splitIdea(i.text).words || i.text)} done={i.done} />);

type Props = {
  of: Extract<Thing, { kind: "board" | "card" }>;
  wiki: Wiki;
  ideas: readonly Idea[];
  connect: Connect | null;
  onGo: (t: Thing) => void;
  onConnect: (from: Thing) => void;
};

/** What a board or a card is joined to, and the way to join it to more. */
export function Connections({ of, wiki, ideas, connect, onGo, onConnect }: Props) {
  const own = ideasPath(wiki);
  const pages = pagesWith(wiki.pages.values(), of.board, of.kind === "card" ? of.file : undefined).filter((p) => p !== own);
  const rows = [
    ...ideasAbout(ideas, of).map((i) => ({ thing: { kind: "idea", idea: i } as Thing, title: plain(splitIdea(i.text).words || i.text), done: i.done, tip: undefined as string | undefined })),
    ...pages.map((p) => ({ thing: { kind: "page", path: p } as Thing, title: openPageName(p), done: false, tip: p as string | undefined })),
  ];
  rows.sort((a, b) => (a.thing.kind === b.thing.kind ? Number(a.done) - Number(b.done) || a.title.localeCompare(b.title) : a.thing.kind === "idea" ? -1 : 1));
  // A board is also reached through its cards; those links are the cards' own, as in the graph.
  const direct = rows.filter((r) => places(wiki, of, r.thing).length > 0);
  const through = rows.filter((r) => !direct.includes(r));
  const row = { of, wiki, connect, onGo };
  return (
    <div className="cx">
      <span className="insp-label">Connections</span>
      <div className="in-pages">
        {direct.map((r) => <ConnectionRow key={thingKey(r.thing)} {...row} {...r} />)}
        {through.length > 0 && <span className="insp-label cx-through">Through its cards</span>}
        {through.map((r) => <ConnectionRow key={thingKey(r.thing)} {...row} {...r} />)}
      </div>
      {connect && <ConnectButton onClick={() => onConnect(of)} />}
    </div>
  );
}

export const ConnectButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="pp-row cx-add" onClick={onClick}>
    <Icon name="plus" />
    <span>Connect…</span>
  </button>
);
