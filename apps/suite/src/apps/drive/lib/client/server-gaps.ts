// AUTHORED-BY Claude Opus 5.6
/**
 * What Drive needs from a server and many servers leave out, supplied by reading again.
 *
 * Drive removes or replaces something only while it is still the version it read. For that a server
 * has to name versions with strong ETags, say which version a write made, and refuse a write when
 * the version is another. Community Solid Server does not say which version a write made, nor what
 * a write did to the folder above. Other servers, and proxies that compress, give only weak ETags,
 * and those can never pass the server's own check.
 *
 * - A write that answers without an ETag is read back. Its version is taken only when what is
 *   stored is exactly what was sent, and only for something this transport itself made (or an
 *   access document): then nobody else's work can be what a later clean-up removes.
 * - A folder whose version our write may change is listed when it is checked, and after the write. The new version
 *   is taken only when the listings differ by nothing but the item that was written.
 * - A weak ETag is handed on as a "checked" one. Checks against it are made here, by asking for the
 *   current version immediately before the write. The server itself cannot refuse the write, so a
 *   change made in that moment can be missed. `isCheckedTag` tells callers, who compare the bytes
 *   too before they remove an original, and the screens, which say so.
 */
import { parseRdf } from "@jeswr/fetch-rdf";
import { Container } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { parentOf } from "../files/paths";
import { containerData, isomorphicGraph } from "./rdf";
import { storedValidator } from "./read-back";

type Fetch = typeof globalThis.fetch;
const CHECKED = '"drive-checked:';
const PARENTS = "x-solid-drive-parent-validators";

/** Whether this ETag stands for a weak one, which the server cannot check a write against. */
export const isCheckedTag = (etag: string | null | undefined): boolean =>
  etag?.startsWith(CHECKED) === true;

/** The strong form of a checked tag. A server whose ETag a proxy weakened still accepts it. */
const strongForm = (etag: string) => `"${etag.slice(CHECKED.length)}`;

function shownTag(headers: Headers): string | null {
  const etag = headers.get("etag");
  const weak = /^W\/"([\x21\x23-\x7e\x80-\xff]*)"$/.exec(etag ?? "");
  return weak ? `${CHECKED}${weak[1]}"` : etag;
}

/** The same response with other headers. Its address and its stream stay as they were. */
function withHeaders(response: Response, changes: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(changes)) headers.set(name, value);
  const clone = response.clone.bind(response);
  return Object.defineProperties(response, {
    headers: { value: headers, configurable: true },
    clone: { value: () => withHeaders(clone(), changes), configurable: true },
  });
}

const show = (response: Response): Response => {
  const etag = shownTag(response.headers);
  return isCheckedTag(etag) ? withHeaders(response, { etag: etag as string }) : response;
};

/** The version a write gave the folder at `url`, when its answer says. */
export function folderReceipt(headers: Headers, url: string): string | undefined {
  try {
    const receipts: unknown = JSON.parse(headers.get(PARENTS) ?? "null");
    const etag: unknown =
      receipts && typeof receipts === "object" && Object.hasOwn(receipts, url)
        ? Reflect.get(receipts, url)
        : undefined;
    return typeof etag === "string" && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag)
      ? etag
      : undefined;
  } catch {
    return undefined;
  }
}

interface Listing {
  readonly etag: string;
  readonly members: ReadonlySet<string>;
  readonly data: Store;
}

const bridges = new WeakMap<Fetch, Fetch>();
const transports = new WeakMap<Fetch, Fetch>();

/** The transport a bridge was made from, or `fetch` itself: what per-session state is kept under. */
export const bridgedTransport = (fetch: Fetch): Fetch => transports.get(fetch) ?? fetch;

/** Say that `fetch` already sends everything through the bridge `through`, so needs no other. */
export function alreadyBridged(fetch: Fetch, through: Fetch): Fetch {
  transports.set(fetch, bridgedTransport(through));
  return fetch;
}

