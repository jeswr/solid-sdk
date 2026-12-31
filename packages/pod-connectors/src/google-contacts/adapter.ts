// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { createGoogleOAuthConfig, GOOGLE_SCOPES } from "../adapters/google/oauth.js";
import { readJson } from "../core/budget.js";
import { IntegrationSyncError } from "../core/errors.js";
import { getJson } from "../core/fixture-fetch.js";
import { Provenance } from "../core/provenance.js";
import { canonicalHash } from "../core/sync/hash.js";
import type { ImportContext, ImportOutcome, IntegrationAdapter } from "../core/types.js";
import {
  GOOGLE_CONTACTS_FIXTURES,
  type GoogleConnectionsList,
  type GooglePerson,
  PEOPLE_API,
} from "./fixtures.js";
import { changesTo, GROUPS, prepareListing } from "./listing.js";
import { personDocument, personId, personSlug } from "./mapping.js";
import { AddressBook, Contact, ImportedFile, VCARD, vocabMap } from "./vocab-map.js";

const ID = "google-contacts";
const INDEX = "contacts/index.ttl";
const PEOPLE = "contacts/people.ttl";
const PERSON_ROOT = "contacts/Person/";
const PERSON_FIELDS =
  "names,emailAddresses,phoneNumbers,addresses,organizations,birthdays,metadata";
class ExpiredSyncToken extends IntegrationSyncError {}

