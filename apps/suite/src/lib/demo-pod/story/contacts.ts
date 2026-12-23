// AUTHORED-BY Claude Opus 5.6
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import { daysAgo, type StoryContext } from "./context";
import { BRAM, PEOPLE } from "./facts";

/** Adds the story's people to the address book that the base seed creates. */
export async function seedContacts(story: StoryContext): Promise<void> {
  const { now, session } = story;
  const model = new ContactsModel(session.fetch, session.storageUrl);
  const { carol, dana, maya, sam, alex } = PEOPLE;
  story.setClock(daysAgo(now, 30));
  const book = await model.loadAddressBook();
  const people = await model.loadPeople(book);
  for (const { person, ...details } of [
    { person: carol, note: "My sister. Birthday present ideas are in Gift ideas." },
    { person: dana, organization: "Little Lantern garden", note: "Runs the garden." },
    { person: maya, note: "Old friend from college. Coming to Lisbon." },
    { person: sam, organization: "Northbank Studio" },
    { person: alex, organization: "Little Lantern garden", note: "Hosts the book club." },
    { person: { ...BRAM, webId: undefined }, organization: BRAM.company },
  ]) {
    const { name, email, webId } = person;
    const data = {
      name,
      emails: [`mailto:${email}`],
      ...(webId ? { webId } : {}),
      ...details,
    };
    const known = people.data.find((entry) => entry.name === name);
    if (known) await model.updateContact(book, await model.loadContact(known.id), data);
    else await model.createContact(book, data);
  }
}
