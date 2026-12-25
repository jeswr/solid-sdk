// AUTHORED-BY Claude Opus 5.6

import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { type ChipRef, createChipSearch } from "@jeswr/suite-sdk/chips";
import { isOwnPodIri, podScopedFetch } from "@jeswr/suite-sdk/pod-scoped-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import { describeDocument } from "@/shell/search/pod-index";
import { podSearchResult } from "@/shell/search/pod-results";
import { decodeRef } from "./refs";
import { PUBLIC_SUITE_URL } from "./urls";

type Account = Pick<PodSession, "storageUrl" | "webId">;

/** Pages that show an item from anybody's storage, and what a link to it says until it is open. */
const SHARED_PAGES: readonly (readonly [RegExp, ChipRef["kind"], string])[] = [
  [/^\/docs\/d\/[^/]+$/u, "doc", "Document"],
  [/^\/notes\/n\/[^/]+$/u, "note", "Note"],
  [/^\/sheets\/s\/[^/]+$/u, "sheet", "Spreadsheet"],
  [/^\/calendar\/e\/[^/]+$/u, "event", "Event"],
  [/^\/drive\/p\/[^/]+$/u, "file", "File"],
  [/^\/drive\/f\/[^/]+$/u, "file", "Folder"],
];
/** What pages call the item they show, in an address that names one: `/slides?deck=…`. */
const ITEM_PARAMS = ["task", "deck", "recipe", "ref", "event", "board"];
/** Pages that name an item of the account's own by its file, and where that file is. */
const OWN_FILES: Record<string, (name: string) => string> = {
  trip: (name) => `trips/${name}`,
  booking: (name) => `trips/reservations/${name}`,
  place: (name) => `places/places/${name}.ttl`,
  entry: (name) => `journal/${name}`,
  form: (name) => `forms/${name}`,
  site: (name) => `publish/${name}/site.ttl`,
  card: (name) => `wallet/${name}`,
};

export interface AddressedItem {
  readonly iri: string;
  /** For an item outside the account's own storage, all that can be said without asking for it. */
  readonly elsewhere?: ChipRef;
}

function identifier(value: string): string | undefined {
  try {
    return decodeRef(value);
  } catch {
    return /^https?:\/\//iu.test(value) && URL.canParse(value) ? new URL(value).href : undefined;
  }
}

/**
 * The item that an address leads to: the address of its page in the suite, as Copy link gives it,
 * or its own address in the account's storage. Undefined for anything else, for people, and for an
 * address that points at one part of an item, such as a comment, which a link to the item loses.
 */
export function itemAt(
  text: string,
  account: Account,
  origin = window.location.origin,
): AddressedItem | undefined {
  const address = text.trim();
  if (!/^https?:\/\/\S+$/iu.test(address) || !URL.canParse(address)) return undefined;
  const url = new URL(address);
  const suite = url.origin === origin || url.origin === new URL(PUBLIC_SUITE_URL).origin;
  const own = (iri: string) => {
    const [folder, item] = iri.slice(account.storageUrl.length).split("/");
    return isOwnPodIri(iri, account.storageUrl) && item && folder !== "contacts";
  };
  if (own(url.href)) return { iri: url.href };
  if (!suite || url.hash) return undefined;
  const params = [...url.searchParams];
  const [[name, value] = []] = params;
  const path = url.pathname.replace(/\/$/u, "");
  if (params.length > 1) return undefined;
  if (name && value && Object.hasOwn(OWN_FILES, name) && !/[/?#]/u.test(value))
    return { iri: new URL(OWN_FILES[name]?.(value) as string, account.storageUrl).href };
  if (name && !ITEM_PARAMS.includes(name)) return undefined;
  const iri = identifier(value ?? path.slice(path.lastIndexOf("/") + 1));
  if (!iri || path.startsWith("/contacts")) return undefined;
  if (own(iri)) return { iri };
  const page = SHARED_PAGES.find(([pattern]) => pattern.test(path));
  if (!page) return undefined;
  const [, kind, called] = page;
  const elsewhere = { iri, kind, label: `${called} on ${new URL(iri).host}` };
  return { iri, elsewhere };
}

/** What a file is called when it says nothing about itself. */
function fileName(iri: string): string {
  const name = iri.replace(/\/$/u, "").split("/").pop() as string;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * The link that "@" makes for an item, with its title. Only the account's own storage is asked;
 * an item elsewhere is described by where it is. Undefined when the item can't be found.
 */
export async function itemLink(
  { iri, elsewhere }: AddressedItem,
  session: Pick<PodSession, "storageUrl" | "webId" | "fetch">,
): Promise<ChipRef | undefined> {
  if (elsewhere) return elsewhere;
  const { storageUrl } = session;
  const [document = ""] = iri.split("#");
  const workbook = /^(?:pod-)?sheets\/[^/]+\/$/u.test(document.slice(storageUrl.length));
  const source = workbook ? `${document}index.ttl` : document;
  let found: { url: string; title: string; types: readonly string[] } | undefined;
  try {
    const { dataset } = await fetchRdf(source, {
      fetch: podScopedFetch(session.fetch, storageUrl),
      maxBytes: 8 * 1024 * 1024,
      maxTermLength: 8 * 1024 * 1024,
    });
    const items = describeDocument(source, dataset);
    const only = items.size === 1 ? [...items.keys()][0] : undefined;
    const id = items.has(iri) ? iri : only;
    const item = id && items.get(id);
    if (item) found = { url: id, title: item.title, types: item.types };
  } catch (error) {
    // Something that isn't data, such as a photo, is a file; anything else wasn't found.
    if (!(error instanceof RdfFetchError) || error.status !== undefined || !error.contentType)
      return undefined;
  }
  found ??= { url: document, title: fileName(document), types: [] };
  const row = podSearchResult(
    { ...found, parent: source.slice(0, source.lastIndexOf("/") + 1) },
    session,
  );
  const [link] = await createChipSearch({
    search: async () => ({ source: "local", results: [row] }),
  })(row.title, new AbortController().signal);
  return link?.kind === "person" ? undefined : link;
}
