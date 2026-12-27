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

export function readDrafts(key: string): QuickDraft[] {
  try {
    return z.array(draft).parse(JSON.parse(sessionStorage.getItem(key) ?? "[]"));
  } catch {
    return [];
  }
}

export function keepDrafts(key: string, drafts: QuickDraft[]): boolean {
  try {
    if (drafts.length) sessionStorage.setItem(key, JSON.stringify(drafts));
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
