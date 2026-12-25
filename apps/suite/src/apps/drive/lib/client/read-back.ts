// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
/** Reading a file back after a write, to learn whether what is stored is what was sent. */
import { parseRdf, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { containerData, isomorphicGraph } from "./rdf";

// Read-back is a fallback for servers without PUT receipts. Bound graph parsing and
// isomorphism to 5 MiB of sent RDF; other sent bodies may be at most 100 MiB.
export const RDF_READ_BACK_LIMIT = 5 * 1024 * 1024;
export const BYTE_READ_BACK_LIMIT = 100 * 1024 * 1024;
const RDF_MEDIA_TYPES = new Set<string>([
  ...SUPPORTED_RDF_MEDIA_TYPES,
  // parseRdf rejects these: only the exact bytes certify them.
  "text/n3",
  "application/rdf+xml",
]);
const mediaType = (value: string | null) => value?.split(";")[0]?.trim().toLowerCase();
export const isRdf = (contentType: string | null) =>
  RDF_MEDIA_TYPES.has(mediaType(contentType) ?? "");
export const readBackTooLarge = (sent: Blob | string, contentType: string) =>
  new Blob([sent]).size > (isRdf(contentType) ? RDF_READ_BACK_LIMIT : BYTE_READ_BACK_LIMIT);

/** Whether a response's body is exactly these bytes. Stops at the first that differs. */
async function sameBytes(response: Response, sent: Blob | string): Promise<boolean> {
  const expected = new Uint8Array(await new Response(sent).arrayBuffer());
  let offset = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (
        offset + value.length > expected.length ||
        value.some((byte, index) => byte !== expected[offset + index])
      ) {
        await reader.cancel();
        return false;
      }
      offset += value.length;
    }
  }
  return offset === expected.length;
}

/** A response's body, given up once it is longer than `limit`. */
async function atMost(response: Response, limit: number): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("The answer is too long to compare");
      }
      parts.push(value);
    }
  }
  return new Blob(parts);
}

/** Whether the file at `url` holds exactly these bytes now. */
export async function holdsBytes(http: typeof fetch, url: string, body: Blob): Promise<boolean> {
  const response = await http(url, { cache: "no-store" });
  return response.ok && sameBytes(response, body);
}

/** The stored version's ETag, when what is stored is exactly what was sent. */
export async function storedValidator(
  http: typeof fetch,
  url: string,
  sent: Blob | string,
  contentType: string,
): Promise<string | undefined> {
  if (readBackTooLarge(sent, contentType)) return undefined;
  const rdf = isRdf(contentType);
  try {
    const current = await http(url, {
      cache: "no-store",
      ...(rdf ? { headers: { accept: contentType } } : {}),
    });
    const etag = current.headers.get("etag");
    const responseType = current.headers.get("content-type");
    if (
      !current.ok ||
      !etag ||
      !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag) ||
      (rdf ? !isRdf(responseType) : mediaType(responseType) !== mediaType(contentType))
    ) {
      await current.body?.cancel();
      return undefined;
    }
    if (rdf) {
      // A server may hand back exactly what it was sent. That needs no parser, which some kinds
      // don't have here, and an empty placeholder of others isn't a document at all.
      const stored = await atMost(current, RDF_READ_BACK_LIMIT);
      if (
        !url.endsWith("/") &&
        mediaType(responseType) === mediaType(contentType) &&
        (await sameBytes(new Response(stored), sent))
      )
        return etag;
      // What is parsed has a byte budget too: reserialization may expand a small upload. The same
      // base resolves relative IRIs in either syntax.
      const options = { baseIRI: url, maxBytes: RDF_READ_BACK_LIMIT };
      const actual = await parseRdf(await stored.text(), responseType, options);
      const expected = await parseRdf(await new Response(sent).text(), contentType, options);
      if (!url.endsWith("/")) return isomorphicGraph(expected, actual) ? etag : undefined;
      // A server describes a folder itself: compare the rest, and accept no other items in it.
      const others = new Container(url, actual, DataFactory).contains.size > 0;
      return !others && isomorphicGraph(containerData(expected, url), containerData(actual, url))
        ? etag
        : undefined;
    }
    return (await sameBytes(current, sent)) ? etag : undefined;
  } catch {
    return undefined;
  }
}
