// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Read only from `use-recent.tsx`, which imports this module on demand: Mail's and Chat's code
// is never part of the Contacts bundle.
import { textChips } from "@jeswr/suite-sdk/chips/core";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { ChatClient } from "@/apps/chat/lib/client";
import { loadRooms } from "@/apps/chat/lib/model";
import { loadBlockedWebIds } from "@/apps/chat/state/blocked-list";
import { MailClient } from "@/apps/mail/lib/client";
import { hasApp } from "@/lib/left-out-apps";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/types";

/**
 * At most this many message documents are read per folder, shared between the mail accounts.
 * Mail keeps no index of who wrote what, and folders have no date order, so finding one
 * person's newest mail for certain would mean reading every message. This reads a bounded
 * sample instead, once for all contacts, and the card links to Mail's own search for the rest.
 */
export const RECENT_FOLDERS = [
  ["inbox", 50],
  ["sent", 40],
  ["archive", 30],
] as const;
const MAX_ACCOUNTS = 2;
/** How long a read sample answers for every contact opened. */
export const RECENT_TTL = 5 * 60_000;
export const RECENT_LIMIT = 4;
/** Direct messages are looked for in at most this many joined rooms. */
export const RECENT_ROOMS = 25;
/** The direct chat's newest message is looked for in this many days. */
const CHAT_DAYS = 7;

type SampledMessage = Awaited<ReturnType<MailClient["folderSample"]>>[number];
export interface MailSample {
  messages: readonly SampledMessage[];
  /** An account was left out, or a folder held at least as many messages as were read, so others may be missing. */
  partial: boolean;
  mailProblem?: "forbidden" | "unavailable";
}
export interface RecentEmail {
  id: string;
  href: string;
  subject: string;
  date?: Date;
  /** The person wrote it; otherwise it was sent to them. */
  received: boolean;
  unread: boolean;
}
export interface RecentChat {
  href: string;
  /** The newest message of the last few days, when there is one. */
  text?: string;
  own?: boolean;
  date?: Date;
}
export interface RecentActivity extends Pick<MailSample, "partial" | "mailProblem"> {
  emails: RecentEmail[];
  /** Mail's search for this person, also useful when only part of their mail was checked. */
  searchHref: string;
  chat?: RecentChat;
}

/** A bare, lower-case address; an address that cannot be decoded matches nothing. */
function address(iri: string): string {
  try {
    return decodeURIComponent(iri.replace(/^mailto:/i, "")).toLowerCase();
  } catch {
    return "";
  }
}

/** Mail's search syntax for everything from or to these addresses. */
export function mailSearchHref(emails: readonly string[]): string {
  const query = [...new Set(emails.map(address).filter(Boolean))]
    .flatMap((email) => {
      const quoted = JSON.stringify(email);
      return [`from:${quoted}`, `to:${quoted}`];
    })
    .join(" OR ");
  return `/mail/search?q=${encodeURIComponent(query)}`;
}

/** Only successful reads live for the session sample's five minutes, including empty folders. */
interface MailReads {
  accounts?: string[];
  folders: Map<string, readonly SampledMessage[]>;
}

export async function sampleMail(
  client: Pick<MailClient, "accounts" | "folderSample">,
  reads: MailReads = { folders: new Map() },
): Promise<MailSample> {
  reads.accounts ??= await client.accounts();
  const all = reads.accounts;
  const accounts = all.slice(0, MAX_ACCOUNTS);
  let partial = all.length > accounts.length;
  let mailProblem: MailSample["mailProblem"];
  const messages = new Map<string, SampledMessage>();
  for (const account of accounts)
    for (const [folder, cap] of RECENT_FOLDERS) {
      const share = Math.floor(cap / accounts.length);
      try {
        const key = JSON.stringify([account, folder]);
        let read = reads.folders.get(key);
        if (!read) {
          read = await client.folderSample(account, [folder], share);
          reads.folders.set(key, read);
        }
        partial ||= read.length >= share;
        for (const message of read) messages.set(message.value, message);
      } catch (error) {
        // An unreadable archive should not hide a conversation in the inbox.
        partial = true;
        if (classifyError(error) === "forbidden") mailProblem = "forbidden";
        else mailProblem ??= "unavailable";
      }
    }
  return { messages: [...messages.values()], partial, ...(mailProblem && { mailProblem }) };
}

/** The newest message with this person in each conversation, newest conversation first. */
export function recentEmails(sample: MailSample, emails: readonly string[]): RecentEmail[] {
  const theirs = new Set(emails.map(address).filter(Boolean));
  const newest = new Map<string, RecentEmail>();
  const time = (email: RecentEmail) => email.date?.getTime() ?? 0;
  for (const message of sample.messages) {
    const received = message.sender !== undefined && theirs.has(address(message.sender));
    if (!received && ![...message.to, ...message.cc].some((iri) => theirs.has(address(iri))))
      continue;
    const id = message.partOfThread ?? message.value;
    const email: RecentEmail = {
      id,
      href: `/mail/t/${encodeRef(id)}`,
      subject: message.subjectLine?.trim() || "(No subject)",
      ...(message.dateSent ? { date: message.dateSent } : {}),
      received,
      unread: received && !message.isRead,
    };
    const known = newest.get(id);
    if (!known || time(email) > time(known)) newest.set(id, email);
  }
  return [...newest.values()].sort((a, b) => time(b) - time(a)).slice(0, RECENT_LIMIT);
}

