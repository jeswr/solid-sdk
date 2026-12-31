// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
 *   access document): then nobody else's work can be what a later clean-up removes. The same
 *   reading says where the item's access document is, without which nothing may be cleaned up.
 * - A folder whose version our write may change is listed when it is checked, and after the write. The new version
 *   is taken only when the listings differ by nothing but the item that was written.
 * - A weak ETag is handed on as a "checked" one. Checks against it are made here, by asking for the
 *   current version immediately before the write. The server itself cannot refuse the write, so a
 *   change made in that moment can be missed. `isCheckedTag` tells callers, who compare the bytes
 *   too before they remove an original, and the screens, which say so.
 * - A proxy may weaken the ETag of some answers and not of others. A weak and a strong ETag with the
 *   same value name one version, which keeps the name this transport first gave it.
 * - A read that depends on a version is asked again without its condition when it is answered 304:
 *   Community Solid Server 7 does so for every file whose media type has a hyphen in it, changed or
 *   not. The version is then compared here. Writes always keep their condition.
 */
import { fetchRdf } from "@jeswr/fetch-rdf";
import { Container } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { parentOf } from "../files/paths";
import { containerData, isomorphicGraph } from "./rdf";
import { RDF_READ_BACK_LIMIT, storedValidator } from "./read-back";

type Fetch = typeof globalThis.fetch;
/** A guarded mutation must check the target through the same access view that
 * captured it. Retrying without a server condition needs the entire check again. */
export const verifyCheckedWrite = Symbol("verifyCheckedWrite");
export type CheckedInit = RequestInit & {
  [verifyCheckedWrite]?: (retry: boolean) => Promise<void>;
};
const CHECKED = '"drive-checked:';
// Server tags are opaque. A literal strong tag starting with our marker
// must keep its server-side precondition, including after a 412.
const LITERAL = '"drive-literal:';
const PARENTS = "x-solid-drive-parent-validators";

/** Whether this ETag stands for a weak one, which the server cannot check a write against. */
export const isCheckedTag = (etag: string | null | undefined): boolean =>
  etag?.startsWith(CHECKED) === true;

/** The strong form of a checked tag. A server whose ETag a proxy weakened still accepts it. */
const strongForm = (etag: string) => `"${etag.slice(CHECKED.length)}`;

function tagOf(headers: Headers): string | null {
  const etag = headers.get("etag");
  const weak = /^W\/"([\x21\x23-\x7e\x80-\xff]*)"$/.exec(etag ?? "");
  if (weak) return `${CHECKED}${weak[1]}"`;
  return etag?.startsWith(CHECKED) || etag?.startsWith(LITERAL)
    ? `${LITERAL}${etag.slice(1)}`
    : etag;
}

/** An ETag's value, the same for its weak and its strong form. */
const valueIn = (etag: string) =>
  isCheckedTag(etag)
    ? strongForm(etag)
    : etag.startsWith(LITERAL)
      ? `"${etag.slice(LITERAL.length)}`
      : etag;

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

const ACCESS_LINK = /<([^>]*)>\s*;\s*rel="?acl"?(?=\s*(?:[;,]|$))/i;
const namesAccess = (headers: Headers): boolean => ACCESS_LINK.test(headers.get("link") ?? "");

interface Listing {
  readonly etag: string;
  readonly members: ReadonlySet<string>;
  readonly data: Store;
}

/** A range can have the same strong tag as the entire file. It cannot
 * authorize replacing that file or stand in for a full folder listing. */
