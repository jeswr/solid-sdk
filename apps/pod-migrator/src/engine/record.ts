// AUTHORED-BY GPT-6.3 Astra
import { finalFileType, strongTag } from "./content.js";
import { reasons } from "./places.js";
import type { AccessDocument, PodHttp } from "./types.js";

/** A receipt describes a write or an intent. Never persist bodies, permissions or sessions. */
export interface MoveRow {
  sourceUrl: string;
  targetUrl: string;
  stage:
    | "creating"
    | "locking"
    | "locked"
    | "copying"
    | "copied"
    | "sharing"
    | "shared"
    | "removed"
    | "verified";
  acl?: string;
  aclEtag?: string;
  /** Random identifier recorded before creating an empty item or its owner lock. */
  marker?: string;
  etag?: string;
  sourceVersion?: string;
  hash?: string;
  contentType?: string;
  /** False on a replacement for which the person chose to keep the target rules. */
  pending?: boolean;
}
export interface MoveJournal {
  previous: ReadonlyMap<string, MoveRow>;
  put(row: MoveRow): Promise<void>;
}

// Direct callers can pass back a list of pending paths. Only the same live
// clients can also supply their receipts. Names alone never authorize a grant.
export const pendingMoves = new WeakMap<
  PodHttp,
  { source: PodHttp; rows: ReadonlyMap<string, MoveRow> }
>();

// A WAC default may make this empty name visible until its lock is written.
// Folder creation uses an empty RDF listing. Never disclose a file's type.
export const placeholderType = (url: string, marker: string) =>
  `${url.endsWith("/") ? "text/turtle" : "application/octet-stream"}; move=${marker}`;

// This shape is only a reason to stop. It never proves ownership. A
// different type, marker or non-empty file suggests an intervening edit.
export function couldBeUnmarkedPlaceholder(response: Response): boolean {
  const type = response.headers.get("content-type");
  const length = response.headers.get("content-length");
  return (!length || length === "0") && (!type || finalFileType(type, "application/octet-stream"));
}
export class UnconfirmedCreation extends Error {
  constructor() {
    super(reasons.unconfirmed);
  }
}

export const lockPrefix = (url: string, marker: string) => `${url}?migration=${marker}`;

export function hasRuleMarker(document: AccessDocument, marker: string) {
  const prefix = `${lockPrefix(document.url, marker)}#`;
  return document.policy.grants.some((rule) => rule.source.node.startsWith(prefix));
}

/** A write intent, the shape of a policy and a digest of identical data are
 * not ownership. The server must return our marker or BOTH recorded versions.
 * Folder representations change as children arrive. Their unique lock and
 * a separate check of every actual child stand in for a content validator. */
export function ownership(
  row: MoveRow | undefined,
  head: Response,
  acl: string | undefined,
  document: AccessDocument | undefined,
) {
  const etag = head.headers.get("etag");
  const marked =
    !!row?.marker &&
    head.headers.get("content-length") === "0" &&
    head.headers.get("content-type") === placeholderType(row.targetUrl, row.marker);
  const lock =
    !!row &&
    !!acl &&
    row.acl === acl &&
    document?.url === acl &&
    strongTag(row.aclEtag) &&
    row.aclEtag === document.etag;
  const content = strongTag(row?.etag) && row.etag === etag;
  const folder =
    !!row?.marker &&
    row.targetUrl.endsWith("/") &&
    !!document &&
    hasRuleMarker(document, row.marker);
  return { marked, lock, owned: lock && (content || folder) };
}
