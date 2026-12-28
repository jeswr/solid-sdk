// AUTHORED-BY Claude Opus 5.6
/** Text sizes as this browser draws them, which the grid's canvas uses too. */
import type { Measure, TextLook } from "./cell";

const POINT = 96 / 72;

/** A font name for CSS. What is stored can already be a list. */
export const fontFamily = (font: string) => (/[,"']/.test(font) ? font : `"${font}"`);

export function textMeasure(): Measure {
  const context = document.createElement("canvas").getContext("2d");
  const seen = new Map<string, { width: number; height: number }>();
  return (text: string, { font, size, bold, italic }: TextLook) => {
    const css = `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}pt ${fontFamily(font)}`;
    const key = `${css} ${text}`;
    let found = seen.get(key);
    if (!found) {
      if (context) context.font = css;
      const drawn = context?.measureText(text);
      found = {
        width: drawn?.width ?? text.length * size * POINT * 0.5,
        height: drawn
          ? drawn.fontBoundingBoxAscent + drawn.fontBoundingBoxDescent
          : size * POINT * 1.15,
      };
      // A big sheet has more texts than are worth keeping.
      if (seen.size > 20_000) seen.clear();
      seen.set(key, found);
    }
    return found;
  };
}
