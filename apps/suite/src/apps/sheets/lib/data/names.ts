// AUTHORED-BY Claude Opus 5.6
// Names for ranges, as formulas can use them.
import { parseA1 } from "../refs/notation";

export interface DataName {
  id: string;
  name: string;
  /** What it stands for, without `=`. */
  range: string;
  /** Whether that is a place in this workbook that can be shown. */
  place: boolean;
}

const looksLikeCell = (name: string) => {
  try {
    parseA1(name);
    return true;
  } catch {
    return /^(?:r\d*c\d*|r\d*|c\d*)$/i.test(name);
  }
};

/** Why a name can't be used; undefined when it can. */
export function nameProblem(name: string, others: readonly string[]): string | undefined {
  if (!name) return "Enter a name.";
  if (/\s/.test(name))
    return "A name can't have spaces. Use an underscore instead, as in my_costs.";
  if (!/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name))
    return "Use letters, numbers and underscores, and start with a letter.";
  if (name.length > 250) return "That name is too long.";
  if (looksLikeCell(name) || /^(?:true|false)$/i.test(name))
    return `${name} already means something in formulas. Choose another name.`;
  if (others.some((other) => other.toLowerCase() === name.toLowerCase()))
    return "Another range has that name.";
  return undefined;
}

/** A range as it is kept for a name: with its sheet, and fixed so that it means one place. */
export function nameRange(text: string, sheet: string): string | undefined {
  try {
    const ref = parseA1(text.trim().replace(/^=/, ""));
    return `'${(ref.sheet ?? sheet).replaceAll("'", "''")}'!${text
      .trim()
      .replace(/^[\s\S]*!|^=/, "")
      .toUpperCase()
      .replace(/\$?([A-Z]+)?\$?(\d+)?/g, (_, column?: string, row?: string) =>
        [column, row].flatMap((part) => (part ? [`$${part}`] : [])).join(""),
      )}`;
  } catch {
    return undefined;
  }
}
/** The same range as people read it. */
export const plainRange = (range: string) =>
  range.replaceAll("$", "").replace(/^'([A-Za-z_][A-Za-z0-9_]*)'!/, "$1!");
