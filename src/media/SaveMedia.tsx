// The Save media window (M13, look A). Opened by a press: only then is the page read.

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../board/icons";
import { isolateModalKey } from "../board/uiState";
import { copyText } from "../board/mcpInfo";
import { lengthText } from "../video/playback";
import { asProblem, type Format, type Item, type MediaHost, type Problem, type Request } from "./host";
import { BIG, bigWords, expectedBytes, FIRST_RES, isSound, missingTools, problemWords, qualityLabel, type Said, sizeLine, sizeText, SOUND_FORMATS, VIDEO_FORMATS } from "./words";
import "./media.css";

type Props = {
  host: MediaHost;
  /** The page's address. */
  url: string;
  /** The page's title, for media that have none of their own. */
  pageTitle: string;
  /** The page card's picture, or "". */
  picture: string;
  onSave(title: string, request: Request): void;
  onClose(): void;
};

type State =
  | { at: "reading" }
  | { at: "stop"; said: Said; retry: string }
  | { at: "choose"; items: Item[] }
  | { at: "big"; items: Item[]; said: Said; title: string; request: Request };

const KEY = "tastenote.media";
type Choice = { video: Format; sound: Format; res: number | null; soundOnly: boolean };
const FIRST: Choice = { video: "mp4", sound: "mp3", res: null, soundOnly: false };

/** The last format and quality used. */
function remembered(): Choice {
  try {
    return { ...FIRST, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Choice>) };
  } catch {
    return FIRST;
  }
}

