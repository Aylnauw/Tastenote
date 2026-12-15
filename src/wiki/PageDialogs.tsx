import { useEffect, useState } from "react";
import type { BoardFs } from "../store/fs";
import { ConfirmDialog } from "../board/ConfirmDialog";
import { cleanName, folderOf, planRename } from "../store/wikiEdit";
import { cardsOf, createPage, foldersOf, type Renamed, renamePage } from "./actions";
import { PageDialog } from "./PageDialog";
import type { WikiData } from "./useWiki";

/** What the user is naming. `name`: filled in from a link nobody made a page for. */
export type Naming = { what: "new"; name: string; folder?: string; /** What goes on the page at once. */ pieces?: string[]; /** Its text, and what its "Sources" line says. */ first?: { sources?: string; body?: string }; /** It opens beside the board. */ beside?: boolean; /** Runs once the page is there. */ then?: (path: string) => unknown } | { what: "rename"; path: string; move?: boolean } | { what: "delete"; path: string };

type Props = {
  naming: Naming;
  wiki: WikiData;
  boards: BoardFs;
  /** Puts what was typed on disk first; rejects when it cannot. */
  flush: () => Promise<void>;
  onMade: (path: string, note?: string) => void;
  onRenamed: (from: string, done: Renamed, say: string) => void;
  /** Deletes a page the user has agreed to; resolves to an error line, or null. */
  onDelete: (path: string) => Promise<string | null>;
  onClose: () => void;
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function PageDialogs({ naming, wiki, boards, flush, onMade, onRenamed, onDelete, onClose }: Props) {
  const index = wiki.index!;
  const path = naming.what === "new" ? null : naming.path;
  const [cards, setCards] = useState(0);
  useEffect(() => {
    if (path) void cardsOf(boards, path).then((m) => setCards([...m.values()].reduce((a, b) => a + b, 0)), () => {});
  }, [boards, path]);

  if (naming.what === "new") {
    const folders = foldersOf(index);
    return (
      <PageDialog
        title={naming.first?.sources ? "Write up as page" : "New page"}
        confirmLabel="Create"
        initial={naming.name}
        folders={folders}
        folder={naming.folder && folders.includes(naming.folder) ? naming.folder : folders[0]}
        onConfirm={async (name, folder) => {
          const r = await createPage(wiki.fs, index, folder, name, naming.first);
          if (!r.ok) return r.error;
          await wiki.reload();
          onMade(r.path, r.note);
          return null;
        }}
        onCancel={onClose}
      />
    );
  }
  const page = index.pages.get(naming.path);
  if (!page) return null;
  if (naming.what === "delete") {
    const from = index.resolve(page.name) === page.path ? index.backlinks(page.path).filter((p) => p !== "_index.md" && index.pages.get(p)!.access === "edit").length : 0;
    const left = [from > 0 && count(from, "page"), cards > 0 && count(cards, "card")].filter(Boolean).join(" and ");
    return (
      <ConfirmDialog
        title={`Move “${page.name}” to the Trash?`}
        body={left ? `${left[0].toUpperCase()}${left.slice(1)} will point at a page that is gone. Its line in the index goes too.` : "Its line in the index goes too. No other page links to it."}
        confirmLabel="Move to Trash"
        onCancel={onClose}
        onConfirm={() => onDelete(page.path)}
      />
    );
  }
  const here = folderOf(page.path);
  const folders = [...new Set([here, ...foldersOf(index)])].sort();
  return (
    <PageDialog
      title={naming.move ? "Move page" : "Rename page"}
      confirmLabel={naming.move ? "Move" : "Rename"}
      initial={page.name}
      folders={here === "" && !naming.move ? null : folders}
      folder={here}
      first={naming.move ? "folder" : "name"}
      about={(name) => {
        // Links go by name, wherever the page is.
        if (cleanName(name) === page.name) return naming.move ? "Links to the page keep working." : null;
        const p = planRename(index, page.path, page.name);
        const changes = [p.links > 0 && `${count(p.links, "link")} in ${count(p.pages.length, "page")}`, cards > 0 && count(cards, "card")].filter(Boolean).join(" and ");
        return `${changes ? `Updates ${changes}.` : "No page links here."}${p.left > 0 ? ` ${count(p.left, "old name")} in the log, history and sources ${p.left === 1 ? "stays" : "stay"}.` : ""}`;
      }}
      onConfirm={async (name, to) => {
        if (cleanName(name) === page.name && to === here) {
          onClose();
          return null;
        }
        await flush();
        const r = await renamePage(wiki.fs, boards, index, page.path, name, to);
        if (!r.ok) return r.error;
        await wiki.reload();
        onRenamed(page.path, r, r.failed.length > 0 ? `Renamed, but ${count(r.failed.length, "file")} still ${r.failed.length === 1 ? "has" : "have"} the old name: ${r.failed.join(", ")}` : folderOf(r.plan.to) === here ? `Renamed to “${r.plan.newName}”` : `Moved to ${folderOf(r.plan.to) || "wiki"}`);
        return null;
      }}
      onCancel={onClose}
    />
  );
}
