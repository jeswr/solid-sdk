// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
import { strToU8, zipSync } from "fflate";
import { downloadBase } from "../download-name";

export interface NamedCsv {
  readonly name: string;
  readonly csv: string;
}

/**
 * File names for sheets, safe on Windows, macOS and Linux: no path separators, control
 * characters or reserved names, at most 100 characters, and unique without regard to case.
 */
export function archiveNames(names: readonly string[], extension = ".csv"): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = [...downloadBase(name, "Sheet")].slice(0, 100).join("").trimEnd();
    let candidate = base;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})`;
    used.add(candidate.toLowerCase());
    return `${candidate}${extension}`;
  });
}

/** A ZIP archive with one CSV file per sheet, in sheet order. */
export function csvArchive(sheets: readonly NamedCsv[]): Uint8Array {
  const names = archiveNames(sheets.map((sheet) => sheet.name));
  return zipSync(
    Object.fromEntries(sheets.map((sheet, i) => [names[i] as string, strToU8(sheet.csv)])),
  );
}
