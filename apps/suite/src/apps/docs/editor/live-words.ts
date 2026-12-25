// AUTHORED-BY Claude Opus 5.6
import { type Doc, getState, mergeUpdates, parseUpdateMeta } from "yjs";
import { MOST_DATA_BYTES } from "@/lib/live/message";

/** Inside the document's update log, so whoever may write there, and nobody else, may write here. */
export const liveFolder = (log: string): string => `${log}live/`;

/** Said again for this long, so that somebody who misses one message has it from the next. */
const SAY_FOR_MS = 8_000;

/**
 * Which of a page's changes come along. They are counted from 1 on each page; those up to `kept`
 * are in the document's log too.
 */
export interface LiveWords {
  readonly from: number;
  readonly to: number;
  readonly kept: number;
}

/** As read from somebody else's message. */
export function readWords(value: unknown): LiveWords | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { from, to, kept } = value as Record<string, unknown>;
  const count = (number: unknown): number is number => Number.isSafeInteger(number);
  if (!count(from) || !count(to) || !count(kept)) return undefined;
  return from >= 1 && to >= from - 1 && kept >= 0 && kept <= to ? { from, to, kept } : undefined;
}

/** Whether everything that the update builds on is here. */
export function fits(doc: Doc, update: Uint8Array): boolean {
  for (const [client, clock] of parseUpdateMeta(update).from)
    if (getState(doc.store, client) < clock) return false;
  return true;
}

/** More separate changes than this are put together, so that each message costs little to make. */
const MOST_PARTS = 64;

/** The changes made on this page, for as long as the others may not have them. */
export class OwnWords {
  private said: { from: number; to: number; update: Uint8Array; at: number }[] = [];
  /** The number of the latest change. */
  last = 0;
  private kept = 0;

  add(update: Uint8Array): void {
    this.last++;
    this.said.push({ from: this.last, to: this.last, update, at: Date.now() });
    this.prune();
    if (this.said.length <= MOST_PARTS) return;
    const early = this.said.splice(0, MOST_PARTS / 2);
    const { to, at } = early.at(-1) as (typeof early)[number];
    const from = (early[0] as (typeof early)[number]).from;
    this.said.unshift({ from, to, at, update: mergeUpdates(early.map(({ update }) => update)) });
  }

  /** Everything up to this number is in the log. Gives whether that is news. */
  keep(number: number): boolean {
    if (number <= this.kept) return false;
    this.kept = number;
    this.prune();
    return true;
  }

  lately(): { said: LiveWords; update: Uint8Array | undefined } {
    this.prune();
    const [first] = this.said;
    const update = first && mergeUpdates(this.said.map(({ update }) => update));
    return {
      said: { from: first?.from ?? this.last + 1, to: this.last, kept: this.kept },
      // Something as large as a paste of a whole book is read from the log.
      update: update && update.length <= MOST_DATA_BYTES ? update : undefined,
    };
  }

  private prune() {
    const since = Date.now() - SAY_FOR_MS;
    const first = this.said.findIndex(({ to, at }) => to > this.kept || at > since);
    this.said = first < 0 ? [] : this.said.slice(first);
  }
}
