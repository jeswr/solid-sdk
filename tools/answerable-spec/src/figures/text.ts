// AUTHORED-BY Claude Opus 5.6
/**
 * Text widths without a browser, so that a figure is the same on every machine.
 *
 * Each character has the larger of its widths in Inter and in Liberation Sans (Arial's
 * metrics), measured once in Chromium, in thousandths of the font size. Kerning only makes
 * text narrower, so a line is never wider than this says in either font.
 */

const REGULAR: Readonly<Record<string, number>> = {
  ijl: 243,
  "’‘": 261,
  I: 278,
  " ": 282,
  "!": 288,
  ",.:": 289,
  "'": 300,
  ";": 302,
  t: 328,
  "|": 333,
  "`·": 334,
  "/\\": 361,
  "()[]": 365,
  f: 371,
  r: 377,
  "{}": 427,
  "“”": 441,
  "-": 460,
  '"': 466,
  "^": 472,
  "*": 501,
  s: 528,
  x: 546,
  k: 549,
  z: 553,
  "1?_–": 557,
  a: 562,
  vy: 563,
  "7L": 566,
  J: 571,
  c: 572,
  eé: 584,
  n: 591,
  hu: 592,
  o: 600,
  "5": 608,
  "2": 610,
  "F£": 611,
  bdpq: 613,
  g: 614,
  "3": 618,
  "8": 619,
  "69": 621,
  Z: 629,
  "0": 631,
  "#": 634,
  $: 642,
  "4T": 646,
  "+<=>~": 662,
  "&BEPS€": 667,
  K: 672,
  Y: 679,
  X: 683,
  AV: 690,
  DR: 723,
  C: 731,
  H: 744,
  U: 745,
  N: 754,
  GOQ: 778,
  w: 819,
  m: 876,
  M: 904,
  "%": 982,
  W: 986,
  "…→": 1000,
  "@": 1016,
};

const BOLD: Readonly<Record<string, number>> = {
  " ijl": 278,
  I: 281,
  "’‘": 311,
  ",.:·": 334,
  "!": 338,
  "'": 339,
  ";": 343,
  "`": 366,
  t: 367,
  "|": 372,
  "()[]": 377,
  "/\\": 389,
  f: 398,
  r: 408,
  "-": 468,
  "{}": 469,
  "”": 532,
  "“": 541,
  '"': 552,
  "1_–": 557,
  "*": 560,
  s: 561,
  z: 573,
  akx: 581,
  "7": 582,
  "^": 584,
  J: 585,
  c: 589,
  eé: 596,
  v: 600,
  y: 603,
  "?FL": 611,
  o: 614,
  hnu: 623,
  "2": 630,
  bdpq: 631,
  g: 632,
  "£": 639,
  "5": 640,
  "3": 646,
  "#": 649,
  "69": 650,
  "8": 651,
  $: 655,
  Z: 665,
  EPS: 667,
  T: 668,
  "0": 675,
  "4": 677,
  "+<=>~": 679,
  "€": 685,
  "&BDKR": 723,
  Y: 731,
  U: 732,
  X: 739,
  C: 740,
  AV: 747,
  H: 748,
  N: 763,
  GOQ: 778,
  w: 851,
  m: 913,
  M: 932,
  "→": 1000,
  "…": 1002,
  "%": 1016,
  "@": 1017,
  W: 1038,
};

const MONOSPACE = 602;

function table(groups: Readonly<Record<string, number>>): ReadonlyMap<string, number> {
  return new Map(
    Object.entries(groups).flatMap(([characters, width]) =>
      [...characters].map((character) => [character, width] as const),
    ),
  );
}

const regular = table(REGULAR);
const bold = table(BOLD);

export interface TextStyle {
  readonly size: number;
  readonly bold?: boolean;
  readonly mono?: boolean;
}

/** The width of one line. A character that the tables lack counts as one em. */
export function textWidth(text: string, { size, bold: isBold, mono }: TextStyle): number {
  const widths = isBold ? bold : regular;
  let total = 0;
  for (const character of text) total += mono ? MONOSPACE : (widths.get(character) ?? 1000);
  return (total * size) / 1000;
}

/** Break at spaces so that no line is wider than `width`. A line break in the text is kept. */
export function wrap(text: string, width: number, style: TextStyle): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(" ")) {
      const longer = line ? `${line} ${word}` : word;
      if (line && textWidth(longer, style) > width) {
        lines.push(line);
        line = word;
      } else line = longer;
    }
    return [...lines, line];
  });
}
