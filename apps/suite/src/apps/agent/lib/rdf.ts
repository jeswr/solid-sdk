// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { ResponseBodyLimitError, readBoundedText } from "@jeswr/guarded-fetch";

const MAX_BYTES = 1024 * 1024;

/** Larger than anything this app or the agent writes. */
export class RecordTooLargeError extends Error {
  constructor() {
    super("Record exceeds 1 MiB");
    this.name = "RecordTooLargeError";
  }
}

const RDF_TYPES = ["text/turtle", "application/trig"];
/** Status lists may also be stored as JSON-LD; their parser checks the structure strictly. */
export const STATUS_LIST_TYPES = [
  ...RDF_TYPES,
  "application/vc+ld+json",
  "application/ld+json",
  "application/json",
];

/** One bound and format policy for records, listings, and discovery documents. */
export async function readRdfDocument(response: Response, allowed: readonly string[] = RDF_TYPES) {
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!contentType || !allowed.includes(contentType)) {
    await response.body?.cancel();
    throw new Error("Unsupported agent record format");
  }
  let text: string;
  try {
    text = await readBoundedText(response, MAX_BYTES);
  } catch (error) {
    if (error instanceof ResponseBodyLimitError) throw new RecordTooLargeError();
    throw error;
  }
  return { text, contentType, etag: response.headers.get("etag") };
}

/** The bytes as they are stored, under the same bound. A decoder could change what was signed. */
export async function readStoredBytes(response: Response, type: string) {
  const found = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const reader = response.body?.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    if (found !== type) throw new Error("Unsupported agent record format");
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new RecordTooLargeError();
      parts.push(value);
    }
  } finally {
    void reader?.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
  return { bytes, etag: response.headers.get("etag") };
}
