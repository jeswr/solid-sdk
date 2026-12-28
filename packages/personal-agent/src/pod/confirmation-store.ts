// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * The OWNER-ONLY confirmation record — the unforgeable human-confirm gate for a
 * `confirm-required` intent. It lives in a container the Actor CANNOT write (the Actor's
 * gate only permits the proposals container), so the executor's confirmation check cannot be
 * spoofed by a deceived/prompt-injected Actor. Each record binds a proposal id to a CONTENT
 * DIGEST, so it authorizes exactly the content the owner approved.
 *
 * Serialised via `n3.Writer` + typed quads; parsed via `parseRdf` + `.match()`.
 */
import { normalizeAgenticDataset } from "@jeswr/agentic-legacy-bridge";
import { DataFactory, Writer } from "n3";
import type { PodFetch } from "../config.js";
import { isSafeContainer } from "../config.js";
import {
  AGENTIC_CONFIRMATION,
  AGENTIC_CONFIRMED_AT,
  AGENTIC_CONFIRMS_PROPOSAL,
  AGENTIC_CONTENT_DIGEST,
  RDF_TYPE,
  XSD_DATE_TIME,
} from "../vocab.js";
import { writeOwnerOnlyAcl, writeUntrustedOwnerOnlyAcl } from "./acl.js";
import { proposalSlug } from "./proposals.js";
import { firstLiteralOf, subjectsOf } from "./rdf-query.js";
import { listWholeContainer, readGraph } from "./read.js";
import { putResource, refuseRedirect, throwIfNotWritten } from "./write.js";
import { containerWriters, onlyOwnerCanWrite } from "./write-access.js";

const { namedNode, literal, quad } = DataFactory;

/** An owner confirmation, content-locked to a specific proposal body. */
export interface Confirmation {
  /** The proposal id this confirmation authorizes. */
  readonly proposalId: string;
  /** The `sha256:<hex>` content digest the approval is bound to. */
  readonly contentDigest: string;
  /** When the owner confirmed (ISO-8601). */
  readonly confirmedAt: string;
}

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

/** The in-pod resource URL for a confirmation of a proposal id. */
export function confirmationUrl(container: string, proposalId: string): string | undefined {
  const slug = proposalSlug(proposalId);
  return slug ? `${container}${slug}.ttl` : undefined;
}

/** Serialise a confirmation to Turtle. Throws (fail-closed) on an unsafe id/digest. */
export function serializeConfirmation(
  confirmation: Confirmation,
  resourceUrl: string,
): Promise<string> {
  const slug = proposalSlug(confirmation.proposalId);
  if (!slug) throw new Error("serializeConfirmation: unsafe proposal id");
  if (!DIGEST_RE.test(confirmation.contentDigest)) {
    throw new Error("serializeConfirmation: invalid content digest");
  }
  const at = new Date(Date.parse(confirmation.confirmedAt));
  if (!Number.isFinite(at.getTime())) throw new Error("serializeConfirmation: invalid confirmedAt");
  const subject = namedNode(`${resourceUrl}#confirmation`);
  const writer = new Writer({ format: "text/turtle" });
  writer.addQuad(quad(subject, namedNode(RDF_TYPE), namedNode(AGENTIC_CONFIRMATION)));
  writer.addQuad(quad(subject, namedNode(AGENTIC_CONFIRMS_PROPOSAL), literal(slug)));
  writer.addQuad(
    quad(subject, namedNode(AGENTIC_CONTENT_DIGEST), literal(confirmation.contentDigest)),
  );
  writer.addQuad(
    quad(
      subject,
      namedNode(AGENTIC_CONFIRMED_AT),
      literal(at.toISOString(), namedNode(XSD_DATE_TIME)),
    ),
  );
  return new Promise((resolve, reject) => {
    writer.end((err, result) => (err ? reject(err) : resolve(result)));
  });
}

/**
 * Parse a confirmation from a store, fail-closed (`undefined` unless well-formed). Either
 * agentic spelling is read (sst-ild.12); conflicting values across spellings are rejected.
 */
export function parseConfirmation(
  input: import("@rdfjs/types").DatasetCore,
): Confirmation | undefined {
  const store = normalizeAgenticDataset(input);
  if (store === undefined) return undefined;
  const subject = subjectsOf(store, RDF_TYPE, namedNode(AGENTIC_CONFIRMATION))[0];
  if (!subject) return undefined;
  const proposalId = firstLiteralOf(store, subject.value, AGENTIC_CONFIRMS_PROPOSAL);
  const contentDigest = firstLiteralOf(store, subject.value, AGENTIC_CONTENT_DIGEST);
  const confirmedAt = firstLiteralOf(store, subject.value, AGENTIC_CONFIRMED_AT);
  if (!proposalId || !proposalSlug(proposalId)) return undefined;
  if (!contentDigest || !DIGEST_RE.test(contentDigest)) return undefined;
  if (!confirmedAt) return undefined;
  return { proposalId, contentDigest, confirmedAt };
}