export function bridgeServerGaps(fetch: Fetch): Fetch {
  if (transports.has(fetch)) return fetch;
  const known = bridges.get(fetch);
  if (known) return known;
  /** Versions this transport made, by address: only these may be read back. */
  const made = new Map<string, string>();
  const accessDocuments = new Set<string>();
  /** Folder versions a caller has just checked, whose change by our write it needs explained. */
  const checkedFolders = new Map<string, string>();
  const listings = new Map<string, Listing>();
  /** Servers that say themselves what a write did to the folder. */
  const explaining = new Set<string>();
  /** Servers that refused the strong form of a weak ETag that had not changed. */
  const weakOnly = new Set<string>();

  const learn = (url: string, headers: Headers) => {
    for (const [, target] of (headers.get("link") ?? "").matchAll(
      /<([^>]*)>\s*;\s*rel="?acl"?(?=\s*(?:[;,]|$))/gi,
    ))
      if (target && URL.canParse(target, url)) accessDocuments.add(new URL(target, url).href);
  };

  const readListing = async (folder: string): Promise<Listing | undefined> => {
    const response = await fetch(folder, {
      cache: "no-store",
      headers: { accept: "text/turtle" },
    });
    const etag = shownTag(response.headers);
    if (!response.ok || !etag) return undefined;
    const dataset = await parseRdf(await response.text(), response.headers.get("content-type"), {
      baseIRI: folder,
    });
    const listing = {
      etag,
      members: new Set([...new Container(folder, dataset, DataFactory).contains].map((m) => m.id)),
      data: containerData(dataset, folder),
    };
    listings.set(folder, listing);
    return listing;
  };

  /** The folder of `url` as it was when the caller checked it, just before this write. */
  const folderBefore = (url: string): Listing | undefined => {
    const parent = parentOf(url) as string;
    const listing = listings.get(parent);
    return listing && checkedFolders.get(parent) === listing.etag ? listing : undefined;
  };

  /** The version our write gave its folder, unless anything else can have changed it too. */
  const folderAfter = async (url: string, before: Listing): Promise<string | undefined> => {
    const after = await readListing(parentOf(url) as string).catch(() => undefined);
    const others = (members: ReadonlySet<string>) =>
      JSON.stringify([...members].filter((member) => member !== url).sort());
    return after &&
      after.etag !== before.etag &&
      others(after.members) === others(before.members) &&
      isomorphicGraph(before.data, after.data)
      ? after.etag
      : undefined;
  };

  /** Send a write that depends on a weak ETag, after making its check here. */
  const checkedWrite = async (
    url: string,
    etag: string,
    init: RequestInit & { headers: Headers },
  ): Promise<Response> => {
    const refusal = async (): Promise<Response | undefined> => {
      const current = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (current.status === 404 || current.status === 410)
        return init.method === "DELETE" ? current : new Response(null, { status: 412 });
      if (!current.ok) return current;
      return shownTag(current.headers) === etag ? undefined : new Response(null, { status: 412 });
    };
    const changed = await refusal();
    if (changed) return changed;
    const { origin } = new URL(url);
    if (!weakOnly.has(origin)) {
      init.headers.set("if-match", strongForm(etag));
      const response = await fetch(url, init);
      if (response.status !== 412) return response;
      // Either the file changed just now, or this server never matches a weak ETag.
      const since = await refusal();
      if (since) return since;
      weakOnly.add(origin);
    }
    init.headers.delete("if-match");
    return fetch(url, init);
  };

  const bridge: Fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = (request?.url ?? String(input)).replace(/#.*$/, "");
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? request?.headers);
    const ifMatch = headers.get("if-match");
    const checked = isCheckedTag(ifMatch);
    if (method === "GET" || method === "HEAD") {
      // What a write is compared with later is read before this check, which may be the last one:
      // nothing comes between that and the write.
      if (
        ifMatch &&
        url.endsWith("/") &&
        !explaining.has(new URL(url).origin) &&
        listings.get(url)?.etag !== ifMatch
      )
        await readListing(url).catch(() => {});
      if (checked) headers.delete("if-match");
      const response = await (checked
        ? fetch(input, { ...init, headers })
        : init
          ? fetch(input, init)
          : fetch(input));
      learn(url, response.headers);
      if (checked && response.ok && shownTag(response.headers) !== ifMatch) {
        await response.body?.cancel();
        return new Response(null, { status: 412 });
      }
      if (ifMatch && response.ok && url.endsWith("/")) checkedFolders.set(url, ifMatch);
      return show(response);
    }
    const before = folderBefore(url);
    const sent = init?.body ?? undefined;
    const response = checked
      ? await checkedWrite(url, ifMatch as string, {
          ...init,
          method,
          headers,
          // A request's own body can be read once, and this may be sent twice.
          ...(sent === undefined && request?.body ? { body: await request.blob() } : {}),
        })
      : await fetch(input, init);
    learn(url, response.headers);
    if (!response.ok) return show(response);
    const ours =
      headers.get("if-none-match") === "*" ||
      accessDocuments.has(url) ||
      (ifMatch !== null && made.get(url) === ifMatch);
    made.delete(url);
    listings.delete(url);
    const changes: Record<string, string> = {};
    if (method === "PUT") {
      let etag: string | null | undefined = shownTag(response.headers);
      if (!etag && ours && (typeof sent === "string" || sent instanceof Blob))
        etag = await storedValidator(bridge, url, sent, headers.get("content-type") ?? "");
      if (etag) changes.etag = etag;
      if (etag && ours) made.set(url, etag);
    }
    if (response.headers.has(PARENTS)) explaining.add(new URL(url).origin);
    else explaining.delete(new URL(url).origin);
    if (before && !response.headers.has(PARENTS)) {
      const etag = await folderAfter(url, before);
      if (etag) changes[PARENTS] = JSON.stringify({ [parentOf(url) as string]: etag });
    }
    return Object.keys(changes).length > 0 ? withHeaders(response, changes) : response;
  };
  bridges.set(fetch, bridge);
  transports.set(bridge, fetch);
  return bridge;
}
