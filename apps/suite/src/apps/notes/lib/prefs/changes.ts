// AUTHORED-BY Claude Opus 5.6
import { z } from "zod";
import { generateNKeysBetween } from "../../../../lib/order";
import { NoteColour, type NotesPreferences } from "../model/prefs";

/** How the pod says a person sees one note. `position` is an order key (`lib/order`). */
export interface NoteLook {
  pinned: boolean;
  colour: NoteColour;
  position?: string | undefined;
  /** When it was last changed, in milliseconds; 0 when that is not known. */
  modified: number;
}

/**
 * What this device changed about a note and has not put in the pod yet: when, and what it was
 * before, so that a change made elsewhere to something else about the note is no conflict.
 */
const noteChange = z.object({
  pinned: z.tuple([z.number(), z.boolean()]).optional(),
  colour: z.tuple([z.number(), NoteColour]).optional(),
  placed: z.number().optional(),
});
export type LookChange = z.infer<typeof noteChange>;
export type LookChanges = ReadonlyMap<string, LookChange>;
const stored = z.array(z.tuple([z.string(), noteChange]));

export const parseChanges = (text: string): LookChanges => new Map(stored.parse(JSON.parse(text)));
export const writeChanges = (changes: LookChanges): string => JSON.stringify([...changes]);

type Look = Pick<NotesPreferences, "pinned" | "colours" | "order">;
const NOTHING: Look = { pinned: [], colours: {}, order: [] };
const colourOf = ({ colours }: Look, url: string): NoteColour =>
  (Object.hasOwn(colours, url) && colours[url]) || "default";

/**
 * The fewest cards whose move explains how `before` became `after`: all but a longest run that
 * kept its order. Cards that came or went are among them.
 */
export function movedCards(before: readonly string[], after: readonly string[]): string[] {
  const rank = new Map(before.map((url, index) => [url, index]));
  // Patience sorting: `ends[n]` is the lowest place at which a run of n + 1 cards ends.
  const ends: { url: string; at: number }[] = [];
  const previous = new Map<string, string | undefined>();
  for (const url of after) {
    const at = rank.get(url);
    if (at === undefined) continue;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((ends[middle] as { at: number }).at < at) low = middle + 1;
      else high = middle;
    }
    previous.set(url, ends[low - 1]?.url);
    ends[low] = { url, at };
  }
  const kept = new Set<string>();
  for (let url = ends.at(-1)?.url; url !== undefined; url = previous.get(url)) kept.add(url);
  const now = new Set(after);
  return [...after.filter((url) => !kept.has(url)), ...before.filter((url) => !now.has(url))];
}

/**
 * `changes` with what a person just changed about notes in `root` (their storage). `seen` is when
 * the pod's own copy of a note was changed: a change made after seeing it counts as the later
 * one, also when this device's clock is behind. The same `changes` when nothing changed.
 */
export function recordChanges(
  changes: LookChanges,
  before: Look,
  after: Look,
  root: string,
  now: number,
  seen: (url: string) => number = () => 0,
): LookChanges {
  const next = new Map(changes);
  let changed = false;
  const change = (url: string, edit: (change: LookChange, at: number) => LookChange) => {
    if (!url.startsWith(root)) return;
    changed = true;
    const known = next.get(url) ?? {};
    const last = Math.max(
      seen(url),
      known.pinned?.[0] ?? 0,
      known.colour?.[0] ?? 0,
      known.placed ?? 0,
    );
    next.set(url, edit(known, now && Math.max(now, last + 1)));
  };
  const was = new Set(before.pinned);
  const is = new Set(after.pinned);
  for (const url of new Set([...was, ...is]))
    if (was.has(url) !== is.has(url))
      change(url, (known, at) => ({
        ...known,
        pinned: [at, known.pinned?.[1] ?? was.has(url)],
      }));
  for (const url of new Set([...Object.keys(before.colours), ...Object.keys(after.colours)]))
    if (colourOf(before, url) !== colourOf(after, url))
      change(url, (known, at) => ({
        ...known,
        colour: [at, known.colour?.[1] ?? colourOf(before, url)],
      }));
  for (const url of movedCards(before.order, after.order))
    change(url, (known, at) => ({ ...known, placed: at }));
  return changed ? next : changes;
}

/**
 * Everything this device keeps, as changes with no date: what an earlier version of Notes kept
 * here moves to the pod, and gives way to whatever the pod already has about the same note.
 */
export const adoptChanges = (prefs: Look, root: string): LookChanges =>
  recordChanges(new Map(), NOTHING, prefs, root, 0);

/** `changes` without those the pod has been given. What was changed again since stays. */
export function settleChanges(changes: LookChanges, sent: LookChanges): LookChanges {
  const left = new Map<string, LookChange>();
  for (const [url, change] of changes) {
    const done = sent.get(url);
    const kept: LookChange = {
      ...(change.pinned && change.pinned[0] !== done?.pinned?.[0] ? { pinned: change.pinned } : {}),
      ...(change.colour && change.colour[0] !== done?.colour?.[0] ? { colour: change.colour } : {}),
      ...(change.placed !== undefined && change.placed !== done?.placed
        ? { placed: change.placed }
        : {}),
    };
    if (Object.keys(kept).length) left.set(url, kept);
  }
  return left;
}

