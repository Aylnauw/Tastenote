import { useEffect, useMemo, useRef, useState } from "react";
import { isComposingKey, isolateModalKey } from "../board/uiState";
import { type ChromeHost, type ChromeProfile, type ChromeSite, chromeError, copiedText, siteRows } from "./chrome";
import "./web.css";

/** More rows than this are found by typing. */
const SHOWN = 200;

type Props = {
  host: ChromeHost;
  /** The links on the boards: their sites come first. */
  links: readonly string[];
  /** Those sites' cookies are in now: pages of theirs that are open load again. */
  onCopied(sites: string[]): void;
  onClose(): void;
};

/** Picks the sites whose logins are copied from Chrome. Nothing is picked at first. */
export function ChromeLogins({ host, links, onCopied, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [profiles, setProfiles] = useState<ChromeProfile[]>([]);
  const [profile, setProfile] = useState<string | null>(null);
  const [sites, setSites] = useState<ChromeSite[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector("input")?.focus();
    let live = true;
    host.profiles().then(
      (all) => { if (live) { setProfiles(all); setProfile(all[0]?.id ?? null); } },
      (e: unknown) => live && setError(chromeError(e)),
    );
    return () => {
      live = false;
      if (before?.isConnected) before.focus();
    };
  }, [host]);

  useEffect(() => {
    if (profile === null) return;
    let live = true;
    setSites(null);
    setPicked(new Set());
    setError(null);
    host.sites(profile).then((s) => live && setSites(s), (e: unknown) => live && setError(chromeError(e)));
    return () => {
      live = false;
    };
  }, [host, profile]);

  // The button that was pressed is gone or off: the keyboard stays in the dialog.
  useEffect(() => {
    if (done || error) ref.current?.querySelector<HTMLElement>(".login-main:not(:disabled), .dialog-btn:not(:disabled)")?.focus();
  }, [done, error]);

  const rows = useMemo(() => siteRows(sites ?? [], links, query, picked), [sites, links, query, picked]);
  const toggle = (site: string) => setPicked((was) => {
    const next = new Set(was);
    if (!next.delete(site)) next.add(site);
    return next;
  });

  const copy = async () => {
    if (working || profile === null || picked.size === 0) return;
    setWorking(true);
    setError(null);
    try {
      const all = [...picked];
      const r = await host.copy(profile, all);
      setDone(copiedText(r));
      if (r.cookies > 0) onCopied(all);
    } catch (e) {
      setError(chromeError(e));
    } finally {
      setWorking(false);
    }
  };

  // On the document: a click on plain words leaves nothing in the dialog with the keyboard.
  const now = useRef({ working, onClose });
  now.current = { working, onClose };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const inside = !!ref.current?.contains(e.target as Node);
      // A key typed in the dialog goes on to its field; the board's shortcuts must not hear any.
      if (!inside) isolateModalKey(e);
      if (isComposingKey(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!now.current.working) now.current.onClose();
      } else if (e.key === "Tab") {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled)") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);

  return (
    <div className="dialog-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !working) onClose(); }}>
      <div ref={ref} className="dialog logins" role="dialog" aria-modal="true" aria-labelledby="login-title" onKeyDown={(e) => isolateModalKey(e)}>
        <h2 id="login-title">Import logins from Chrome</h2>
        {done ? <p role="status">{done}</p> : (
          <>
            <p>Pick the sites to be signed in to here. Their cookies are copied once. Passwords are not read, and Chrome is not changed.</p>
            <div className="login-find">
              <input type="text" aria-label="Find a site" placeholder="Find a site" spellCheck={false} disabled={working} value={query} onChange={(e) => setQuery(e.target.value)} />
              {profiles.length > 1 && (
                <select aria-label="Chrome profile" disabled={working} value={profile ?? ""} onChange={(e) => setProfile(e.target.value)}>
                  {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
            <div className="login-list" role="group" aria-label="Sites">
              {rows.slice(0, SHOWN).map((r) => (
                <label key={r.site}>
                  <input type="checkbox" checked={picked.has(r.site)} disabled={working} onChange={() => toggle(r.site)} />
                  <span title={r.site}>{r.site}</span>
                  {r.used && <em>On your boards</em>}
                </label>
              ))}
              {rows.length > SHOWN && <p>{rows.length - SHOWN} more. Type to find them.</p>}
              {rows.length === 0 && <p>{sites ? "Nothing matches." : error ? "" : "Reading the list of sites…"}</p>}
            </div>
            {working && <p role="status">If macOS asks, allow Tastenote to use Chrome's key.</p>}
          </>
        )}
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {!done && <span className="login-count">{picked.size > 0 ? `${picked.size} picked` : ""}</span>}
          {!done && <button type="button" className="dialog-btn" disabled={working} onClick={onClose}>Cancel</button>}
          <button type="button" className="dialog-btn login-main" disabled={!done && (working || picked.size === 0)} onClick={done ? onClose : () => void copy()}>{done ? "Done" : working ? "Importing…" : "Import"}</button>
        </div>
      </div>
    </div>
  );
}
