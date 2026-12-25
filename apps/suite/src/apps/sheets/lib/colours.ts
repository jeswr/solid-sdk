// AUTHORED-BY Claude Opus 5.6
/** The colours offered for text, cells and borders, each with a name a person would use. */

export interface Colour {
  name: string;
  value: string;
}

const hex = (value: number) => Math.round(value).toString(16).padStart(2, "0");
const parts = (colour: string) =>
  [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16));
const mix = (colour: string, other: number, share: number) =>
  `#${parts(colour)
    .map((part) => hex(part + (other - part) * share))
    .join("")}`;

/** A colour that is put in a cell, so it is the same in every theme. */
const written = (digits: string) => `#${digits}`;
export const BLACK = written("000000");

const HUES: Colour[] = [
  { name: "red", value: written("d92d20") },
  { name: "orange", value: written("ec7a08") },
  { name: "yellow", value: written("f2c511") },
  { name: "lime", value: written("7fb800") },
  { name: "green", value: written("1f9d55") },
  { name: "teal", value: written("0d9488") },
  { name: "sky blue", value: written("2ea8dc") },
  { name: "blue", value: written("2563eb") },
  { name: "purple", value: written("7c3aed") },
  { name: "pink", value: written("db2777") },
];
const GREYS = [0, 0.27, 0.4, 0.53, 0.63, 0.74, 0.82, 0.89, 0.95, 1];
const capital = (text: string) => `${text[0]?.toUpperCase()}${text.slice(1)}`;
const greyName = (index: number) =>
  index === 0 ? "Black" : index === GREYS.length - 1 ? "White" : `Grey ${index}`;

/** Rows of ten: greys, plain colours, then lighter and darker ones. */
export const COLOUR_ROWS: Colour[][] = [
  GREYS.map((share, index) => ({ name: greyName(index), value: mix(BLACK, 255, share) })),
  HUES.map(({ name, value }) => ({ name: capital(name), value })),
  ...(
    [
      ["Very light", 255, 0.84],
      ["Light", 255, 0.66],
      ["Soft", 255, 0.4],
      ["Dark", 0, 0.3],
      ["Very dark", 0, 0.55],
    ] as const
  ).map(([shade, towards, share]) =>
    HUES.map(({ name, value }) => ({
      name: `${shade} ${name}`,
      value: mix(value, towards, share),
    })),
  ),
];
const ALL = COLOUR_ROWS.flat();

/** "#ABC", "rgb(1, 2, 3)" and "1a2b3c" as "#rrggbb"; undefined when it isn't a colour. */
export function readColour(text: string | undefined): string | undefined {
  const value = text?.trim().toLowerCase() ?? "";
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(value);
  if (rgb)
    return `#${rgb
      .slice(1)
      .map((part) => hex(Math.min(255, Number(part))))
      .join("")}`;
  const digits = value.replace(/^#/, "");
  if (/^[\da-f]{6}$/.test(digits)) return `#${digits}`;
  return /^[\da-f]{3}$/.test(digits) ? `#${digits.replace(/./g, "$&$&")}` : undefined;
}

/** A name for a colour, or its code when it is one of the person's own. */
export const colourName = (value: string) =>
  ALL.find((colour) => colour.value === value)?.name ?? value;

const KEY = "suite:sheets:colours";
const KEPT = 10;

/** The colours last chosen on this device, newest first. */
export function recentColours(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored)
      ? stored.flatMap((each) => readColour(String(each)) ?? []).slice(0, KEPT)
      : [];
  } catch {
    return [];
  }
}

export function rememberColour(value: string): void {
  const next = [value, ...recentColours().filter((each) => each !== value)].slice(0, KEPT);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Only a convenience: a full or closed store loses nothing the person made.
  }
}
