// AUTHORED-BY Claude Opus 5.6
/** What search reads of a contact besides the name, emails, phones and organisation. */
import { birthdayOrUndefined } from "@jeswr/solid-task-model/contacts";
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import type { ListContact } from "../lib/list";
import type { ContactData, ContactGroupData, Snapshot } from "../lib/model";
import { formatPhoneNumber } from "../lib/phone";
import {
  displayAddress,
  displayBirthday,
  encodeContactRef,
  projectContact,
  singleLine,
} from "./data";

/** What a vCard calls the person besides their name. The form doesn't show it; search finds it. */
class Nicknames extends TermWrapper {
  get all(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      "http://www.w3.org/2006/vcard/ns#nickname",
      LiteralAs.string,
      LiteralFrom.string,
    );
  }
}
function nicknames(id: string, dataset: DatasetCore): string {
  return singleLine([...new Nicknames(id, dataset, DataFactory).all].join(", "));
}

/** The list's contact, with everything a search looks in but its labels. */
export function searchableContact(person: Snapshot<ContactData>): ListContact {
  const contact = projectContact(person);
  const { data } = person;
  const nickname = nicknames(contact.id, person.dataset);
  const note = singleLine(data.note ?? "");
  const addresses = (data.addresses ?? [])
    .map((address) => singleLine(displayAddress(address, "").replaceAll("\n", ", ")))
    .filter(Boolean);
  const birthday = birthdayOrUndefined(data.birthday);
  return {
    ...contact,
    ...(nickname ? { nickname } : {}),
    ...(addresses.length ? { addresses } : {}),
    ...(birthday ? { birthday: displayBirthday(birthday) } : {}),
    ...(note ? { note } : {}),
  };
}

/** The same contacts, each with the names of its labels. One without labels stays as it was. */
export function withLabels(
  contacts: readonly ListContact[],
  groups: readonly Snapshot<ContactGroupData>[],
): ListContact[] {
  const labels = new Map<string, string[]>();
  for (const { data } of groups) {
    const name = singleLine(data.name);
    if (!name) continue;
    for (const member of new Set(data.members)) {
      const names = labels.get(member);
      if (names) names.push(name);
      else labels.set(member, [name]);
    }
  }
  return contacts.map((contact) => {
    const names = labels.get(contact.id);
    return names ? { ...contact, labels: names } : contact;
  });
}

/** How much of a note the header's search looks through. */
const NOTE_LENGTH = 400;
/** A number as people type it: as shown, as dialled at home, and without spaces. */
function phoneForms(phone: string): string[] {
  const forms = [phone, phone.replace(/[^0-9]/g, "")];
  try {
    const national = formatPhoneNumber(phone, "national");
    forms.push(national, national.replace(/[^0-9]/g, ""));
  } catch {
    /* A number outside the known plans has one form. */
  }
  return forms;
}
/** The contacts for the header's search, which lists matches while someone types. */
export function searchItems(contacts: readonly ListContact[], bookUrl: string, owner: string) {
  return contacts.map((contact) => {
    const { emails = [], phones = [], organization, nickname, labels = [] } = contact;
    const detail = organization ?? emails[0] ?? phones[0];
    return {
      id: contact.id,
      title: contact.displayName ?? emails[0] ?? "Unnamed contact",
      type: "person" as const,
      app: "contacts" as const,
      owner,
      href: `/contacts/c/${encodeContactRef(bookUrl, contact.id)}`,
      ...(detail ? { detail } : {}),
      body: [
        nickname,
        organization,
        ...emails,
        ...phones.flatMap(phoneForms),
        ...labels,
        ...(contact.addresses ?? []),
        contact.birthday,
        contact.note?.slice(0, NOTE_LENGTH).toWellFormed(),
      ]
        .filter(Boolean)
        .join("\n"),
    };
  });
}
