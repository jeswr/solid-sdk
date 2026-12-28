// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// What a file of the old pod holds once it is ready for its place in the new one.

import { extractMediaType } from "@jeswr/fetch-rdf";
import { reasons } from "./places.js";
import { requireOk, requireRepresentation } from "./rdf.js";
import { contentHash, download, readResourceBytes } from "./resource-body.js";
import { rewriteLinks } from "./rewrite.js";
import type { PodSide } from "./types.js";

/** Before rewriting, so a different choice of addresses cannot invalidate
 * the comparison with the old file. A strong ETag stands in for the digest. */
export interface SourceInput {
  contentType: string;
  hash?: string;
}
export interface MovedContent {
  source: PodSide;
  target: PodSide;
  rewriteIris: boolean;
  rewriteWebId: boolean;
  /** The new address of every planned item, by its old one. */
  places: Pick<ReadonlyMap<string, string>, "get">;
  signal?: AbortSignal;
  version?: string;
  reviewed?: SourceInput;
  onGraphProofOnly: (reason: string) => void;
}
export const versionOf = (response: Response) =>
  response.headers.get("etag") || response.headers.get("last-modified") || undefined;

/** A zero-byte placeholder can have exactly the final bytes and base type.
 * Its temporary parameter must be gone before counting it as a real file. */
export const hasMarker = (type: string | null) => /;\s*move\s*=/i.test(type ?? "");
export const finalFileType = (actual: string | null, expected: string) =>
  !hasMarker(actual) && extractMediaType(actual) === extractMediaType(expected);

/** If-Match must compare one opaque strong tag. A wildcard or list could replace another version. */
export function strongTag(value: string | null | undefined): value is string {
  return typeof value === "string" && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value);
}
export function modified(response: Response) {
  const value = Date.parse(response.headers.get("last-modified") ?? "");
  return Number.isFinite(value) ? new Date(value).toISOString() : undefined;
}

export class SourceChanged extends Error {
  constructor(
    readonly reason: string = reasons.changed,
    detail = reason,
  ) {
    super(detail);
  }
}

export async function movedContent(
  sourceUrl: string,
  targetUrl: string,
  options: MovedContent,
): Promise<{ bytes: Uint8Array; contentType: string; oldLinks: boolean; input: SourceInput }> {
  const { source, target, rewriteIris, rewriteWebId, places, signal, onGraphProofOnly } = options;
  const rewrites = rewriteIris || rewriteWebId;
  const { response, bytes } = await download(async () => {
    const response = requireRepresentation(await source.http.get(sourceUrl, { signal }));
    const bytes = await readResourceBytes(response, sourceUrl, {
      http: source.http,
      signal,
      verbatim: !rewrites,
      onGraphProofOnly,
    });
    return { response, bytes };
  }, signal);
  if (options.version) {
    const version =
      versionOf(response) ?? versionOf(requireOk(await source.http.head(sourceUrl, { signal })));
    if (version !== options.version) throw new SourceChanged();
  }
  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  const input = {
    contentType,
    hash: strongTag(options.version) ? undefined : await contentHash(bytes),
  };
  if (
    options.reviewed &&
    (input.contentType !== options.reviewed.contentType || input.hash !== options.reviewed.hash)
  )
    throw new SourceChanged();
  if (!rewrites) return { bytes, contentType, oldLinks: false, input };
  const rewritten = await rewriteLinks(bytes, contentType, sourceUrl, targetUrl, {
    sourceRoot: source.root,
    targetRoot: places.get(source.root) as string,
    links: rewriteIris,
    places,
    owner: source.ownerWebId,
    ...(rewriteWebId ? { webId: { from: source.ownerWebId, to: target.ownerWebId } } : {}),
  });
  return { ...rewritten, contentType, input };
}