/** Whether the pod has been given something that was waiting in `before` and no longer is in `now`. */
export const someSettled = (before: LookChanges, now: LookChanges): boolean =>
  [...before].some(([url, change]) =>
    (Object.keys(change) as (keyof LookChange)[]).some(
      (thing) => now.get(url)?.[thing] === undefined,
    ),
  );

/** Give the cards in `moving` keys that put them where `order` has them among the others. */
function placeCards(
  order: readonly string[],
  moving: ReadonlySet<string>,
  looks: ReadonlyMap<string, NoteLook>,
): Map<string, string> {
  const placed = new Map<string, string>();
  const keys = [...looks]
    .flatMap(([url, { position }]) => (position && !moving.has(url) ? [position] : []))
    .sort();
  let run: string[] = [];
  let after: string | null = null;
  const place = () => {
    if (!run.length) return;
    const from = after;
    const before = keys.find((key) => from === null || key > from) ?? null;
    for (const [index, key] of generateNKeysBetween(from, before, run.length).entries())
      placed.set(run[index] as string, key);
    run = [];
  };
  for (const url of order) {
    const position = looks.get(url)?.position;
    if (moving.has(url)) run.push(url);
    else if (position) {
      place();
      after = position;
    }
  }
  place();
  return placed;
}

/**
 * Bring this device and the pod together. What the pod says stands, except where this device
 * changed something it had not sent: that goes to the pod, unless the same thing about the same
 * note was changed elsewhere later. Notes outside `root` that the pod says nothing about are
 * left as they are.
 */
export function reconcile(
  prefs: NotesPreferences,
  changes: LookChanges,
  pod: ReadonlyMap<string, NoteLook>,
  root: string,
  now: number,
): { prefs: NotesPreferences; updates: Map<string, NoteLook> } {
  const pinned = new Set(prefs.pinned);
  const ordered = new Set(prefs.order);
  const looks = new Map<string, NoteLook>();
  const moving = new Set<string>();
  for (const url of new Set([...pod.keys(), ...changes.keys()])) {
    const theirs: NoteLook = pod.get(url) ?? { pinned: false, colour: "default", modified: 0 };
    const look = { ...theirs };
    const { pinned: pin, colour, placed } = changes.get(url) ?? {};
    if (pin && (pin[1] === theirs.pinned || pin[0] >= theirs.modified))
      look.pinned = pinned.has(url);
    if (colour && (colour[1] === theirs.colour || colour[0] >= theirs.modified))
      look.colour = colourOf(prefs, url);
    if (placed !== undefined && (!theirs.position || placed >= theirs.modified)) {
      look.position = undefined;
      if (ordered.has(url)) moving.add(url);
    }
    looks.set(url, look);
  }
  for (const [url, position] of placeCards(prefs.order, moving, looks))
    (looks.get(url) as NoteLook).position = position;
  const updates = new Map<string, NoteLook>();
  for (const [url, look] of looks) {
    const theirs = pod.get(url);
    if (
      look.pinned === (theirs?.pinned ?? false) &&
      look.colour === (theirs?.colour ?? "default") &&
      look.position === theirs?.position
    )
      continue;
    const { pinned: pin, colour, placed } = changes.get(url) as LookChange;
    const at = Math.max(pin?.[0] ?? 0, colour?.[0] ?? 0, placed ?? 0) || now;
    look.modified = Math.max(at, theirs?.modified ?? 0);
    updates.set(url, look);
  }
  const governed = (url: string) => looks.has(url) || url.startsWith(root);
  const colours = Object.entries(prefs.colours).filter(([url]) => !governed(url));
  const order = [...looks]
    .flatMap(([url, { position }]) => (position ? [{ url, position }] : []))
    // Order keys are compared as they are, never by a language's rules.
    .sort((a, b) =>
      a.position === b.position ? (a.url < b.url ? -1 : 1) : a.position < b.position ? -1 : 1,
    )
    .map(({ url }) => url);
  return {
    prefs: {
      ...prefs,
      pinned: [
        ...prefs.pinned.filter((url) => !governed(url) || looks.get(url)?.pinned),
        ...[...looks].flatMap(([url, look]) => (look.pinned && !pinned.has(url) ? [url] : [])),
      ],
      colours: Object.fromEntries([
        ...colours,
        ...[...looks].flatMap(([url, { colour }]) =>
          colour === "default" ? [] : [[url, colour] as const],
        ),
      ]),
      order: [...order, ...prefs.order.filter((url) => !governed(url))],
    },
    updates,
  };
}

/** Whether two sets of preferences show the same notes the same way. */
export function sameLooks(a: Look, b: Look): boolean {
  return recordChanges(new Map(), a, b, "", 1).size === 0;
}
