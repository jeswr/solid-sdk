// AUTHORED-BY Claude Opus 5.6
import type { SharingPerson } from "@jeswr/suite-ui";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import { discoverContacts } from "@/apps/contacts/lib/model/discovery";
import type { PodSession } from "@/lib/session/pod-session";
import { collect, statusOf } from "./shared";
import { documentOf } from "./shared-link";

/** `nobody` for something that doesn't exist. Any other failure stays one, so it is asked again. */
async function ifThere<T, N>(reading: Promise<T>, nobody: N): Promise<T | N> {
  try {
    return await reading;
  } catch (error) {
    if (statusOf(error) === 404 || statusOf(error) === 410) return nobody;
    throw error;
  }
}

/** People from the address books who have a WebID, so that they can be given access. */
export async function sharingContacts(session: PodSession): Promise<SharingPerson[]> {
  const model = new ContactsModel(session.fetch, session.storageUrl);
  const { flat, books } = await ifThere(
    discoverContacts(model, new URL("settings/privateTypeIndex.ttl", session.storageUrl).href),
    { flat: [], books: [] },
  );
  const people: { webId?: string | undefined; name: string }[] = flat.map(({ data }) => data);
  for (const url of new Set([model.bookUrl, ...books.map(documentOf)])) {
    const index = await ifThere(
      model.loadAddressBook(url).then((book) => model.loadPeople(book)),
      undefined,
    );
    if (!index) continue;
    const { items } = await collect(
      index.data.map(({ id }) => id),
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
