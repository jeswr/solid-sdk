// AUTHORED-BY Claude Opus 5.6
/** The owner's side of questions that the agent answers again by itself, at a set time. */
import {
  type ConversationTurn,
  digestOf,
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
import { type AgentClient, AgentReadError, ConflictError } from "./client";
import { mapBounded } from "./collections";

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
async function change(
  client: AgentClient,
  edit: (dataset: Store) => boolean | Promise<boolean>,
): Promise<void> {
  const file = client.paths.conversationRepeats;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const known = await stored(client);
    const dataset = new Store(known ? [...known.dataset] : []);
    if (!(await edit(dataset))) return;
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
/** What the owner had in front of them when they chose. */
export interface RepeatChoice {
  /** The question, as it was shown. */
  shown: ConversationTurn;
  /** What repeated in its conversation then. */
  previous: Repeat | undefined;
}
const same = (one: Repeat | undefined, other: Repeat | undefined) =>
  one && other ? digestOf(one) === digestOf(other) : one === other;

/** The digest of the question, once the pod still has the one that was shown. */
async function checkedQuestion(client: AgentClient, repeat: Repeat, shown: ConversationTurn) {
  if (
    shown.role !== "owner" ||
    shown.id !== repeat.question ||
    shown.conversation !== repeat.conversation ||
    shown.attributedTo !== repeat.owner
  )
    throw new Error("This isn't the question that was shown");
  const { record } = await client.read(repeat.question, "conversation-turn");
  const digest = digestOf(record);
  if (digest !== digestOf(shown)) throw new ConflictError();
  return digest;
}
/** Whether the pod itself says that a conversation is no longer there. */
async function isGone(client: AgentClient, conversation: string): Promise<boolean> {
  try {
    await client.graph(conversation);
    return false;
  } catch (error) {
    return error instanceof AgentReadError && (error.status === 404 || error.status === 410);
  }
}
/** Of the owner's own, those whose conversation was deleted although they couldn't be then. */
async function leftBehind(client: AgentClient, repeat: Repeat, others: readonly Repeat[]) {
  if (await isGone(client, repeat.conversation)) return [];
  const listed = new Set((await client.list(client.paths.conversations)).map(({ url }) => url));
  const missing = others.filter(
    ({ conversation, owner }) => owner === repeat.owner && !listed.has(conversation),
  );
  const gone = await mapBounded(missing, ({ conversation }) => isGone(client, conversation));
  return missing.filter((_, at) => gone[at]);
}
/**
 * Put one in, in place of what its conversation had. With a choice, only while the question and
 * what repeated are still what the owner saw. "restore" leaves anything chosen since as it is.
 */
export function saveRepeat(
  client: AgentClient,
  repeat: Repeat,
  choice?: RepeatChoice | "restore",
): Promise<void> {
  const file = client.paths.conversationRepeats;
  return change(client, async (dataset) => {
    const all = repeatsIn(dataset, file);
    const others = all.filter(({ conversation }) => conversation !== repeat.conversation);
    const known = all.find(({ conversation }) => conversation === repeat.conversation);
    let next = repeat;
    if (choice === "restore") {
      if (known) return false;
    } else if (choice) {
      const questionDigest = await checkedQuestion(client, repeat, choice.shown);
      if (!same(known, choice.previous)) throw new ConflictError();
      next = { ...repeat, questionDigest };
    }
    if (others.length >= MAX_REPEATS) {
      const gone = await leftBehind(client, repeat, others);
      if (others.length - gone.length >= MAX_REPEATS) throw new TooManyRepeats();
      for (const { conversation } of gone) dropRepeat(dataset, file, conversation);
    }
    putRepeat(dataset, file, next);
    return true;
  });
}
/** With `shown`, only while that is still what repeats. */
export function stopRepeat(
  client: AgentClient,
  conversation: string,
  shown?: Repeat,
  /** Told what is taken out, before it is. */
  taking?: (repeat: Repeat | undefined) => void,
): Promise<void> {
  const file = client.paths.conversationRepeats;
  return change(client, (dataset) => {
    const known = repeatsIn(dataset, file).find((repeat) => repeat.conversation === conversation);
    if (shown && !same(known, shown)) throw new ConflictError();
    taking?.(known);
    const { size } = dataset;
    dropRepeat(dataset, file, conversation);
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
