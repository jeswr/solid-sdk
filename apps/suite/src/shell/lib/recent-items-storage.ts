// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * Where the recent-items index is kept, and how to forget it. Apart from `recent-items.ts`, whose
 * page names need every app's definition: a sign-out needs none of those.
 */
export const RECENT_ITEMS_PREFIX = "suite.recent.v1.";
export const recentItemsKey = (accountId: string) => `${RECENT_ITEMS_PREFIX}${accountId}`;
/** Late title updates belong to the visit that began before Clear saved copies. */
let revision = 0;
export const recentItemsRevision = () => revision;

/** Forget only browsing history; pending changes are the account's only unsent copy. */
export function clearRecentItems(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
  accountId?: string,
): void {
  if (accountId !== undefined) {
    storage.removeItem(recentItemsKey(accountId));
    return;
  }
  ++revision;
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key?.startsWith(RECENT_ITEMS_PREFIX)) storage.removeItem(key);
  }
}
