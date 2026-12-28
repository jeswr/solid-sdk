// AUTHORED-BY Claude Opus 5.6
/**
 * What the owner does with a whole conversation: name it, delete it, and find it again.
 *
 * Messages are written once and numbered, and a conversation's folder holds nothing else, so its
 * name is kept beside the folders, in one file. The agent never reads that file: a name is for
 * the owner alone, and is shown as text.
 */
import type { ConversationTurn } from "@jeswr/agent-model";
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import { forgetFiles, messageFiles, names } from "./attachments";
import { plainText } from "./chips";
import { type AgentClient, ConflictError, isLoaded } from "./client";
import { isTruncated, mapBounded } from "./collections";
import {
  type ConversationSummary,
  emptyConversation,
  forgetTurns,
  NAME,
  readThread,
} from "./conversation";
import { metadataNode, resourceSlug } from "./paths";
import { loadedRecords } from "./readers";
import { type Repeat, stopRepeat } from "./repeats";

export const NAME_LIMIT = 80;
const TRIES = 4;

/** An empty name gives a conversation its first message as its title again. */
export async function renameConversation(
  client: AgentClient,
  conversation: string,
  name: string,
): Promise<void> {
  const file = client.paths.conversationNames;
  const title = [...name.replace(/\s+/g, " ").trim()].slice(0, NAME_LIMIT).join("");
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const exists = (await client.list(client.paths.conversations)).some(({ url }) => url === file);
    if (!exists && !title) return;
    const { dataset, etag } = exists
      ? await client.graph(file)
      : { dataset: new Store(), etag: null };
    metadataNode(dataset, conversation).setText(NAME, title || undefined);
    const body = await serialize([...dataset], { format: "text/turtle" });
    try {
      if (exists) await client.replace(file, body, etag ?? "");
      else await client.create(file, body);
      return;
    } catch (error) {
      // Another tab or device named something at the same time: read that first.
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new ConflictError();
}

/** A message that arrives meanwhile keeps the folder from going, and is deleted next. */
export async function deleteConversation(
  client: AgentClient,
  conversation: string,
  look?: (urls: readonly string[]) => Promise<void>,
  /** The copy for Undo. It gets the question that repeated here when that was taken out. */
  kept?: { repeat: Repeat | undefined },
): Promise<void> {
  // Until then the question still repeats, or was stopped elsewhere: Undo has nothing to do.
  if (kept) kept.repeat = undefined;
  for (let attempt = 1; ; attempt++) {
    try {
      await emptyConversation(client, conversation, look);
      break;
    } catch (error) {
      if (attempt >= TRIES) throw error;
    }
  }
  forgetTurns(client, conversation);
  forgetFiles(client, conversation);
  // It is gone whether or not its name could be taken out of the file.
  await renameConversation(client, conversation, "").catch(() => {});
  await stopRepeat(client, conversation, undefined, (repeat) => {
    if (kept) kept.repeat = repeat;
  }).catch(() => {});
}

const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Every word that was typed is in the text, whatever its accents and capitals. */
export function hasWords(text: string, query: string): boolean {
  const all = folded(text);
  return folded(query)
    .split(/\s+/)
    .every((word) => all.includes(word));
}
const AROUND = 40;
/** The part of a message that has the first of the words, on one line. */
export function snippet(text: string, query: string): string {
  const words = [...plainText(text).replace(/\s+/g, " ").trim()];
  const [first = ""] = folded(query).split(/\s+/);
  // Folded one letter at a time, so that the place found is the place in the text.
  const at = words
    .map((letter) => folded(letter)[0] ?? " ")
    .join("")
    .indexOf(first);
  // Begin with a whole word, a little before what was found.
  const start = at > AROUND ? words.lastIndexOf(" ", at - AROUND / 2) + 1 : 0;
  const part = words.slice(start, start + 160).join("");
  return start ? `…${part}` : part;
}
export interface AllTurns {
  /** The messages of each conversation, oldest first. */
  turns: Map<string, ConversationTurn[]>;
  /** False when some could not be read, or were too many to. */
  complete: boolean;
  /** What was newest when they were read. */
  asOf: string;
}
/** A search that found everything is kept, so opening a result doesn't read it all again. */
const kept = new WeakMap<AgentClient, AllTurns>();
export const keptTurns = (client: AgentClient) => kept.get(client);
/** Every message of these conversations, to look for words in. */
export async function readAllTurns(
  client: AgentClient,
  conversations: readonly string[],
  asOf: string,
): Promise<AllTurns> {
  const before = kept.get(client);
  if (before?.asOf === asOf) return before;
  let complete = true;
  const turns = new Map<string, ConversationTurn[]>();
  await mapBounded([...conversations], async (conversation) => {
    try {
      const rows = await readThread(client, resourceSlug(conversation) as string);
      if (isTruncated(rows) || !rows.every(isLoaded)) complete = false;
      turns.set(conversation, loadedRecords(rows));
    } catch {
      complete = false;
    }
  });
  const all = { turns, complete, asOf };
  if (complete) kept.set(client, all);
  return all;
}
export interface Hit {
  /** What to show of the conversation. */
  preview: string;
  /** The message that has the words, if they are not in the title. */
  turn?: ConversationTurn | undefined;
}
/** Whether a conversation has the words: in its title first, and else in its newest message. */
export function hitIn(
  row: ConversationSummary,
  turns: readonly ConversationTurn[],
  query: string,
): Hit | undefined {
  if (hasWords(row.title, query)) return { preview: row.preview };
  const words = (turn: ConversationTurn) =>
    [turn.text, names(messageFiles(turn))].filter(Boolean).join("\n");
  const turn = turns.findLast((row) => hasWords(plainText(words(row)), query));
  return turn && { preview: snippet(words(turn), query), turn };
}
