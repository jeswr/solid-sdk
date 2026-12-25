// AUTHORED-BY Claude Opus 5.6
/** A note as it is saved, so that a space at the end is no change. */
export const tidyNote = (text: string | undefined) =>
  text?.replace(/\r\n?/g, "\n").trim() || undefined;

/** What someone typed as a recipe's notes and hasn't saved yet. */
export interface NoteDraft {
  /** The notes that were there when they began. */
  from?: string | undefined;
  text: string;
}
export function parseNoteDraft(stored: unknown): NoteDraft | undefined {
  if (typeof stored !== "object" || stored === null) return undefined;
  const { from, text } = stored as Record<string, unknown>;
  if (typeof text !== "string") return undefined;
  return { text, ...(typeof from === "string" && { from }) };
}
/** What is left of a draft once `note` is in the pod: nothing, unless more was typed meanwhile. */
export const afterSaving = (
  draft: NoteDraft | undefined,
  note: string | undefined,
): NoteDraft | undefined =>
  draft && tidyNote(draft.text) !== note ? { from: note, text: draft.text } : undefined;