function fullRead(response: Response): Response {
  if (!response.ok || (response.status === 200 && !response.headers.has("content-range")))
    return response;
  void response.body?.cancel().catch(() => {});
  return new Response(null, { status: 502 });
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
  /** True if this document governs a folder, whose listing it may change. */
  const accessDocuments = new Map<string, boolean>();
  /** Folder versions a caller has just checked, whose change by our write it needs explained. */
  const checkedFolders = new Map<string, string>();
  const listings = new Map<string, Listing>();
  /** Servers that say themselves what a write did to the folder. */
  const explaining = new Set<string>();
  /** Servers that refused the strong form of a weak ETag that had not changed. */
  const weakOnly = new Set<string>();
  /** What the current version of each address was first called. */
  const names = new Map<string, string>();

  const shownTag = (url: string, headers: Headers): string | null => {
    const etag = tagOf(headers);
    if (!etag) return null;
    const name = names.get(url);
    if (name && valueIn(name) === valueIn(etag)) return name;
    names.set(url, etag);
    return etag;
  };
  const show = (url: string, response: Response): Response => {
    const etag = shownTag(url, response.headers);
    return etag && etag !== response.headers.get("etag")
      ? withHeaders(response, { etag })
      : response;
  };

  const learn = (url: string, headers: Headers) => {
    for (const [, target] of (headers.get("link") ?? "").matchAll(new RegExp(ACCESS_LINK, "gi")))
      if (target && URL.canParse(target, url)) {
        const document = new URL(target, url).href;
        accessDocuments.set(document, url.endsWith("/") || accessDocuments.get(document) === true);
      }
  };

  const readListing = async (folder: string): Promise<Listing | undefined> => {
    const { response, dataset } = await fetchRdf(folder, {
      maxBytes: RDF_READ_BACK_LIMIT,
      fetch: (input, init) =>
        fetch(input, { ...init, cache: "no-store", headers: { accept: "text/turtle" } }).then(
          fullRead,
        ),
    });
    const etag = shownTag(folder, response.headers);
    if (!etag) return undefined;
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
    init: CheckedInit & { headers: Headers },
  ): Promise<Response> => {
    const refusal = async (retry: boolean): Promise<Response | undefined> => {
      const verify = init[verifyCheckedWrite];
      if (verify) {
        try {
          await verify(retry);
          return;
        } catch {
          // Neither failure is an ambiguous DELETE. No write was sent, or
          // the conditional attempt was definitively refused.
          return new Response(null, { status: retry ? 412 : 424 });
        }
      }
      const asked = fetch(url, { method: "HEAD", cache: "no-store" });
      // No answer to this check says nothing about a deletion, which has not been sent: that must
      // not pass for a deletion whose own answer was lost.
      const current = init.method === "DELETE" ? await asked.catch(() => undefined) : await asked;
      if (
        !current ||
        (init.method === "DELETE" && (current.status >= 500 || current.status === 429))
      )
        return new Response(null, { status: 424 });
      if (current.status === 404 || current.status === 410)
        return init.method === "DELETE" ? current : new Response(null, { status: 412 });
      if (!current.ok) return current;
      return shownTag(url, current.headers) === etag
        ? undefined
        : new Response(null, { status: 412 });
    };
    const changed = await refusal(false);
    if (changed) return changed;
    const { origin } = new URL(url);
    if (!weakOnly.has(origin)) {
      init.headers.set("if-match", strongForm(etag));
      const response = await fetch(url, init);
      if (response.status !== 412) return response;
      // Either the file changed just now, or this server never matches a weak ETag.
      const since = await refusal(true);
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
    if (ifMatch?.startsWith(LITERAL)) {
      headers.set("if-match", valueIn(ifMatch));
      init = { ...init, headers };
    }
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
      let compare = checked;
      let response = await (checked
        ? fetch(input, { ...init, headers })
        : init
          ? fetch(input, init)
          : fetch(input));
      if (response.status === 304 && ifMatch && !checked && !headers.has("if-none-match")) {
        headers.delete("if-match");
        compare = true;
        response = await fetch(input, { ...init, headers });
      }
      if (method === "GET" && !headers.has("range")) response = fullRead(response);
      learn(url, response.headers);
      // A 304 on If-Match proves nothing here. A later unconditional weak
      // response cannot verify a strong capture, even under its first name.
      if (
        compare &&
        response.ok &&
        ((!checked && isCheckedTag(tagOf(response.headers))) ||
          shownTag(url, response.headers) !== ifMatch)
      ) {
        await response.body?.cancel();
        return new Response(null, { status: 412 });
      }
      if (ifMatch && response.ok && url.endsWith("/")) checkedFolders.set(url, ifMatch);
      return show(url, response);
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
    if (!response.ok) return show(url, response);
    const ours =
      headers.get("if-none-match") === "*" ||
      accessDocuments.has(url) ||
      (ifMatch !== null && made.get(url) === ifMatch);
    made.delete(url);
    listings.delete(url);
    const changes: Record<string, string> = {};
    if (method === "PUT") {
      let etag: string | null | undefined = shownTag(url, response.headers);
      if (!etag && ours && (typeof sent === "string" || sent instanceof Blob)) {
        let link: string | null = null;
        const read: Fetch = async (input, init) => {
          const stored = await bridge(input, init);
          link = stored.headers.get("link");
          return stored;
        };
        etag = await storedValidator(read, url, sent, headers.get("content-type") ?? "");
        if (etag && link && !namesAccess(response.headers)) changes.link = link;
      }
      if (etag) changes.etag = etag;
      if (etag && ours) made.set(url, etag);
    }
    // A file's ACL can be a sidecar outside the member listing. Its
    // receipts say nothing about content PUTs. A folder's ACL can change
    // the folder itself, so keep checking its listing on such servers.
    if (accessDocuments.get(url) !== false) {
      if (response.headers.has(PARENTS)) explaining.add(new URL(url).origin);
      else explaining.delete(new URL(url).origin);
    }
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
