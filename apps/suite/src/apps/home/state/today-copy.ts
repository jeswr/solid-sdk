// AUTHORED-BY Claude Opus 5.6
/**
 * Home's last events and tasks, kept on this device so they are there when it opens without a
 * connection. Signing out and "Clear saved copies" remove it (`@/lib/session/device-storage`), and
 * Settings > Offline turns it off.
 */
import type { TodayLists } from "./today";

export const HOME_TODAY_PREFIX = "suite.home.today.v1.";
type Account = { webId: string; storageUrl: string };
type CopyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyFor = ({ webId, storageUrl }: Account) =>
  `${HOME_TODAY_PREFIX}${webId}\u0000${storageUrl}`;

export interface TodayCopy extends TodayLists {
  /** When it was read from the pod (ms). */
  savedAt: number;
}

export function readTodayCopy(account: Account, storage?: CopyStorage): TodayCopy | undefined {
  try {
    const text = (storage ?? globalThis.localStorage).getItem(keyFor(account));
    const { events, tasks, partial, savedAt } = JSON.parse(text ?? "") as TodayCopy;
    if (!Number.isFinite(savedAt)) return undefined;
    // JSON keeps times as text.
    const at = (time: Date | undefined) => (time ? new Date(time) : undefined);
    return {
      savedAt,
      partial,
      events: events.map((event) => ({ ...event, start: at(event.start), end: at(event.end) })),
      tasks: tasks.map((task) => ({ ...task, due: at(task.due) })),
    };
  } catch {
    return undefined; /* None saved, or browser storage is blocked. */
  }
}

/** Lists that may miss something never replace a whole copy: that would look like a quiet day. */
export function saveTodayCopy(account: Account, copy: TodayCopy, storage?: CopyStorage): void {
  if (copy.partial && readTodayCopy(account, storage)?.partial === false) return;
  try {
    (storage ?? globalThis.localStorage).setItem(keyFor(account), JSON.stringify(copy));
  } catch {
    /* Storage is full or blocked: Home then has nothing to show offline. */
  }
}

export function removeTodayCopy(account: Account, storage?: CopyStorage): void {
  try {
    (storage ?? globalThis.localStorage).removeItem(keyFor(account));
  } catch {
    /* Browser storage may be blocked. */
  }
}