/**
 * Make sure that only the owner can write the container, and that nobody else could write what
 * it already holds. Closing a shared container would otherwise turn every record in it into
 * the owner's word, forged ones included, so that is refused and left to
 * {@link resetConfirmations}. An empty one holds nothing to trust and is closed here: that is
 * also what a first confirmation leaves behind when it is cut off part way.
 */
async function requireOwnerOnlyContainer(
  fetchFn: PodFetch,
  container: string,
  ownerWebId: string,
): Promise<void> {
  const writers = await containerWriters(fetchFn, container, ownerWebId);
  if (writers === "others" && (await listWholeContainer(fetchFn, container)).length > 0)
    throw new Error(
      `Someone else can write ${container}, or its records were not checked, so no confirmation in it counts. ` +
        "Call resetConfirmations to delete its records, then confirm again.",
    );
  if (writers !== "owner") {
    // Others could write until now. Lock first, then look: nothing is trusted between.
    await writeUntrustedOwnerOnlyAcl(fetchFn, container, ownerWebId);
    if ((await listWholeContainer(fetchFn, container)).length > 0)
      throw new Error(
        `${container} held records before only the owner could write it, so no confirmation in it counts. ` +
          "Call resetConfirmations to delete its records, then confirm again.",
      );
  }
  await writeOwnerOnlyAcl(fetchFn, container, ownerWebId);
}

/** How many folders deep a reset goes. This package makes none, so any is somebody else's. */
const MAX_FOLDER_DEPTH = 16;

/** Delete everything in a container, the contents of its folders first. */
async function emptyContainer(fetchFn: PodFetch, container: string, depth = 0): Promise<void> {
  if (depth > MAX_FOLDER_DEPTH)
    throw new Error(`resetConfirmations: the folders in ${container} go too deep`);
  // The listing refuses anything outside its own container, so this only ever goes down.
  for (const url of await listWholeContainer(fetchFn, container)) {
    if (url.endsWith("/")) await emptyContainer(fetchFn, url, depth + 1);
    const res = await fetchFn(url, { method: "DELETE", redirect: "manual" });
    refuseRedirect(res, "DELETE", url);
    if (!res.ok && res.status !== 404)
      throw new Error(`resetConfirmations: could not delete ${url}: HTTP ${res.status}`);
  }
}

/**
 * Delete every record and folder in the confirmations container and leave it writable by the owner only.
 * This is the way to close a container that someone else could write: changing its access
 * control by hand would make their records look like the owner's. Until the container is empty
 * nothing in it is trusted, so a reset that fails part way is safe and can be run again.
 */
export async function resetConfirmations(
  fetchFn: PodFetch,
  container: string,
  ownerWebId: string,
): Promise<void> {
  if (!isSafeContainer(container)) throw new Error("resetConfirmations: unsafe container");
  await writeUntrustedOwnerOnlyAcl(fetchFn, container, ownerWebId);
  await emptyContainer(fetchFn, container);
  if ((await listWholeContainer(fetchFn, container)).length > 0)
    throw new Error(`resetConfirmations: ${container} still holds records`);
  await writeOwnerOnlyAcl(fetchFn, container, ownerWebId);
}

/**
 * Write an owner confirmation (ACL-first, overwrite — a re-confirm updates the digest). Throws
 * when anyone but the owner can write the container and it already holds something, and then
 * changes nothing.
 */
export async function writeConfirmation(
  fetchFn: PodFetch,
  container: string,
  ownerWebId: string,
  confirmation: Confirmation,
): Promise<string> {
  if (!isSafeContainer(container)) throw new Error("writeConfirmation: unsafe container");
  const url = confirmationUrl(container, confirmation.proposalId);
  if (!url) throw new Error("writeConfirmation: unsafe proposal id");
  await requireOwnerOnlyContainer(fetchFn, container, ownerWebId);
  const body = await serializeConfirmation(confirmation, url);
  const res = await putResource(fetchFn, url, body, {
    contentType: "text/turtle",
    base: container,
  });
  throwIfNotWritten(res, url);
  return url;
}

/**
 * Read the confirmation for a proposal id. `undefined` if there is none, it is malformed, or
 * anyone but the owner can write it: such a record does not show that the owner approved.
 */
export async function readConfirmation(
  fetchFn: PodFetch,
  container: string,
  ownerWebId: string,
  proposalId: string,
): Promise<Confirmation | undefined> {
  const url = confirmationUrl(container, proposalId);
  if (!url) return undefined;
  try {
    if (!(await onlyOwnerCanWrite(fetchFn, container, url, ownerWebId))) return undefined;
    const { store } = await readGraph(fetchFn, url);
    return parseConfirmation(store);
  } catch {
    return undefined; // absent / unreadable → no confirmation (fail-closed)
  }
}
