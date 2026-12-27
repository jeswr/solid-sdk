// AUTHORED-BY Codex GPT-6
import { z } from "zod";

/** Only the quick box reads these. A shared link can arrive over unfinished typing. */
const draft = z.object({
  text: z.string(),
  details: z
    .object({
      title: z.string(),
      notes: z.string().optional(),
      editedTitle: z.boolean().optional(),
      editedNotes: z.boolean().optional(),
    })
    .optional(),
});
export type QuickDraft = z.infer<typeof draft>;
export const draftKey = ({ webId, storageUrl }: { webId: string; storageUrl: string }) =>
  `suite.bookmarks.quick.v1:${webId}\u0000${storageUrl}`;

const list = z.array(draft);
const read = (key: string) => list.parse(JSON.parse(sessionStorage.getItem(key) ?? "[]"));
export function readDrafts(key: string): QuickDraft[] {
  try {
    return read(key);
  } catch {
    return [];
  }
}

export function keepDrafts(key: string, drafts: QuickDraft[], expected?: QuickDraft[]): boolean {
  try {
    // A failed initial read looks like an empty box. Don't replace words
    // that weren't in the last copy seen by this page.
    if (expected && JSON.stringify(read(key)) !== JSON.stringify(list.parse(expected)))
      return false;
    const stored = drafts.length ? JSON.stringify(drafts) : null;
    if (stored !== null) sessionStorage.setItem(key, stored);
    else sessionStorage.removeItem(key);
    return sessionStorage.getItem(key) === stored;
  } catch {
    return false;
  }
}
