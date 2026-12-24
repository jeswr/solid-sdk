// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import { requirePodScopedUrl } from "./auth.js";
import { parseBoundedRdf, RdfLimitError, serializeBoundedTurtle } from "./bounded-rdf.js";
import {
  decodePrefix,
  limitedBody,
  MAX_CONTENT_BYTES,
  mediaType,
  RDF_MEDIA_TYPES,
  resourceTitle,
} from "./content.js";
import { PodOutput, withholdRegistered } from "./output.js";
import { withPodReadLimits, withPodReadMode } from "./pod-operation.js";
import { asPodPort, isFetchPodRead, type PodSource } from "./pod-port.js";

/** ChatGPT fetch result; binary bodies are omitted from text. */
export interface FetchResult {
  /** Canonical absolute resource URL, also used as the search id. */
  id: string;
  /** Decoded resource filename, falling back to the pod hostname. */
  title: string;
  /** Turtle or text content; empty for binaries and capped RDF. */
  text: string;
  /** Canonical absolute resource URL for citations. */
  url: string;
  /** Source media type, cap indicator, and optional resource version. */
  metadata: { contentType: string; truncated: boolean; etag?: string };
}

/** Fetch one absolute pod URL with a 1 MiB input and output cap. */
export async function fetchDocument(source: PodSource, id: string): Promise<FetchResult> {
  return withPodReadLimits(async () => {
    const pod = asPodPort(source);
    // Unlike the lower-level pod helpers, tool ids must be absolute resource URLs.
    const target = requirePodScopedUrl({ podRoot: pod.root }, new URL(id).toString());
    // Keep the backend's default representation: a Turtle preference makes servers such as
    // CSS convert non-RDF documents (Markdown) into empty Turtle.
    const readMethod = pod.read;
    const output = new PodOutput(pod);
    await withholdRegistered(pod, [target], source);
    const read = await withPodReadMode(
      isFetchPodRead(readMethod) ? "fetch" : "fetch-complete",
      () => output.read(target, {}),
    );
    const finalUrl = requirePodScopedUrl({ podRoot: pod.root }, read.url ?? target);
    await withholdRegistered(pod, [target, finalUrl], source);
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(read.body);
          controller.close();
        },
      }),
      {
        headers: { "content-type": read.contentType, ...(read.etag ? { etag: read.etag } : {}) },
      },
    );
    Object.defineProperty(response, "url", { value: finalUrl });
    const contentType = mediaType(response.headers.get("content-type"));
    const etag = response.headers.get("etag");
    const result: FetchResult = {
      id: target,
      title: resourceTitle(target),
      text: "",
      url: target,
      metadata: { contentType, truncated: false, ...(etag ? { etag } : {}) },
    };
    try {
      const container = await output.containerRdf(target, read);
      if (container) {
        result.metadata = { contentType: "text/turtle", truncated: false };
        result.text = serializeBoundedTurtle(container);
        return result;
      }
    } catch (error) {
      if (!(error instanceof RdfLimitError)) throw error;
      result.metadata = { contentType: "text/turtle", truncated: true };
      return result;
    }
    const rdf = RDF_MEDIA_TYPES.has(contentType);
    if (!rdf && !contentType.startsWith("text/")) {
      void response.body?.cancel().catch(() => {});
      return result;
    }
    const { bytes, truncated } = await limitedBody(response);
    result.metadata.truncated = truncated;
    if (truncated) delete result.metadata.etag;
    if (rdf) {
      // A partial RDF input cannot safely be parsed; empty text is valid Turtle.
      if (truncated) return result;
      const decoded = decodePrefix(bytes, false);
      try {
        const dataset = await parseBoundedRdf(decoded, contentType, response.url || target);
        const filtered = await output.rdf(target, read, dataset);
        result.text = serializeBoundedTurtle(filtered);
        if (filtered !== dataset) {
          result.metadata.contentType = "text/turtle";
          delete result.metadata.etag;
        }
      } catch (error) {
        if (!(error instanceof RdfLimitError)) throw error;
        result.metadata.truncated = true;
      }
    } else {
      result.text = decodePrefix(bytes, truncated);
      // Invalid UTF-8 may expand to replacement characters during decoding.
      if (Buffer.byteLength(result.text) > MAX_CONTENT_BYTES) {
        result.text = decodePrefix(Buffer.from(result.text).subarray(0, MAX_CONTENT_BYTES), true);
        result.metadata.truncated = true;
      }
    }
    if (result.metadata.truncated) delete result.metadata.etag;
    return result;
  });
}
