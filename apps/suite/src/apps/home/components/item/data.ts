// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { extractMediaType, RdfFetchError, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  ResponseBodyLimitError,
  readBoundedText,
} from "@jeswr/guarded-fetch";
import { wacUserAllow } from "@jeswr/storage-client";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import { TermAs } from "@rdfjs/wrapper";
import { classificationForType, classifySubject } from "../../lib/model/classify";
import { type DomainItem, nameFromUrl, recordTitle } from "../../lib/model/discovery";
import {
  inStorage,
  JSON_LD_MAX_BYTES,
  parseResource,
  primarySubject,
  readResource,
  subjectOf,
} from "../../lib/model/rdf";
import type { AgentRow } from "../../lib/permissions";
import type { HomeSession } from "../../state/use-domain-items";

export class ItemReadError extends Error {
  constructor(readonly status: number) {
    super("Couldn't open this item");
  }
}
/** The largest file Home reads to show its page. A larger one is only described. */
export const FILE_READ_LIMIT = 25_000_000;
export interface ItemRead {
  item: DomainItem;
  /** Absent for a file over {@link FILE_READ_LIMIT}, whose contents are never read. */
  body?: string | Uint8Array<ArrayBuffer>;
  binary?: boolean;
  contentType: string;
  writable: boolean;
  /** Absent when the server doesn't say how large a file over {@link FILE_READ_LIMIT} is. */
  size?: number;
}
export function isContainer(item: DomainItem): boolean {
  return (
    item.url.endsWith("/") ||
    subjectOf(item.dataset, item.subject).types.some((type) =>
      [`${NS.LDP}Container`, `${NS.LDP}BasicContainer`, `${NS.POD_DRIVE}DriveRoot`].includes(type),
    ) ||
    subjectOf(item.dataset, item.subject).contains.length > 0
  );
}
export function canWrite(url: string, storage: string, wac: string | null): boolean {
  if (wac === null) return inStorage(url, storage);
  const allow = wacUserAllow(wac);
  // An anonymous-looking `user` group is unknown, not a denial: judge by where the item lives.
  if (allow.state === "unknown") return inStorage(url, storage);
  return allow.state === "known" && allow.write;
}
const isBinary = (contentType: string) =>
  !SUPPORTED_RDF_MEDIA_TYPES.some((type) => type === extractMediaType(contentType));
const contentTypeOf = (response: Response) => response.headers.get("content-type") ?? "text/turtle";
const tooLarge = (response: Response) =>
  isBinary(contentTypeOf(response)) &&
  Number(response.headers.get("content-length")) > FILE_READ_LIMIT;
