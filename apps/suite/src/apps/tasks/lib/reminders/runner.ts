// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { formatDue } from "../format/due";
import type { StoredTask } from "../model/store";
import type { TaskView } from "../views/types";
import {
  createMemoryFiredStore,
  type FiredReminderStore,
  isLegacyReminderKey,
} from "./fired-store";
import {
  type CollectedReminder,
  collectDueReminders,
  type DueReminder,
  type ReminderTask,
  reminderFireTimes,
  reminderSchedule,
} from "./scheduler";

/** The slice of the Tasks cache snapshot the reminder runner reads. */
export interface ReminderSnapshot {
  readonly status: "loading" | "ready" | "error";
  readonly projects: readonly { readonly url: string }[];
  readonly tasks: Readonly<
    Record<string, { readonly status: string; readonly items: readonly StoredTask[] }>
  >;
  /** Visible projections: hidden (delayed-delete) and removed tasks are already absent. */
  readonly views: readonly TaskView[];
}
export interface ReminderSource {
  getSnapshot(): ReminderSnapshot;
  subscribe(listener: () => void): () => void;
}
export interface ReminderEvent extends DueReminder {
  /** Trigger time identity, used as the Notification tag and toast id. */
  tag: string;
  /** Due-time text, e.g. "Due today 17:00". */
  body: string;
  /** Scheduling inputs for delivery retries; unrelated task edits keep these unchanged. */
  schedules?: readonly string[];
}
export type ReminderNotifier = (event: ReminderEvent) => void | Promise<void>;
export interface ReminderRun {
  delivered: ReminderEvent[];
  errors: unknown[];
  /** Claimed but not delivered (failed or stopped); retried by the next tick. */
  undelivered: ReminderEvent[];
}
export interface ReminderTickOptions {
  /** Earlier undelivered events, kept while their task is still due-able and in the window. */
  retry?: readonly ReminderEvent[];
  /** Checked before each claim and delivery, so a stopped scheduler leaves later keys untouched. */
  active?: () => boolean;
}
const WINDOW = 86400000;

/** True once the project list and every project's task load have settled. */
export function remindersReady(snapshot: ReminderSnapshot): boolean {
  return (
    snapshot.status === "ready" &&
    snapshot.projects.every((project) => {
      const load = snapshot.tasks[project.url];
      return load !== undefined && load.status !== "loading";
    })
  );
}

/** Open, visible, dated tasks with reminders. Invalid reminder data is reported, not thrown. */
export function reminderTasks(snapshot: ReminderSnapshot): {
  tasks: ReminderTask[];
  errors: unknown[];
} {
  const stored = new Map<string, StoredTask>();
  for (const load of Object.values(snapshot.tasks))
    for (const item of load.items) stored.set(item.url, item);
  const tasks: ReminderTask[] = [];
  const errors: unknown[] = [];
  for (const view of snapshot.views) {
    const item = stored.get(view.url);
    if (view.state !== "open" || !view.hasReminders || !view.due || !item) continue;
    try {
      tasks.push({
        url: view.url,
        title: view.title || "Untitled task",
        due: view.due,
        ...(view.allDay ? { allDay: view.allDay } : {}),
        reminders: item.task.reminders,
        state: "open",
        // Moves keep the creation time and title, but not the URL or anonymous trigger ids.
        ...(view.created ? { identity: `${view.created.toISOString()}|${view.title}` } : {}),
      });
    } catch (error) {
      errors.push(error);
    }
  }
  return { tasks, errors };
}

export function reminderBody(task: Pick<ReminderTask, "due" | "allDay">, now: Date): string {
  return `Due ${formatDue(task, now).replace(/^(Today|Tomorrow)\b/, (day) => day.toLowerCase())}`;
}

