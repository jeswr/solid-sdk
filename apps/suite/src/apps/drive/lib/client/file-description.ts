// AUTHORED-BY Codex GPT-6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { isWithinPodRoot } from "@jeswr/guarded-fetch";
import { isAuxiliaryResourceTarget, parseLinkHeaders } from "@jeswr/storage-capabilities";
import { NS } from "@jeswr/suite-vocab";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { DriveResource } from "../model/model";
import { insertPatch } from "../model/patch";
import { DCTERMS, LDP, POSIX, XSD } from "../model/vocab";
import type { accessControl } from "./access";
import {
  type CommitChecks,
  checkIdentity,
  type PolicyIdentity,
  type ResourceAssertion,
} from "./commit";
import { isomorphicGraph, relocate } from "./rdf";
import { RDF_READ_BACK_LIMIT, storedValidator } from "./read-back";
import { isCheckedTag } from "./server-gaps";

/** A file's description can have its own access rules. Only the virtual description
 * identified by Community Solid Server belongs to, and is authorised as, the file. */
const DESCRIPTION = "urn:npm:solid:community-server:meta:DescriptionResource";
const FORMAT = "http://www.w3.org/ns/ma-ont#format";

export class DriveDescriptionError extends Error {
  constructor(cause?: unknown) {
    super(
      "Drive couldn't safely copy the file's description. Check the file and its description before trying again.",
      { cause },
    );
  }
}

export interface FileDescription {
  readonly file: string;
  readonly url: string;
  readonly facts: Store;
  readonly data: Store;
  readonly verifyHeaders: ResourceAssertion["verifyHeaders"];
}

/** The conditional insert is tied to both file identities and their access checks.
 * The description itself has no HTTP validator. */
export interface DescriptionPatch {
  readonly method: "PATCH";
  readonly redirect: "error";
  readonly headers: { "content-type": "text/n3" };
  readonly body: string;
  readonly checks: Required<Pick<CommitChecks, "rechecks" | "identityChecks">> & {
    readonly policies: readonly PolicyIdentity[];
    readonly from: ResourceAssertion;
    readonly to: ResourceAssertion;
  };
}

function links(url: string, headers: Headers) {
  try {
    return parseLinkHeaders(headers.get("link"), url, {
      onOverflow: "throw",
      onMalformed: "throw",
      maxResolvedBytes: 1024 * 1024,
    });
  } catch (cause) {
    throw new DriveDescriptionError(cause);
  }
}

