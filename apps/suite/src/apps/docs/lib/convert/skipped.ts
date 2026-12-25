// AUTHORED-BY Codex
export const DOCX_FORMATTING_WARNING = "Some formatting may differ from the original";

export interface SkippedItem {
  label: string;
  count: number;
  /** The content is in the document, in another form that the label describes. */
  kept?: true;
}

export function reportSkipped(skipped: SkippedItem[], label: string, count = 1) {
  const item = skipped.find((item) => item.label === label);
  if (item) item.count += count;
  else skipped.push({ label, count });
}

/** Tell the person about content that was imported in another form. */
export function reportKept(skipped: SkippedItem[], label: string, count = 1) {
  const item = skipped.find((item) => item.label === label);
  if (item) item.count += count;
  else skipped.push({ label, count, kept: true });
}
