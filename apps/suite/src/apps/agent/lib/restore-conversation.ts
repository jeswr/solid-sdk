// AUTHORED-BY Claude Opus 5.6
/**
 * Undo for a deleted conversation. Everything it holds is read before the first of it is deleted,
 * and kept in this tab's memory, so that it can be written again exactly where it was.
 */
import { attachmentFolder, type ConversationTurn } from "@jeswr/agent-model";
import { messageFiles, readFile, restoreFile } from "./attachments";
import { type AgentClient, ConflictError, isLoaded } from "./client";
import { mapBounded } from "./collections";
import { NAME, nextTurnNumber, readTurn, restoreTurn } from "./conversation";
import { renameConversation } from "./conversation-names";
import { metadataNode } from "./paths";
import { type Repeat, readRepeats, saveRepeat } from "./repeats";

/** More than this is not held in memory for an Undo that is seldom used. */
export const KEEP_TURNS = 1000;
export const KEEP_BYTES = 30 * 1024 * 1024;

export interface KeptConversation {
  conversation: string;
  turns: readonly ConversationTurn[];
  files: readonly { url: string; blob: Blob }[];
  /** What its owner called it, if anything. */
  name: string | undefined;
  /** The question in it that its owner has answered at a set time, if any. */
  repeat: Repeat | undefined;
}

async function nameOf(client: AgentClient, conversation: string) {
  const file = client.paths.conversationNames;
  if (!(await client.list(client.paths.conversations)).some(({ url }) => url === file)) return "";
  return metadataNode((await client.graph(file)).dataset, conversation).text(NAME);
}
async function filesOf(client: AgentClient, folder: string, turns: readonly ConversationTurn[]) {
  const named = new Set(turns.flatMap((turn) => messageFiles(turn).map(({ url }) => url)));
  const files: { url: string; blob: Blob }[] = [];
  let size = 0;
  for (const { url } of named.size ? await client.list(folder) : []) {
    // A file that no message has was never sent. It is still in the box, if it is anywhere.
    if (!named.has(url)) continue;
    const blob = await readFile(client, url);
    size += blob.size;
    if (size > KEEP_BYTES) throw new Error("Too much to keep");
    files.push({ url, blob });
  }
  return files;
}
/**
 * All of a conversation, or undefined when a part of it can't be read, isn't known or is too
 * large to keep. Then deleting it can't be undone, and the owner is asked first.
 */
export async function keepConversation(
  client: AgentClient,
  conversation: string,
): Promise<KeptConversation | undefined> {
  try {
    const folder = attachmentFolder(conversation);
    const [members, name, repeats] = await Promise.all([
      client.list(conversation),
      nameOf(client, conversation),
      readRepeats(client),
    ]);
    if (members.some(({ container, url }) => container && url !== folder)) return undefined;
    const urls = members.filter(({ container }) => !container).map(({ url }) => url);
    // Anything that isn't a message is refused here too.
    nextTurnNumber(urls, conversation);
    if (urls.length > KEEP_TURNS) return undefined;
    const rows = await mapBounded(urls, (url) => readTurn(client, url));
    if (!rows.every(isLoaded)) return undefined;
    const turns = rows.map(({ record }) => record);
    const repeat = repeats.find((one) => one.conversation === conversation);
    return { conversation, turns, files: await filesOf(client, folder, turns), name, repeat };
  } catch {
    return undefined;
  }
}

/**
 * Read the messages that are not in the copy, because the agent or another device wrote them after
 * it was made. One that can't be read stops the deletion.
 */
export async function keepLate(
  client: AgentClient,
  kept: KeptConversation,
  late: Map<string, ConversationTurn>,
  urls: readonly string[],
): Promise<void> {
  const known = new Set(kept.turns.map(({ id }) => id));
  for (const url of urls) {
    if (known.has(url) || late.has(url)) continue;
    const row = await readTurn(client, url);
    if (!isLoaded(row)) throw new Error("A message that just arrived can't be read");
    late.set(url, row.record);
  }
}

const there = (error: unknown) => {
  if (!(error instanceof ConflictError)) throw error;
};
/**
 * Write it again. Files come before the messages that name them, and the newest message before the
 * others: it says whether the agent owes an answer, so no earlier question is answered twice. What
 * is there already is left as it is, so this can be tried again after a part of it failed.
 */
export async function restoreConversation(
  client: AgentClient,
  { conversation, turns, files, name, repeat }: KeptConversation,
  /** Messages that were saved while it was being deleted. */
  late: readonly ConversationTurn[] = [],
): Promise<void> {
  const all = new Map([...turns, ...late].map((turn) => [turn.id, turn]));
  const [newest, ...others] = [...all.values()].sort((a, b) =>
    b.id.localeCompare(a.id, "en", { numeric: true }),
  );
  await client.createContainer(conversation).catch(there);
  if (files.length) await client.createContainer(attachmentFolder(conversation)).catch(there);
  await mapBounded(files, ({ url, blob }) => restoreFile(client, url, blob));
  if (newest) await restoreTurn(client, newest);
  await mapBounded(others, (turn) => restoreTurn(client, turn));
  if (name) await renameConversation(client, conversation, name);
  if (repeat) await saveRepeat(client, repeat);
}

/** The conversations that are not shown, because they are on their way out of the pod. */
export interface HiddenConversations {
  get(): ReadonlySet<string>;
  subscribe(listener: () => void): () => void;
  hide(conversation: string): void;
  show(conversation: string): void;
  /** It is deleted. Once the pod's own list is without it, there is nothing left to hide. */
  deleted(conversation: string): void;
  listed(conversations: readonly string[]): void;
}
function createHidden(): HiddenConversations {
  let hidden: ReadonlySet<string> = new Set();
  const gone = new Set<string>();
  const listeners = new Set<() => void>();
  const change = (next: Iterable<string>) => {
    hidden = new Set(next);
    for (const listener of [...listeners]) listener();
  };
  const show = (conversation: string) => {
    gone.delete(conversation);
    if (hidden.has(conversation)) change([...hidden].filter((url) => url !== conversation));
  };
  return {
    get: () => hidden,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hide: (conversation) => change([...hidden, conversation]),
    show,
    deleted: (conversation) => void gone.add(conversation),
    listed(conversations) {
      for (const conversation of [...gone])
        if (!conversations.includes(conversation)) show(conversation);
    },
  };
}
/** Kept for a session, because the list is drawn anew with each conversation that is opened. */
const sessions = new WeakMap<object, HiddenConversations>();
export function hiddenConversations(session: object): HiddenConversations {
  const known = sessions.get(session) ?? createHidden();
  sessions.set(session, known);
  return known;
}
