// AUTHORED-BY Claude Opus 5.6
/** The owner's side of questions that the agent answers again by itself, at a set time. */
import {
  type ConversationTurn,
  dropRepeat,
  MAX_REPEATS,
  putRepeat,
  type Repeat,
  repeatsIn,
  WEEKDAYS,
  type Weekday,
} from "@jeswr/agent-model";
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import { dateLocale } from "../../../lib/dates";
import { type AgentClient, ConflictError } from "./client";

export { type Repeat, WEEKDAYS, type Weekday };
export const WORKDAYS = WEEKDAYS.slice(0, 5);
const TRIES = 4;

async function stored(client: AgentClient) {
  const file = client.paths.conversationRepeats;
  const exists = (await client.list(client.paths.conversations)).some(({ url }) => url === file);
  return exists ? await client.graph(file) : undefined;
}
export async function readRepeats(client: AgentClient): Promise<Repeat[]> {
  const known = await stored(client);
  return known ? repeatsIn(known.dataset, client.paths.conversationRepeats) : [];
}
async function change(client: AgentClient, edit: (dataset: Store) => boolean): Promise<void> {
  const file = client.paths.conversationRepeats;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const known = await stored(client);
    const dataset = new Store(known ? [...known.dataset] : []);
    if (!edit(dataset)) return;
    const body = await serialize([...dataset], { format: "text/turtle" });
    try {
      if (known) await client.replace(file, body, known.etag ?? "");
      else await client.create(file, body);
      return;
    } catch (error) {
      // Another tab or device changed one at the same time: read that first.
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new ConflictError();
}
/** There are as many as the agent reads. */
export class TooManyRepeats extends Error {}
/** Put one in, in place of what its conversation had. */
export function saveRepeat(client: AgentClient, repeat: Repeat): Promise<void> {
  const file = client.paths.conversationRepeats;
  return change(client, (dataset) => {
    const others = repeatsIn(dataset, file).filter(
      ({ conversation }) => conversation !== repeat.conversation,
    );
    if (others.length >= MAX_REPEATS) throw new TooManyRepeats();
    putRepeat(dataset, file, repeat);
    return true;
  });
}
export function stopRepeat(client: AgentClient, conversation: string): Promise<void> {
  return change(client, (dataset) => {
    const { size } = dataset;
    dropRepeat(dataset, client.paths.conversationRepeats, conversation);
    return dataset.size < size;
  });
}

/** A command is not a question: the agent wouldn't do it again by itself. */
export const canRepeat = (turn: ConversationTurn) =>
  turn.role === "owner" &&
  Boolean(turn.text.trim() || turn.attachments?.length) &&
  !/^\s*\/(?:stop|remember|propose)\b/i.test(turn.text);

/** "every day", "every weekday", "every Monday and Friday". */
export function daysInWords(days: readonly Weekday[]): string {
  if (days.length === WEEKDAYS.length) return "every day";
  if (days.length === WORKDAYS.length && WORKDAYS.every((day) => days.includes(day)))
    return "every weekday";
  return `every ${new Intl.ListFormat("en-GB", { type: "conjunction" }).format(days)}`;
}
/** The chosen time as Settings shows times, with its place when that isn't where the reader is. */
export function timeInWords({ time, timeZone }: Repeat, here: string): string {
  const shown = new Intl.DateTimeFormat(dateLocale() ?? "en-GB", {
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(`2000-01-01T${time}:00Z`));
  return timeZone === here
    ? shown
    : `${shown} (${(timeZone.split("/").at(-1) as string).replaceAll("_", " ")} time)`;
}
