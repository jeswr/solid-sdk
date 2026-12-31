// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Contacts, chats and email: who the people are, and what each of them wrote. */
import type { PodItem } from "@jeswr/pod-ask";
import { Classes, Folder, Message, Thread } from "@jeswr/solid-mail";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import {
  documentMember,
  memberDocument,
  readableContainers,
  readMessages,
  readRoomLayout,
  roomContainer,
} from "@/apps/chat/lib/model";
import { personLabel } from "@/apps/chat/lib/text";
import { type ContactData, ContactGroup, parsePerson } from "@/apps/contacts/lib/model";
import { encodeContactRef } from "@/apps/contacts/state/data";
import { folderKey } from "@/apps/mail/lib/client/keys";
import { mailAddressName } from "@/apps/mail/lib/model/client-support";
import { mailBodyText } from "@/apps/mail/lib/model/htmlText";
import { sleepingMessages, snoozeGroups } from "@/apps/mail/lib/model/snooze";
import { splitQuotedText } from "@/apps/mail/lib/quotes";
import { encodeIdentifierRef, encodeRef } from "@/lib/refs";
import type { ItemReader } from "./plans";
import { documentOf, fact, isoOf, item, type PodDocument, type PodSource } from "./source";

export const schemeless = (iri: string) => {
  const value = iri.replace(/^(?:mailto|tel):/i, "").split("?")[0] as string;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
export const mailbox = (iri: string) => schemeless(iri).trim().toLowerCase();

/** Where Contacts keeps the people that the owner knows. */
export const CONTACTS = ["contacts", "pod-contacts"];
/** What a folder of contacts is registered as. */
export const CONTACT_CLASSES = [`${NS.VCARD}Individual`, `${NS.VCARD}AddressBook`];
/** Remember what the owner calls each person, before anything they wrote is read. */
export function learnNames(source: PodSource): void {
  for (const { url, dataset } of source.kept(CONTACTS, CONTACT_CLASSES)) {
    const person = dataset && parsePerson(url, dataset);
    if (!person) continue;
    if (person.webId) source.name(person.webId, person.name);
    for (const email of person.emails ?? []) source.name(mailbox(email), person.name);
  }
}

export function postal({ addresses }: Pick<ContactData, "addresses">): string {
  return (addresses ?? [])
    .map((address) =>
      [address.street, address.locality, address.region, address.postalCode, address.country]
        .filter(Boolean)
        .join(", "),
    )
    .filter(Boolean)
    .join("; ");
}
function contactHref(url: string): string {
  if (!/\/contacts\/(?:people\/)?[^/]+$/.test(url)) return "/contacts";
  return `/contacts/c/${encodeContactRef(new URL(url.includes("/people/") ? "../" : "./", url).href, url)}`;
}
export const contact: ItemReader = ({ url, dataset, modified }, source) => {
  const person = parsePerson(url, dataset);
  // The owner's own profile card is not one of their contacts.
  if (!person || url === documentOf(source.owner.webId)) return [];
  const emails = (person.emails ?? []).map(schemeless);
  const groups = source.once("contact groups", "", () =>
    source.kept(CONTACTS, [...CONTACT_CLASSES, `${NS.VCARD}Group`]).flatMap(({ url, dataset }) => {
      const group = dataset && new ContactGroup(`${url}#this`, dataset, DataFactory);
      return group?.isGroup
        ? [{ name: group.name, members: new Set([...group.members].map(documentOf)) }]
        : [];
    }),
  );
  return [
    item({
      url: `${url}#this`,
      kind: "contact",
      app: "contacts",
      href: contactHref(url),
      title: person.name || person.organization || emails[0],
      text: person.note,
      facts: [
        ...emails.flatMap((email) => fact("email", email, "email")),
        ...(person.phones ?? []).flatMap((phone) => fact("phone", schemeless(phone), "phone")),
        ...fact("address", postal(person)),
        ...fact("birthday", person.birthday, "date"),
        ...fact("organisation", person.organization),
        ...groups
          .filter(({ members }) => members.has(url))
          .flatMap(({ name }) => fact("label", name)),
      ],
      modified,
    }),
  ];
};

/** Messages of every room. Each is by the member whose own folder of the room it is in. */
export async function chats(source: PodSource): Promise<PodItem[]> {
  const { owner } = source;
  const nameOf = (webId: string | undefined) =>
    webId === undefined ? "Someone" : (source.person(webId) ?? personLabel(webId));
  const found: PodItem[] = [];
  for (const index of source.rooms()) {
    const room = roomContainer(new URL("./", index.url).href);
    const layout = await readRoomLayout(room, index.dataset as DatasetCore).catch(() => undefined);
    if (!layout) continue;
    const others = layout.members.filter((member) => member !== owner.webId).map(nameOf);
    const title = layout.name || others.join(", ") || "Chat";
    const containers = readableContainers(layout);
    const base = { kind: "chat", app: "chat", title, group: title } as const;
    for (const { url, dataset } of source.documents) {
      if (!dataset || url === index.url || !url.startsWith(room)) continue;
      const member = containers && documentMember(containers, url);
      // In a room with a folder for each member, nobody can write in another person's name.
      if (containers && !member) continue;
      // A room that all write in keeps its messages by day: `2026/12/20.ttl`.
      if (!containers && !/^\d{4}\//u.test(url.slice(room.length))) continue;
      const messages = member
        ? readMessages(memberDocument(dataset, url, member.owner).dataset)
        : readMessages(dataset, { solidOs: layout.solidOs === true });
      for (const message of messages) {
        if (message.tombstone || message.deletedAt) continue;
        const author = member?.owner ?? message.author;
        found.push(
          item({
            ...base,
            url: message.id,
            href: `/chat/r/${encodeRef(room)}?message=${encodeIdentifierRef(message.id)}`,
            text: message.content,
            date: message.published,
            from: nameOf(author),
            people: others,
          }),
        );
      }
    }
  }
  return found;
}

/** What Mail calls this folder. An address that Mail would not accept is no folder of its own. */
function mailFolder(iri: string): string {
  try {
    return folderKey(iri);
  } catch {
    return "";
  }
}
export function mailSnoozes(documents: readonly PodDocument[], now: Date) {
  const messages = documents.flatMap(({ url, dataset }) =>
    dataset ? [new Message(`${url}#it`, dataset, DataFactory)] : [],
  );
  return snoozeGroups(
    messages.filter((m) => m.types.has(Classes.EmailMessage)),
    now.getTime(),
  );
}
export const email: ItemReader = ({ url, dataset, modified }, source) => {
  const message = new Message(`${url}#it`, dataset, DataFactory);
  if (!message.types.has(Classes.EmailMessage)) return [];
  const folders = new Map([...message.folderIris].map((iri) => [mailFolder(iri), iri]));
  if (folders.has("trash") || folders.has("spam")) return [];
  let thread = message.partOfThread;
  if (folders.has("inbox")) {
    const { sleeping, missing } = source.once("snoozed mail", "", () => {
      const groups = mailSnoozes(source.kept(["mail"], [Classes.EmailMessage]), source.now);
      const missing = new Set<string>();
      const sleeping = sleepingMessages(groups, (iri) => {
        const stored = source.dataset(iri);
        if (stored && new Thread(iri, stored, DataFactory).types.has(Classes.Conversation))
          return true;
        missing.add(iri);
        return false;
      });
      return { sleeping, missing };
    });
    if (sleeping.has(message.value)) return [];
    if (thread && missing.has(thread)) thread = message.value;
  }
  const { owner } = source;
  // A draft was never sent, so nobody "wrote" it to anyone yet.
  const draft = folders.has("drafts");
  const sent = folders.has("sent");
  const nameOf = (iri: string) =>
    source.person(mailbox(iri)) ?? correspondent(schemeless(iri), mailAddressName(message, iri));
  const { body } = mailBodyText(message.body, message.bodyHtml);
  const date = isoOf(message.dateSent ?? message.dateReceived);
  const names = [...folders].flatMap(([key, folder]) => {
    const dataset = source.dataset(folder);
    return dataset && key.startsWith("label:")
      ? (new Folder(folder, dataset, DataFactory).title ?? [])
      : [];
  });
  return [
    item({
      url: `${url}#it`,
      kind: "email",
      app: "mail",
      href: thread ? `/mail/t/${encodeRef(thread)}` : "/mail",
      title: message.subjectLine ?? "Email with no subject",
      // Only what this person wrote: earlier emails quoted below it are somebody else's words.
      text: body === undefined ? undefined : ownWords(body),
      date: draft ? undefined : date,
      from: draft
        ? undefined
        : sent
          ? owner.name
          : message.sender === undefined
            ? "Someone"
            : nameOf(message.sender),
      people: [...message.to, ...message.cc]
        .filter((iri) => mailAddressName(message, iri) !== owner.name)
        .map(nameOf),
      group: names[0],
      facts: fact("status", draft ? "draft" : message.isRead || sent ? "" : "unread"),
      modified: modified ?? date,
    }),
  ];
};
const NAME = 36;
const ADDRESS = 60;
/**
 * Somebody who is not in the owner's contacts, by the name in the email and always with the
 * address: an email can give any name, so on its own it says nothing about who wrote it.
 */
function correspondent(address: string, name: string | undefined): string {
  const said = (name ?? "")
    .replace(/[()<>@]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // The end of an address says whose it is.
  const shown = address.length > ADDRESS ? `…${address.slice(-ADDRESS)}` : address;
  if (!said || said === address.replace("@", " ")) return shown;
  return `${said.length > NAME ? `${said.slice(0, NAME).trim()}…` : said} (${shown})`;
}
function ownWords(body: string): string {
  try {
    return splitQuotedText(body).visibleText;
  } catch {
    return body;
  }
}
