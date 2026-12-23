// AUTHORED-BY Claude Opus 5.6
import type { WalletRecord } from "@jeswr/solid-wallet";

/** The part of the Tasks store a renewal reminder needs. */
export interface ReminderSink<Project extends { tracker: { stateStore?: string | undefined } }> {
  bootstrapInbox(): Promise<Project>;
  listTasks(stateStore: string): Promise<
    readonly {
      task: { rank?: number | undefined; title?: string | undefined; state: string };
    }[]
  >;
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
/** Put one task in the Tasks Inbox, unless an open one with the same title is already there. */
export async function addReminder<Project extends { tracker: { stateStore?: string | undefined } }>(
  store: ReminderSink<Project>,
  title: string,
  day: string,
  creator: string,
): Promise<"added" | "existing"> {
  const inbox = await store.bootstrapInbox();
  const { stateStore } = inbox.tracker;
  if (!stateStore) throw new TypeError("Inbox has no stateStore.");
  const tasks = (await store.listTasks(stateStore)).map(({ task }) => task);
  const same = (value: string | undefined) => value?.trim().toLowerCase() === title.toLowerCase();
  if (tasks.some((task) => task.state === "open" && same(task.title))) return "existing";
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  await store.createTask(inbox, {
    title,
    state: "open",
    creator,
    rank: Math.max(0, ...tasks.map((task) => task.rank ?? 0).filter(Number.isFinite)) + 1,
    // Tasks keeps an all-day due date as local midnight beside its calendar day.
    dueDate: new Date(year, month - 1, date),
    allDay: day,
  });
  return "added";
}
