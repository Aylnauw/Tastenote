import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Opens a web address in the user's browser; anything that is not one is left alone. */
export function openInBrowser(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  if (isTauri()) void openUrl(url).catch((e: unknown) => console.error("could not open the link", e));
  else window.open(url, "_blank", "noopener");
}