/** One scheduler tick: claim and deliver every due reminder. Never throws. */
export async function runReminderTick(
  snapshot: ReminderSnapshot,
  now: Date,
  store: FiredReminderStore,
  notify: ReminderNotifier,
  options: ReminderTickOptions = {},
): Promise<ReminderRun> {
  const { tasks, errors } = reminderTasks(snapshot);
  let due: CollectedReminder[] = [];
  try {
    const result = await collectDueReminders(
      tasks,
      now,
      store,
      WINDOW,
      options.active,
      store.deliver,
    );
    due = result.due;
    errors.push(...result.errors);
  } catch (error) {
    errors.push(error);
  }
  const byUrl = new Map(tasks.map((task) => [task.url, task]));
  // The durable store retries from the current snapshot. Only eager, claim-only stores
  // need the in-memory list of events they could not finish.
  const retry = store.deliver ? [] : (options.retry ?? []);
  const events = [
    ...retry
      .filter((event) => {
        const task = byUrl.get(event.taskUrl);
        if (!task || event.fireTime > now || event.fireTime.getTime() <= now.getTime() - WINDOW)
          return false;
        return task.reminders.some((reminder) => {
          try {
            return reminderFireTimes(task, reminder).some(
              (time) =>
                time.at.getTime() === event.fireTime.getTime() &&
                (!event.schedules || event.schedules.includes(reminderSchedule(task, reminder))),
            );
          } catch {
            return false;
          }
        });
      })
      .map((event) => ({ event, dispatch: undefined })),
    ...due.map(({ dispatch, ...reminder }) => {
      const event = {
        ...reminder,
        tag: `${reminder.taskUrl}@${reminder.fireTime.toISOString()}`,
        body: reminderBody(byUrl.get(reminder.taskUrl) as ReminderTask, now),
        schedules: (byUrl.get(reminder.taskUrl) as ReminderTask).reminders.flatMap((trigger) => {
          const task = byUrl.get(reminder.taskUrl) as ReminderTask;
          try {
            return reminderFireTimes(task, trigger).some(
              (time) => time.at.getTime() === reminder.fireTime.getTime(),
            )
              ? [reminderSchedule(task, trigger)]
              : [];
          } catch {
            return [];
          }
        }),
      };
      return { event, dispatch };
    }),
  ];
  const delivered: ReminderEvent[] = [];
  const undelivered: ReminderEvent[] = [];
  for (const { event, dispatch } of events) {
    const send = async () => {
      if (options.active && !options.active()) {
        undelivered.push(event);
        return false;
      }
      await notify(event);
      return true;
    };
    try {
      if (await (dispatch ? dispatch(send) : send())) delivered.push(event);
    } catch (error) {
      errors.push(error);
      undelivered.push(event);
    }
  }
  return { delivered, errors, undelivered };
}

/** Keep a tab-local claim cache across primary/fallback transitions. Reports the first failure. */
export function fallbackFiredStore(
  primary: FiredReminderStore,
  onError: (error: unknown) => void,
  fallback: FiredReminderStore = createMemoryFiredStore(),
): FiredReminderStore {
  let reported = false;
  const known = new Set<string>();
  function report(error: unknown) {
    if (!reported) {
      reported = true;
      onError(error);
    }
  }
  return {
    async claim(key, legacy) {
      if (known.has(key)) return false;
      // Reserve synchronously so overlapping callers in this tab cannot both win.
      known.add(key);
      try {
        // Keep consulting and merging the durable fallback, including after page reload.
        // Mirroring new claims there also covers the next primary outage.
        let previousKeys: string[] = [];
        try {
          previousKeys = (await fallback.keys?.()) ?? [];
        } catch (error) {
          report(error);
        }
        // Legacy suppression depends on its original recorded time. Keep consulting
        // those records in the fallback rather than recreating them with today's time.
        for (const previous of previousKeys)
          if (!isLegacyReminderKey(previous)) await primary.claim(previous);
        if (!(await primary.claim(key, legacy))) return false;
        try {
          return await fallback.claim(key, legacy);
        } catch (error) {
          report(error);
          return true;
        }
      } catch (error) {
        report(error);
        try {
          return await fallback.claim(key, legacy);
        } catch (error) {
          known.delete(key);
          throw error;
        }
      }
    },
    async keys() {
      let primaryKeys: string[] = [];
      try {
        primaryKeys = (await primary.keys?.()) ?? [];
      } catch (error) {
        report(error);
      }
      return [...new Set([...known, ...primaryKeys, ...((await fallback.keys?.()) ?? [])])];
    },
    async has(key) {
      if (known.has(key)) return true;
      try {
        if (await primary.has?.(key)) return true;
      } catch (error) {
        report(error);
      }
      try {
        return (await fallback.has?.(key)) ?? false;
      } catch (error) {
        report(error);
        return false;
      }
    },
    // Retention applies to every durable layer. A failing primary must not stop the fallback.
    async prune() {
      try {
        await primary.prune?.();
      } catch (error) {
        report(error);
      }
      await fallback.prune?.();
    },
  };
}

export interface ReminderSchedulerOptions {
  source: ReminderSource;
  store: FiredReminderStore;
  notify: ReminderNotifier;
  now?: () => Date;
  onError?: (errors: unknown[]) => void;
  intervalMs?: number;
  /** False skips a tick before claiming, e.g. in a hidden tab that could only show a toast. */
  canDeliver?: () => boolean;
  /** Ticks when this document becomes visible again. */
  document?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
}
export interface ReminderScheduler {
  /** Queue one tick; resolves undefined while loading, unable to deliver, or after stop. */
  tick(): Promise<ReminderRun | undefined>;
  stop(): void;
}
export const REMINDER_INTERVAL = 5 * 60_000;

