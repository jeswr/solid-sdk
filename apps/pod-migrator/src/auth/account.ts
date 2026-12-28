// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// What an account says about itself beside its files: name, photo, and the lists (type indexes)
// where apps look up which places hold which kind of data. Neither moves with the files.
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient } from "@jeswr/storage-client";
import {
  DatasetWrapper,
  LiteralFrom,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import type { MigrationPlan, MigrationResult, PodSide } from "../engine/index.js";
import { reasons } from "../engine/places.js";
import { parse, requireOk } from "../engine/rdf.js";
import { readWebIdDocument } from "./profile.js";

const FOAF = "http://xmlns.com/foaf/0.1/";
const PIM = "http://www.w3.org/ns/pim/space#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const VCARD = "http://www.w3.org/2006/vcard/ns#";

class Node extends TermWrapper {
  links(predicate: string): string[] {
    const values = SetFrom.subjectPredicate(
      this,
      predicate,
      (term) => (term.termType === "NamedNode" ? term.value : ""),
      NamedNodeFrom.string,
    );
    return [...values].filter(Boolean);
  }
  /** Photos appear as links or as text; both are only read. */
  first(...predicates: string[]): string | undefined {
    for (const predicate of predicates) {
      const values = SetFrom.subjectPredicate(
        this,
        predicate,
        (term) => term.value,
        LiteralFrom.string,
      );
      for (const value of values) if (value.trim()) return value.trim();
    }
    return undefined;
  }
  get name(): string | undefined {
    return this.first(`${VCARD}fn`, `${FOAF}name`);
  }
  set name(value: string | undefined) {
    OptionalAs.object(this, `${VCARD}fn`, value, LiteralFrom.string);
  }
  get photo(): string | undefined {
    return this.first(`${VCARD}hasPhoto`, `${FOAF}img`, `${FOAF}depiction`);
  }
  set photo(value: string | undefined) {
    OptionalAs.object(this, `${VCARD}hasPhoto`, value, NamedNodeFrom.string);
  }
}
class Document extends DatasetWrapper {
  get registrations(): Node[] {
    return [...this.instancesOf(`${SOLID}TypeRegistration`, Node)];
  }
  describing(webId: string): string[] {
    return [...this.subjectsOf(`${FOAF}primaryTopic`, Node)]
      .filter((node) => node.links(`${FOAF}primaryTopic`).includes(webId))
      .map((node) => node.value);
  }
}

/** One entry of a type index: "this kind of data is in this place". */
export interface Registration {
  forClass: string;
  location: string;
  folder: boolean;
  index: "public" | "private";
}
export interface AccountProfile {
  name?: string;
  photo?: string;
}
export interface OldAccount extends AccountProfile {
  registrations: Registration[];
}
export interface AccountReader {
  readonly publicFetch: typeof fetch;
  readonly fetch: typeof fetch;
}

const withoutHash = (url: string) => url.split("#", 1)[0] as string;

/** Reads the old account's own words; anything missing or refused is simply left out. */
export async function readOldAccount(
  reader: AccountReader,
  source: PodSide,
  signal?: AbortSignal,
): Promise<OldAccount> {
  const webId = source.ownerWebId;
  const card = await readWebIdDocument(
    webId,
    reader.publicFetch,
    reader.fetch,
    () => !signal?.aborted,
  );
  /** Only documents in the old pod: a profile must not send this sign-in anywhere else. */
  const read = async (url: string): Promise<Store | undefined> => {
    if (url === card.url) return card.dataset;
    if (!isWithinPodScope(source.root, url)) return undefined;
    try {
      const response = await source.http.get(url, { accept: "text/turtle", signal });
      return await parse(requireOk(response), url, source.http, signal);
    } catch {
      signal?.throwIfAborted();
      return undefined;
    }
  };
  const readAll = async (addresses: string[]) => {
    const urls = [...new Set(addresses.map(withoutHash))];
    const found = await Promise.all(urls.map(async (url) => ({ url, dataset: await read(url) })));
    return found.flatMap(({ url, dataset }) => (dataset ? [{ url, dataset }] : []));
  };
  /** Whether somebody without an account can read it. */
  const open = async (url: string): Promise<boolean> => {
    try {
      const init = { credentials: "omit", redirect: "manual", signal } as const;
      const response = await reader.publicFetch(url, init);
      await response.body?.cancel();
      return response.status === 200;
    } catch {
      signal?.throwIfAborted();
      return false;
    }
  };
  const person = (dataset: Store) => new Node(webId, dataset, DataFactory);
  const me = person(card.dataset);
  const profiles = [
    card,
    ...(await readAll([
      ...me.links(`${RDFS}seeAlso`),
      ...me.links(`${FOAF}isPrimaryTopicOf`),
      ...new Document(card.dataset, DataFactory).describing(webId),
    ])),
  ];
  const named = (documents: { dataset: Store }[], predicate: string) =>
    documents.flatMap(({ dataset }) =>
      person(dataset)
        .links(SOLID + predicate)
        .map(withoutHash),
    );
  const preferences = await readAll(
    profiles.flatMap(({ dataset }) => person(dataset).links(`${PIM}preferencesFile`)),
  );
  // A link says what a list is meant to be, and its rules who reads it. Only a list that everyone
  // can read and find, by documents that everyone can read, was public.
  const listed: string[] = [];
  if (await open(card.url))
    for (const profile of profiles)
      if (profile === card || (await open(profile.url)))
        for (const url of named([profile], "publicTypeIndex"))
          if (await open(url)) listed.push(url);
  const others = [
    ...named(profiles, "publicTypeIndex"),
    ...named([...profiles, ...preferences], "privateTypeIndex"),
  ].filter((url) => !listed.includes(url));
  const registrations = async (urls: string[], index: Registration["index"]) =>
    (await readAll(urls)).flatMap(({ dataset }) =>
      [...new Document(dataset, DataFactory).registrations].flatMap((entry) =>
        entry
          .links(`${SOLID}forClass`)
          .flatMap((forClass) => [
            ...entry
              .links(`${SOLID}instance`)
              .map((location) => ({ forClass, location, folder: false, index })),
            ...entry
              .links(`${SOLID}instanceContainer`)
              .map((location) => ({ forClass, location, folder: true, index })),
          ]),
      ),
    );
  const account: OldAccount = {
    registrations: [
      ...(await registrations(listed, "public")),
      ...(await registrations(others, "private")),
    ],
  };
  const name = profiles.map(({ dataset }) => person(dataset).name).find(Boolean);
  const photo = profiles.map(({ dataset }) => person(dataset).photo).find(Boolean);
  if (name) account.name = name;
  if (photo) account.photo = photo;
  return account;
}

/** Name and photo that the new profile lacks; nothing when that profile is not in the new pod. */
export async function missingFromProfile(
  reader: AccountReader,
  target: PodSide,
  signal?: AbortSignal,
): Promise<{ name: boolean; photo: boolean }> {
  if (!isWithinPodScope(target.root, withoutHash(target.ownerWebId)))
    return { name: false, photo: false };
  const { dataset } = await readWebIdDocument(
    target.ownerWebId,
    reader.publicFetch,
    reader.fetch,
    () => !signal?.aborted,
  );
  const me = new Node(target.ownerWebId, dataset, DataFactory);
  return { name: !me.name, photo: !me.photo };
}

/** The new address of something in the plan. Undefined for anything that is not part of it. */
export function newAddress(plan: MigrationPlan, address: string): string | undefined {
  const url = withoutHash(address);
  const found = plan.resources.find((resource) => resource.sourceUrl === url);
  return found && found.targetUrl + address.slice(url.length);
}

/** Entries whose place is part of the plan, with their new addresses. */
export function movedRegistrations(
  plan: MigrationPlan,
  registrations: readonly Registration[],
  leftOut: (url: string) => boolean = () => false,
): Registration[] {
  const places = new Map(plan.resources.map((item) => [item.sourceUrl, item.targetUrl]));
  const moved = registrations.flatMap((entry) => {
    const url = withoutHash(entry.location);
    const target = leftOut(entry.location) ? undefined : places.get(url);
    const location = target && target + entry.location.slice(url.length);
    return location ? [{ ...entry, location }] : [];
  });
  return [...new Map(moved.map((entry) => [JSON.stringify(entry), entry])).values()];
}

/** Build this once for all profile and type index addresses, including earlier copies. */
export function arrivalCheck(plan: MigrationPlan, result: MigrationResult) {
  const present = new Set([...result.copied, ...(result.folders ?? [])]);
  const skipped = new Map(result.skipped.map(({ url, reason }) => [url, reason]));
  for (const { sourceUrl, targetUrl, kind } of plan.resources) {
    const reason = skipped.get(sourceUrl);
    // Older reports assumed all selected folders were created up front.
    if (reason === reasons.already || (!result.folders && !reason && kind === "container"))
      present.add(targetUrl);
  }
  return (address: string) => present.has(withoutHash(address));
}

export function arrived(plan: MigrationPlan, result: MigrationResult, address: string): boolean {
  return arrivalCheck(plan, result)(address);
}

export interface NewAccount {
  root: string;
  webId: string;
  fetch: typeof fetch;
  /** Never signs in: shows whether a new private list is really private. */
  publicFetch: typeof fetch;
}

/** Adds entries to the new account's own lists, keeping what is there, and reads them back. */
export async function addRegistrations(
  account: NewAccount,
  entries: readonly Registration[],
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<{ added: Registration[]; failed: Registration[] }> {
  const { signal, onProgress } = options;
  const refused = new Set<Registration>();
  try {
    const { storage, features } = await createPodClient({
      fetch: account.fetch,
      storage: account.root,
      signal,
    });
    const lists = createTypeIndex({
      storage,
      features,
      profile: account.webId,
      publicFetch: account.publicFetch,
    });
    for (const [done, entry] of entries.entries()) {
      signal?.throwIfAborted();
      const { forClass, location, folder, index } = entry;
      await lists
        .register(forClass, folder ? { container: location } : { instance: location }, {
          index,
          signal,
        })
        .catch(() => refused.add(entry));
      onProgress?.(done + 1);
    }
    const found = await lists.findAllRegistrations(
      [...new Set(entries.filter((entry) => !refused.has(entry)).map((entry) => entry.forClass))],
      { signal },
    );
    for (const entry of entries)
      if (
        !found
          .get(entry.forClass)
          ?.some(
            (place) =>
              place.location === new URL(entry.location).href && place.source === entry.index,
          )
      )
        refused.add(entry);
  } catch {
    signal?.throwIfAborted();
    for (const entry of entries) refused.add(entry);
  }
  return {
    added: entries.filter((entry) => !refused.has(entry)),
    failed: entries.filter((entry) => refused.has(entry)),
  };
}

/** Adds a name and photo to the new profile where it has none. True once they can be read back. */
export async function addToProfile(
  account: NewAccount,
  profile: AccountProfile,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const { storage } = await createPodClient({
      fetch: account.fetch,
      storage: account.root,
      signal,
    });
    const url = withoutHash(account.webId);
    const read = async () => {
      const { dataset, etag } = await storage.readRdf(url, { signal, revalidate: true });
      return { me: new Node(account.webId, dataset, DataFactory), etag };
    };
    const { me, etag } = await read();
    const additions = new Store();
    const added = new Node(account.webId, additions, DataFactory);
    if (profile.name && !me.name) added.name = profile.name;
    if (profile.photo && !me.photo) added.photo = profile.photo;
    if (additions.size) {
      if (!etag) return false;
      await storage.patch(
        url,
        { kind: "rdf", inserts: [...additions], deletes: [] },
        { ifMatch: etag, signal },
      );
    }
    const { me: now } = await read();
    return (!profile.name || Boolean(now.name)) && (!profile.photo || Boolean(now.photo));
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}
