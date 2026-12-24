// AUTHORED-BY Claude Opus 5.6
/** Items written out as passages, for the optional answer model. */
import type { Passage, PodItem } from "@jeswr/pod-ask";
import { type Clock, latestReading, shortWhen } from "./source-line";

/** What an item says, one labelled line for each thing it holds. */
export function passageOf(item: PodItem, clock: Clock): Passage {
  const lines = [
    item.start &&
      `When: ${shortWhen(item.start, clock)}${item.end ? ` to ${shortWhen(item.end, clock)}` : ""}`,
    item.due && `Due: ${shortWhen(item.due, clock)}`,
    item.done !== undefined && `Done: ${item.done ? "yes" : "no"}`,
    item.date && `Date: ${shortWhen(item.date, clock)}`,
    item.from && `From: ${item.from}`,
    item.people?.length && `People: ${item.people.join(", ")}`,
    item.location && `Place: ${item.location}`,
    item.amount && `Amount: ${item.amount.value} ${item.amount.currency}`,
    item.group && `In: ${item.group}`,
    ...(item.facts ?? []).map(({ label, value }) => `${label}: ${value}`),
    item.readings && `Latest: ${latestReading(item, clock).join(", ")}`,
    item.text,
  ];
  return {
    url: item.url,
    title: item.title,
    app: item.app,
    text: lines.filter(Boolean).join("\n"),
    ...(item.modified ? { modified: item.modified } : {}),
  };
}