type Room = Awaited<ReturnType<ChatClient["room"]>>;
/** A message as one line, with links and mentions shown by their label. */
export function plainMessage(content: string): string {
  let text = "";
  let end = 0;
  for (const chip of textChips(content)) {
    text += content.slice(end, chip.from) + chip.ref.label;
    end = chip.to;
  }
  return (text + content.slice(end)).replace(/\s+/g, " ").trim().slice(0, 200);
}
/** The direct chats among the joined rooms; a room that cannot be read is left out. */
export async function directRooms(
  client: Pick<ChatClient, "room">,
  urls: readonly string[],
): Promise<Room[]> {
  const rooms: Room[] = [];
  const queue = urls.slice(0, RECENT_ROOMS);
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        const room = await client.room(url).catch(() => undefined);
        if (room?.isDirect) rooms.push(room);
      }
    }),
  );
  return rooms;
}

export async function recentChat(
  client: Pick<ChatClient, "messages" | "webId">,
  rooms: readonly Room[],
  webId: string,
): Promise<RecentChat | undefined> {
  const room = rooms.find((candidate) => candidate.members.includes(webId));
  if (!room || webId === client.webId) return undefined;
  const chat: RecentChat = { href: `/chat/r/${encodeRef(room.url)}` };
  try {
    const { messages } = await client.messages(room.url, { days: CHAT_DAYS, background: true });
    const last = messages.filter((message) => !message.deleted).at(-1);
    if (last) {
      chat.text = plainMessage(last.content);
      chat.own = last.author === client.webId;
      if (last.published) chat.date = new Date(last.published);
    }
  } catch {
    // The conversation is still worth a link without its last message.
  }
  return chat;
}

interface Sources extends MailReads {
  at: number;
  mail?: Promise<MailSample>;
  chat?: { client: ChatClient; rooms: Promise<Room[]> };
}
// A new account session gets a fresh cache; old sessions can be garbage collected.
const sessions = new WeakMap<PodSession, Sources>();
function sources(session: PodSession): Sources {
  const known = sessions.get(session);
  if (known && Date.now() - known.at < RECENT_TTL) return known;
  const fresh: Sources = { at: Date.now(), folders: new Map() };
  sessions.set(session, fresh);
  return fresh;
}
/** Reads again for the next card: the user has gone off to write to someone. */
export function forgetRecent(session: PodSession): void {
  sessions.delete(session);
}

/**
 * What the user's own Mail and Chat hold about one person. Mail can be shown while a slower
 * chat is still loading. A failed read is tried again next time.
 */
export async function recentActivity(
  session: PodSession,
  person: { emails: readonly string[]; webId?: string | undefined },
  onMail?: (activity: RecentActivity) => void,
): Promise<RecentActivity> {
  const cache = sources(session);
  const { fetch, storageUrl, webId, mode } = session;
  const mail = async (): Promise<MailSample> => {
    if (!hasApp("mail") || !person.emails.some(address)) return { messages: [], partial: false };
    // Concurrent cards share the same attempt. A later card retries only missing reads.
    cache.mail ??= sampleMail(new MailClient(fetch, storageUrl, webId, mode), cache)
      .catch(
        (error): MailSample => ({
          messages: [],
          partial: true,
          mailProblem: classifyError(error) === "forbidden" ? "forbidden" : "unavailable",
        }),
      )
      .then((sample) => {
        if (sample.mailProblem) delete cache.mail;
        return sample;
      });
    return cache.mail;
  };
  const chat = async () => {
    if (!person.webId || !hasApp("chat")) return undefined;
    if (!cache.chat) {
      const client = new ChatClient(fetch, storageUrl, webId);
      const rooms = loadRooms(fetch, storageUrl).then((joined) =>
        directRooms(client, joined.rooms),
      );
      cache.chat = { client, rooms };
    }
    const { client, rooms } = cache.chat;
    return rooms.then(
      async (found) => {
        // Someone blocked in Chat isn't quoted here either, from the moment they are.
        const chat = await recentChat(client, found, person.webId as string);
        return chat && !(await loadBlockedWebIds(session)).has(person.webId as string)
          ? chat
          : undefined;
      },
      () => {
        delete cache.chat;
        return undefined;
      },
    );
  };
  const read = mail().then(({ messages, ...status }) => {
    const activity = {
      ...status,
      emails: recentEmails({ messages, ...status }, person.emails),
      searchHref: mailSearchHref(person.emails),
    };
    if (person.webId) onMail?.(activity);
    return activity;
  });
  const [activity, direct] = await Promise.all([read, chat()]);
  return direct ? { ...activity, chat: direct } : activity;
}
