// AUTHORED-BY GPT-6.3 Astra
import type { IWorkbookData, IWorksheetData } from "@univerjs/core";
import type { Snapshot } from "./contract";
/** Only an ordinary file name. A sheet never gets to choose a host, folder or query. */
export function formFile(file: unknown): file is string {
  return typeof file === "string" && file.length <= 255 && /^[a-zA-Z0-9][\w-]*\.ttl$/.test(file);
}
export function answerSource(snapshot: Snapshot, active: string): string | undefined {
  const book = snapshot as unknown as IWorkbookData;
  const source = (sheet?: Partial<IWorksheetData>) => {
    const link = sheet?.custom?.formAnswers;
    return link?.version === 1 && formFile(link.file) ? link.file : undefined;
  };
  const here = source(book.sheets?.[active]);
  if (here) return here;
  const files = new Set(
    Object.values(book.sheets ?? {})
      .map(source)
      .filter(Boolean),
  );
  return files.size === 1 ? [...files][0] : undefined;
}
