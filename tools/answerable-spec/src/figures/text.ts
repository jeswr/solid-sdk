// AUTHORED-BY Claude Opus 5.6
/**
 * Text widths without a browser, so that a figure is the same on every machine.
 *
 * Each character has the larger of its widths in Inter and in Liberation Sans (Arial's
 * metrics), measured once in Chromium, in thousandths of the font size. Kerning only makes
 * text narrower, so a line is never wider than this says in either font.
 */

type Groups = readonly (readonly [width: number, characters: string])[];

const REGULAR: Groups = [
  [243, "ijl"],
  [261, "’‘"],
  [278, "I"],
  [282, " "],
  [288, "!"],
  [289, ",.:"],
  [300, "'"],
  [302, ";"],
  [328, "t"],
  [333, "|"],
  [334, "`·"],
  [361, "/\\"],
  [365, "()[]"],
  [371, "f"],
  [377, "r"],
  [427, "{}"],
  [441, "“”"],
  [460, "-"],
  [466, '"'],
  [472, "^"],
  [501, "*"],
  [528, "s"],
  [546, "x"],
  [549, "k"],
  [553, "z"],
  [557, "1?_–"],
  [562, "a"],
  [563, "vy"],
  [566, "7L"],
  [571, "J"],
  [572, "c"],
  [584, "eé"],
  [591, "n"],
  [592, "hu"],
  [600, "o"],
  [608, "5"],
  [610, "2"],
  [611, "F£"],
  [613, "bdpq"],
  [614, "g"],
  [618, "3"],
  [619, "8"],
  [621, "69"],
  [629, "Z"],
  [631, "0"],
  [634, "#"],
  [642, "$"],
  [646, "4T"],
  [662, "+<=>~"],
  [667, "&BEPS€"],
  [672, "K"],
  [679, "Y"],
  [683, "X"],
  [690, "AV"],
  [723, "DR"],
  [731, "C"],
  [744, "H"],
  [745, "U"],
  [754, "N"],
  [778, "GOQ"],
  [819, "w"],
  [876, "m"],
  [904, "M"],
  [982, "%"],
  [986, "W"],
  [1000, "…→"],
  [1016, "@"],
];

const BOLD: Groups = [
  [278, " ijl"],
  [281, "I"],
  [311, "’‘"],
  [334, ",.:·"],
  [338, "!"],
  [339, "'"],
  [343, ";"],
  [366, "`"],
  [367, "t"],
  [372, "|"],
  [377, "()[]"],
  [389, "/\\"],
  [398, "f"],
  [408, "r"],
  [468, "-"],
  [469, "{}"],
  [532, "”"],
  [541, "“"],
  [552, '"'],
  [557, "1_–"],
  [560, "*"],
  [561, "s"],
  [573, "z"],
  [581, "akx"],
  [582, "7"],
  [584, "^"],
  [585, "J"],
  [589, "c"],
  [596, "eé"],
  [600, "v"],
  [603, "y"],
  [611, "?FL"],
  [614, "o"],
  [623, "hnu"],
  [630, "2"],
  [631, "bdpq"],
  [632, "g"],
  [639, "£"],
  [640, "5"],
  [646, "3"],
  [649, "#"],
  [650, "69"],
  [651, "8"],
  [655, "$"],
  [665, "Z"],
  [667, "EPS"],
  [668, "T"],
  [675, "0"],
  [677, "4"],
  [679, "+<=>~"],
  [685, "€"],
  [723, "&BDKR"],
  [731, "Y"],
  [732, "U"],
  [739, "X"],
  [740, "C"],
  [747, "AV"],
  [748, "H"],
  [763, "N"],
  [778, "GOQ"],
  [851, "w"],
  [913, "m"],
  [932, "M"],
  [1000, "→"],
  [1002, "…"],
  [1016, "%"],
  [1017, "@"],
  [1038, "W"],
];

const MONOSPACE = 602;

function table(groups: Groups): ReadonlyMap<string, number> {
  return new Map(
    groups.flatMap(([width, characters]) => [...characters].map((one) => [one, width] as const)),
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
