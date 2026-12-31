// AUTHORED-BY GPT-6.3 Astra
import type { Message } from "./message";

export const inboxFolder = (iri: string) => /\/folders\/system(?:%3A|:)inbox\.ttl#it$/i.test(iri);

/** The physical Inbox is unchanged by snoozing. Spam and Trash take precedence. */
export function inboxMember(folders: Iterable<string>) {
  let filed = false;
  for (const iri of folders) {
    if (/\/folders\/system(?:%3A|:)(trash|spam)\.ttl#it$/i.test(iri)) return false;
    if (inboxFolder(iri)) filed = true;
  }
  return filed;
}

/**
 * The one return time for all the Inbox members of a conversation. An incoming
 * message without that stamp wakes the conversation, even with an old Date header.
 * A partially completed change cannot hide an unstamped Inbox message.
 */
export function returnTime(
  messages: Iterable<{ folderIris: Iterable<string>; snoozedUntil?: Date | undefined }>,
): Date | undefined {
  let until: Date | undefined;
  for (const message of messages) {
    if (!inboxMember(message.folderIris)) continue;
    const date = message.snoozedUntil;
    if (!date || !Number.isFinite(date.getTime()) || (until && date.getTime() !== until.getTime()))
      return undefined;
    until = date;
  }
  return until;
}
export function snoozed(date: Date | undefined, now = Date.now()): date is Date {
  return date !== undefined && date.getTime() > now;
}

/** Only a disagreement between Inbox members needs a thread lookup. */
export function snoozeGroups(messages: Iterable<Message>, now = Date.now()) {
  const groups = new Map<string, Message[]>();
  for (const message of messages) {
    if (!inboxMember(message.folderIris)) continue;
    const key = message.partOfThread ?? message.value;
    const group = groups.get(key);
    if (group) group.push(message);
    else groups.set(key, [message]);
  }
  const sleeping = new Set<string>();
  const mixed = new Map<string, string[]>();
  for (const [iri, group] of groups) {
    if (snoozed(returnTime(group), now)) {
      for (const message of group) sleeping.add(message.value);
    } else {
      const timed = group.filter((m) => snoozed(m.snoozedUntil, now)).map((m) => m.value);
      if (timed.length) mixed.set(iri, timed);
    }
  }
  return { sleeping, mixed };
}

/** As in Inbox, a missing thread leaves independent single-message rows. */
export function sleepingMessages(
  groups: ReturnType<typeof snoozeGroups>,
  hasThread: (iri: string) => boolean,
) {
  const sleeping = new Set(groups.sleeping);
  for (const [iri, timed] of groups.mixed) {
    if (!hasThread(iri)) for (const message of timed) sleeping.add(message);
  }
  return sleeping;
}
