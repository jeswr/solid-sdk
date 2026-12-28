// AUTHORED-BY Claude Opus 5.6
import { encodeIdentifierRef, encodeRef } from "@/lib/refs";
import type { LocalSearchItem } from "@/shell/search/local-source";
import {
  type ChatClient,
  type JoinedRoom,
  type Message,
  type Room,
  type RoomSummary,
  roomTitle,
} from "../lib/client";
import { httpIri } from "../lib/model";
import { messagePlainText, messagePreview, personLabel } from "../lib/text";
import { contactName } from "./contact-people";
import { rememberedAnswers } from "./remembered";
import type { RemoteRooms } from "./remote-rooms";

/** Messages offered at most, the newest first: Enter searches the others. */
const MAX_MESSAGES = 300;
/** How much of one message is looked through. */
const MESSAGE_LENGTH = 1000;

/** The names somebody goes by: their own, and the one in Contacts. */
function namesOf(client: ChatClient, webId: string): string[] {
  const names = [client.knownName(webId), contactName(client, webId)];
  return [...new Set(names.filter((name) => name !== undefined && name !== ""))] as string[];
}
const when = (published: string | undefined) => {
  const time = Date.parse(published ?? "");
  return Number.isNaN(time) ? {} : { modified: new Date(time) };
};
function isWebId(webId: string): boolean {
  try {
    return !!httpIri(webId);
  } catch {
    return false;
  }
}

/** Where a found message opens: a reply in its thread, the others in their conversation. */
export function messageHref(
  room: string,
  { id, inReplyTo }: { id: string; inReplyTo?: string | undefined },
) {
  let href = "/chat";
  try {
    href = `/chat/r/${encodeRef(room)}`;
    // The thread route opens the thread from the reply itself.
    if (inReplyTo !== undefined) return `${href}/t/${encodeIdentifierRef(id)}`;
    return `${href}?message=${encodeIdentifierRef(id)}`;
  } catch {
    return href;
  }
}

/**
 * What the header's search lists while someone types: conversations and people, then messages.
 * Only what this visit has read already; undefined while the list of conversations isn't there.
 */
export function searchItems(
  client: ChatClient,
  remote: Pick<RemoteRooms, "overlay" | "summaries">,
  hidden: (room: JoinedRoom) => boolean,
  blocked: ReadonlySet<string>,
): LocalSearchItem[] | undefined {
  const answers = rememberedAnswers(client);
  const listed = answers.get("rooms") as JoinedRoom[] | undefined;
  if (!listed) return undefined;
  const rooms = remote.overlay(listed).filter((room) => !hidden(room));
  const summaries = {
    ...(answers.get("summaries") as Record<string, RoomSummary> | undefined),
    ...remote.summaries(),
  };
  const common = { app: "chat", type: "data", owner: client.webId } as const;
  const items = new Map<string, LocalSearchItem>();
  const partners = new Set<string>();
  const others = new Map<string, string[]>();
  const messages: { room: Room; title: string; message: Message }[] = [];
  for (const room of rooms) {
    const href = `/chat/r/${encodeRef(room.url)}`;
    if ("error" in room) {
      const { name, partner } = room.known ?? {};
      if (partner) partners.add(partner);
      if (name) items.set(room.url, { ...common, id: room.url, title: name.toWellFormed(), href });
      continue;
    }
    const members = room.members.filter((webId) => webId !== client.webId && !blocked.has(webId));
    const partner = room.isDirect ? (members[0] ?? client.webId) : undefined;
    const title = partner ? (namesOf(client, partner)[0] ?? personLabel(partner)) : roomTitle(room);
    if (partner) partners.add(partner);
    else for (const webId of members) others.set(webId, [...(others.get(webId) ?? []), title]);
    const read = answers.get(`messages ${room.url}`) as { messages: Message[] } | undefined;
    const latest = summaries[room.url]?.latest;
    for (const message of [...(latest ? [latest] : []), ...(read?.messages ?? [])])
      if (!message.deleted && !(message.author && blocked.has(message.author)))
        messages.push({ room, title, message });
    const said = latest && !(latest.author && blocked.has(latest.author)) ? latest : undefined;
    const preview = said && messagePreview(said.content, room.url);
    items.set(room.url, {
      ...common,
      id: room.url,
      title: title.toWellFormed(),
      href,
      ...(preview ? { detail: preview } : {}),
      ...when(latest?.published ?? room.created),
      body: members
        .flatMap((webId) => namesOf(client, webId))
        .join("\n")
        .toWellFormed(),
    });
  }
  for (const [webId, shared] of others) {
    const [name, ...also] = namesOf(client, webId);
    // Their direct message is listed by their name already.
    if (!name || partners.has(webId) || !isWebId(webId)) continue;
    items.set(webId, {
      ...common,
      type: "person",
      id: webId,
      title: name.toWellFormed(),
      href: `/chat/new?${new URLSearchParams({ with: webId })}`,
      detail: `In ${shared[0]}${shared.length > 1 ? ` and ${shared.length - 1} more` : ""}`,
      body: also.join("\n").toWellFormed(),
    });
  }
  messages.sort((a, b) => (b.message.published ?? "").localeCompare(a.message.published ?? ""));
  for (const { room, title, message } of messages.slice(0, MAX_MESSAGES)) {
    const text = messagePreview(message.content, room.url);
    if (!text || items.has(message.id)) continue;
    const author = message.author ?? "";
    const by =
      author === client.webId ? "You" : (namesOf(client, author)[0] ?? personLabel(author));
    items.set(message.id, {
      ...common,
      id: message.id,
      // The first word keeps a conversation whose own name starts with what is typed ahead of these.
      title: `Message: ${text}`.toWellFormed(),
      detail: `${by}${room.isDirect ? ` to ${by === "You" ? title : "you"}` : ` in ${title}`}`,
      href: messageHref(room.url, message),
      ...when(message.published),
      body: messagePlainText(message.content.slice(0, MESSAGE_LENGTH), room.url).toWellFormed(),
    });
  }
  return [...items.values()];
}
