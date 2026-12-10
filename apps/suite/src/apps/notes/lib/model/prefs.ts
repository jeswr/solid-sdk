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
    colours,
  };
}

/** True when the note at `url` has a pin or a colour of its own. */
export function hasPreferences(prefs: NotesPreferences, url: string): boolean {
  return prefs.pinned.includes(url) || Object.hasOwn(prefs.colours, url);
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
  return { ...prefs, pinned, colours };
}

/** Drop the pin and colour of the note at `url`. */
export function forgetPreferences(prefs: NotesPreferences, url: string): NotesPreferences {
  const colours = { ...prefs.colours };
  delete colours[url];
  return { ...prefs, pinned: prefs.pinned.filter((item) => item !== url), colours };
}
