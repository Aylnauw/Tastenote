// What is said in the selected video or sound (M14, look B): the right panel made wider. Make one,
// read it, jump by its lines, find and copy. The board shows it for one card (`key` is its id).

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "../board/icons";
import { copyText } from "../board/mcpInfo";
import { PopMenu } from "../board/PopMenu";
import { isComposingKey } from "../board/uiState";
import { today } from "../ingest/rules";
import type { BoardFs } from "../store/fs";
import { isLanguage, type Language, LANGUAGES, languageName, type Line, parseTranscript, speechWords, stamp, type Transcript, TRANSCRIPTS_DIR, transcriptName } from "../store/transcript";
import { lengthText } from "../video/playback";
import type { Playback } from "../video/PlaybackContext";
import type { SpeechState } from "./host";
import { appSpeech, downloadKey, jobKey, type SpeechJobsState } from "./jobs";
import { fold, nfc } from "../store/text";
import "./speech.css";

type Props = {
  board: string;
  card: { id: string; name: string; file: string; missing?: boolean };
  fs: BoardFs | null;
  /** The names in the board's "Transcripts" folder. */
  names: ReadonlySet<string>;
  playback: Playback;
  onClose: () => void;
};

const NONE: SpeechJobsState = { jobs: new Map(), failed: new Map(), saved: new Map() };
const never = () => () => {};
/** How far down each transcript was read, so that a look at the pins or the file's details keeps the place. */
const places = new Map<string, number>();

/** The line being heard at `t`: the last to have started, until the next or a second after it ends. */
export function lineAt(lines: readonly Line[], t: number): number {
  let out = -1;
  for (let i = 0; i < lines.length && lines[i].s <= t + 0.05; i++) out = i;
  return out >= 0 && t <= Math.max(lines[out].e + 1, lines[out + 1]?.s ?? 0) ? out : -1;
}

