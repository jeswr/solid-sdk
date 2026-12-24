// AUTHORED-BY Claude Opus 5.6
import { countDrafts as countEntries } from "@/apps/journal/lib/drafts";
import { countDrafts as countBoards } from "@/apps/whiteboard/lib/drafts";

const counted = (count: number, one: string, many: string) =>
  count ? [`${count} ${count === 1 ? one : many}`] : [];

/**
 * What signing out of these accounts deletes for good: work that only this browser has, because
 * saving it to the pod failed or was never finished. Undefined when there is none. Changes that
 * wait in the shell's own queue are not listed: signing out keeps those.
 */
export function unsavedDrafts(webIds: Iterable<string>): string | undefined {
  try {
    let entries = 0;
    let boards = 0;
    for (const webId of new Set(webIds)) {
      entries += countEntries(localStorage, webId);
      boards += countBoards(localStorage, webId);
    }
    return (
      [
        ...counted(entries, "journal entry", "journal entries"),
        ...counted(boards, "whiteboard", "whiteboards"),
      ].join(" and ") || undefined
    );
  } catch {
    // Blocked storage holds no drafts.
    return undefined;
  }
}
