// AUTHORED-BY Claude Opus 5.6
import { type MediaEntry, type MediaKind, validateEntry } from "@jeswr/solid-media-log";

/** Books are counted in pages and series in episodes; films and games are not counted. */
export function progressUnitFor(kind: MediaKind): MediaEntry["progressUnit"] {
  return kind === "book" ? "page" : kind === "tv" || kind === "episode" ? "episode" : undefined;
}
/** How far one tap moves it on. */
export const progressStep = (kind: MediaKind) => (kind === "book" ? 10 : 1);

const of = (total: number | undefined) => (total === undefined ? "" : ` of ${total}`);
/** Where someone is in an item, when that was recorded: "Page 106 of 312", "S2 E5 of 8". */
export function progressLabel(entry: MediaEntry): string | undefined {
  const { progress, progressUnit, progressTotal, season } = entry;
  if (season !== undefined && progressUnit === "episode")
    return progress ? `S${season} E${progress}${of(progressTotal)}` : `Season ${season}`;
  if (progress === undefined) return undefined;
  const name =
    progressUnit === "page" ? "Page" : progressUnit === "episode" ? "Episode" : "Progress";
  return `${name} ${progress}${of(progressTotal)}`;
}
/** The same in full words, to be read out: "season 2, episode 5 of 8". */
export function progressWords(entry: MediaEntry): string | undefined {
  const { progress, progressTotal, season } = entry;
  const label = progressLabel(entry);
  return label?.startsWith("S") && progress
    ? `season ${season}, episode ${progress}${of(progressTotal)}`
    : label?.toLocaleLowerCase();
}
/** How much of it that is, in whole percents; 100 only once the end is reached. */
export function progressPercent({ progress = 0, progressTotal }: MediaEntry): number | undefined {
  return progressTotal ? Math.min(100, Math.floor((progress / progressTotal) * 100)) : undefined;
}
export const atEnd = (entry: MediaEntry) => progressPercent(entry) === 100;

/** A step on, to the end at most, or a step back. */
export function stepped(entry: MediaEntry, steps: 1 | -1): number {
  const { kind, progress = 0, progressTotal } = entry;
  const next = Math.max(0, progress + steps * progressStep(kind));
  return steps > 0 && progressTotal ? Math.max(progress, Math.min(next, progressTotal)) : next;
}
/** The next season from its start. How many episodes it has isn't known yet. */
export const nextSeason = ({ season }: MediaEntry): Partial<MediaEntry> => ({
  season: (season ?? 1) + 1,
  progress: 0,
  progressTotal: undefined,
  progressUnit: "episode",
});

export type Count = "progress" | "progressTotal" | "season" | "percent";
/**
 * What was typed for one of the counts, as a change to the entry; nothing when it says what the
 * entry says already. A place in a book can be a percentage too. Throws an explanation.
 */
export function typedCount(
  entry: MediaEntry,
  count: Count,
  typed: string,
): Partial<MediaEntry> | undefined {
  const { kind, progressTotal } = entry;
  const text = typed.replace(/\s/g, "");
  const number = Number(text.replace("%", ""));
  const percent = count === "percent" || (count === "progress" && text.endsWith("%"));
  if (text && !/^\d{1,6}%?$/.test(text)) throw new TypeError("Enter a whole number.");
  if (percent && text) {
    if (!progressTotal)
      throw new TypeError(
        `To go by percentage, first say how many ${kind === "book" ? "pages" : "episodes"} there are.`,
      );
    if (number > 100) throw new TypeError("Enter a percentage up to 100.");
    // The same percentage again is no reason to move to another page.
    if (number === progressPercent(entry)) return undefined;
  }
  // Emptied: a total or season is taken away, a place stays as it was.
  if (!text && (percent || count === "progress")) return undefined;
  const key = count === "percent" ? "progress" : count;
  const value = !text
    ? undefined
    : percent
      ? // The first page of which that much is read.
        Math.ceil((number / 100) * (progressTotal as number))
      : number;
  if (value === entry[key]) return undefined;
  const patch = { [key]: value, progressUnit: progressUnitFor(kind) };
  validateEntry({ ...entry, ...patch }, entry);
  return patch;
}
