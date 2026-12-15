import type { Version } from "../store/history";
import { whenText } from "./uiState";

export type HistoryDay<V = Version> = { day: string; rows: { version: V; time: string }[] };

/** whenText's "<day>, <time>" in two. */
const split = (at: string, now: Date) => {
  const [day = "", time = ""] = whenText(at, now).split(", ");
  return { day, time };
};

/** "Today 14:05", "2 Nov 08:00". */
export const versionWhen = (at: string, now = new Date()): string => {
  const { day, time } = split(at, now);
  return `${day} ${time}`;
};

/** Versions as the list shows them: by day, in the order given. */
export function historyDays<V extends { at: string }>(versions: V[], now = new Date()): HistoryDay<V>[] {
  const out: HistoryDay<V>[] = [];
  for (const version of versions) {
    const { day, time } = split(version.at, now);
    if (out[out.length - 1]?.day !== day) out.push({ day, rows: [] });
    out[out.length - 1].rows.push({ version, time });
  }
  return out;
}