/** People API → SolidOS vCard address book. Source pages are buffered before Pod mutations. */
const source = {
  vocabMap,
  metadata: {
    id: ID,
    name: "Google Contacts",
    tier: "B",
    authKind: "oauth-pkce",
    scopes: GOOGLE_SCOPES.contacts,
    categories: ["contacts"],
    whatYouGet:
      "Your contacts, saved into an address book with names, email, phone and postal details.",
    requirements: [
      "Google OAuth verification: contacts.readonly is a sensitive scope; configure test users until the app is approved.",
      "Browser hosts inject a Web OAuth client id and token proxy URL (TOKEN_PROXY); register their OAuth callback URI.",
      "Node hosts inject a Desktop OAuth client configuration and use loopback PKCE.",
    ],
  },
  oauth: createGoogleOAuthConfig("contacts"),
  fixtures: () => GOOGLE_CONTACTS_FIXTURES,
  async import(ctx: ImportContext, listCards = false): Promise<ImportOutcome> {
    ctx.progress({ label: "Fetching your contacts…", done: 0 });
    const existing = await ctx.read(PEOPLE);
    const bookIri = `${ctx.resolve(INDEX)}#this`;
    const index = await ctx.read(INDEX);
    const linked = index && new AddressBook(bookIri, index, DataFactory).nameEmailIndex;
    if (linked && linked !== ctx.resolve(PEOPLE))
      throw new IntegrationSyncError(ID, "This address book uses a different list of contacts.");
    const previous = members(ctx, existing, bookIri);
    const listing = listCards ? await prepareListing(ctx, bookIri, index) : undefined;
    let syncToken = existing && !listing?.needsSnapshot ? ctx.cursor : undefined;
    let batch: Awaited<ReturnType<typeof connections>>;
    try {
      batch = await connections(ctx, syncToken);
    } catch (error) {
      if (
        !syncToken ||
        !(
          error instanceof ExpiredSyncToken ||
          (error instanceof IntegrationSyncError && error.status === 410)
        )
      )
        throw error;
      // No local mutations have happened: discard partial pages and retry a full snapshot once.
      syncToken = undefined;
      batch = await connections(ctx);
    }
    const current = syncToken ? new Map(previous) : new Map<string, string>();
    const changes = new Map<string, GooglePerson>();
    const formerIds = new Set<string>();
    let skipped = 0;
    for (const person of batch.people) {
      const id = personId(person?.resourceName);
      if (id === undefined) {
        skipped++;
        continue;
      }
      changes.set(id, person);
      const formerNames = person.metadata?.previousResourceNames;
      if (Array.isArray(formerNames))
        for (const name of formerNames) {
          const formerId = personId(name);
          if (formerId !== undefined && formerId !== id) formerIds.add(formerId);
        }
    }
    const docs = [];
    const removed = new Set<string>();
    // A former identity may also occur on an earlier page. Never recreate it after deletion.
    for (const id of formerIds) {
      changes.delete(id);
      const slug = personSlug(id);
      current.delete(slug);
      removed.add(slug);
    }
    for (const [id, person] of changes) {
      const slug = personSlug(id);
      if (person.metadata?.deleted === true) {
        current.delete(slug);
        removed.add(slug);
      } else {
        const { doc, fn } = personDocument(person, id, (path) => ctx.resolve(path));
        docs.push(doc);
        current.set(slug, fn);
      }
    }
    // Enumerate actual documents too: a failed membership write may have left an unindexed person.
    if (!syncToken) {
      const stored = await managedPeople(ctx);
      for (const slug of previous.keys()) stored.add(slug);
      for (const slug of stored) if (!current.has(slug)) removed.add(slug);
    }
    let kept = false;
    const protect = async (slug: string, incoming?: string) => {
      const stored = await ctx.read(slug);
      const url = ctx.resolve(slug);
      if (!stored) return !incoming;
      const shared = existing && new Contact(`${url}#this`, existing, DataFactory).books.size > 1;
      if (
        !shared &&
        !listing?.holds(`${url}#this`) &&
        (await unedited(stored, url, slug, incoming))
      )
        return false;
      ctx.releaseRead?.(slug);
      const old = previous.get(slug);
      if (old !== undefined)
        current.set(slug, new Contact(`${url}#this`, stored, DataFactory).fn ?? old);
      else current.delete(slug);
      kept = true;
      return true;
    };
    for (const slug of removed) {
      if (!(await protect(slug))) await ctx.remove(slug);
    }
    const added = new Set<string>();
    for (const doc of docs) {
      const url = ctx.resolve(doc.slug);
      const original = await fingerprint(doc.dataset);
      if (await protect(doc.slug, original)) continue;
      if (listing) {
        if (!previous.has(doc.slug) || listing.needsSnapshot) added.add(doc.slug);
        new Contact(`${url}#this`, doc.dataset, DataFactory).books.add(bookIri);
      }
      const versioned = {
        ...doc,
        requirePrecondition: true,
        contactVersion: { url, digest: listing ? await fingerprint(doc.dataset) : original },
      };
      await ctx.write(versioned);
    }

    await listing?.save(current, added, removed);
    await writeContactIndex(ctx, current, { index, people: existing, listCards });
    ctx.progress({ label: "Done", done: current.size, total: current.size });
    return {
      cursor: batch.cursor,
      skipped: skipped || undefined,
      warnings: kept ? ["Kept contacts added or edited on your pod."] : undefined,
    };
  },
} satisfies IntegrationAdapter;

/** Standalone mapping for clients that maintain their own group files. */
export const googleContactsAdapter: IntegrationAdapter = source;

/** App imports also maintain a group that contacts-pane can list and edit. */
export const googleContactsAddressBookAdapter: IntegrationAdapter = {
  ...source,
  import: (ctx) => source.import(ctx, true),
};

function fingerprint(data: DatasetCore) {
  return canonicalHash(data, [
    ...new Set([`${VCARD}fn`, ...[...data].map((q) => q.predicate.value)]),
  ]);
}

/** Only an unchanged import may be replaced or removed. The path alone proves nothing.
 * Old imports without a digest can join in again if their contents still match the source. */
