// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { buildAddressBook } from "@jeswr/solid-task-model/contacts";
import { isAuxiliaryResource } from "@jeswr/storage-client";
import { NamedNodeAs, NamedNodeFrom, OptionalAs, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import type { ContactsModel } from "../lib/model/book";
import { documentUrl } from "../lib/model/data";
import { registerAddressBook } from "../lib/model/discovery";
import { absentOr as optionalDocument } from "../lib/model/intent";
import { replacement, retryConflicts, type Snapshot } from "../lib/model/transport";

export { absentOr as optionalDocument } from "../lib/model/intent";

const PREFERENCES = "http://www.w3.org/ns/pim/space#preferencesFile";
const PRIVATE_INDEX = "http://www.w3.org/ns/solid/terms#privateTypeIndex";
const PUBLIC_INDEX = "http://www.w3.org/ns/solid/terms#publicTypeIndex";

/**
 * Make the address book unless there is one, without replacing any existing data. Its lists come
 * first, so an attempt cut short is finished by the next. Two tabs or devices that do this at the
 * same time end with one address book.
 */
export function ensureBook(
  model: ContactsModel,
  owner: string,
  confirmed?: (url: string) => void,
): Promise<void> {
  const exists = () => optionalDocument(() => model.loadAddressBook());
  return retryConflicts(async () => {
    if (await exists()) return;
    const dataset = buildAddressBook(model.bookUrl, { title: "Contacts", owner });
    for (const path of ["people.ttl", "groups.ttl"]) {
      const url = new URL(path, model.bookUrl).href;
      const existing = await optionalDocument(() => model.transport.read(url, (value) => value));
      if (existing) {
        // An interrupted create leaves empty indexes. A populated orphan needs human recovery;
        // it is not safe to adopt an unrelated RDF document or overwrite it with an empty index.
        if (existing.dataset.size) {
          // Or another device has finished the address book meanwhile, and uses it already.
          if (await exists()) return;
          throw new Error("An existing contacts index is not empty.");
        }
      } else {
        await model.transport.commit([{ url, dataset: new Store(), etag: null }], confirmed);
      }
    }
    await model.transport.commit([{ url: model.bookUrl, dataset, etag: null }], confirmed);
  });
}

/**
 * List the address book where other apps look for it: the private type index, which is made and
 * linked first if need be. Home and other apps set up the same documents, perhaps right now.
 */
export function listBook(model: ContactsModel, webId: string, bookUrl: string): Promise<string> {
  return retryConflicts(async () => {
    const index = await ensurePrivateIndex(model, webId);
    // A new book has people.ttl and groups.ttl before it has the folders. SolidOS
    // loads every advertised folder before showing any of the owner's links.
    await registerAddressBook(model, index, undefined, bookUrl, async (folder) => {
      const response = await model.transport.fetch(model.transport.url(folder), {
        redirect: "error",
      });
      void response.body?.cancel();
      return response.ok;
    });
    return index;
  });
}

function pointers(snapshot: Snapshot<unknown>, webId: string, predicate: string) {
  const values = SetFrom.subjectPredicate(
    new TermWrapper(webId, snapshot.dataset, DataFactory),
    predicate,
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  return [...new Set([...values].map(documentUrl))];
}

export function pointer(snapshot: Snapshot<unknown>, webId: string, predicate: string) {
  const links = pointers(snapshot, webId, predicate);
  if (links.length > 1) throw new Error("Your profile lists conflicting settings.");
  return links[0];
}

export function privateIndexFor(
  webId: string,
  profile: Snapshot<unknown>,
  preferences: Snapshot<unknown> | undefined,
) {
  const direct = pointer(profile, webId, PRIVATE_INDEX);
  const linked = preferences && pointer(preferences, webId, PRIVATE_INDEX);
  if (linked && direct && linked !== direct)
    throw new Error("Your profile lists two private indexes.");
  return linked ?? direct;
}

/** Bootstrap and link a private index through preferences, retaining legacy profile pointers. */
export async function ensurePrivateIndex(model: ContactsModel, webId: string): Promise<string> {
  const read = (url: string) => model.transport.read(url, (dataset) => dataset);
  const profile = await read(webId);
  const preferences = pointer(profile, webId, PREFERENCES);
  const prefsUrl = model.transport.url(preferences ?? "settings/prefs.ttl");
  if (prefsUrl === profile.url || isAuxiliaryResource(prefsUrl))
    throw new Error("Contacts cannot use this preferences file.");
  const prefs = await optionalDocument(() => read(prefsUrl));
  const indexUrl = model.transport.url(
    privateIndexFor(webId, profile, prefs) ?? "settings/privateTypeIndex.ttl",
  );
  const listed = new Set([
    ...pointers(profile, webId, PUBLIC_INDEX),
    ...(prefs ? pointers(prefs, webId, PUBLIC_INDEX) : []),
  ]);
  if (
    listed.has(indexUrl) ||
    listed.has(prefsUrl) ||
    indexUrl === prefsUrl ||
    indexUrl === profile.url ||
    isAuxiliaryResource(indexUrl)
  )
    throw new Error("Contacts cannot use this private index.");
  if (!(await optionalDocument(() => read(indexUrl)))) {
    const dataset = new Store();
    const types = SetFrom.subjectPredicate(
      new TermWrapper(indexUrl, dataset, DataFactory),
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    types.add("http://www.w3.org/ns/solid/terms#TypeIndex");
    types.add("http://www.w3.org/ns/solid/terms#UnlistedDocument");
    await model.transport.commit([{ url: indexUrl, dataset, etag: null }]);
  }
  if (!prefs || pointer(prefs, webId, PRIVATE_INDEX) !== indexUrl) {
    const dataset = new Store(prefs ? [...prefs.dataset] : []);
    OptionalAs.object(
      new TermWrapper(webId, dataset, DataFactory),
      PRIVATE_INDEX,
      indexUrl,
      NamedNodeFrom.string,
    );
    await model.transport.commit([
      prefs ? replacement(prefs, dataset) : { url: prefsUrl, dataset, etag: null },
    ]);
  }
  if (!preferences) {
    const dataset = new Store([...profile.dataset]);
    OptionalAs.object(
      new TermWrapper(webId, dataset, DataFactory),
      PREFERENCES,
      prefsUrl,
      NamedNodeFrom.string,
    );
    await model.transport.commit([replacement(profile, dataset)]);
  }
  return indexUrl;
}
