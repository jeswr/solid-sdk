// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { type ConversationTurn, toRdf } from "@jeswr/agent-model";
import { serialize } from "@jeswr/rdf-serialize";
import { textChips } from "@jeswr/suite-sdk/chips/core";
import { type AgentClient, ConflictError, type Loaded, type Row } from "./client";
import { type Collection, collection, mapBounded, selectMembers } from "./collections";
import { guardSlug } from "./paths";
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
/** All writers reserve a numbered immutable resource; a conflict always re-lists. */
export async function appendOwnerTurn(
  client: AgentClient,
  id: string,
  owner: string,
  text: string,
  now = () => new Date(),
  /** The requests this message is about, such as the draft it changes. */
  refersToProposal: string[] = [],
): Promise<ConversationTurn> {
  if (!text.trim() || text.length > TURN_TEXT_LIMIT)
    throw new Error("Write a message of at most 16,384 characters");
  const conversation = client.paths.resolveSlug("conversations", id);
  for (let attempt = 0; attempt < 5; attempt++) {
    const members = await client.list(conversation);
    const n = nextTurnNumber(
      members.filter((m) => !m.container).map((m) => m.url),
      conversation,
    );
    const turn: ConversationTurn = {
      type: "conversation-turn",
      id: `${conversation}${n}.ttl`,
      conversation,
      attributedTo: owner,
      role: "owner",
      text,
      createdAt: now().toISOString(),
      refersToProposal,
    };
    const graph = toRdf(turn);
    const body = await serialize([...graph], { format: "text/turtle" });
    try {
      keep(client, turn, await client.create(turn.id, body));
      return turn;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new Error("Conversation is busy. Try again.");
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
async function readTurn(client: AgentClient, url: string): Promise<Row<ConversationTurn>> {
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

export interface ConversationSummary {
  id: string;
  title: string;
  /** The start of the last message. */
  preview: string;
  updatedAt: string;
  last: { role: "owner" | "agent"; createdAt: string };
}
/**
 * Every conversation, most recent first, from its first and last message only. One that was
 * opened but never written in has nothing to show, and is left out.
 */
export async function readConversationList(
  client: AgentClient,
): Promise<Collection<ConversationSummary>> {
  const containers = selectMembers(
    (await client.list(client.paths.conversations)).filter((member) => member.container),
  );
  const rows = await mapBounded(
    containers.members,
    async ({ url }): Promise<Row<ConversationSummary>[]> => {
      try {
        const { members } = await listed(client, url);
        const [last, first] = await Promise.all(
          [members[0], members.at(-1)].map((member) => member && readTurn(client, member.url)),
        );
        for (const row of [last, first]) if (row && "error" in row) throw row.error;
        const ending = (last as Loaded<ConversationTurn> | undefined)?.record;
        const opening = (first as Loaded<ConversationTurn> | undefined)?.record;
        if (!ending || !opening) return [];
        const record: ConversationSummary = {
          id: url,
          title: conversationTitle(opening.text),
          preview: plainText(ending.text).replace(/\s+/g, " ").slice(0, 160),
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

export type TextPart = string | ReturnType<typeof textChips>[number]["ref"];
/** A message as plain text and the pod items it names. Nothing else in it is ever interpreted. */
export function messageParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const chip of textChips(text)) {
    if (chip.from > from) parts.push(text.slice(from, chip.from));
    parts.push(chip.ref);
    from = chip.to;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
export const plainText = (text: string) =>
  messageParts(text)
    .map((part) => (typeof part === "string" ? part : part.label))
    .join("");

/**
 * How long to wait before asking again whether an answer has arrived, for pods that don't
 * announce changes. Quick while an answer is likely, then ever rarer; undefined means stop.
 */
export function replyPollDelay(attempt: number): number | undefined {
  if (attempt < 30) return 2000;
  if (attempt < 60) return 10_000;
  return attempt < 120 ? 60_000 : undefined;
}
