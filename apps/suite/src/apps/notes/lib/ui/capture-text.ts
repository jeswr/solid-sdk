// AUTHORED-BY Claude Opus 5.6
import type { ChecklistItem } from "../capture";

const MARKER = /^(\s*)(?:([-*•]) (?=\S|$)(?!\[)|(\d{1,4})([.)]) |((?:- )?\[)[ x]\] )/;

export interface TextEdit {
  /** The span to replace, and what goes there. */
  from: number;
  to: number;
  insert: string;
}

/**
 * What Enter does inside a typed list: the next line starts with the next marker, and Enter on an
 * empty item ends the list. Undefined leaves the key alone.
 */
export function continueList(text: string, start: number, end: number): TextEdit | undefined {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const line = text.slice(from, start);
  const match = MARKER.exec(line);
  if (!match) return undefined;
  const nextBreak = text.indexOf("\n", end);
  const rest = text.slice(end, nextBreak < 0 ? text.length : nextBreak);
  if (!line.slice(match[0].length).trim() && !rest.trim()) return { from, to: end, insert: "" };
  const [, space = "", bullet, number, mark, box] = match;
  const marker = bullet ? `${bullet} ` : box ? `${box} ] ` : `${Number(number) + 1}${mark} `;
  return { from: start, to: end, insert: `\n${space}${marker}` };
}

/** Whether a typed number carries on a list that counts up from 1, so is a marker and not text. */
export const countsUp = (number: number, previous: number) =>
  number === 1 || (previous > 0 && number === previous + 1);

/**
 * Lines of typed text as checklist items, without the markers a person may have typed. Lines set
 * in further than the one above are nested in it.
 */
export function textToItems(text: string): ChecklistItem[] {
  const above: number[] = [];
  let count = 0;
  const items = text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const space = (/^\s*/.exec(line) as RegExpExecArray)[0];
      const width = space.replaceAll("\t", "    ").length;
      while (above.length && (above.at(-1) as number) >= width) above.pop();
      const indent = above.length;
      above.push(width);
      const box = /^\s*(?:[-*•] )?\[([ xX])\] ?/.exec(line);
      const rest = line.slice((box?.[0] ?? space).length).trimStart();
      const number = Number(/^(\d{1,4})[.)] /.exec(rest)?.[1] ?? 0);
      count = countsUp(number, count) ? number : 0;
      return {
        text: rest.replace(count ? /^\d+[.)] / : /^[-*•] /, ""),
        checked: !!box && box[1] !== " ",
        ...(indent ? { indent } : {}),
      };
    });
  return items.length ? items : [{ text: "", checked: false }];
}

/** Checklist items as plain lines. Ticks have no place in plain text, so ticked items stay marked. */
export function itemsToText(items: readonly ChecklistItem[]): string {
  return items
    .filter((item) => item.text.trim())
    .map((item) => `${"  ".repeat(item.indent ?? 0)}${item.checked ? "[x] " : ""}${item.text}`)
    .join("\n");
}