/** Never guess an auxiliary address or let a Link send credentials to a different resource. */
function describedBy(file: string, headers: Headers) {
  if (!/describedby/i.test(headers.get("link") ?? "")) return;
  const [only, ...others] = links(file, headers).filter(({ rel }) => rel.includes("describedby"));
  if (!only) return;
  if (
    others.length ||
    only.context !== file ||
    /[?#]/.test(file) ||
    only.target !== `${file}.meta` ||
    isAuxiliaryResourceTarget(file) ||
    only.rel.includes("acl")
  )
    throw new DriveDescriptionError();
  return only.target;
}

export function verifyDescriptionLink(
  file: string,
  headers: Headers,
  expected: FileDescription | undefined,
): undefined {
  if (describedBy(file, headers) !== expected?.url) throw new DriveDescriptionError();
}

/** Keep the destination's own generated file facts. Never reapply a source's size,
 * media type or modification time to another file, or change another subject's facts. */
function separate(file: string, dataset: Store) {
  const data = new Store([...dataset]);
  const resource = new DriveResource(file, data, DataFactory);
  const values = (predicate: string) =>
    SetFrom.subjectPredicate(resource, predicate, TermAs.term, TermFrom.itself);
  const modified = values(DCTERMS.modified);
  const [date] = modified;
  if (modified.size !== 1 || date?.termType !== "Literal" || date.datatype.value !== XSD.dateTime)
    throw new DriveDescriptionError();
  modified.clear();
  resource.type.delete(LDP.Resource);
  const fact = (predicate: string) => {
    const existing = values(predicate);
    const [value] = existing;
    if (existing.size > 1 || (value && value.termType !== "Literal"))
      throw new DriveDescriptionError();
    existing.clear();
    return value;
  };
  const format = fact(FORMAT);
  const size = fact(POSIX.size);
  const time = fact(POSIX.mtime);
  // CSS memory storage reports a string size. Its disk accessor reports integer
  // size and mtime together. An arbitrary stat:mtime is not a generated fact.
  const string = `${NS.XSD}string`;
  if (
    (format &&
      (format.datatype.value !== string ||
        !/^[^\s/;]+\/[^\s/;]+(?:\s*;.*)?$/.test(format.value))) ||
    (size && (!/^\d+$/.test(size.value) || ![string, XSD.integer].includes(size.datatype.value))) ||
    (time &&
      (size?.datatype.value !== XSD.integer ||
        time.datatype.value !== XSD.integer ||
        !/^\d+$/.test(time.value)))
  )
    throw new DriveDescriptionError();
  // N3 Patch forbids blank nodes in inserts. Never silently omit part of a graph.
  for (const q of data)
    if (
      q.graph.termType !== "DefaultGraph" ||
      q.subject.termType !== "NamedNode" ||
      (q.object.termType !== "NamedNode" && q.object.termType !== "Literal") ||
      /^http:\/\/www\.w3\.org\/ns\/(?:auth\/acl|solid\/acp)#/.test(q.predicate.value)
    )
      throw new DriveDescriptionError();
  const facts = new Store([...dataset].filter((q) => !data.has(q)));
  return { data, facts };
}

function movedData(source: FileDescription, target: FileDescription) {
  const moved = relocate(source.data, [
    [source.file, target.file],
    [source.url, target.url],
  ]);
  // A note may already name the future file or its description. Once the two
  // names merge, Restore could not tell which references belonged to which file.
  const restored = relocate(moved, [
    [target.file, source.file],
    [target.url, source.url],
  ]);
  if (!isomorphicGraph(source.data, restored)) throw new DriveDescriptionError();
  return moved;
}

export function fileDescriptions(
  storage: string,
  http: typeof fetch,
  access: ReturnType<typeof accessControl>,
  error: (status: number, url: string) => Error,
) {
  const read = async (
    file: string,
    url: string,
    previous?: FileDescription,
  ): Promise<FileDescription> => {
    if (!isWithinPodRoot(storage, url)) throw new DriveDescriptionError();
    access.assertContentDestination(url);
    const { dataset, response } = await fetchRdf(url, {
      maxBytes: RDF_READ_BACK_LIMIT,
      fetch: (input, init) => http(input, { ...init, cache: "no-store", redirect: "error" }),
    }).catch((cause: unknown) => {
      if (cause instanceof RdfFetchError && (cause.status === 401 || cause.status === 403))
        throw error(cause.status, file);
      throw new DriveDescriptionError(cause);
    });
    const { headers } = response;
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== url) ||
      !links(url, headers).some(
        ({ rel, target, context }) =>
          context === url && rel.includes("type") && target === DESCRIPTION,
      ) ||
      access.discover(url, headers)
    )
      throw new DriveDescriptionError();
    previous?.verifyHeaders(headers);
    return {
      file,
      url,
      ...separate(file, new Store([...dataset])),
      verifyHeaders: access.captureEndpoint(url, headers),
    };
  };

  async function capture(file: string, headers: Headers) {
    const url = describedBy(file, headers);
    return url ? read(file, url) : undefined;
  }

  async function confirm(previous: FileDescription) {
    const current = await read(previous.file, previous.url, previous);
    if (
      !isomorphicGraph(previous.data, current.data) ||
      !isomorphicGraph(previous.facts, current.facts)
    )
      throw new DriveDescriptionError();
  }

  async function target(identity: ResourceAssertion) {
    let captured!: Headers;
    await checkIdentity(http, identity.url, identity.etag, error, false, (headers) => {
      identity.verifyHeaders(headers);
      captured = headers;
    });
    const destination = await capture(identity.url, captured);
    if (!destination) throw new DriveDescriptionError();
    return destination;
  }

  async function compare(source: FileDescription, survivor: ResourceAssertion) {
    const current = await target(survivor);
    if (!isomorphicGraph(movedData(source, current), current.data))
      throw new DriveDescriptionError();
    return current;
  }

  async function verifyRollback(identity: ResourceAssertion, saved?: FileDescription) {
    const current = await target(identity);
    // File bytes can still be unchanged when someone else has added a note.
    // Never treat that note as part of our own unsuccessful transfer.
    if (saved ? !isomorphicGraph(saved.data, current.data) : current.data.size)
      throw new DriveDescriptionError();
    return current;
  }

  async function copy(
    source: FileDescription,
    from: ResourceAssertion,
    to: ResourceAssertion,
    payload: Blob | string,
    contentType: string,
    recheck: () => Promise<void>,
    policies: readonly PolicyIdentity[],
    guardedWrite: (url: string, init: DescriptionPatch) => Promise<Response>,
  ) {
    const destination = await target(to);
    if (destination.data.size || isCheckedTag(to.etag)) throw new DriveDescriptionError();
    const data = movedData(source, destination);
    const body = await insertPatch([...destination.facts], [...data]);
    const verifyHeaders = (headers: Headers): undefined => {
      to.verifyHeaders(headers);
      verifyDescriptionLink(to.url, headers, destination);
      access.assertContentDestination(destination.url);
    };
    // CSS supplies no ETag for .meta and accepts even a stale If-Match on it.
    // The insert-only patch has its own atomic condition, including dc:modified.
    // Check both files and all access documents after hydrating the request.
    const response = await guardedWrite(destination.url, {
      method: "PATCH",
      redirect: "error",
      headers: { "content-type": "text/n3" },
      body,
      checks: {
        rechecks: [recheck],
        // For an edit in place the original description was checked before PUT.
        identityChecks:
          source.file === to.url
            ? [() => confirm(destination)]
            : [() => confirm(source), () => confirm(destination)],
        policies,
        from,
        to: { ...to, verifyHeaders },
      },
    });
    // A failed N3 condition is a concurrent edit. A pending write or a
    // response from a different resource cannot be a receipt for this one.
    if (response.status === 409 || response.status === 412) throw error(412, destination.url);
    if (response.status === 401 || response.status === 403) throw error(response.status, to.url);
    if (
      ![200, 201, 204, 205].includes(response.status) ||
      response.redirected ||
      (response.url && response.url !== destination.url)
    )
      throw new DriveDescriptionError();
    // Updating CSS metadata can advance the file's ETag. Only certify a file
    // we just created, and only after checking both its contents and its graph.
    const etag = await storedValidator(http, to.url, payload, contentType);
    if (!etag || isCheckedTag(etag)) throw new DriveDescriptionError();
    const saved = await read(to.url, destination.url, destination);
    if (!isomorphicGraph(data, saved.data)) throw new DriveDescriptionError();
    await checkIdentity(http, to.url, etag, error, false, verifyHeaders);
    return { etag, description: saved, response };
  }

  return { capture, confirm, compare, copy, verifyRollback, target };
}
