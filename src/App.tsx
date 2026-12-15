import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isTauri } from "@tauri-apps/api/core";
import { ReactFlowProvider } from "@xyflow/react";
import "./App.css";
import { Board } from "./board/Board";
import { stressNodes } from "./board/stress";
import { type AutoCommit, commitUserChanges, createAutoCommit, touching } from "./store/autoCommit";
import { mediaQueue, setMediaFs } from "./media/store";
import { menuHistory } from "./board/menuHistory";
import { createBoardUndo, type Said, untrashErrorText } from "./store/boardUndo";
import { listen } from "@tauri-apps/api/event";
import { boardCounts, createUntitled, emptyScan, listBoards, type LoadedBoard, loadBoard, renameOpenBoard, renameOtherBoard, type SaveGuard, openNextAfterTrash, startup, trashOpenBoard } from "./store/boards";
import { type BoardFs, openFs } from "./store/fs";
import type { BoardRef } from "./board/types";
import { renameErrorText } from "./board/boardList";
import { type LeftTab, type NotesUi, useWiki } from "./wiki/useWiki";
import { type Naming, PageDialogs } from "./wiki/PageDialogs";
import { commitPages, deletePage, moveRefs, type Renamed, undoDelete, undoRename } from "./wiki/actions";
import { pagesWith } from "./store/refLinks";
import { pageName } from "./store/wiki";
import { RefLooks } from "./wiki/refs";
import { putOn } from "./wiki/jump";
import { folderOf } from "./store/wikiEdit";
import { useBackForward, type View } from "./useBackForward";
import { useWindowClose } from "./useWindowClose";

// Dev only: ?stress=N opens N generated cards that never touch the disk (perf check).
const stressCount = import.meta.env.DEV ? Number(new URLSearchParams(window.location.search).get("stress")) : 0;

const emptyBoard = (name: string, nodes: LoadedBoard["nodes"] = []): LoadedBoard => ({ name, nodes, edges: [], inbox: [], known: new Map(), base: { version: 1, nodes: [], edges: [] }, scan: emptyScan() });
/** Shown while the first board loads at startup: an empty canvas with no text. */
const LOADING = emptyBoard("");

const RENAME_FAILED = "Couldn't rename the board.";
const DELETE_FAILED = "Couldn't move the board to the Trash.";
const BOOT_FAILED = "Couldn't open your boards.";

type Boot = { fs: BoardFs; auto: AutoCommit; boards: BoardRef[]; board: LoadedBoard };
// Once per page: StrictMode runs effects twice, and two stores on one disk would race.
// A failed boot is forgotten, so the next mount (a reload) tries again.
let booting: Promise<Boot> | null = null;
const boot = () =>
  (booting ??= (async () => {
    const disk = await openFs();
    const auto = createAutoCommit(() => commitUserChanges(disk));
    const fs = touching(disk, auto.touched);
    const { boards, open } = await startup(fs);
    // What the last run could not commit (quit from the Dock, a crash) goes in now, before anything new.
    void auto.now();
    return { fs, auto, boards, board: await loadBoard(fs, open) };
  })().catch((e: unknown) => {
    booting = null;
    throw e;
  }));

