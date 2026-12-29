// AUTHORED-BY Claude Opus 5.6
/**
 * What a drawn cover looks like, decided only by the title and kind, so that an item always has
 * the same cover on every device and nothing has to be stored or fetched for it.
 */
import type { MediaKind } from "@jeswr/solid-media-log";
import { shelfKind } from "./view";

export const COVER_WIDTH = 200;
export const COVER_HEIGHT = 300;

export interface CoverPalette {
  /** Behind the title. */
  paper: string;
  /** The title; at least 4.5:1 on the paper. */
  ink: string;
  /** The picture, from its sky to its nearest shape. */
  art: readonly [sky: string, far: string, middle: string, near: string];
}
export const PALETTES: readonly CoverPalette[] = [
  { paper: "#f3ead8", ink: "#23303b", art: ["#e9c46a", "#e76f51", "#2a9d8f", "#264653"] },
  { paper: "#13233a", ink: "#f6e7c8", art: ["#1f3b5c", "#f2a65a", "#c8553d", "#0b1626"] },
  { paper: "#e4ede4", ink: "#1e3a2f", art: ["#cfe3c8", "#8fb996", "#4f7f5f", "#1e3a2f"] },
  { paper: "#5b1f2e", ink: "#fbe9dc", art: ["#8c2f3f", "#f0a48a", "#f6d6a8", "#35101a"] },
  { paper: "#f7f3ec", ink: "#3a2a5a", art: ["#d9cdf0", "#a78bd0", "#e8896b", "#3a2a5a"] },
  { paper: "#0f3d3e", ink: "#eef5e6", art: ["#1c5c5a", "#e2dcc8", "#f2b84b", "#082526"] },
  { paper: "#fbe3d3", ink: "#6a2417", art: ["#f7bfa0", "#e07a5f", "#a63d2f", "#3d1a14"] },
  { paper: "#20242c", ink: "#f4f4ef", art: ["#39414f", "#d9dde4", "#e4572e", "#0f1217"] },
  { paper: "#dfe9f3", ink: "#1b3557", art: ["#b9d3ea", "#6c9bc9", "#f4d35e", "#1b3557"] },
  { paper: "#f0c94d", ink: "#2b2410", art: ["#f7e2a0", "#dd6b20", "#7b341e", "#2b2410"] },
  { paper: "#2d2a4a", ink: "#ffe9d6", art: ["#4b4580", "#ff9f80", "#ffd28f", "#17152b"] },
  { paper: "#e9e4dc", ink: "#2f2f2f", art: ["#d3cabd", "#a4907c", "#c0562f", "#2f2f2f"] },
];
export type Motif =
  | "sea"
  | "hills"
  | "moon"
  | "garden"
  | "city"
  | "doors"
  | "paths"
  | "stars"
  | "tiles"
  | "arcs"
  | "bands"
  | "letters";
/** Titles that name something get a picture of it. */
const NAMED: readonly (readonly [RegExp, Motif])[] = [
  [/\b(moons?|night|midnight|lunar|dark|sleep|dreams?)\b/i, "moon"],
  [/\b(letters?|post|postcards?|envelopes?|diary|diaries|dear)\b/i, "letters"],
  [
    /\b(seas?|harbours?|coasts?|tides?|shores?|islands?|boats?|ferry|lighthouse|river|estuary|ocean|water|birds?|sail\w*)\b/i,
    "sea",
  ],
  [
    /\b(gardens?|orchards?|moss\w*|leaf|leaves|trees?|seeds?|flowers?|roots?|wild\w*|greenhouse|forest|woods?)\b/i,
    "garden",
  ],
  [
    /\b(stars?|signals?|space|orbit|comets?|planets?|sky|skies|galax\w*|constellations?)\b/i,
    "stars",
  ],
  [/\b(city|cities|street|town|tower|towers|rooftops?|lisbon|office|station)\b/i, "city"],
  [/\b(doors?|house|home|room|rooms|hotel|window|windows|key|keys)\b/i, "doors"],
  [/\b(maps?|guides?|roads?|paths?|way|walk\w*|miles?|journey|atlas|trail)\b/i, "paths"],
  [/\b(hills?|mountains?|valley|summer|winter|sun\w*|fields?|desert|north|south)\b/i, "hills"],
  [/\b(clockwork|machine|puzzle|game|code|pixel|tiles?|quilt)\b/i, "tiles"],
];
const ABSTRACT: readonly Motif[] = ["arcs", "bands", "tiles", "hills", "paths", "arcs"];

/** A small repeatable random source (mulberry32) over an FNV-1a hash of the text. */
export function seeded(text: string): () => number {
  let state = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    state = Math.imul(state ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
export interface CoverDesign {
  palette: CoverPalette;
  motif: Motif;
  /** One of three arrangements of picture and title for the kind. */
  layout: 0 | 1 | 2;
  serif: boolean;
  /** Seeds the picture's details. */
  seed: string;
}
export function coverDesign(title: string, kind: MediaKind): CoverDesign {
  const seed = `${shelfKind(kind)}:${title.normalize("NFKC").trim().toLocaleLowerCase("en-GB")}`;
  const random = seeded(seed);
  const pick = <T>(choices: readonly T[]) => choices[Math.floor(random() * choices.length)] as T;
  return {
    palette: pick(PALETTES),
    motif: NAMED.find(([words]) => words.test(title))?.[1] ?? pick(ABSTRACT),
    layout: pick([0, 1, 2] as const),
    // Games and films shout; books and series may speak softly.
    serif: kind === "game" ? false : kind === "film" ? random() < 0.35 : random() < 0.6,
    seed,
  };
}

/** A letter's width as a share of the type size, near enough to break lines by. */
function advance(character: string): number {
  if (/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/.test(character)) return 1;
  if (/[iljtfrI.,'’!:;| ()-]/.test(character)) return 0.36;
  if (/[mwMW@&]/.test(character)) return 0.92;
  if (/[A-Z0-9]/.test(character)) return 0.7;
  return 0.58;
}
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const character of text) width += advance(character);
  return width * size;
}
export const LINE_HEIGHT = 1.1;
export interface TitleLines {
  size: number;
  lines: string[];
}
function breakLines(words: readonly string[], size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const longer = line ? `${line} ${word}` : word;
    if (line && textWidth(longer, size) > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  return [...lines, line];
}
/** Shorten to fit, with an ellipsis. */
export function shorten(text: string, size: number, width: number): string {
  if (textWidth(text, size) <= width) return text;
  const characters = [...text];
  while (characters.length && textWidth(`${characters.join("")}…`, size) > width) characters.pop();
  return `${characters.join("").trimEnd()}…`;
}
/** The largest type that fits the title into the space, in as many lines as allowed. */
export function fitTitle(
  title: string,
  {
    width,
    height,
    lines: most,
    largest,
  }: { width: number; height: number; lines: number; largest: number },
): TitleLines {
  const words = title.trim().split(/\s+/);
  const smallest = 17;
  for (let size = largest; size > smallest; size -= 1) {
    const lines = breakLines(words, size, width);
    if (
      lines.length <= most &&
      lines.length * size * LINE_HEIGHT <= height &&
      lines.every((line) => textWidth(line, size) <= width)
    )
      return { size, lines };
  }
  const lines = breakLines(words, smallest, width);
  const kept = lines.slice(0, most);
  if (lines.length > most) kept[most - 1] = `${kept[most - 1]} ${lines.slice(most).join(" ")}`;
  return { size: smallest, lines: kept.map((line) => shorten(line, smallest, width)) };
}
