// AUTHORED-BY Claude Opus 5.6
/** Changing how a presentation looks, and carrying that look through a PowerPoint file. */
import { type Deck, type DeckLook, FONTS, isColour, THEMES } from "@jeswr/solid-slides";

/** A presentation with a new look. A field that is there but undefined goes back to the theme's. */
export function restyled<Change extends object>(deck: Deck, change: Change): Deck {
  return Object.fromEntries(
    Object.entries({ ...deck, ...change }).filter(([, value]) => value !== undefined),
  ) as unknown as Deck;
}
/** The name of the theme in a PowerPoint file made here, such as "Suite forest classic #2457c5". */
export function lookName({ theme, fonts, accent }: DeckLook): string {
  return ["Suite", theme, fonts, isColour(accent) ? accent : undefined].filter(Boolean).join(" ");
}
/** The look in such a name; undefined for a file that was made elsewhere. */
export function readLookName(name: string): DeckLook | undefined {
  const [suite, ...words] = name.split(" ");
  const theme = THEMES.find((value) => value === words[0]);
  if (suite !== "Suite" || !theme) return undefined;
  const fonts = FONTS.find((value) => words.includes(value));
  const accent = words.find(isColour);
  return { theme, ...(fonts && { fonts }), ...(accent && { accent }) };
}
