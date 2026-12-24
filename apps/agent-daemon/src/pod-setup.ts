// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { anonymousFetch } from "./pod-link.js";
import { AwpError } from "./settings.js";
import type { PodWorkspace } from "./workspace.js";

const SOLID = "http://www.w3.org/ns/solid/terms#";
const PIM = "http://www.w3.org/ns/pim/space#";
const NAMES = [
  "http://xmlns.com/foaf/0.1/name",
  "http://www.w3.org/2006/vcard/ns#fn",
  "https://schema.org/name",
  "http://schema.org/name",
];
const MAX_PROFILE_BYTES = 1024 * 1024;

class Subject extends TermWrapper {
  iris(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, NamedNodeAs.string, NamedNodeFrom.string);
  }
}
const subject = (store: Store, id: string) =>
  new Subject(DataFactory.namedNode(id), store, DataFactory);
/** Web addresses in their usual spelling, which is plain ASCII: they are shown at the terminal. */
const web = (values: Iterable<string>) =>
  [...values].flatMap((value) => {
    if (!URL.canParse(value)) return [];
    const { href, protocol, username, password, search } = new URL(value);
    return /^https?:$/.test(protocol) && !username && !password && !search ? [href] : [];
  });
const only = (values: string[]) => (values.length === 1 ? values[0] : undefined);

export interface OwnerProfile {
  readonly webId: string;
  readonly name?: string;
  /** The servers the profile trusts to sign its owner in. Nothing else may be used. */
  readonly issuers: readonly string[];
  readonly storages: readonly string[];
  readonly preferencesFile?: string;
  readonly privateTypeIndex?: string;
}