export function TranscriptPanel({ board, card, fs, names, playback, onClose }: Props) {
  const speech = appSpeech();
  const state = useSyncExternalStore(speech?.jobs.subscribe ?? never, speech?.jobs.get ?? (() => NONE));
  const key = jobKey(board, card.file);
  const fresh = state.saved.get(key);
  const name = transcriptName(fresh ? [...names, fresh] : names, card.file);
  useEffect(() => {
    if (fresh && names.has(fresh)) speech?.jobs.seen(key);
  }, [fresh, names, key, speech]);

  // The newest file's text; `transcript` is null when it is not wholly a transcript.
  const [read, setRead] = useState<{ name: string; transcript: Transcript | null } | null>(null);
  useEffect(() => {
    if (!fs || name === undefined) return void setRead(null);
    let live = true;
    fs.readText(`${board}/${TRANSCRIPTS_DIR}/${name}`).then(
      (text) => live && setRead({ name, transcript: text === null ? null : parseTranscript(text) }),
      (e: unknown) => console.error("could not read the transcript", e),
    );
    return () => {
      live = false;
    };
  }, [fs, board, name]);
  const transcript = read && name !== undefined ? read.transcript : null;
  const loading = name !== undefined && read === null;

  const [language, setLanguage] = useState<Language>("en-US");
  useEffect(() => {
    let live = true;
    void fs?.readState().then((s) => live && isLanguage(s.speechLanguage) && setLanguage(s.speechLanguage));
    return () => {
      live = false;
    };
  }, [fs]);
  const pick = (l: Language) => {
    setLanguage(l);
    if (failed) setAgain(true);
    speech?.jobs.clear(key);
    void fs?.readState().then((s) => fs.writeState({ ...s, speechLanguage: l })).catch((e: unknown) => console.error("could not remember the language", e));
  };

  const job = state.jobs.get(key);
  const download = state.jobs.get(downloadKey(language));
  const failed = state.failed.get(key);
  const downloadFailed = state.failed.get(downloadKey(language));
  const [again, setAgain] = useState(false);
  // A new transcript arrived: show it.
  useEffect(() => setAgain(false), [name]);

  // Whether the language is on this Mac; asked again once a download ends.
  const [have, setHave] = useState<{ language: Language; state: SpeechState } | null>(null);
  const downloading = !!download;
  useEffect(() => {
    if (!speech) return;
    let live = true;
    speech.host.state(language).then(
      (s) => live && setHave({ language, state: s }),
      (e: unknown) => console.error("could not ask about the language", e),
    );
    return () => {
      live = false;
    };
  }, [speech?.host, language, downloading]);
  const hostState = have?.language === language ? have.state : undefined;

  const start = () => {
    speech?.jobs.clear(key);
    speech?.jobs.transcribe(board, card.file, language);
  };

  // A failed try shows why, also after the panel was closed and opened again.
  const reading = !job && !again && !failed && !!transcript;
  const keep = () => {
    speech?.jobs.clear(key);
    setAgain(false);
  };
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  const lines = transcript?.lines ?? [];
  const q = fold(query.trim());
  const found = useMemo(() => (q ? lines.flatMap((l, i) => (fold(l.text).includes(q) ? [i] : [])) : []), [lines, q]);
  useEffect(() => setHit(0), [q]);
  const list = useRef<HTMLOListElement>(null);
  const row = (i: number) => list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`);
  const place = `${key}\n${name ?? ""}`;
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = places.get(place) ?? 0;
  }, [place, reading]);
  const hitLine = found[Math.min(hit, found.length - 1)];
  useEffect(() => {
    if (hitLine !== undefined) row(hitLine)?.scrollIntoView({ block: "nearest" });
  }, [hitLine, q]);

  // The line being heard. The playback object changes as cards play; the loop reads the latest.
  const play = useRef(playback);
  play.current = playback;
  const [now, setNow] = useState(-1);
  useEffect(() => {
    if (!reading) return void setNow(-1);
    let frame = 0;
    const tick = () => {
      const t = play.current.time(card.id);
      setNow(t === null ? -1 : lineAt(lines, t));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [reading, transcript, card.id]);
  useEffect(() => {
    // While it plays the line stays in view; a search, or a paused card, is left where the reader is.
    if (now >= 0 && !q && play.current.playingId === card.id) row(now)?.scrollIntoView({ block: "nearest" });
  }, [now]);

  const [copied, setCopied] = useState<number | "all" | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const t = setTimeout(() => setCopied(null), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (what: number | "all", text: string) => void copyText(text).then((ok) => ok && setCopied(what));
  const allText = () => lines.map((l) => l.text).join("\n");

  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [focusRow, setFocusRow] = useState(0);
  const toRow = (i: number) => {
    const to = Math.max(0, Math.min(lines.length - 1, i));
    setFocusRow(to);
    row(to)?.focus();
  };
  const jump = (i: number) => {
    setFocusRow(i);
    if (!card.missing) playback.jump(card.id, lines[i].s);
  };
  const onLineKey = (e: React.KeyboardEvent, i: number) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      toRow(i + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      jump(i);
    } else if ((e.metaKey || e.ctrlKey) && e.code === "KeyC" && !window.getSelection()?.toString()) {
      e.preventDefault();
      copy(i, lines[i].text);
    }
  };

  const find = useRef<HTMLInputElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    if (isComposingKey(e.nativeEvent)) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyF" && find.current) {
      e.preventDefault();
      e.stopPropagation();
      find.current.select();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery("");
      else if ((again || failed) && transcript) keep();
      else onClose();
    }
  };

  const hours = lines.length > 0 && lines[lines.length - 1].s >= 3600;
  const seg = (
    <div className="tx-seg" role="radiogroup" aria-label="Language">
      {LANGUAGES.map((l) => (
        <button key={l.id} type="button" role="radio" aria-checked={language === l.id} onClick={() => pick(l.id)}>
          {l.name}
        </button>
      ))}
    </div>
  );
  const progress = (doing: string, at: number, cancel: string) => (
    <>
      <div className="tx-row">
        <span className="tx-grow" role="status">{doing}</span>
        <span className="tx-dim">{Math.round(at * 100)}%</span>
      </div>
      <div className="tx-bar" role="progressbar" aria-label={doing} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at * 100)}>
        <i style={{ width: `${at * 100}%` }} />
      </div>
      <div className="tx-row">
        <button type="button" className="tx-btn" onClick={() => speech?.jobs.cancel(cancel)}>Cancel</button>
      </div>
    </>
  );

  /** What shows while there is no transcript to read. */
  const before = () => {
    if (job) return progress(`Transcribing in ${languageName(job.language)}…`, job.at, key);
    if (download) return progress(`Downloading ${languageName(language)}…`, download.at, downloadKey(language));
    if (loading) return null;
    const unreadable = read && !read.transcript;
    const back = (again || failed) && transcript && (
      <button type="button" className="tx-btn wide" onClick={keep}>Keep the current transcript</button>
    );
    if (card.missing) return <p className="tx-note bad" role="alert">{speechWords("missing")}</p>;
    if (!speech) return <p className="tx-note">Transcripts are made in the app.</p>;
    if (hostState === "old" || hostState === "unsupported") return <><p className="tx-note bad" role="alert">{speechWords(hostState, language)}</p>{seg}{back}</>;
    if (hostState === "download" || failed?.code === "language") {
      return (
        <>
          {seg}
          <div className="tx-note" role={downloadFailed ? "alert" : undefined}>
            {downloadFailed && <span>{downloadFailed.code === "failed" ? "The download did not finish." : speechWords(downloadFailed.code, language)}</span>}
            <span>{languageName(language)} is not on this Mac yet. Apple provides it, and its size is not known before downloading.</span>
            <button type="button" className="tx-btn go" onClick={() => { speech.jobs.clear(key); speech.jobs.download(language); }}>
              <Icon name="down" />
              Download {languageName(language)}
            </button>
          </div>
          {back}
        </>
      );
    }
    return (
      <>
        {seg}
        {failed && <p className="tx-note bad" role="alert">{failed.code === "tools" ? <>This file type needs ffmpeg. Install it with: <code>brew install ffmpeg</code></> : speechWords(failed.code, failed.language)}</p>}
        {unreadable && !failed && <p className="tx-note">The transcript file here can't be read. It is left as it is.</p>}
        <button type="button" className={failed ? "tx-btn wide" : "tx-btn go wide"} onClick={start}>{failed ? "Try again" : "Transcribe"}</button>
        {back}
        {!failed && <div className="tx-dim">Runs on this Mac. Nothing is sent anywhere.</div>}
      </>
    );
  };

  // A button that was pressed goes away with its view (Transcribe, Cancel): the keys stay in the panel.
  const panel = useRef<HTMLElement>(null);
  const hasKeys = useRef(false);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!hasKeys.current || !el || el.contains(document.activeElement)) return;
    (el.querySelector<HTMLElement>(".tx-body > button, .tx-body .tx-note button, .tx-body > .tx-row > button, .tx-line[tabindex='0']") ?? el).focus({ preventScroll: true });
  });

  const marked = (text: string, on: boolean) => {
    if (!q) return text;
    const t = nfc(text);
    const low = t.toLowerCase();
    const parts: React.ReactNode[] = [];
    let from = 0;
    for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, from)) {
      parts.push(t.slice(from, at), <mark key={at} className={on ? "on" : undefined}>{t.slice(at, at + q.length)}</mark>);
      from = at + q.length;
    }
    parts.push(t.slice(from));
    return parts;
  };

  return (
    <aside
      ref={panel}
      className="right tx"
      aria-label="Transcript"
      tabIndex={-1}
      onKeyDown={onKey}
      onFocus={() => (hasKeys.current = true)}
      // Moving elsewhere gives the keys away; a removed button reports no new place.
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && (hasKeys.current = false)}
    >
      <div className="tx-head">
        <div className="tx-row">
          <span className="tx-name" title={card.name}>{card.name}</span>
          <button type="button" className="tx-btn ico" aria-label="Close the transcript" title="Close (Esc)" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {reading && (
          <div className="tx-row">
            <label className="tx-find">
              <Icon name="search" />
              <input
                ref={find}
                type="text"
                aria-label="Find in transcript"
                placeholder="Find in transcript"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing || found.length === 0) return;
                  e.preventDefault();
                  setHit((h) => (h + (e.shiftKey ? found.length - 1 : 1)) % found.length);
                }}
              />
              {q && <small role="status">{found.length ? `${Math.min(hit, found.length - 1) + 1} of ${found.length}` : "None"}</small>}
            </label>
            <button type="button" className="tx-btn" onClick={() => copy("all", allText())}>
              <Icon name={copied === "all" ? "check" : "copy"} />
              {copied === "all" ? "Copied" : "Copy all"}
            </button>
            <button type="button" className="tx-btn ico" aria-label="More" title="More" onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}>
              <Icon name="more" />
            </button>
          </div>
        )}
      </div>
      {reading ? (
        <>
          <ol ref={list} className="tx-lines" onScroll={(e) => places.set(place, e.currentTarget.scrollTop)}>
            {lines.map((l, i) => (
              <li
                key={i}
                data-i={i}
                className={`tx-line${i === now ? " now" : ""}${hours ? " has-hours" : ""}`}
                role="button"
                tabIndex={i === Math.min(focusRow, lines.length - 1) ? 0 : -1}
                aria-current={i === now ? "true" : undefined}
                onClick={() => !window.getSelection()?.toString() && jump(i)}
                onKeyDown={(e) => onLineKey(e, i)}
              >
                <time>{lengthText(l.s)}</time>
                <span>{marked(l.text, i === hitLine)}</span>
                <button
                  type="button"
                  className="tx-copy"
                  tabIndex={-1}
                  aria-label={`Copy the line at ${lengthText(l.s)}`}
                  title="Copy the line (⌘C)"
                  onClick={(e) => {
                    e.stopPropagation();
                    copy(i, l.text);
                  }}
                >
                  <Icon name={copied === i ? "check" : "copy"} />
                </button>
              </li>
            ))}
          </ol>
          <div className="tx-foot">
            {transcript.by === "claude" && <span className="tx-claude" aria-hidden="true">C</span>}
            <span>
              {languageName(transcript.language)}
              {transcript.by === "claude" ? " · made by Claude · " : " · made "}
              {transcript.made === today() ? "today" : transcript.made}
            </span>
            <button type="button" className="tx-again" onClick={() => { speech?.jobs.clear(key); setAgain(true); }}>Make again…</button>
          </div>
        </>
      ) : (
        <div className="tx-body">{before()}</div>
      )}
      {menu && (
        <PopMenu
          anchor={menu}
          label="Transcript"
          onClose={() => setMenu(null)}
          items={[
            { label: "Copy with times", onSelect: () => copy("all", lines.map((l) => `${stamp(l.s)} ${l.text}`).join("\n")) },
            { label: "Make again…", onSelect: () => { speech?.jobs.clear(key); setAgain(true); } },
          ]}
        />
      )}
    </aside>
  );
}
