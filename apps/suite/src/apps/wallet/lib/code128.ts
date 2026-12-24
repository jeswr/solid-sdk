// AUTHORED-BY Claude Opus 5.6
/**
 * A small Code 128 encoder (ISO/IEC 15417), the barcode most membership and loyalty readers
 * accept. Code set B carries printable ASCII; long runs of digits switch to code set C, which
 * packs two digits per symbol. Drawing, including the quiet zone, is left to the caller.
 */

/** Bar and space widths of symbol values 0 to 105, bar first; each adds up to 11 modules. */
const PATTERNS =
  "212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232"
    .match(/.{6}/g)
    ?.map((widths) => [...widths].map(Number)) as number[][];
const STOP = [2, 3, 3, 1, 1, 1, 2];
const START_B = 104;
const START_C = 105;
const TO_C = 99;
const TO_B = 100;
/** The blank margin each side of the bars, in modules. */
export const QUIET_ZONE = 10;
/** Beyond this a code is too wide for a phone screen to be read reliably. */
export const MAX_CODE_LENGTH = 40;

export type Barcode =
  | {
      ok: true;
      /** The characters inside the bars: the number without its spaces. */
      text: string;
      /** Position and width of every bar in modules, counted from the edge of the quiet zone. */
      bars: { x: number; width: number }[];
      /** Whole width in modules, quiet zones included. */
      width: number;
    }
  | { ok: false; reason: string };

/** Symbol values between start and check: B by default, C wherever it saves space. */
export function code128Values(text: string): number[] {
  const values: number[] = [];
  let set: "B" | "C" | undefined;
  for (let at = 0; at < text.length; ) {
    const run = /^\d*/.exec(text.slice(at))?.[0].length as number;
    const whole = run === text.length;
    const edge = at === 0 || at + run === text.length;
    // Switching costs a symbol, so a run has to be long enough to win it back.
    if (set !== "C" && run % 2 === 0 && run >= (whole ? 2 : edge ? 4 : 6)) {
      values.push(set ? TO_C : START_C);
      set = "C";
    } else if (set !== "B" && !(set === "C" && run >= 2)) {
      values.push(set ? TO_B : START_B);
      set = "B";
    }
    if (set === "C") {
      values.push(Number(text.slice(at, at + 2)));
      at += 2;
    } else {
      values.push(text.charCodeAt(at) - 32);
      at += 1;
    }
  }
  return values;
}

/** The barcode for a stored number, or a plain reason why there is none. */
export function code128(number: string | undefined): Barcode {
  // Cards print spaces to make a number readable; the code on them leaves the spaces out.
  const text = (number ?? "").replace(/\s+/g, "");
  if (!text) return { ok: false, reason: "This card has no number to turn into a barcode." };
  const strange = [...text].find((character) => !/^[!-~]$/.test(character));
  if (strange)
    return {
      ok: false,
      reason: `A barcode can't hold the character “${strange}”, so only the number is shown.`,
    };
  if (text.length > MAX_CODE_LENGTH)
    return {
      ok: false,
      reason: "This number is too long for a barcode that scans from a screen.",
    };
  const values = code128Values(text);
  const check = values.reduce((sum, value, index) => sum + value * Math.max(1, index), 0) % 103;
  const bars: { x: number; width: number }[] = [];
  let x = QUIET_ZONE;
  for (const widths of [...[...values, check].map((value) => PATTERNS[value] as number[]), STOP])
    for (const [index, width] of widths.entries()) {
      if (index % 2 === 0) bars.push({ x, width });
      x += width;
    }
  return { ok: true, text, bars, width: x + QUIET_ZONE };
}