export function SaveMedia({ host, url, pageTitle, picture, onSave, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>({ at: "reading" });
  const [choice, setChoice] = useState(remembered);
  const [picked, setPicked] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const free = useRef<number | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // Read the page; closing or trying again ends the reading that is under way.
  useEffect(() => {
    let live = true;
    const job = `info-${Date.now()}-${attempt}`;
    let reading = false;
    setState({ at: "reading" });
    const stop = (p: Problem) => ({ at: "stop" as const, said: problemWords(p), retry: "Try again" });
    void (async () => {
      const have = await host.tools();
      free.current = have.free;
      const missing = missingTools(have);
      if (!live) return;
      if (missing) return setState({ at: "stop", said: missing, retry: "Check again" });
      reading = true;
      const items = await host.info(job, url);
      reading = false;
      if (live) {
        setPicked(Math.max(0, items.findIndex((i) => !i.drm && !i.live)));
        setState({ at: "choose", items });
      }
    })().catch((e: unknown) => {
      reading = false;
      if (live) setState(stop(asProblem(e)));
    });
    return () => {
      live = false;
      if (reading) void host.cancel(job).catch(() => {});
    };
  }, [host, url, attempt]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      // The board's window shortcuts must not act behind the window.
      isolateModalKey(e);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close.current();
      } else if (e.key === "Tab") {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select") ?? [])];
        if (items.length === 0) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1;
        e.preventDefault();
        items[next].focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (before?.isConnected) before.focus();
    };
  }, []);

  // The window's main button takes the keys as soon as there is one.
  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>(".sm-go") ?? ref.current)?.focus();
  }, [state.at]);

  const change = useCallback((more: Partial<Choice>) => {
    setChoice((c) => {
      const next = { ...c, ...more };
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const items = state.at === "choose" ? state.items : [];
  const item = items[picked];
  const soundOnly = item ? !item.hasVideo || choice.soundOnly : choice.soundOnly;
  const format = soundOnly ? choice.sound : choice.video;
  const bytes = item ? expectedBytes(item, format, choice.res) : null;

  const save = () => {
    if (!item || item.drm || item.live) return;
    const request: Request = { url, index: item.index, format, res: isSound(format) ? null : choice.res, expect: bytes, bigOk: false };
    const title = item.title.trim() || pageTitle;
    if (bytes !== null && bytes > BIG) return setState({ at: "big", items, said: bigWords({ bytes }, free.current), title, request });
    onSave(title, request);
  };

  const qualities = item?.qualities ?? [];
  const levels = [null, ...qualities.map((q) => q.res).filter((r) => r !== FIRST_RES)];
  if (choice.res !== null && !levels.includes(choice.res)) levels.push(choice.res);

  return (
    <div className="dialog-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="sm" role="dialog" aria-modal="true" aria-labelledby="sm-title" tabIndex={-1}>
        <div className="sm-head">
          <h2 id="sm-title">Save media</h2>
          <button type="button" className="sm-x" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>

        {state.at === "reading" && (
          <>
            <p className="sm-reading" role="status">Reading the page…</p>
            <div className="sm-foot"><span className="sm-note" /><button type="button" className="sm-b" onClick={onClose}>Cancel</button></div>
          </>
        )}

        {(state.at === "stop" || state.at === "big") && (
          <>
            <div className="sm-said" role="alert">
              <b>{state.said.title}</b>
              <p>{state.said.body}</p>
            </div>
            {state.said.command && (
              <div className="sm-cmd">
                <code>{state.said.command}</code>
                <button type="button" className="sm-b" onClick={() => void copyText(state.said.command!).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
              </div>
            )}
            <div className="sm-foot is-end">
              <button type="button" className="sm-b" onClick={onClose}>{state.at === "big" ? "Cancel" : "Close"}</button>
              {state.at === "big" ? (
                <button type="button" className="sm-b sm-go" onClick={() => onSave(state.title, { ...state.request, bigOk: true })}>Download anyway</button>
              ) : (
                <button type="button" className="sm-b sm-go" onClick={() => { setCopied(false); setAttempt((n) => n + 1); }}>{state.retry}</button>
              )}
            </div>
          </>
        )}

        {state.at === "choose" && item && (
          <>
            {items.length > 1 ? (
              <div className="sm-list" role="radiogroup" aria-label="Media on this page">
                {items.map((m, i) => (
                  <label key={i} className={i === picked ? "sm-row is-on" : "sm-row"}>
                    <input type="radio" name="sm-media" checked={i === picked} disabled={m.drm || m.live} onChange={() => setPicked(i)} />
                    <span className="sm-thumb" aria-hidden="true"><Icon name={m.hasVideo ? "video" : "audio"} /></span>
                    <span className="sm-name">{m.title || `Media ${i + 1}`}</span>
                    <span className="sm-len">{m.drm ? "protected" : m.live ? "live" : m.duration === null ? "unknown" : lengthText(m.duration)}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div className="sm-media">
                <span className="sm-thumb">{picture ? <img src={picture} alt="" /> : <Icon name={item.hasVideo ? "video" : "audio"} />}</span>
                <div>
                  <b>{item.title || pageTitle}</b>
                  <span>{siteName(url)}</span>
                  <span>{`Length ${item.duration === null ? "unknown" : lengthText(item.duration)}, ${bytes === null ? "size unknown" : `about ${sizeText(bytes)}`}`}</span>
                </div>
              </div>
            )}
            <div className="sm-opts">
              <span id="sm-save">Save</span>
              <Seg label="sm-save" items={[["video", "Video"], ["sound", "Sound"]]} value={soundOnly ? "sound" : "video"} off={item.hasVideo ? [] : ["video"]} onPick={(v) => change({ soundOnly: v === "sound" })} />
              <span id="sm-format">Format</span>
              <Seg label="sm-format" items={soundOnly ? SOUND_FORMATS : VIDEO_FORMATS} value={format} onPick={(v) => change(soundOnly ? { sound: v as Format } : { video: v as Format })} />
              {!soundOnly && (
                <>
                  <label htmlFor="sm-quality">Quality</label>
                  <div className="sm-select">
                    <select id="sm-quality" value={choice.res ?? ""} onChange={(e) => change({ res: e.target.value === "" ? null : Number(e.target.value) })}>
                      {levels.map((r) => <option key={r ?? "first"} value={r ?? ""}>{qualityLabel(r, format, qualities)}</option>)}
                    </select>
                    <Icon name="chev" />
                  </div>
                </>
              )}
            </div>
            <div className="sm-foot">
              <span className="sm-note">{sizeLine(items, bytes)}</span>
              <button type="button" className="sm-b" onClick={onClose}>Cancel</button>
              <button type="button" className="sm-b sm-go" onClick={save}>Save</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const siteName = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

function Seg({ label, items, value, off = [], onPick }: { label: string; items: [string, string][]; value: string; off?: string[]; onPick(v: string): void }) {
  return (
    <div className="sm-seg" role="group" aria-labelledby={label}>
      {items.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} disabled={off.includes(v)} onClick={() => onPick(v)}>{text}</button>
      ))}
    </div>
  );
}
