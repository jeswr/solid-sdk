// AUTHORED-BY Claude Opus 5.6
/** Days laid out from the owner's calendar and tasks, for the demo agent's plans. */
import { wordsLocale } from "@jeswr/pod-ask";
import { dateLocale } from "../../../lib/dates";
import { type ChipKind, chipText } from "./chips";
import type { PodItem } from "./demo-sources";

const pad = (value: number) => String(value).padStart(2, "0");
/** The local calendar day of an instant, as an ISO day. */
export const whenOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayAfter = (now: Date, days: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12);
/** "Friday 8 January" or "Friday, January 8", `days` after the day of `now`. */
export const plainDay = (now: Date, days = 0) =>
  dayAfter(now, days).toLocaleDateString(wordsLocale(dateLocale()), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

const CHIPS: Partial<Record<PodItem["kind"], ChipKind>> = {
  event: "event",
  task: "task",
  note: "note",
  document: "doc",
  sheet: "sheet",
};
/** An item's name, linked to the item. The app builds the link; other readers see the name. */
export function itemChip(item: PodItem): string {
  const label = item.title.replace(/\s+/g, " ").trim() || "Untitled";
  try {
    return chipText({ iri: item.url, kind: CHIPS[item.kind] ?? "link", label });
  } catch {
    return label;
  }
}
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const localDay = (value: string) => (isDay(value) ? value : whenOf(new Date(value)));
const clock = (value: string) => {
  const date = new Date(value);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** "14:00" or "2:00 PM", as the reader chose in Settings. */
const said = (value: string) =>
  new Date(value).toLocaleTimeString(wordsLocale(dateLocale()), { timeStyle: "short" });

/** Each day with something on it, from `first` days after today. Undefined when all are clear. */
export function dayAgenda(
  items: readonly PodItem[],
  now: Date,
  first: number,
  days: number,
): string | undefined {
  const today = whenOf(now);
  // A repeating event is on every day it takes place, not only the first.
  const scheduled = items
    .filter((item) => item.kind === "event")
    .flatMap((item) => item.occurrences?.map((time) => ({ ...item, ...time })) ?? [item])
    .filter((item) => item.start);
  const blocks: string[] = [];
  for (let offset = first; offset < first + days; offset++) {
    const day = whenOf(dayAfter(now, offset));
    const events = scheduled
      .filter((item) => {
        const start = localDay(item.start as string);
        // Something longer than a day shows once: on its first day, or on the first day asked for.
        return start === day || (offset === first && start < day && lastDay(item) >= day);
      })
      .sort((a, b) => order(a).localeCompare(order(b)) || a.title.localeCompare(b.title));
    const tasks = items.filter(
      (item) =>
        item.kind === "task" &&
        !item.done &&
        item.due &&
        (localDay(item.due) === day || (day === today && localDay(item.due) < today)),
    );
    if (!events.length && !tasks.length) continue;
    blocks.push(
      [
        plainDay(now, offset),
        ...events.map(
          (item) =>
            `• ${isDay(item.start as string) ? "All day" : said(item.start as string)}  ${itemChip(item)}${
              item.location ? `, ${item.location}` : ""
            }`,
        ),
        ...tasks.map(
          (item) =>
            `• ${localDay(item.due as string) < day ? "Overdue" : "To do"}  ${itemChip(item)}`,
        ),
      ].join("\n"),
    );
  }
  return blocks.length ? blocks.join("\n\n") : undefined;
}
/** The last day an event touches. An end that is a day is that last day itself. */
const lastDay = (item: PodItem) => localDay(item.end ?? (item.start as string));
/** All-day events first, then by the clock. */
const order = (item: PodItem) => (isDay(item.start as string) ? "" : clock(item.start as string));
