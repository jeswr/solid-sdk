// AUTHORED-BY Claude Opus 5.6
import { sectionContacts } from "./sections";
import type { ContactSection, ListContact, ListOptions } from "./types";

/** What can follow a last name, without the full stops. */
const AFTER = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "md", "mba", "obe", "mbe", "cbe"]);

/** The last name of a name written in the usual order, and what comes before and after it. */
export function lastNameFirst(name: string): { familyName: string; givenName?: string } {
  // "Amir Vale , PhD" has a comma of its own, which is nobody's last name.
  const words = name.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (!words.length) return { familyName: name };
  let last = words.length - 1;
  while (last > 1 && AFTER.has((words[last] as string).replace(/[.,]/g, "").toLowerCase())) last--;
  const familyName = (words[last] as string).replace(/,$/, "");
  const rest = words.filter((_, index) => index !== last).join(" ");
  return rest ? { familyName, givenName: rest } : { familyName };
}

/** Sections by last name. A company keeps the first letter of its whole name. */
export function sectionByLastName(
  contacts: readonly ListContact[],
  options: ListOptions = {},
): ContactSection[] {
  const byId = new Map(contacts.map((contact) => [contact.id, contact]));
  const named = contacts.map((contact) => {
    const { displayName, organization } = contact;
    return displayName === undefined || displayName === organization
      ? contact
      : { ...contact, ...lastNameFirst(displayName) };
  });
  return sectionContacts(named, { ...options, nameOrder: "family-given" }).map((section) => ({
    ...section,
    contacts: section.contacts.map(({ id }) => byId.get(id) as ListContact),
  }));
}