async function unedited(stored: DatasetCore, url: string, slug: string, incoming?: string) {
  const body = new Store([...stored]);
  const file = new ImportedFile(url, body, DataFactory);
  const expected = file.digest ?? incoming;
  const part = slug.slice(PERSON_ROOT.length, -"/index.ttl".length);
  const origin = `https://contacts.google.com/person/${part.replaceAll("~", "%").replaceAll("%7E", "~")}`;
  const source = new Provenance(url, body, DataFactory);
  const [run] = source.generatedBy;
  if (!expected || !run || !source.derivedFrom.has(origin)) return false;
  file.digest = undefined;
  // Exclude only the framework's own provenance. Other statements count as local edits.
  for (const subject of new Set([...body].map((q) => q.subject.value))) {
    if (subject !== url && !subject.startsWith(`${url}#`)) continue;
    const record = new Provenance(subject, body, DataFactory);
    record.generatedBy.delete(run);
    record.derivedFrom.delete(origin);
  }
  return (await fingerprint(body)) === expected;
}

/** Shared SolidOS address book/index snapshot writer for API and Takeout. */
export async function writeContactIndex(
  ctx: Pick<ImportContext, "resolve" | "write">,
  current: ReadonlyMap<string, string>,
  prior?: { index: DatasetCore | undefined; people: DatasetCore | undefined; listCards: boolean },
): Promise<void> {
  const bookIri = `${ctx.resolve(INDEX)}#this`;
  const index = new Store([...(prior?.index ?? [])]);
  const book = new AddressBook(bookIri, index, DataFactory);
  book.types.add(`${VCARD}AddressBook`);
  book.title ??= "Google Contacts";
  if (prior?.listCards) {
    book.label ??= book.title;
    book.groupIndex ??= ctx.resolve(GROUPS);
  }
  book.nameEmailIndex ??= ctx.resolve(PEOPLE);
  await ctx.write({
    slug: INDEX,
    category: "contacts",
    forClass: `${VCARD}AddressBook`,
    ...changesTo(prior?.index, index),
    registrationContainer: "contacts/",
    requirePrecondition: true,
  });
  const people = new Store([...(prior?.people ?? [])]);
  for (const { subject } of people.getQuads(
    null,
    DataFactory.namedNode(`${VCARD}inAddressBook`),
    DataFactory.namedNode(bookIri),
    null,
  )) {
    const contact = new Contact(subject, people, DataFactory);
    const slug =
      subject.value.endsWith("#this") &&
      managedPersonSlug(ctx, subject.value.slice(0, -"#this".length));
    // Keep other books, local names and unrelated data. Discard bare invalid index entries.
    if (
      slug
        ? current.has(slug)
        : prior?.listCards || people.countQuads(subject, null, null, null) !== 1
    )
      continue;
    contact.books.delete(bookIri);
    contact.fn = undefined;
  }
  for (const [slug, fn] of current) {
    const contact = new Contact(`${ctx.resolve(slug)}#this`, people, DataFactory);
    contact.books.add(bookIri);
    if (contact.fn !== fn) contact.fn = fn;
  }
  // Exactly one membership rewrite, including empty increments and full snapshots.
  await ctx.write({
    slug: PEOPLE,
    category: "contacts",
    forClass: `${VCARD}Individual`,
    ...changesTo(prior?.people, people),
    skipRegistration: true,
    requirePrecondition: true,
  });
}

/** Accept only this adapter's managed person paths, even if local RDF was edited externally. */
export function members(
  ctx: Pick<ImportContext, "resolve">,
  dataset: DatasetCore | undefined,
  book: string,
): Map<string, string> {
  const result = new Map<string, string>();
  if (!dataset) return result;
  for (const quad of dataset.match(
    null,
    DataFactory.namedNode(`${VCARD}inAddressBook`),
    DataFactory.namedNode(book),
  )) {
    const subject = quad.subject;
    if (subject.termType !== "NamedNode" || !subject.value.endsWith("#this")) continue;
    const slug = managedPersonSlug(ctx, subject.value.slice(0, -"#this".length));
    if (!slug) continue;
    const contact = new Contact(subject.value, dataset, DataFactory);
    result.set(slug, contact.fn ?? "(unnamed contact)");
  }
  return result;
}

