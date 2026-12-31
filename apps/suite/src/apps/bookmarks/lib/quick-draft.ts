// AUTHORED-BY GPT-6.3 Astra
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

// Keep both kinds of unfinished work under the account and storage key that sign-out clears.
// Raw fields can include an incomplete address, whitespace and a tag still being typed.
const fields = z.object({
  url: z.string(),
  title: z.string(),
  description: z.string(),
  notes: z.string(),
  tags: z.array(z.string()),
});
const edit = z.object({
  id: z.string(),
  target: z.string(),
  opening: fields,
  draft: fields,
  query: z.string(),
  conflicts: z.array(fields.keyof()).optional(),
});
export type EditDraft = z.infer<typeof edit>;
const list = z.array(z.union([draft, edit]));
function read(key: string) {
  try {
    const items = list.parse(JSON.parse(sessionStorage.getItem(key) ?? "[]"));
    return {
      drafts: items.filter((item) => "text" in item),
      edits: items.filter((item) => "target" in item),
    };
  } catch {
    return undefined;
  }
}

export const readDrafts = (key: string): QuickDraft[] => read(key)?.drafts ?? [];
export const readEdits = (key: string): EditDraft[] => read(key)?.edits ?? [];

function write(key: string, items: (QuickDraft | EditDraft)[]): boolean {
  try {
    const stored = items.length ? JSON.stringify(items) : null;
    if (stored !== null) sessionStorage.setItem(key, stored);
    else sessionStorage.removeItem(key);
    return sessionStorage.getItem(key) === stored;
  } catch {
    return false;
  }
}

export function keepDrafts(key: string, drafts: QuickDraft[], expected?: QuickDraft[]): boolean {
  const current = read(key);
  // A failed initial read looks like an empty box. Don't replace words
  // that weren't in the last copy seen by this page.
  if (
    !current ||
    (expected && JSON.stringify(current.drafts) !== JSON.stringify(list.parse(expected)))
  )
    return false;
  return write(key, [...drafts, ...current.edits]);
}

/** An earlier reply may only clear the exact edit it saved. */
export function keepEdit(
  key: string,
  expected: EditDraft | undefined,
  next: EditDraft | undefined,
): boolean {
  const current = read(key);
  if (!current) return false;
  const id = next?.id ?? expected?.id;
  const previous = current.edits.find((item) => item.id === id);
  if (JSON.stringify(previous) !== JSON.stringify(expected && edit.parse(expected))) return false;
  const edits = current.edits.filter((item) => item.id !== id);
  if (next) edits.push(next);
  return write(key, [...current.drafts, ...edits]);
}
