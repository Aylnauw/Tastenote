/** What makes an address one page: protocol, host, path (a last slash aside) and query; the #part does not count. */
const key = (s: string) => {
  const u = new URL(s);
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}${u.search}`;
};

export function samePage(a: string, b: string): boolean {
  try {
    return key(a) === key(b);
  } catch {
    return false;
  }
}

/** The site's name as a card shows it. */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
