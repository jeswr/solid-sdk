// AUTHORED-BY Claude Opus 5.6
import type { WalletRecord } from "@jeswr/solid-wallet";
import { localDay } from "./dates";

interface StoredReminder {
  task: {
    rank?: number | undefined;
    title?: string | undefined;
    state: string;
    dueDate?: Date | undefined;
    /** `YYYY-MM-DD`, for a task that is due on a day rather than at a time. */
    allDay?: string | undefined;
  };
}
/** The part of the Tasks store a renewal reminder needs. */
export interface ReminderSink<
  Project extends { tracker: { stateStore?: string | undefined } },
  Stored extends StoredReminder = StoredReminder,
> {
  bootstrapInbox(): Promise<Project>;
  listTasks(stateStore: string): Promise<readonly Stored[]>;
  updateTask(item: Stored, change: (task: Stored["task"]) => void): Promise<unknown>;
  createTask(
    project: Project,
    data: {
      title: string;
      state: "open";
      creator: string;
      rank: number;
      dueDate: Date;
      allDay: string;
    },
  ): Promise<unknown>;
}
/** Only the card's name goes to Tasks: never its number, holder or notes. */
export const reminderTitle = (item: Pick<WalletRecord, "name">) => `Renew ${item.name.trim()}`;
/**
 * Put one task in the Tasks Inbox, unless an open one with the same title and day is already
 * there. One for another day, such as from the last renewal, moves to the new day.
 */
export async function addReminder<
  Project extends { tracker: { stateStore?: string | undefined } },
  Stored extends StoredReminder,
>(
  store: ReminderSink<Project, Stored>,
  title: string,
  day: string,
  creator: string,
  /** Another card has the same name, so a task for another day may be about that one. */
  nameShared = false,
): Promise<"added" | "existing" | "moved"> {
  const inbox = await store.bootstrapInbox();
  const { stateStore } = inbox.tracker;
  if (!stateStore) throw new TypeError("Inbox has no stateStore.");
  const tasks = await store.listTasks(stateStore);
  const same = (value: string | undefined) => value?.trim().toLowerCase() === title.toLowerCase();
  const open = tasks.filter(({ task }) => task.state === "open" && same(task.title));
  const dayOf = ({ allDay, dueDate }: StoredReminder["task"]) =>
    allDay ?? (dueDate && localDay(dueDate));
  if (open.some(({ task }) => dayOf(task) === day)) return "existing";
  const [earlier] = open;
  if (earlier && !nameShared) {
    await store.updateTask(earlier, (task) => {
      task.allDay = day;
    });
    return "moved";
  }
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  await store.createTask(inbox, {
    title,
    state: "open",
    creator,
    rank: Math.max(0, ...tasks.map(({ task }) => task.rank ?? 0).filter(Number.isFinite)) + 1,
    // Tasks keeps an all-day due date as local midnight beside its calendar day.
    dueDate: new Date(year, month - 1, date),
    allDay: day,
  });
  return "added";
}
