// AUTHORED-BY Claude Opus 5.6
/**
 * Home's last events and tasks, kept on this device so they are there when it opens without a
 * connection. Signing out and "Clear saved copies" remove it (`@/lib/session/device-storage`), and
 * Settings > Offline turns it off.
 */
import { localDayKey } from "@/apps/tasks/lib/views/days";
import { DAYS_AHEAD, shiftDay, type TodayLists } from "./today";

export const HOME_TODAY_PREFIX = "suite.home.today.v1.";
type Account = { webId: string; storageUrl: string };
type CopyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyFor = ({ webId, storageUrl }: Account) =>
  `${HOME_TODAY_PREFIX}${webId}\u0000${storageUrl}`;

export interface TodayCopy extends TodayLists {
  /** When it was read from the pod (ms). */
  savedAt: number;
}

const dayOf = (time: number) => localDayKey(new Date(time));

/**
 * What a copy can't answer on a later day. It holds a week of events from the day it was made, so
 * from the next day on the end of the week shown is missing; its tasks last the week.
 */
export function copyMisses(copy: TodayLists & { savedAt?: number }, now: Date) {
  const made = new Date(copy.savedAt ?? now);
  return {
    events: copy.partial || localDayKey(made) < localDayKey(now),
    tasks: copy.partial || localDayKey(shiftDay(made, DAYS_AHEAD)) < localDayKey(now),
  };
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

/**
 * Lists that may miss something never replace a whole copy of the same day: that would look like a
 * quiet day. An earlier day's copy ends earlier, so it misses something too.
 */
export function saveTodayCopy(account: Account, copy: TodayCopy, storage?: CopyStorage): void {
  if (copy.partial) {
    const kept = readTodayCopy(account, storage);
    if (kept?.partial === false && dayOf(kept.savedAt) === dayOf(copy.savedAt)) return;
  }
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
