// AUTHORED-BY Claude Opus 5.6
export const counted = (count: number, noun: string): string =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;
/** The reader's own calendar day, not the day in Greenwich, as `yyyy-mm-dd`. */
export const localDay = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
export const songs = (count: number): string => counted(count, "song");

/** How long a collection plays, rounded the way people say it. Unknown lengths say nothing. */
export function playingTime(seconds: number | undefined): string | undefined {
  if (!seconds) return undefined;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} hr${rest ? ` ${rest} min` : ""}`;
}
/** The known parts of a line of facts. */
export const facts = (...parts: (string | number | undefined | false)[]): string =>
  parts.filter(Boolean).join(" · ");