export default function App() {
  const [fs, setFs] = useState<BoardFs | null>(null);
  // The history's commits of the user's edits: on leaving a board, on quitting, after 5 quiet minutes.
  const autoRef = useRef<AutoCommit | null>(null);
  const [boards, setBoards] = useState<BoardRef[]>([]);
  const [board, setBoard] = useState<LoadedBoard>(() => (stressCount > 0 ? emptyBoard("Stress", stressNodes(stressCount)) : LOADING));
  const saveRef = useRef<(() => Promise<void>) | null>(null);
  // The open page's, set while one shows.
  const pageSaveRef = useRef<(() => Promise<void>) | null>(null);
  // Set while the open board's folder is moved: the Board mounted then must not save to its old name.
  const frozenRef = useRef(false);
  const guard = useMemo<SaveGuard>(() => ({ freeze: () => { frozenRef.current = true; }, thaw: () => { frozenRef.current = false; } }), []);
  // A newly opened board saves again (the effect runs after the old Board has unmounted).
  const [renameStuck, setRenameStuck] = useState(false);
  useEffect(() => { frozenRef.current = false; setRenameStuck(false); }, [board]);
  const [bootFailed, setBootFailed] = useState(false);
  const besideRef = useRef(false);
  // The last board asked for; an older load that finishes late is dropped.
  const wanted = useRef<string | null>(null);

  useEffect(() => {
    if (stressCount > 0) return;
    let live = true;
    boot().then(
      (b) => {
        if (!live) return;
        setFs(b.fs);
        autoRef.current = b.auto;
        setBoards(b.boards);
        setBoard(b.board);
      },
      (e) => {
        console.error("could not open the boards", e);
        if (live) setBootFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  /**
   * Saves the open board, then loads `name`. The open board stays mounted (its edits, autosave
   * and md map intact) until the new one has loaded, so any failure leaves it as it was.
   * Never rejects; resolves to whether the switch happened.
   */
  const switchTo = useCallback(async (name: string): Promise<boolean> => {
    if (!fs) return false;
    wanted.current = name;
    try {
      await pageSaveRef.current?.();
      await saveRef.current?.();
      void autoRef.current?.now();
      if (wanted.current !== name) return false;
      const [next, list] = await Promise.all([loadBoard(fs, name), listBoards(fs)]);
      if (wanted.current !== name) return false;
      await fs.writeState({ ...(await fs.readState()), lastBoard: name });
      setBoards(list);
      setBoard(next);
      // A page beside the board stays; one over it gives way.
      if (!besideRef.current) setPage(null);
      return true;
    } catch (e) {
      console.error(`could not switch to board "${name}"`, e);
      if (wanted.current === name) wanted.current = null;
      return false;
    }
  }, [fs]);

  // A board made or removed outside (Claude's create_board) joins or leaves the list; its order stays as it was otherwise.
  const listed = useRef(boards);
  listed.current = boards;
  useEffect(() => {
    if (!fs) return;
    const check = async () => {
      const dirs = new Set((await fs.list("")).filter((e) => e.isDir && !e.name.startsWith(".")).map((e) => e.name));
      const now = listed.current;
      if (dirs.size === now.length && now.every((b) => dirs.has(b.id))) return;
      setBoards(await listBoards(fs));
    };
    return fs.watch(() => void check().catch((e: unknown) => console.error("could not list the boards", e)));
  }, [fs]);

  // The wiki: the page shown in the board's place, and the left panel's tab.
  // Its commits come at the boards' times: on leaving a page, on quitting, after 5 quiet minutes.
  const pagesAuto = useRef<AutoCommit | null>(null);
  const wiki = useWiki(fs !== null, () => pagesAuto.current?.touched());
  const wikiFs = wiki.fs;
  const commitPagesNow = useCallback(async (message?: string) => {
    if (message === undefined) return pagesAuto.current?.now();
    await commitPages(wikiFs, message).catch((e: unknown) => console.error("could not add to the wiki's history", e));
  }, [wikiFs]);
  useEffect(() => {
    const auto = createAutoCommit(() => commitPages(wikiFs));
    pagesAuto.current = auto;
    return () => auto.cancel();
  }, [wikiFs]);
  // What the last run could not commit goes in now.
  const wikiRoot = wiki.state?.root ?? null;
  useEffect(() => {
    if (wikiRoot) void pagesAuto.current?.now();
  }, [wikiRoot]);
  const [page, setPage] = useState<string | null>(null);
  const [beside, setBesideState] = useState(false);
  besideRef.current = beside && page !== null;
  const pageNow = useRef(page);
  pageNow.current = page;
  // The pages shown beside the board before this one.
  const [trail, setTrail] = useState<string[]>([]);
  const [tab, setTab] = useState<LeftTab>("boards");
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [pageFailed, setPageFailed] = useState(false);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [say, setSay] = useState<NotesUi["say"]>(null);
  useEffect(() => {
    if (!say) return;
    const t = setTimeout(() => setSay(null), 8000);
    return () => clearTimeout(t);
  }, [say]);
  const conflictRef = useRef(false);
  const [frozen, setFrozen] = useState(false);
  /** What was typed on the open page is on disk; false (and "Not saved" shows) when it could not be. */
  const leavePage = useCallback(async (): Promise<boolean> => {
    try {
      const flush = pageSaveRef.current;
      conflictRef.current = false;
      await flush?.();
      setPageFailed(false);
      // Found only now, in this last save: the page stays, so the other version is seen. The next try leaves.
      if (conflictRef.current) return false;
      if (flush) void pagesAuto.current?.now();
      return true;
    } catch (e) {
      console.error("could not save the page", e);
      setPageFailed(true);
      return false;
    }
  }, []);
  /** Runs `f` with everything typed on disk and nothing more typed until it is done. */
  const whileFrozen = useCallback(async (f: () => Promise<void>) => {
    flushSync(() => setFrozen(true));
    try {
      if (await leavePage()) await f();
    } finally {
      setFrozen(false);
    }
  }, [leavePage]);
  const openPage = useCallback(async (path: string) => {
    if (!(await leavePage())) return false;
    setSay((s) => (s?.undo ? s : null)); // an Undo keeps its 8 seconds
    const was = pageNow.current;
    setTrail((t) => (besideRef.current && was !== null && was !== path ? [...t.slice(-30), was] : t));
    setPage(path);
    if (!besideRef.current) setTab("pages");
    return true;
  }, [leavePage]);
  const setBeside = useCallback((on: boolean) => {
    setTrail([]);
    setBesideState(on);
  }, []);
  const openBeside = useCallback(async (path: string) => {
    if (besideRef.current) return openPage(path);
    if (!(await leavePage())) return false;
    setSay((s) => (s?.undo ? s : null));
    setBeside(true);
    setPage(path);
    return true;
  }, [leavePage, openPage, setBeside]);
  const shownBefore = trail.filter((p) => wiki.index?.pages.has(p));
  const backBeside = beside && shownBefore.length > 0 ? () => {
    void leavePage().then((left) => {
      if (!left) return;
      setPage(shownBefore[shownBefore.length - 1]);
      setTrail(shownBefore.slice(0, -1));
    });
  } : null;
  const closePage = useCallback(async () => {
    if (!(await leavePage())) return false;
    setPage(null);
    // The next page opens over the board again, unless it is asked for beside it.
    setBeside(false);
    return true;
  }, [leavePage, setBeside]);
  /** A renamed page keeps its place: on screen, and in Back and Forward. */
  const movedPage = useCallback((from: string, to: string) => {
    const at = (p: string) => (p === from ? to : p);
    setPage((p) => (p === null ? null : at(p)));
    setTrail((t) => t.map(at));
    places.movePage(from, to);
  }, []);
  const toggle = useCallback((key: string) => setToggled((was) => {
    const next = new Set(was);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);
  const notes = useMemo<NotesUi>(() => ({ wiki, page, beside: beside && page !== null, setBeside, openBeside, backBeside, openPage, closePage, saveRef: pageSaveRef, conflictRef, frozen, whileFrozen, failed: pageFailed, setFailed: setPageFailed, ask: setNaming, say, setSay, commit: commitPagesNow, tab, setTab, toggled, toggle }), [wiki, page, beside, trail, setBeside, openBeside, openPage, closePage, frozen, whileFrozen, pageFailed, say, commitPagesNow, tab, toggled, toggle]);
  const onRenamed = (from: string, done: Renamed, text: string) => {
    const to = done.plan.to;
    movedPage(from, to);
    setNaming(null);
    const oldName = wiki.index!.pages.get(from)!.name;
    void commitPagesNow(oldName === pageName(to) ? `Move ${oldName} to ${folderOf(to) || "wiki"}` : `Rename ${oldName} to ${pageName(to)}`);
    const undo = async () => {
      setSay(null);
      if (!fs) return;
      await whileFrozen(async () => {
        const failed = await undoRename(wiki.fs, fs, done);
        movedPage(to, from);
        await wiki.reload();
        void commitPagesNow(oldName === pageName(to) ? `Move ${oldName} back to ${folderOf(from) || "wiki"}` : `Rename ${pageName(to)} back to ${oldName}`);
        const is = folderOf(from) === folderOf(to) ? "The old name is back" : "The page is back where it was";
        setSay({ text: failed.length > 0 ? `${is}, but not in ${failed.join(", ")}` : is });
      });
    };
    setSay({ text, undo: () => void undo().catch((e: unknown) => { console.error("could not undo the rename", e); setSay({ text: "Couldn't undo the rename" }); }) });
  };

  const onDeletePage = async (path: string): Promise<string | null> => {
    let error: string | null = "The page could not be saved first.";
    await whileFrozen(async () => {
      try {
        // An open page is in front of the user as it is; another one has to read as the app last read it.
        const was = await deletePage(wiki.fs, path, path === page ? undefined : wiki.index?.pages.get(path)?.text);
        error = null;
        // Away from a page that is gone, before the list is read again.
        if (path === page) {
          setPage(null);
          setBeside(false);
        }
        setNaming(null);
        await wiki.reload();
        void commitPagesNow(`Delete ${pageName(path)}`);
        const undo = () => void undoDelete(wiki.fs, was).then(async () => {
          await wiki.reload();
          void commitPagesNow(`Restore ${pageName(path)}`);
          setSay({ text: `“${pageName(path)}” is back` });
        }).catch((e: unknown) => { console.error("could not bring the page back", e); setSay({ text: "Couldn't bring the page back. It is in the Trash." }); });
        setSay({ text: `Moved “${pageName(path)}” to the Trash`, undo });
      } catch (e) {
        console.error("could not delete the page", e);
        await wiki.reload().catch(() => {});
        error = e instanceof Error ? e.message : String(e);
      }
    });
    return error;
  };

  const onOpenBoard = useCallback((name: string) => void switchTo(name), [switchTo]);
  const here = useMemo<View | null>(() => (board === LOADING ? null : page === null || beside ? { board: board.name } : { page }), [board, page, beside]);
  const places = useBackForward({
    here,
    exists: (v) => ("page" in v ? !!wiki.index?.pages.has(v.page) : boards.some((b) => b.id === v.board)),
    leave: leavePage,
    async open(v) {
      if ("board" in v && v.board !== board.name) return switchTo(v.board);
      setBeside(false);
      setPage("page" in v ? v.page : null);
      return true;
    },
  });

  const onNewBoard = useCallback(async () => {
    if (!fs) return;
    try {
      const made = await createUntitled(fs, boards);
      if (made.ok && (await switchTo(made.name))) return;
      setBoards(await listBoards(fs));
    } catch (e) {
      console.error("could not create the board", e);
    }
  }, [fs, boards, switchTo]);

  /** Points the wiki's pages at a renamed board. */
  const refsFollow = useRef<(from: string, to: string) => Promise<void>>(async () => {});
  refsFollow.current = async (from, to) => {
    const index = wiki.index;
    if (!index || pagesWith(index.pages.values(), from).length === 0) return;
    let done: { changed: number; failed: string[] } | null = null;
    await whileFrozen(async () => {
      done = await moveRefs(wiki.fs, index, from, to);
      await wiki.reload();
      if (done.changed > 0) void commitPagesNow(`Point pages at board ${to}`);
    }).catch((e: unknown) => console.error("could not update the pages that show the board's cards", e));
    const left = done as { failed: string[] } | null;
    if (!left) setSay({ text: `Pages still show cards of “${from}” under its old name` });
    else if (left.failed.length > 0) setSay({ text: `The old board name is still in ${left.failed.map(pageName).join(", ")}` });
  };
  /** Renames a board (the open one is reopened under the new name). `error`: a text, or null once it is renamed. */
  const renameBoardTo = useCallback(async (id: string, raw: string): Promise<{ error: string | null; name: string }> => {
    if (!fs) return { error: RENAME_FAILED, name: id };
    try {
      const isOpen = id === board.name;
      // A rename is a commit of its own, so the board's history can follow it.
      if (isOpen) await saveRef.current?.();
      await autoRef.current?.now();
      const r = isOpen
        ? await renameOpenBoard(fs, async () => void (await saveRef.current?.()), guard, id, raw, boards)
        : await renameOtherBoard(fs, id, raw, boards);
      if (!r.ok) return { error: renameErrorText(r.error), name: id };
      // A download under way follows its board.
      mediaQueue()?.renamed(id, r.name);
      // Pages that show its cards keep showing them.
      if (r.name !== id) await refsFollow.current(id, r.name);
      void autoRef.current?.now();
      if (isOpen && r.name !== id) {
        if (await switchTo(r.name)) return { error: null, name: r.name };
        // Renamed on disk but not reopened: the open board stays frozen, so show "Not saved" until a board loads.
        setRenameStuck(true);
        setBoards(await listBoards(fs));
        return { error: "Renamed, but couldn't reopen the board.", name: r.name };
      }
      setBoards(await listBoards(fs));
      return { error: null, name: r.name };
    } catch (e) {
      console.error("could not rename the board", e);
      return { error: RENAME_FAILED, name: id };
    }
  }, [fs, board.name, boards, switchTo, guard]);

  const onBoardCounts = useCallback((id: string) => (fs ? boardCounts(fs, id) : Promise.resolve({ cards: 0, notes: 0, comments: 0, frames: 0, drawings: 0, pages: 0, files: 0 })), [fs]);

  /** Moves a board to the Trash (and, if it was open, opens another). `error`: a text, or null once it is in the Trash; `where`: its place there. */
  const trashBoardNamed = useCallback(async (id: string): Promise<{ error: string | null; where: string | null }> => {
    if (!fs) return { error: DELETE_FAILED, where: null };
    try {
      if (id === board.name) await saveRef.current?.();
      await autoRef.current?.now();
      if (id !== board.name) {
        const where = await fs.trashBoard(id);
        void autoRef.current?.now();
        setBoards(await listBoards(fs));
        return { error: null, where };
      }
      // Frozen from before the trash until another board is open: a late autosave would recreate the folder.
      const where = await trashOpenBoard(fs, async () => void (await saveRef.current?.()), guard, id);
      void autoRef.current?.now();
      // From here the board is in the Trash: nothing below may report a failed delete.
      const { opened, rest } = await openNextAfterTrash(fs, id, switchTo);
      if (opened) return { error: null, where };
      // Nothing else opened: the deleted board is still on screen and frozen, so show "Not saved".
      // Never an error line: the dialog must close, its confirm button has nothing left to do.
      setRenameStuck(true);
      setBoards(rest ?? (await listBoards(fs).catch(() => null)) ?? ((prev) => prev.filter((b) => b.id !== id)));
      return { error: null, where };
    } catch (e) {
      console.error("could not move the board to the Trash", e);
      return { error: DELETE_FAILED, where: null };
    }
  }, [fs, board.name, switchTo, guard]);

  // ⌘Z for a rename or a move to the Trash. The ops always reach the newest closures.
  const [boardNote, setBoardNote] = useState<(Said & { at: number; action: "undo" | "redo" | null }) | null>(null);
  const core = useRef({ renameBoardTo, trashBoardNamed });
  core.current = { renameBoardTo, trashBoardNamed };
  const reopen = useRef({ switchTo, fs });
  reopen.current = { switchTo, fs };
  const boardUndo = useMemo(
    () =>
      createBoardUndo({
        rename: async (from, to) => (await core.current.renameBoardTo(from, to)).error,
        trash: async (name) => {
          const r = await core.current.trashBoardNamed(name);
          return r.error !== null ? r.error : r.where !== null ? { where: r.where } : DELETE_FAILED;
        },
        untrash: async (where, name, open) => {
          const { fs: f, switchTo: go } = reopen.current;
          if (!f) return untrashErrorText(name, "");
          try {
            await f.untrashBoard(where, name);
          } catch (e) {
            return untrashErrorText(name, e);
          }
          setBoards(await listBoards(f));
          if (open) await go(name);
          return null;
        },
      }),
    [],
  );
  /** The last rename or Trash move comes first for ⌘Z until the board itself is edited. */
  const actionFirst = useRef(false);
  /** Shows what a board action did, with the way back. */
  const said = (text: string, error = false, action: "undo" | "redo" | null = "undo") => {
    setBoardNote({ text, error, at: Date.now(), action });
  };
  const onRenameBoard = useCallback(async (id: string, raw: string): Promise<string | null> => {
    const r = await renameBoardTo(id, raw);
    if (r.error === null && r.name !== id) {
      boardUndo.record({ kind: "rename", from: id, to: r.name });
      actionFirst.current = true;
      said(`Renamed “${id}” to “${r.name}”`);
    }
    return r.error;
  }, [renameBoardTo, boardUndo]);
  const onDeleteBoard = useCallback(async (id: string): Promise<string | null> => {
    const open = id === board.name;
    const r = await trashBoardNamed(id);
    if (r.error === null && r.where !== null) {
      boardUndo.record({ kind: "trash", name: id, where: r.where, open });
      actionFirst.current = true;
      said(`Moved “${id}” to the Trash`);
    }
    return r.error;
  }, [trashBoardNamed, boardUndo, board.name]);
  /** ⌘Z or ⇧⌘Z when the board has nothing of its own to step; true when a board action took it. */
  const onBoardUndo = useCallback(async (dir: "undo" | "redo"): Promise<boolean> => {
    if (!boardUndo.has(dir)) return false;
    const r = await (dir === "undo" ? boardUndo.undo() : boardUndo.redo());
    if (!r) return false;
    // The step just taken is the newest thing, so the next ⌘Z / ⇧⌘Z goes the same way until the board itself is edited.
    actionFirst.current = !r.error || boardUndo.has("undo");
    said(r.text, r.error, r.error ? null : dir === "undo" ? "redo" : "undo");
    return true;
  }, [boardUndo]);
  useEffect(() => {
    if (!boardNote) return;
    const t = setTimeout(() => setBoardNote(null), 8000);
    return () => clearTimeout(t);
  }, [boardNote]);

  useEffect(() => setMediaFs(fs), [fs]);
  // What cards of any board look like, for the references on pages.
  const [cards, setCards] = useState<RefLooks | null>(null);
  useEffect(() => {
    if (!fs) return;
    const looks = new RefLooks(fs);
    setCards(looks);
    return () => looks.stop();
  }, [fs]);

  // Edit > Undo / Redo in the menu bar.
  useEffect(() => {
    // The browser run (tests) has no menu bar: it presses the same entry by hand.
    if (import.meta.env.DEV && !isTauri()) (window as unknown as { __menuHistory?: typeof menuHistory }).__menuHistory = menuHistory;
    if (!isTauri()) return;
    const listening = listen<string>("menu-history", (e) => menuHistory(e.payload === "redo" ? "redo" : "undo"));
    return () => void listening.then((stop) => stop());
  }, []);
  const { saveStuck, dialogs: closeDialogs } = useWindowClose({
    save: () => Promise.all([saveRef.current?.(), pageSaveRef.current?.()]).then(() => {}),
    commit: () => Promise.all([autoRef.current?.now(), pagesAuto.current?.now()]),
    conflictRef,
  });

  return (
    <>
    {/* Keyed per board: a fresh canvas store, first fit and autosave for every board opened. */}
    <ReactFlowProvider key={board.name}>
      <Board
        board={board}
        boards={boards}
        onOpenBoard={onOpenBoard}
        onRenameBoard={onRenameBoard}
        onDeleteBoard={onDeleteBoard}
        boardNote={boardNote}
        onBoardUndo={onBoardUndo}
        boardActionHas={(dir) => boardUndo.has(dir)}
        boardActionFirst={() => actionFirst.current}
        onBoardEdited={() => {
          actionFirst.current = false;
          // Its button stands for the rename or the Trash move only: once the board is edited it closes (⌘Z still steps back).
          setBoardNote((n) => (n?.action ? null : n));
        }}
        onBoardCounts={onBoardCounts}
        onNewBoard={() => void onNewBoard()}
        canBack={places.canBack}
        canForward={places.canForward}
        onBack={places.back}
        onForward={places.forward}
        notes={notes}
        cards={cards}
        saveRef={saveRef}
        frozenRef={frozenRef}
        fs={board === LOADING || stressCount > 0 ? null : fs}
        notSaved={saveStuck || renameStuck}
        notice={bootFailed && board === LOADING ? BOOT_FAILED : undefined}
      />
    </ReactFlowProvider>
    {closeDialogs}
    {naming && fs && wiki.index && (
      <PageDialogs
        naming={naming}
        wiki={wiki}
        boards={fs}
        flush={async () => { if (!(await leavePage())) throw new Error("The page could not be saved first."); }}
        onMade={(path, note) => {
          setNaming(null);
          void commitPagesNow(`Add ${pageName(path)}`);
          const { pieces, beside: aside, then } = naming.what === "new" ? naming : {};
          if (pieces) putOn(path, pieces);
          // What it is joined to goes on first, so the page opens with it.
          void Promise.resolve(then?.(path)).then(() => (aside ? openBeside(path) : openPage(path))).then(() => note && setSay({ text: note }));
        }}
        onRenamed={onRenamed}
        onDelete={onDeletePage}
        onClose={() => setNaming(null)}
      />
    )}
    </>
  );
}