/** A name with an extension that isn't a data format's: likely a file, which may be large. */
const looksLikeFile = (url: string) => {
  const name = new URL(url).pathname.split("/").pop() ?? "";
  return /\.[^.]+$/.test(name) && !/\.(?:ttl|jsonld|json|n3|nt|nq|trig|rdf|acl|meta)$/i.test(name);
};
/** A file's bytes, or undefined, with the rest left unread, once there are more than the limit. */
async function readFileBytes(response: Response): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const reader = tooLarge(response) ? undefined : response.body?.getReader();
  if (!reader) {
    if (!response.body) return new Uint8Array();
    void response.body.cancel().catch(() => {});
    return undefined;
  }
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FILE_READ_LIMIT) {
      void reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
export async function readItem(
  session: HomeSession,
  url: string,
  subject?: string | Term,
  signal?: AbortSignal,
): Promise<ItemRead> {
  const target = assertWithinPodScope(session.storageUrl, url);
  const init = {
    redirect: "error",
    ...(signal ? { signal } : {}),
    headers: { accept: "text/turtle", "cache-control": "no-cache" },
  } satisfies RequestInit;
  // Ask how large a file is before asking for it. A server that won't say is asked for the file.
  const head = looksLikeFile(target)
    ? await session.fetch(target, { ...init, method: "HEAD" }).catch(() => undefined)
    : undefined;
  signal?.throwIfAborted();
  const response = head?.ok && tooLarge(head) ? head : await session.fetch(target, init);
  if (!response.ok) throw new ItemReadError(response.status);
  const contentType = contentTypeOf(response);
  const binary = isBinary(contentType);
  // An RDF body is streamed under the same byte cap as every other Home RDF read (fetchRdf's
  // default), so an oversized document is refused before it is buffered whole. A file has its own
  // limit, over which only its details are shown.
  let body: string | Uint8Array<ArrayBuffer> | undefined;
  let size: number | undefined;
  if (binary) {
    if (response !== head) body = await readFileBytes(response);
    size = body?.length ?? (Number(response.headers.get("content-length")) || undefined);
  } else {
    try {
      body = await readBoundedText(response, JSON_LD_MAX_BYTES, signal);
    } catch (error) {
      if (error instanceof ResponseBodyLimitError) throw new ItemReadError(413);
      throw error;
    }
    size = new TextEncoder().encode(body).byteLength;
  }
  const dataset = binary
    ? (await readResource(session.fetch, new URL(".", target).href, signal)).dataset
    : await parseResource(body as string, contentType, target);
  const node = binary
    ? subjectOf(dataset, target)
    : subject && (typeof subject === "string" || subject.termType !== "BlankNode")
      ? subjectOf(dataset, subject)
      : primarySubject(dataset, target);
  if (!node || ![...dataset].some((quad) => quad.subject.equals(TermAs.term(node))))
    throw new ItemReadError(404);
  const classification = binary
    ? classificationForType("files")
    : classifySubject(node, session.webId);
  return {
    item: {
      ...classification,
      url: target,
      subject: TermAs.term(node),
      dataset,
      etag: response.headers.get("etag"),
      title: recordTitle(node, classification, target),
      containerUrl: new URL(".", target).href,
      ...(node.modified ? { modified: node.modified } : {}),
    },
    ...(body === undefined ? {} : { body }),
    ...(binary ? { binary: true } : {}),
    contentType,
    writable: canWrite(target, session.storageUrl, response.headers.get("wac-allow")),
    ...(size === undefined ? {} : { size }),
  };
}
/**
 * The WebID profile when it lives outside this storage (an identity provider's host).
 * Read it as the domain store does — public, credential-free, no redirects — never with
 * the storage's authenticated transport. Home can't edit it there, so it is read-only.
 */
export async function readExternalProfile(
  session: Pick<HomeSession, "webId" | "storageUrl">,
  subject?: string | Term,
  signal?: AbortSignal,
  publicFetch: typeof fetch = globalThis.fetch,
): Promise<ItemRead> {
  const url = session.webId.split("#")[0] as string;
  let read: Awaited<ReturnType<typeof readResource>>;
  try {
    read = await readResource(
      (input, init) => publicFetch(input, { ...init, credentials: "omit", redirect: "error" }),
      url,
      signal,
    );
  } catch (error) {
    throw new ItemReadError(error instanceof RdfFetchError ? (error.status ?? 500) : 500);
  }
  const node = subjectOf(
    read.dataset,
    subject && (typeof subject === "string" || subject.termType !== "BlankNode")
      ? subject
      : session.webId,
  );
  if (![...read.dataset].some((quad) => quad.subject.equals(TermAs.term(node))))
    throw new ItemReadError(404);
  return {
    item: {
      ...classifySubject(node, session.webId),
      url,
      subject: TermAs.term(node),
      dataset: read.dataset,
      etag: read.etag,
      title: node.name ?? nameFromUrl(url),
      containerUrl: new URL(".", url).href,
      ...(node.modified ? { modified: node.modified } : {}),
    },
    body: "",
    contentType: "text/turtle",
    writable: false,
    size: 0,
  };
}
/** Rows come from this resource’s effective policy; consent expiry is informational. */
export function accessSummary(rows: readonly AgentRow[], url: string, owner: string) {
  const relevant = rows.filter(
    (row) =>
      row.id !== owner &&
      row.lines.some((line) =>
        line.resources.some((resource) => resource.modes.includes("read") && resource.url === url),
      ),
  );
  const people = [
    ...new Map(
      relevant.filter((row) => row.kind === "person").map((row) => [row.id, row]),
    ).values(),
  ];
  return {
    text: relevant.some((row) => row.kind === "public")
      ? "Anyone with the link"
      : relevant.some((row) => row.kind === "authenticated")
        ? "Anyone signed in"
        : people.length
          ? `You and ${people.length} people`
          : "Only you",
    people,
    apps: relevant.filter((row) => row.kind === "app"),
  };
}