/** Canonical pathId segment only; shared by membership reads and container traversal. */
function managedPersonSlug(ctx: Pick<ImportContext, "resolve">, iri: string): string | undefined {
  const root = ctx.resolve(PERSON_ROOT);
  const suffix = "/index.ttl";
  if (!iri.startsWith(root) || !iri.endsWith(suffix)) return undefined;
  const part = iri.slice(root.length, -suffix.length);
  if (!/^(?:[A-Za-z0-9_!.'()*-]|~[0-9A-F]{2})+$/.test(part) || part === "." || part === "..")
    return undefined;
  return `${PERSON_ROOT}${part}/index.ttl`;
}

async function managedPeople(ctx: ImportContext): Promise<Set<string>> {
  const result = new Set<string>();
  const dataset = await ctx.read(PERSON_ROOT);
  if (!dataset) return result;
  const root = new Container(ctx.resolve(PERSON_ROOT), dataset, DataFactory);
  for (const child of root.contains) {
    if (child.termType !== "NamedNode" || !child.id.endsWith("/")) continue;
    const slug = managedPersonSlug(ctx, `${child.id}index.ttl`);
    if (!slug) continue;
    const listing = await ctx.read(slug.slice(0, -"index.ttl".length));
    if (!listing) continue;
    const container = new Container(child.id, listing, DataFactory);
    for (const resource of container.contains)
      if (resource.termType === "NamedNode" && resource.id === ctx.resolve(slug)) result.add(slug);
  }
  return result;
}

async function connections(
  ctx: ImportContext,
  syncToken?: string,
): Promise<{ people: GooglePerson[]; cursor: string }> {
  const people: GooglePerson[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;
  while (true) {
    const params = new URLSearchParams({
      personFields: PERSON_FIELDS,
      pageSize: "1000",
      requestSyncToken: "true",
    });
    if (syncToken) params.set("syncToken", syncToken);
    if (pageToken) params.set("pageToken", pageToken);
    // getJson preserves the framework's 401/403/429/5xx errors. Inspect only the 400
    // body for Google's documented google.rpc.ErrorInfo reason; never match error text.
    const page = await getJson<GoogleConnectionsList>(
      ID,
      async (input, init) => {
        const response = await ctx.api(input, init);
        if (response.status === 400) {
          const body = (await readJson(response, ID, PEOPLE_API).catch((error: unknown) => {
            // Preserve the HTTP error mapping for invalid JSON; size and stream failures propagate.
            if (error instanceof IntegrationSyncError && error.cause instanceof SyntaxError)
              return undefined;
            throw error;
          })) as { error?: { details?: { reason?: string }[] } } | undefined;
          const details = body?.error?.details;
          if (
            Array.isArray(details) &&
            details.some((detail) => detail?.reason === "EXPIRED_SYNC_TOKEN")
          )
            throw new ExpiredSyncToken(ID, "Google Contacts sync token expired.", {
              status: 400,
              url: PEOPLE_API,
            });
        }
        return response;
      },
      `${PEOPLE_API}?${params}`,
      undefined,
    );
    if (
      !page ||
      typeof page !== "object" ||
      Array.isArray(page) ||
      (page.connections !== undefined && !Array.isArray(page.connections)) ||
      (page.nextPageToken !== undefined && typeof page.nextPageToken !== "string")
    )
      throw new IntegrationSyncError(ID, "Google Contacts returned an invalid connections page.");
    ctx.budget.items(page.connections?.length ?? 0);
    for (const person of page.connections ?? []) people.push(person);
    if (!page.nextPageToken) {
      if (typeof page.nextSyncToken !== "string" || !page.nextSyncToken.trim())
        throw new IntegrationSyncError(ID, "Google Contacts did not return a final sync token.");
      return { people, cursor: page.nextSyncToken };
    }
    if (seen.has(page.nextPageToken))
      throw new IntegrationSyncError(ID, "Google Contacts repeated a page token.");
    seen.add(page.nextPageToken);
    pageToken = page.nextPageToken;
  }
}
