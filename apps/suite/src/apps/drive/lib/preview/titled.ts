// AUTHORED-BY Claude Opus 5.6
/** Telling a document, note, album or photo in somebody else's pod from any other file. */
import { parseRdf } from "@jeswr/fetch-rdf";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import type { DriveClient } from "../client/client";

const BYTE_LIMIT = 8 * 1024 * 1024;
const LAYOUTS = {
  document: /\/(?:docs|pod-docs)\/[^/]+\.ttl$/,
  note: /\/notes\/(?:archive\/)?[^/.][^/]*\.ttl$/,
  album: /\/photos\/albums\/[A-Za-z0-9][\w-]*\.ttl$/,
  photo: /\/photos\/items\/[A-Za-z0-9][\w-]*\.ttl$/,
} as const;
export type TitledKind = keyof typeof LAYOUTS;

/** Whether an address has the layout the app gives what it makes. */
export function isTitledAddress(url: string, kind: TitledKind): boolean {
  const { pathname, search, hash } = new URL(url);
  return !search && !hash && safeHttpIri(url) === url && LAYOUTS[kind].test(pathname);
}

/** What it is called. Rejects when the file isn't one of `kind`, or can't be read. */
export async function readTitle(
  client: Pick<DriveClient, "read">,
  url: string,
  kind: TitledKind,
): Promise<string> {
  // Drive needs these formats only once somebody opens one.
  const [{ parseDocument }, { parseStoredAlbum, parsePhoto }] = await Promise.all([
    import("@jeswr/solid-docs"),
    import("@jeswr/solid-photos"),
  ]);
  const body = await client.read(url, { limit: BYTE_LIMIT });
  const dataset = await parseRdf(await body.text(), body.type, { baseIRI: url });
  const found =
    kind === "album"
      ? parseStoredAlbum(url, dataset)?.name
      : kind === "photo"
        ? parsePhoto(url, dataset)?.name
        : parseDocument(url, dataset)?.title;
  if (found === undefined) throw new TypeError(`This file is not a ${kind}`);
  return found.trim() || `Untitled ${kind}`;
}
