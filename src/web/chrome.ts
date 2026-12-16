// Logins from Chrome (src-tauri/src/chrome.rs). The page only ever sees the names of sites and how many
// cookies there are, never a cookie. A test stands one in by setting `window.__tastenoteChrome`.

import { invoke, isTauri } from "@tauri-apps/api/core";

export type ChromeProfile = { id: string; name: string };
export type ChromeSite = { site: string; cookies: number };
/** `unread`: cookies of those sites that could not be read. */
export type Copied = { sites: number; cookies: number; unread: number };

export interface ChromeHost {
  /** The profile used last comes first. */
  profiles(): Promise<ChromeProfile[]>;
  /** The site used last comes first. */
  sites(profile: string): Promise<ChromeSite[]>;
  /** macOS asks the user before this goes on. */
  copy(profile: string, sites: string[]): Promise<Copied>;
}

const tauriChrome: ChromeHost = {
  profiles: () => invoke("chrome_profiles"),
  sites: (profile) => invoke("chrome_sites", { profile }),
  copy: (profile, sites) => invoke("chrome_import", { profile, sites }),
};

export function chromeHost(): ChromeHost | null {
  if (typeof window === "undefined") return null;
  if (isTauri()) return tauriChrome;
  return (window as { __tastenoteChrome?: ChromeHost }).__tastenoteChrome ?? null;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/** Whether the page at `url` belongs to `site` ("example.com"). */
export function onSite(url: string, site: string): boolean {
  const host = hostOf(url);
  return host === site || host.endsWith(`.${site}`);
}

export type SiteRow = ChromeSite & { /** A link on a board goes there. */ used: boolean };

/** The sites whose name holds `query`, those the boards link to first; then the picked ones it leaves out, so all that will be copied is in view. */
export function siteRows(sites: readonly ChromeSite[], links: readonly string[], query: string, picked: ReadonlySet<string> = new Set()): SiteRow[] {
  const q = query.trim().toLowerCase();
  const hosts = [...new Set(links.map(hostOf).filter(Boolean))];
  const rows = sites.map((s) => ({ ...s, used: hosts.some((h) => h === s.site || h.endsWith(`.${s.site}`)) }));
  const found = rows.filter((r) => r.site.includes(q));
  return [...found.filter((r) => r.used), ...found.filter((r) => !r.used), ...rows.filter((r) => !r.site.includes(q) && picked.has(r.site))];
}

/** What went wrong, in words. */
export function chromeError(e: unknown): string {
  const code = e instanceof Error ? e.message : String(e);
  if (code === "no-chrome") return "No Chrome logins were found on this Mac.";
  if (code === "denied") return "macOS did not let Tastenote read Chrome's key, so nothing was copied. Try again and allow it when macOS asks.";
  return "Couldn't read Chrome's cookies. Nothing was copied.";
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function copiedText({ sites, cookies, unread }: Copied): string {
  const first = cookies === 0 ? "No cookies could be copied." : `Copied ${count(cookies, "cookie")} from ${count(sites, "site")}.`;
  return unread > 0 && cookies > 0 ? `${first} ${count(unread, "cookie")} couldn't be read.` : first;
}
