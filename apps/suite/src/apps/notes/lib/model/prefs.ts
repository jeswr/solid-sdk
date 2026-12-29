// AUTHORED-BY Codex GPT-6.1-Sol
import { z } from "zod";

export const NoteColour = z.enum([
  "default",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "brown",
  "grey",
]);
export type NoteColour = z.infer<typeof NoteColour>;
export const notesPreferencesSchema = z.object({
  pinned: z.array(z.string()).default([]),
  view: z.enum(["grid", "list"]).default("grid"),
  colours: z.record(z.string(), NoteColour).default({}),
  /** Addresses in the order the person arranged their cards; notes not listed come first. */
  order: z.array(z.string()).default([]),
  /** Whether ticked checklist items show in the editor, or fold into their count. */
  showTicked: z.boolean().default(false),
});
export type NotesPreferences = z.infer<typeof notesPreferencesSchema>;

export function togglePinned(prefs: NotesPreferences, url: string): NotesPreferences {
  return {
    ...prefs,
    pinned: prefs.pinned.includes(url)
      ? prefs.pinned.filter((item) => item !== url)
      : [...prefs.pinned, url],
  };
}

export function prunePreferences(
  prefs: NotesPreferences,
  existingUrls: Iterable<string>,
): NotesPreferences {
  const existing = new Set(existingUrls);
  return {
    ...prefs,
    pinned: prefs.pinned.filter((url) => existing.has(url)),
    order: prefs.order.filter((url) => existing.has(url)),
    colours: Object.fromEntries(Object.entries(prefs.colours).filter(([url]) => existing.has(url))),
  };
}

/** Set a colour under any URL, `__proto__` included, as a plain own property. */
function setColour(colours: Record<string, NoteColour>, url: string, colour: NoteColour): void {
  Object.defineProperty(colours, url, {
    value: colour,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function rekeyPreferences(
  prefs: NotesPreferences,
  from: string,
  to: string,
): NotesPreferences {
  const colours = { ...prefs.colours };
  if (Object.hasOwn(colours, from)) {
    const colour = colours[from] as NoteColour;
    delete colours[from];
    setColour(colours, to, colour);
  }
  return {
    ...prefs,
    pinned: [...new Set(prefs.pinned.map((url) => (url === from ? to : url)))],
    order: [...new Set(prefs.order.map((url) => (url === from ? to : url)))],
    colours,
  };
}

/**
 * Give `to` the pin and colour of `from`, which keeps them: a move records them where it puts the
 * note before it starts, so a page that goes away before the move finishes keeps them.
 */
export function carryPreferences(
  prefs: NotesPreferences,
  from: string,
  to: string,
): NotesPreferences {
  const colours = { ...prefs.colours };
  if (Object.hasOwn(colours, from)) setColour(colours, to, colours[from] as NoteColour);
  const pinned =
    prefs.pinned.includes(from) && !prefs.pinned.includes(to)
      ? [...prefs.pinned, to]
      : prefs.pinned;
  const order =
    prefs.order.includes(from) && !prefs.order.includes(to)
      ? prefs.order.flatMap((url) => (url === from ? [from, to] : [url]))
      : prefs.order;
  return { ...prefs, pinned, colours, order };
}

/**
 * Lend `from`'s pin and colour to `to`, a name no note has, before a move puts the note there.
 * What `to` had is left over from a move that never finished, so it is replaced, not kept.
 */
export function lendPreferences(
  prefs: NotesPreferences,
  from: string,
  to: string,
): NotesPreferences {
  return carryPreferences(forgetPreferences(prefs, to), from, to);
}

/**
 * Move `from`'s pin and colour to `to`, where a move put the note. A move only takes a free
 * name, so what `to` had is left over from one that never finished and is replaced.
 */
export function settlePreferences(
  prefs: NotesPreferences,
  from: string,
  to: string,
): NotesPreferences {
  return from === to ? prefs : rekeyPreferences(forgetPreferences(prefs, to), from, to);
}

/** Drop the pin and colour of the note at `url`. */
export function forgetPreferences(prefs: NotesPreferences, url: string): NotesPreferences {
  const colours = { ...prefs.colours };
  delete colours[url];
  return {
    ...prefs,
    pinned: prefs.pinned.filter((item) => item !== url),
    order: prefs.order.filter((item) => item !== url),
    colours,
  };
}
