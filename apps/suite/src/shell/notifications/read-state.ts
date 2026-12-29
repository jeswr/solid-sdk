// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { type AccountIdSet, createAccountIdSet } from "../../lib/account-id-set";

export type NotificationReadState = AccountIdSet;
/** Newest receipts kept per account; older notifications have long left the tray. */
export const MAX_READ_RECEIPTS = 500;
const readsKey = (accountId: string) => `suite:notification-reads:${accountId}`;
const dismissalsKey = (accountId: string) => `suite:notification-dismissals:${accountId}`;

export function createNotificationReadState(
  accountId: string,
  storage?: Pick<Storage, "getItem" | "setItem">,
): NotificationReadState {
  return createAccountIdSet(readsKey(accountId), accountId, MAX_READ_RECEIPTS, storage);
}

/** What the person dismissed, kept on this device until its source stops listing it. */
export interface NotificationDismissals {
  load(): Set<string>;
  /** `sources` are the ones listing the notification now. */
  save(id: string, sources: readonly string[]): void;
  remove(id: string): void;
  /**
   * Call with each successful listing. Forgets, and returns, the source's dismissals that it no
   * longer lists. Some sources answer a failure with an empty or partial list, so an empty list
   * proves nothing and an ID has to be missing twice running.
   */
  prune(source: string, listed: readonly string[]): Set<string>;
}

export function createNotificationDismissals(
  accountId: string,
  storage?: Pick<Storage, "getItem" | "setItem">,
): NotificationDismissals {
  const saved = createAccountIdSet(dismissalsKey(accountId), accountId, MAX_READ_RECEIPTS, storage);
  // One record for each source that lists the notification: `["source","id"]`.
  const record = (source: string, id: string) => JSON.stringify([source, id]);
  const records = () =>
    [...saved.load()].flatMap((key) => {
      try {
        const [source, id] = JSON.parse(key) as [string, string];
        return [{ key, source, id }];
      } catch {
        return [];
      }
    });
  let missing = new Set<string>();
  return {
    load: () => new Set(records().map(({ id }) => id)),
    save: (id, sources) => saved.save(new Set(sources.map((source) => record(source, id)))),
    remove(id) {
      saved.remove?.(
        new Set(
          records()
            .filter((entry) => entry.id === id)
            .map(({ key }) => key),
        ),
      );
    },
    prune(source, listed) {
      if (!listed.length) return new Set();
      const gone = records().filter(
        (entry) => entry.source === source && !listed.includes(entry.id),
      );
      const again = gone.filter(({ key }) => missing.has(key));
      missing = new Set([
        ...[...missing].filter((key) => !key.startsWith(`[${JSON.stringify(source)},`)),
        ...gone.map(({ key }) => key),
      ]);
      if (again.length) saved.remove?.(new Set(again.map(({ key }) => key)));
      return new Set(again.map(({ id }) => id));
    },
  };
}

/** Whether another tab changed this account's receipts or dismissals (a null key clears all). */
export function changesNotificationState(event: Pick<StorageEvent, "key">, accountId: string) {
  return (
    event.key === null ||
    event.key === readsKey(accountId) ||
    event.key === dismissalsKey(accountId)
  );
}