function describe(store: Store, webId: string): OwnerProfile {
  const owner = subject(store, webId);
  const name = NAMES.flatMap((predicate) =>
    store.getObjects(DataFactory.namedNode(webId), DataFactory.namedNode(predicate), null),
  )
    .filter((term) => term.termType === "Literal")
    // Shown at the terminal and given to the model: letters and ordinary punctuation only.
    .map((term) => term.value.replace(/[^\p{L}\p{M}\p{N} .,'’-]/gu, "").trim())
    .find((value) => value.length > 0 && value.length <= 100);
  const preferencesFile = only(web(owner.iris(`${PIM}preferencesFile`)));
  const privateTypeIndex = only(web(owner.iris(`${SOLID}privateTypeIndex`)));
  return {
    webId,
    issuers: web(owner.iris(`${SOLID}oidcIssuer`)),
    storages: web(owner.iris(`${PIM}storage`)).filter((url) => url.endsWith("/")),
    ...(name && { name }),
    ...(preferencesFile && { preferencesFile }),
    ...(privateTypeIndex && { privateTypeIndex }),
  };
}

async function publicDocument(url: string): Promise<Store | undefined> {
  const response = await anonymousFetch(url)(url, {
    headers: { accept: "text/turtle, application/ld+json;q=0.5" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return undefined;
  }
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_PROFILE_BYTES) return undefined;
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  return new Store(await parseRdf(text, type || "text/turtle", { baseIRI: url }));
}

/** Read a public WebID profile, without credentials and without following redirects. */
export async function readOwnerProfile(webId: string): Promise<OwnerProfile> {
  const document = webId.split("#", 1)[0] as string;
  let store: Store | undefined;
  try {
    store = await publicDocument(document);
  } catch {
    throw new AwpError(
      "That address couldn't be opened. Check that it is right and that the server is running.",
    );
  }
  const profile = store && describe(store, webId);
  if (!profile || (!profile.issuers.length && !profile.storages.length))
    throw new AwpError(
      "There is no WebID profile at that address. Your WebID is shown on your pod's account page and usually ends in profile/card#me.",
    );
  return profile;
}

/** The addresses to try for what someone typed: a WebID, or the address of their pod. */
export function webIdCandidates(typed: string): string[] {
  const local = /^(localhost|127\.0\.0\.1)(:|\/|$)/.test(typed);
  const text = /^https?:\/\//.test(typed) ? typed : `${local ? "http" : "https"}://${typed}`;
  if (!URL.canParse(text)) return [];
  const url = new URL(text);
  if (url.username || url.password || url.search) return [];
  if (url.hash) return [url.href];
  const folder = url.pathname.endsWith("/") ? url.href : `${url.href}/`;
  return url.pathname.endsWith("/profile/card")
    ? [`${url.href}#me`]
    : [`${folder}profile/card#me`, ...(url.pathname === "/" ? [] : [url.href])];
}

/** Walk up from the profile to the folder its server marks as a storage, if it says so. */
export async function advertisedStorage(webId: string): Promise<string | undefined> {
  const url = new URL(webId);
  url.hash = "";
  const read = anonymousFetch(url.href);
  for (let depth = 0; depth < 8 && url.pathname !== "/"; depth++) {
    url.pathname = url.pathname.replace(/[^/]+\/?$/, "");
    try {
      const response = await read(url.href, {
        method: "HEAD",
        signal: AbortSignal.timeout(10_000),
      });
      const links = response.headers.get("link") ?? "";
      if (/<http:\/\/www\.w3\.org\/ns\/pim\/space#Storage>\s*;\s*rel="?type"?/i.test(links))
        return url.href;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export interface PrivateIndexPlan {
  readonly privateTypeIndex: string;
  /** Links still missing, so that other apps can find the same place. */
  readonly preferencesFile: string;
  readonly linkPreferences: boolean;
  readonly linkIndex: boolean;
  readonly linkStorage: boolean;
}

const missing = (error: unknown) => error instanceof StorageError && error.status === 404;

/** Find the owner's private list of app folders, or decide where to create it. Reads only. */
export async function planPrivateIndex(
  storage: StorageClient,
  profile: OwnerProfile,
): Promise<PrivateIndexPlan> {
  const inside = (url: string | undefined) =>
    url !== undefined && isWithinPodScope(storage.root, url) && !url.endsWith("/")
      ? (url.split("#", 1)[0] as string)
      : undefined;
  const linkStorage = !profile.storages.includes(storage.root);
  const preferences = inside(profile.preferencesFile);
  if (profile.preferencesFile && !preferences)
    throw new AwpError(
      "Your profile keeps its settings in a different pod, which this agent can't use.",
    );
  const preferencesFile = preferences ?? new URL("settings/prefs.ttl", storage.root).href;
  const base = { preferencesFile, linkPreferences: !preferences, linkStorage };
  const direct = inside(profile.privateTypeIndex);
  if (direct)
    return { ...base, privateTypeIndex: direct, linkPreferences: false, linkIndex: false };
  let listed: string | undefined;
  try {
    const { dataset } = await storage.readRdf(preferencesFile, { revalidate: true });
    listed = inside(
      only(web(subject(new Store([...dataset]), profile.webId).iris(`${SOLID}privateTypeIndex`))),
    );
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return {
    ...base,
    privateTypeIndex: listed ?? new URL("settings/privateTypeIndex.ttl", storage.root).href,
    linkIndex: !listed,
  };
}

/** Add links to one document, keeping everything else in it, unless it changed meanwhile. */
async function addLinks(
  storage: StorageClient,
  url: string,
  id: string,
  links: readonly (readonly [string, string])[],
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { dataset, etag } = await storage.readRdf(url, { revalidate: true });
    if (!etag) throw new Error("Document lacks a version");
    const store = new Store([...dataset]);
    const node = subject(store, id);
    if (links.every(([predicate, value]) => node.iris(predicate).has(value))) return;
    for (const [predicate, value] of links) node.iris(predicate).add(value);
    try {
      await storage.writeRdf(url, store, { ifMatch: etag });
      return;
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "precondition-failed") throw error;
    }
  }
  throw new Error("Document keeps changing");
}

/**
 * Carry out the plan. The preferences document is private. The public profile is changed only
 * when `editProfile` is true, because that document is the owner's and anyone can read it.
 */
export async function linkPrivateIndex(
  workspace: PodWorkspace,
  plan: PrivateIndexPlan,
  editProfile: boolean,
): Promise<void> {
  const { storage, ownerWebId } = workspace;
  if (plan.linkIndex) {
    await workspace.ensurePrivateDocument(plan.preferencesFile);
    await addLinks(storage, plan.preferencesFile, ownerWebId, [
      [`${SOLID}privateTypeIndex`, plan.privateTypeIndex],
    ]);
  }
  if (!editProfile || !isWithinPodScope(storage.root, ownerWebId)) return;
  const links: [string, string][] = [];
  if (plan.linkPreferences) links.push([`${PIM}preferencesFile`, plan.preferencesFile]);
  if (plan.linkStorage) links.push([`${PIM}storage`, storage.root]);
  if (links.length)
    await addLinks(storage, ownerWebId.split("#", 1)[0] as string, ownerWebId, links);
}
