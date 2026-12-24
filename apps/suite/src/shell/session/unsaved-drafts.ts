// AUTHORED-BY Claude Opus 5.6
import { isAccountDraftKey } from "@/lib/session/app-draft-cleanup";
import type { SuiteAccount } from "./types";

/** Unsaved work by the start of its key. Reply receipts and notes about sites are not work. */
const WORK = [
  ["journal:draft:", "Journal"],
  ["publish:editor:", "Publish"],
  ["solid-slides:drafts:", "Slides"],
  ["suite.tasks.draft.", "Tasks"],
  ["whiteboard.drafts.", "Whiteboard"],
] as const;

/**
 * The apps holding work that only this device has and that signing out of these accounts deletes
 * (`purgeAccountDrafts`), because saving it to the pod failed or was never finished: "Journal and
 * Slides". Undefined when there is none. Changes that wait in the shell's own queue are not
 * counted: signing out keeps those.
 */
export function unsavedDrafts(
  accounts: readonly Pick<SuiteAccount, "webId" | "storageUrl" | "kind">[],
): string | undefined {
  const found = new Set<string>();
  for (const area of ["localStorage", "sessionStorage"] as const)
    try {
      for (const key of Object.keys(window[area])) {
        const work = WORK.find(([start]) => key.startsWith(start));
        if (work && accounts.some((account) => isAccountDraftKey(key, account))) found.add(work[1]);
      }
    } catch {
      // Blocked storage holds no drafts.
    }
  if (!found.size) return undefined;
  return new Intl.ListFormat("en-GB").format([...found].sort());
}
