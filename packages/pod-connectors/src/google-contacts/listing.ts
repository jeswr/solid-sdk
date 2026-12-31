// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { IntegrationSyncError } from "../core/errors.js";
import type { ImportContext } from "../core/types.js";
import { AddressBook, Contact, Group, VCARD } from "./vocab-map.js";

export const GROUPS = "contacts/groups.ttl";
const GROUP = "contacts/Group/Google-contacts.ttl";
const CREATOR = "https://github.com/jeswr/solid-sdk";

/** Pass only changed descriptions to the runner so it leaves the origins of local entries alone. */
export function changesTo(previous: DatasetCore | undefined, next: Store) {
  if (!previous) return { dataset: next };
  const changed = new Set<string>();
  for (const q of previous) if (!next.has(q)) changed.add(q.subject.value);
  for (const q of next) if (!previous.has(q)) changed.add(q.subject.value);
  const dataset = new Store();
  const removed = new Set(changed);
  for (const q of next)
    if (changed.has(q.subject.value)) {
      dataset.add(q);
      removed.delete(q.subject.value);
    }
  return { dataset, writeMode: "merge" as const, superseded: [...removed] };
}

/** SolidOS builds the people list from group files, including when all groups are selected. */
export async function prepareListing(
  ctx: ImportContext,
  bookId: string,
  index: DatasetCore | undefined,
) {
  const linked = index && new AddressBook(bookId, index, DataFactory).groupIndex;
  if (linked && linked !== ctx.resolve(GROUPS))
    throw new IntegrationSyncError(
      "google-contacts",
      "This address book uses a different list of groups.",
    );
  const stored = await ctx.read(GROUP);
  const data = new Store([...(stored ?? [])]);
  const id = `${ctx.resolve(GROUP)}#this`;
  const group = new Group(id, data, DataFactory);
  const book = new AddressBook(bookId, data, DataFactory);
  if (stored && (!group.creators.has(CREATOR) || !book.includesGroup.has(id)))
    throw new IntegrationSyncError(
      "google-contacts",
      "A different group already uses this address.",
    );
  book.includesGroup.add(id);
  group.creators.add(CREATOR);
  group.types.add(`${VCARD}Group`);
  group.fn ??= "Google contacts";

  const previous = await ctx.read(GROUPS);
  const groups = new Store([...(previous ?? [])]);
  const listed = new AddressBook(bookId, groups, DataFactory);
  listed.includesGroup.add(id);
  const entry = new Group(id, groups, DataFactory);
  entry.types.add(`${VCARD}Group`);
  if (entry.fn !== group.fn) entry.fn = group.fn;

  // A group added on the pod or a WebID alias is a local use of the card.
  // Never follow an arbitrary group link, or delete a card that may be in that group.
  const aliases = new Set<string>();
  for (const member of group.members)
    for (const card of new Contact(member, data, DataFactory).sameAs) aliases.add(card);
  const otherMembers = new Set<string>();
  let unknown = false;
  for (const other of listed.includesGroup) {
    if (other === id) continue;
    const path = other.slice(ctx.resolve("contacts/").length);
    if (
      !other.startsWith(ctx.resolve("contacts/")) ||
      !/^(?:Group|groups)\/[\w-]+\.ttl#this$/.test(path)
    ) {
      unknown = true;
      break;
    }
    const slug = `contacts/${path.slice(0, -"#this".length)}`;
    const graph = await ctx.read(slug);
    if (!graph) {
      unknown = true;
      break;
    }
    for (const member of new Group(other, graph, DataFactory).members) {
      otherMembers.add(member);
      for (const card of new Contact(member, graph, DataFactory).sameAs) otherMembers.add(card);
    }
    ctx.releaseRead?.(slug);
  }

  return {
    needsSnapshot: !linked,
    holds: (card: string) => unknown || aliases.has(card) || otherMembers.has(card),
    async save(
      current: ReadonlyMap<string, string>,
      added: ReadonlySet<string>,
      removed: ReadonlySet<string>,
    ) {
      for (const slug of removed) {
        if (current.has(slug)) continue;
        const card = `${ctx.resolve(slug)}#this`;
        if (group.members.delete(card)) new Contact(card, data, DataFactory).fn = undefined;
      }
      for (const [slug, name] of current) {
        const card = `${ctx.resolve(slug)}#this`;
        if (added.has(slug) && !aliases.has(card)) group.members.add(card);
        if (!group.members.has(card) && !aliases.has(card)) continue;
        const contact = new Contact(card, data, DataFactory);
        if (contact.fn !== name) contact.fn = name;
      }
      const options = {
        category: "contacts",
        forClass: `${VCARD}Group`,
        skipRegistration: true,
        requirePrecondition: true,
      };
      await ctx.write({ ...options, slug: GROUP, ...changesTo(stored, data) });
      await ctx.write({ ...options, slug: GROUPS, ...changesTo(previous, groups) });
    },
  };
}
