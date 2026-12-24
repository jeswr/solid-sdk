// AUTHORED-BY Claude Opus 5.6
/** The task or event that a message to the demo agent asked for, and how the owner's app adds it. */
import type { ConversationTurn } from "@jeswr/agent-model";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { plainText } from "./chips";
import { type Addition, additionIn } from "./demo-additions";
import { formatDate, formatTime, formatWhen } from "./format";

export type { Addition } from "./demo-additions";

/** Read as it was on the day it was written, so "tomorrow" never moves. */
export function additionFor(
  turn: Pick<ConversationTurn, "text" | "createdAt">,
): Addition | undefined {
  const found = additionIn(plainText(turn.text), new Date(turn.createdAt));
  return typeof found === "object" ? found : undefined;
}

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
/** A day at its own midnight on the reader's clock, or the instant itself. */
export const startOf = (value: string) => new Date(isDay(value) ? `${value}T00:00:00` : value);

/** "Event, Mon 28 Dec, 13:00 to 14:00": what will be written, beside its title. */
export function additionDetail({ kind, start, end, priority }: Addition, now: number): string {
  const parts: string[] = [kind === "task" ? "Task" : "Event"];
  if (start) {
    const at = startOf(start).getTime();
    const when = isDay(start) ? formatDate(at, now) : formatWhen(at, now);
    const until =
      end && (formatDate(end) === formatDate(at) ? formatTime(end) : formatWhen(end, now));
    parts.push(`${kind === "task" ? "due " : ""}${when}${until ? ` to ${until}` : ""}`);
    if (kind === "event" && isDay(start)) parts.push("all day");
  } else parts.push("no date");
  if (priority) parts.push(`${priority} priority`);
  return parts.join(", ");
}

/** The part of the Tasks store that finding an added task needs. */
export interface AddedTasks {
  listProjects(): Promise<readonly { tracker: { stateStore?: string | undefined } }[]>;
  listTasks(stateStore: string): Promise<
    readonly {
      url: string;
      task: {
        title?: string | undefined;
        created?: Date | undefined;
        dueDate?: Date | undefined;
      };
    }[]
  >;
}
const taskId = (turn: string) => `agent-${bytesToHex(sha256(utf8ToBytes(turn))).slice(0, 32)}`;
/**
 * Whether the task from this message is in Tasks. Moving a task to another project gives it a new
 * address, so there it is known by its title, its date and by being newer than the message.
 */
export async function taskAdded(
  store: AddedTasks,
  { title, start }: Addition,
  turn: Pick<ConversationTurn, "id" | "createdAt">,
): Promise<boolean> {
  const asked = Date.parse(turn.createdAt);
  const due = start ? startOf(start).getTime() : undefined;
  for (const { tracker } of await store.listProjects()) {
    const tasks = tracker.stateStore ? await store.listTasks(tracker.stateStore) : [];
    if (
      tasks.some(
        ({ url, task }) =>
          url.endsWith(`/${taskId(turn.id)}.ttl`) ||
          (task.title === title &&
            task.dueDate?.getTime() === due &&
            (task.created?.getTime() ?? 0) >= asked),
      )
    )
      return true;
  }
  return false;
}

/** The part of the Tasks store that adding one task needs. */
export interface AdditionSink<Project extends { tracker: { stateStore?: string | undefined } }> {
  bootstrapInbox(): Promise<Project>;
  listTasks(stateStore: string): Promise<readonly { task: { rank?: number | undefined } }[]>;
  createTask(
    project: Project,
    data: {
      title: string;
      state: "open";
      creator: string;
      rank: number;
      dueDate?: Date;
      allDay?: string;
      priority?: "high" | "medium" | "low";
    },
    id: string,
  ): Promise<unknown>;
}

/**
 * Puts the task at the end of the Tasks Inbox. Its address comes from the message, and it is only
 * ever created, so pressing again after a lost answer finds the first one.
 */
export async function addTask<Project extends { tracker: { stateStore?: string | undefined } }>(
  store: AdditionSink<Project>,
  { title, start, priority }: Addition,
  turn: string,
  creator: string,
): Promise<"added" | "existing"> {
  const inbox = await store.bootstrapInbox();
  const { stateStore } = inbox.tracker;
  if (!stateStore) throw new TypeError("Inbox has no stateStore.");
  const ranks = (await store.listTasks(stateStore)).map(({ task }) => task.rank ?? 0);
  try {
    await store.createTask(
      inbox,
      {
        title,
        state: "open",
        creator,
        rank: Math.max(0, ...ranks.filter(Number.isFinite)) + 1,
        ...(start ? { dueDate: startOf(start) } : {}),
        ...(start && isDay(start) ? { allDay: start } : {}),
        ...(priority ? { priority } : {}),
      },
      taskId(turn),
    );
  } catch (error) {
    if ((error as { status?: number }).status === 412) return "existing";
    throw error;
  }
  return "added";
}