/** When the next reminder after `now` is due, so that it is shown then and not at the next tick. */
export function nextReminder(snapshot: ReminderSnapshot, now: Date): Date | undefined {
  let next: Date | undefined;
  for (const task of reminderTasks(snapshot).tasks)
    for (const reminder of task.reminders) {
      let times: ReturnType<typeof reminderFireTimes> = [];
      try {
        times = reminderFireTimes(task, reminder);
      } catch {
        // The tick reports a reminder that can't be read.
      }
      for (const { at } of times) if (at > now && (!next || at < next)) next = at;
    }
  return next;
}

/**
 * Claimed but undelivered events, per fired store. A scheduler stopped mid-tick (unmount,
 * account switch, strict-mode remount) leaves the claim recorded as fired; the next scheduler
 * on the same store retries the delivery instead of losing it (int10 584-3).
 */
const pendingDelivery = new WeakMap<FiredReminderStore, ReminderEvent[]>();
/**
 * Tags delivered through each store, with their fire times. A scheduler stopped mid-tick
 * reports its events as undelivered when it settles, even those its successor delivered
 * meanwhile from the shared list; these tags keep them out of the next retry.
 */
const deliveredTags = new WeakMap<FiredReminderStore, Map<string, number>>();

/**
 * Ticks once tasks have loaded, when the next reminder is due, every interval, and on becoming
 * visible. Ticks run serially.
 */
export function startReminderScheduler(options: ReminderSchedulerOptions): ReminderScheduler {
  const { source, store, notify, document } = options;
  const now = options.now ?? (() => new Date());
  const interval = options.intervalMs ?? REMINDER_INTERVAL;
  let stopped = false;
  let loaded = false;
  let queue: Promise<unknown> = Promise.resolve();
  const tick = (): Promise<ReminderRun | undefined> => {
    const run = queue.then(async () => {
      const snapshot = source.getSnapshot();
      if (stopped || !remindersReady(snapshot) || options.canDeliver?.() === false)
        return undefined;
      const retry = pendingDelivery.get(store) ?? [];
      const at = now();
      const result = await runReminderTick(snapshot, at, store, notify, {
        retry,
        active: () => !stopped,
      });
      if (store.deliver) {
        // A fresh scan retries an interrupted delivery, including after a full page reload.
        if (result.errors.length) options.onError?.(result.errors);
        return result;
      }
      const sent = deliveredTags.get(store) ?? new Map<string, number>();
      deliveredTags.set(store, sent);
      for (const event of result.delivered) sent.set(event.tag, event.fireTime.getTime());
      // A retry older than the window is dropped anyway, so its tag need not be kept.
      for (const [tag, fired] of sent) if (fired <= at.getTime() - WINDOW) sent.delete(tag);
      // Keep events another scheduler on this store added while this tick ran.
      const handled = new Set(retry);
      const added = (pendingDelivery.get(store) ?? []).filter((event) => !handled.has(event));
      pendingDelivery.set(
        store,
        [...added, ...result.undelivered].filter((event) => !sent.has(event.tag)),
      );
      if (result.errors.length) options.onError?.(result.errors);
      return result;
    });
    // A throwing error reporter must not stall later ticks.
    queue = run.catch(() => undefined);
    return run;
  };
  let wake: ReturnType<typeof setTimeout> | undefined;
  let views: ReminderSnapshot["views"] | undefined;
  /** Between ticks, wait for the next reminder itself when it comes sooner. */
  const plan = () => {
    clearTimeout(wake);
    wake = undefined;
    const at = now();
    const next = nextReminder(source.getSnapshot(), at);
    const wait = next && next.getTime() - at.getTime();
    if (stopped || wait === undefined || wait > interval) return;
    wake = setTimeout(() => {
      void tick().finally(plan);
    }, wait);
  };
  const check = () => {
    const snapshot = source.getSnapshot();
    if (!remindersReady(snapshot)) return;
    if (!loaded) {
      loaded = true;
      void tick();
    }
    if (snapshot.views === views) return;
    views = snapshot.views;
    plan();
  };
  const visible = () => {
    if (document?.visibilityState === "visible") void tick();
  };
  const unsubscribe = source.subscribe(check);
  const timer = setInterval(() => {
    void tick();
    plan();
  }, interval);
  document?.addEventListener("visibilitychange", visible);
  check();
  return {
    tick,
    stop() {
      stopped = true;
      unsubscribe();
      clearInterval(timer);
      clearTimeout(wake);
      document?.removeEventListener("visibilitychange", visible);
    },
  };
}
