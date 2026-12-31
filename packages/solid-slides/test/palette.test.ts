// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  contrast,
  type Deck,
  deckFonts,
  deckFromMarkdown,
  deckPalette,
  deckToMarkdown,
  FONTS,
  inkOnHighlight,
  isColour,
  newDeck,
  PALETTES,
  parseDeckDocument,
  serializeDeck,
  TEXT_COLOURS,
  THEMES,
  TRANSITIONS,
} from "../src/index.js";

const url = "https://pod.example/slides/a.ttl";
it("gives every text swatch a distinct colour and readable automatic ink", () => {
  const colours = Object.values(TEXT_COLOURS);
  expect(new Set(colours).size).toBe(colours.length);
  for (const colour of colours) {
    expect(isColour(colour)).toBe(true);
    expect(contrast(inkOnHighlight(colour), colour)).toBeGreaterThanOrEqual(4.5);
  }
});
describe.each(THEMES)("the %s theme", (theme) => {
  it("can be read everywhere", () => {
    const { paper, ink, muted, accent, onAccent, soft } = PALETTES[theme];
    for (const [text, ground] of [
      [ink, paper],
      [muted, paper],
      [accent, paper],
      [onAccent, accent],
      [ink, soft],
    ] as const)
      expect(contrast(text, ground)).toBeGreaterThanOrEqual(4.5);
  });
  it("stays readable with any accent of one's own", () => {
    for (const accent of ["#ffff00", "#ffffff", "#000000", "#808080", "#0f766e", "#FF69B4"]) {
      const own = deckPalette({ theme, accent });
      expect(contrast(own.accent, own.paper)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(own.onAccent, own.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(own.ink, own.soft)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
it("keeps an accent that can be read exactly as chosen, and ignores what is no colour", () => {
  expect(deckPalette({ theme: "light", accent: "#7C2D92" }).accent).toBe("#7c2d92");
  for (const accent of ["red", "#fff", "#12345g", "url(x)", ""]) {
    expect(isColour(accent)).toBe(false);
    expect(deckPalette({ theme: "light", accent })).toBe(PALETTES.light);
  }
  expect(deckPalette({ theme: "dark" })).toBe(PALETTES.dark);
});
it("uses the theme's typefaces until the presentation has its own", () => {
  expect(deckFonts({ theme: "warm" })).toEqual({ heading: "serif", body: "sans" });
  expect(deckFonts({ theme: "warm", fonts: "technical" })).toEqual({
    heading: "mono",
    body: "sans",
  });
});
it("keeps every look on the pod and in Markdown, and leaves out what was not chosen", async () => {
  for (const [index, theme] of THEMES.entries()) {
    const deck: Deck = {
      ...newDeck("Look", new Date(0)),
      theme,
      fonts: FONTS[index % FONTS.length] as Deck["fonts"] & string,
      transition: TRANSITIONS[index % TRANSITIONS.length] as Deck["transition"] & string,
      accent: "#123456",
    };
    const { fonts, transition, accent } = deck;
    const look = { theme, fonts, transition, accent };
    expect(await parseDeckDocument(url, await serializeDeck(url, deck))).toMatchObject(look);
    expect(deckFromMarkdown(deckToMarkdown(deck))).toMatchObject(look);
  }
  const plain = await parseDeckDocument(url, await serializeDeck(url, newDeck("Plain")));
  for (const field of ["fonts", "transition", "accent"]) expect(plain).not.toHaveProperty(field);
});
