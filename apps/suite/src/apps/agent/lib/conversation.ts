// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  attachmentFolder,
  attachmentName,
  type ConversationTurn,
  digestOf,
  toRdf,
} from "@jeswr/agent-model";
import type { ContainerMember } from "@jeswr/ldp-container";
import { serialize } from "@jeswr/rdf-serialize";
import { type DraftFile, dropFile, messageWords, storedAt, storeFiles } from "./attachments";
import { plainText } from "./chips";
import { type AgentClient, ConflictError, isLoaded, type Loaded, type Row } from "./client";
import { type Collection, collection, mapBounded, selectMembers } from "./collections";
import { guardSlug, metadataNode } from "./paths";
import { newest } from "./readers";

// agent-model's shared text schema is private (records.ts); keep its exact bound here.
export const TURN_TEXT_LIMIT = 16_384;

export function isConversationUnread(
  last: { role: string; createdAt: string } | undefined,
  lastRead: number,
): boolean {
  return last?.role === "agent" && Date.parse(last.createdAt) > lastRead;
}
export function nextTurnNumber(urls: readonly string[], conversation: string): number {
  let max = -1;
  for (const url of urls) {
    if (!url.startsWith(conversation)) throw new Error("Turn outside conversation");
    const match = /^(0|[1-9]\d*)\.ttl$/.exec(url.slice(conversation.length));
    if (!match) throw new Error("Unrecognised conversation record");
    const n = Number(match[1]);
    if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER)
      throw new Error("Turn number exceeds bound");
    max = Math.max(max, n);
  }
  return max + 1;
}
/** What is remembered of the attempts to save one message. */
export interface TurnAttempt {
  /** The lowest number it was written under. Its first copy can only be there or later. */
  from?: number | undefined;
  /** There are messages already. If none is left, the conversation was deleted meanwhile. */
  existing?: boolean | undefined;
}
const turnNumber = (url: string, conversation: string) =>
  Number(url.slice(conversation.length).replace(/\.ttl$/, ""));
/** Whether a turn is this very message: the same words from the same person at the same time. */
export const isSameMessage = (
  turn: ConversationTurn,
  message: { text: string; at: string },
): boolean => turn.role === "owner" && turn.text === message.text && turn.createdAt === message.at;
/**
 * All writers reserve a numbered immutable resource; a conflict always re-lists. An answer can be
 * lost after the message has landed, so any earlier attempt is looked for before it is written
 * again. If that can't be checked, nothing is written.
 */
