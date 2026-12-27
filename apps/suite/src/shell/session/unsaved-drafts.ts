// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { entryFor } from "@/lib/session/device-storage";
import type { SuiteAccount } from "./types";

/** Unsaved work that goes with the account, by the start of its key (see `device-storage.ts`). */
const WORK: Readonly<Record<string, string>> = {
  "journal:draft:1:": "Journal",
  "suite.tasks.draft.v1:": "Tasks",
  "suite.drive.folder-draft.": "Drive",
  "suite.drive.share-retry.": "Drive",
  "suite.bookmarks.unsent.v1:": "Bookmarks",
  "suite.bookmarks.quick.v1:": "Bookmarks",
  "events:form:": "Events",
};

/** A new event that a link filled in, and nobody has written in yet, is no work. */
function isWork(prefix: string, value: string | null): boolean {
  if (prefix !== "events:form:") return true;
  try {
    return Object(JSON.parse(value ?? "null")).untouched !== true;
  } catch {
    return false;
  }
}

/**
 * The apps holding work that only this device has and that signing out of these accounts, or
 * without them of everyone signed in here in any tab, deletes:
 * "Journal and Tasks". Undefined when there is none. Work that sign-out keeps for the account's
 * return is not counted: its own notice tells the person about that.
 */
export function unsavedDrafts(accounts?: readonly SuiteAccount[]): string | undefined {
  const found = new Set<string>();
  for (const area of ["localStorage", "sessionStorage"] as const)
    try {
      const storage = window[area];
      for (const key of Object.keys(storage)) {
        const entry = entryFor(key);
        const app = entry && WORK[entry.prefix];
        if (!app || !isWork(entry.prefix, storage.getItem(key))) continue;
        const rest = key.slice(entry.prefix.length);
        if (entry.signedOut?.(rest)) continue;
        if (
          !accounts ||
          accounts.some((account) => entry.owns(rest, account, () => storage.getItem(key)))
        )
          found.add(app);
      }
    } catch {
      // Blocked storage holds no drafts.
    }
  if (!found.size) return undefined;
  return new Intl.ListFormat("en-GB").format([...found].sort());
}
