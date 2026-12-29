// AUTHORED-BY Claude Opus 5.5

/** A sheet name as a formula writes it: always quoted, embedded apostrophes doubled. */
export function quoteSheetName(name: string): string {
  return `'${name.replaceAll("'", "''")}'`;
}

/**
 * A sheet prefix in formula code: a quoted name (`'My sheet'!`) or an unquoted one
 * (`Sheet1!`). The unquoted form must not continue a word, a number, a function call or an
 * external workbook reference (`[1]Sheet1!`).
 */
const SHEET_PREFIX = /'((?:[^']|'')*)'!|(?<![\p{L}\p{N}_.\\\]'])([\p{L}_\\][\p{L}\p{N}_.]*)!/gu;

/**
 * Rewrite the sheet names a formula refers to. `renames` maps an old sheet name, in lower
 * case (Excel compares sheet names without case), to the new name. Text inside string
 * literals is left as it is, and every rewritten name is quoted.
 */
export function renameSheetReferences(
  formula: string,
  renames: ReadonlyMap<string, string>,
): string {
  if (renames.size === 0) return formula;
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(
            SHEET_PREFIX,
            (match, quoted: string | undefined, bare: string | undefined) => {
              const name = quoted === undefined ? bare : quoted.replaceAll("''", "'");
              const renamed = renames.get((name as string).toLowerCase());
              return renamed === undefined ? match : `${quoteSheetName(renamed)}!`;
            },
          ),
    )
    .join("");
}