export async function appendOwnerTurn(
  client: AgentClient,
  id: string,
  owner: string,
  text: string,
  now = () => new Date(),
  /** The requests this message is about, such as the draft it changes. */
  refersToProposal: string[] = [],
  /** Keep this and pass it again to retry the same message, with the same time. */
  tried: TurnAttempt = {},
  files: readonly DraftFile[] = [],
): Promise<ConversationTurn> {
  if ((!text.trim() && !files.length) || text.length > TURN_TEXT_LIMIT)
    throw new Error("Write a message of at most 16,384 characters");
  const conversation = client.paths.resolveSlug("conversations", id);
  const at = now().toISOString();
  let attachments: string[] | undefined;
  for (let attempt = 0; attempt < 5; attempt++) {
    const urls = (await client.list(conversation)).filter((m) => !m.container).map((m) => m.url);
    if (tried.existing && !urls.length) {
      // It was deleted while the files were on their way, now or in an earlier try: they go too.
      if (files.length) await tidyConversation(client, conversation).catch(() => {});
      throw new Error("This conversation was deleted.");
    }
    const n = nextTurnNumber(urls, conversation);
    const from = tried.from;
    if (from !== undefined) {
      const landed = await mapBounded(
        urls.filter((url) => turnNumber(url, conversation) >= from),
        (url) => readTurn(client, url),
      );
      const copy = landed.find((row) => isLoaded(row) && isSameMessage(row.record, { text, at }));
      if (copy && isLoaded(copy)) return copy.record;
      if (landed.some((row) => !isLoaded(row)))
        throw new Error("Couldn't check whether this message was already saved.");
    }
    if (files.length && !attachments) {
      attachments = await storeFiles(client, conversation, files);
      // That can take a while, so look again at what is there before writing the message.
      attempt--;
      continue;
    }
    tried.from ??= n;
    const turn: ConversationTurn = {
      type: "conversation-turn",
      id: `${conversation}${n}.ttl`,
      conversation,
      attributedTo: owner,
      role: "owner",
      text,
      createdAt: at,
      refersToProposal,
      ...(attachments && { attachments }),
    };
    try {
      await writeTurn(client, turn);
      return turn;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new Error("Conversation is busy. Try again.");
}
async function writeTurn(client: AgentClient, turn: ConversationTurn) {
  const body = await serialize([...toRdf(turn)], { format: "text/turtle" });
  keep(client, turn, await client.create(turn.id, body));
}
/**
 * Whether the pod has exactly this message, read anew. It fails when it can't be read, so that
 * one that isn't known is never taken for the one that is.
 */
export async function isStored(client: AgentClient, turn: ConversationTurn): Promise<boolean> {
  const { record } = await client.read(turn.id, "conversation-turn");
  return digestOf(record) === digestOf(turn);
}
/** Put a message of a deleted conversation back. The same one may be there already. */
export async function restoreTurn(client: AgentClient, turn: ConversationTurn): Promise<void> {
  try {
    await writeTurn(client, turn);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    if (!(await isStored(client, turn))) throw new Error("Another message has this address");
  }
}
/**
 * Delete what a conversation holds: its files first, then its messages. The newest goes last: it
 * says whether the agent owes an answer, so what is left of an interrupted deletion never asks for
 * a new one.
 */
export async function emptyConversation(
  client: AgentClient,
  conversation: string,
  /** Sees all that is in it before the first of it is deleted. */
  look?: (urls: readonly string[]) => Promise<void>,
): Promise<void> {
  const members = await client.list(conversation);
  const turns = members
    .filter(({ container }) => !container)
    .map(({ url }) => url)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  await look?.(members.map(({ url }) => url));
  await discardFolders(client, members);
  const last = turns.pop();
  await mapBounded(turns, client.discard);
  if (last) await client.discard(last);
  await client.discard(conversation);
}
async function discardFolders(client: AgentClient, members: readonly ContainerMember[]) {
  for (const { url } of members.filter(({ container }) => container)) {
    await mapBounded(
      (await client.list(url)).map((file) => file.url),
      client.discard,
    );
    await client.discard(url);
  }
}
/**
 * Delete a conversation that never got a message, and any files that were meant for one. A message
 * is never deleted here: if one arrives meanwhile, the pod refuses to delete what holds it.
 */
export async function tidyConversation(client: AgentClient, conversation: string): Promise<void> {
  const members = await client.list(conversation);
  const folder = attachmentFolder(conversation);
  // Only what it knows is cleared away: files that were meant for a message.
  if (!members.every(({ url }) => url === folder)) return;
  if (members.length) {
    const files = await client.list(folder);
    if (!files.every(({ url }) => attachmentName(conversation, url))) return;
    // A message may have come with one of them since.
    if ((await client.list(conversation)).some(({ url }) => url !== folder)) return;
    await mapBounded(files, ({ url }) => client.discard(url));
    await client.discard(folder);
  }
  await client.discard(conversation);
}
/**
 * A file of a message that wasn't sent was taken out of it. It leaves the pod too, unless the
 * message arrived after all. If that can't be checked, it stays.
 */
export async function releaseFile(client: AgentClient, id: string, file: DraftFile) {
  const url = storedAt(file);
  const conversation = client.paths.resolveSlug("conversations", id);
  if (!url?.startsWith(conversation)) return;
  const turns = (await client.list(conversation)).filter(({ container }) => !container);
  const rows = await mapBounded(turns, (turn) => readTurn(client, turn.url));
  if (rows.every((row) => isLoaded(row) && !row.record.attachments?.includes(url)))
    await dropFile(client, file);
}
export async function newConversation(
  client: AgentClient,
  uuid = crypto.randomUUID(),
): Promise<string> {
  const id = guardSlug(uuid);
  try {
    await client.createContainer(client.paths.conversations);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
  }
  await client.createContainer(client.paths.resolveSlug("conversations", id));
  return id;
}

/**
 * Turns are written once and never edited, so each is read once per workspace. Checking a
 * conversation for news then costs one listing, however long the conversation is.
 */
const kept = new WeakMap<AgentClient, Map<string, Loaded<ConversationTurn>>>();
function turnsOf(client: AgentClient) {
  const turns = kept.get(client) ?? new Map<string, Loaded<ConversationTurn>>();
  kept.set(client, turns);
  return turns;
}
function keep(client: AgentClient, record: ConversationTurn, etag: string | null) {
  turnsOf(client).set(record.id, { url: record.id, record, etag, verified: "unchecked" });
}
/** Nothing of a deleted conversation is shown again. */
export function forgetTurns(client: AgentClient, conversation: string) {
  const turns = turnsOf(client);
  for (const url of [...turns.keys()]) if (url.startsWith(conversation)) turns.delete(url);
}
export async function readTurn(client: AgentClient, url: string): Promise<Row<ConversationTurn>> {
  const turns = turnsOf(client);
  const known = turns.get(url);
  if (known) return known;
  try {
    const row = await client.read(url, "conversation-turn");
    turns.set(url, row);
    return row;
  } catch (error) {
    return { url, error };
  }
}
/** The turns of a conversation in the order they were written, newest first. */
async function listed(client: AgentClient, conversation: string) {
  return selectMembers(
    (await client.list(conversation)).filter((member) => !member.container),
    undefined,
    (a, b) => b.url.localeCompare(a.url, "en", { numeric: true }),
  );
}
/** One conversation, oldest message first. Unreadable messages keep their place as rows. */
export async function readThread(
  client: AgentClient,
  id: string,
): Promise<Collection<ConversationTurn>> {
  const { members, ...metadata } = await listed(
    client,
    client.paths.resolveSlug("conversations", id),
  );
  return collection(
    await mapBounded(members.toReversed(), ({ url }) => readTurn(client, url)),
    metadata,
  );
}
/** What is already known of a conversation, to draw before the first listing returns. */
export function knownThread(client: AgentClient, id: string): ConversationTurn[] {
  const conversation = client.paths.resolveSlug("conversations", id);
  return [...turnsOf(client).values()]
    .map(({ record }) => record)
    .filter((turn) => turn.conversation === conversation)
    .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

export const NAME = "http://purl.org/dc/terms/title";
/** What the owner calls each conversation. Without that file, or a name in it, there is none. */
async function readNames(client: AgentClient, listed: readonly { url: string }[]) {
  const file = client.paths.conversationNames;
  if (!listed.some(({ url }) => url === file)) return () => undefined;
  try {
    const { dataset } = await client.graph(file);
    return (conversation: string) => metadataNode(dataset, conversation).text(NAME)?.trim();
  } catch {
    // A conversation can be found by its first message too.
    return () => undefined;
  }
}

export interface ConversationSummary {
  id: string;
  title: string;
  /** The start of the last message. */
  preview: string;
  updatedAt: string;
  last: { role: "owner" | "agent"; createdAt: string };
}
/** By then, no device is still sending the first message of a conversation. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;
async function clearAbandoned(client: AgentClient, conversation: string) {
  const { dataset } = await client.graph(conversation);
  const changed = metadataNode(dataset, conversation).text("http://purl.org/dc/terms/modified");
  if (Date.parse(String(changed)) < Date.now() - ABANDONED_MS)
    await tidyConversation(client, conversation);
}
/**
 * Every conversation, most recent first, from its first and last message only. One that was
 * opened but never written in has nothing to show, and is left out.
 */
export async function readConversationList(
  client: AgentClient,
): Promise<Collection<ConversationSummary>> {
  const members = await client.list(client.paths.conversations);
  const containers = selectMembers(members.filter((member) => member.container));
  const name = await readNames(client, members);
  const rows = await mapBounded(
    containers.members,
    async ({ url }): Promise<Row<ConversationSummary>[]> => {
      try {
        const { members } = await listed(client, url);
        // A first message that never arrived can leave its files, where nobody would see them.
        if (!members.length) await clearAbandoned(client, url).catch(() => {});
        const [last, first] = await Promise.all(
          [members[0], members.at(-1)].map((member) => member && readTurn(client, member.url)),
        );
        for (const row of [last, first]) if (row && "error" in row) throw row.error;
        const ending = (last as Loaded<ConversationTurn> | undefined)?.record;
        const opening = (first as Loaded<ConversationTurn> | undefined)?.record;
        if (!ending || !opening) return [];
        const record: ConversationSummary = {
          id: url,
          title: name(url) || conversationTitle(messageWords(opening)),
          preview: plainText(messageWords(ending)).replace(/\s+/g, " ").slice(0, 160),
          updatedAt: ending.createdAt,
          last: { role: ending.role, createdAt: ending.createdAt },
        };
        return [{ url, etag: null, verified: "unchecked", record }];
      } catch (error) {
        return [{ url, error }];
      }
    },
  );
  return collection(newest(rows.flat()), containers);
}

const TITLE_LIMIT = 60;
/** What a conversation is called: its first message, without the command that started it. */
export function conversationTitle(text: string | undefined): string {
  const words = plainText(text ?? "")
    .replace(/^\s*\/remember\s+/i, "Remember: ")
    .replace(/^\s*\/propose\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "New conversation";
  const letters = [...words];
  return letters.length > TITLE_LIMIT
    ? `${letters
        .slice(0, TITLE_LIMIT - 1)
        .join("")
        .trimEnd()}…`
    : words;
}

/**
 * How long to wait before asking again how far an answer is, so that it can be read as it is
 * written. An agent that never says, or takes long, is asked less often. Undefined means stop.
 */
export function progressPollDelay(attempt: number, says: boolean): number | undefined {
  if (attempt < 180) return says ? 1000 : 5000;
  return attempt < 720 ? 5000 : undefined;
}
/**
 * How long to wait before asking again whether an answer has arrived, for pods that don't
 * announce changes. Quick while an answer is likely, then ever rarer; undefined means stop.
 */
export function replyPollDelay(attempt: number): number | undefined {
  if (attempt < 30) return 2000;
  if (attempt < 60) return 10_000;
  return attempt < 120 ? 60_000 : undefined;
}
