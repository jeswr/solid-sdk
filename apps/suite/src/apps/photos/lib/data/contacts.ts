// AUTHORED-BY Claude Opus 5.6
import type { SharingPerson } from "@jeswr/suite-ui";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import { discoverContacts } from "@/apps/contacts/lib/model/discovery";
import type { PodSession } from "@/lib/session/pod-session";
import { collect } from "./shared";

/** People from the address books who have a WebID, so that they can be given access. */
export async function sharingContacts(session: PodSession): Promise<SharingPerson[]> {
  const model = new ContactsModel(session.fetch, session.storageUrl);
  const found = await discoverContacts(
    model,
    new URL("settings/privateTypeIndex.ttl", session.storageUrl).href,
  );
  const people: { webId?: string | undefined; name: string }[] = found.flat.map(({ data }) => data);
  for (const url of new Set([model.bookUrl, ...found.books])) {
    const { data } = await model.loadPeople(await model.loadAddressBook(url));
    const { items } = await collect(
      data.map(({ id }) => id),
      async (id) => [(await model.loadContact(id)).data],
    );
    people.push(...items);
  }
  return [
    ...new Map(
      people.flatMap(({ webId, name }) =>
        webId && webId !== session.webId ? [[webId, { webId, displayName: name }] as const] : [],
      ),
    ).values(),
  ];
}
