// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { extractMediaType, parseRdf } from "@jeswr/fetch-rdf";
import { normalizePodBase } from "@jeswr/guarded-fetch";
import { createPodFetch } from "@jeswr/pod-export";
import { finalFileType, hasMarker, strongTag } from "./content.js";
import { isomorphic } from "./isomorphism.js";
import { PodFullError, parse } from "./rdf.js";
import { couldBeUnmarkedPlaceholder, UnconfirmedCreation } from "./record.js";
import { ResourceReadError, readResourceBytes } from "./resource-body.js";
import { PauseError, pauseFor, withRetries } from "./retry.js";
import { podUrl } from "./target-url.js";
import type { PodHttp } from "./types.js";

/** Only checked primitive strings ever reach the credential-bearing transport. */
export function createPodHttp(opts: {
  root: string;
  fetch: typeof fetch;
  allowInsecureLoopback?: boolean;
}): PodHttp {
  if (typeof opts.root !== "string" || /[?#\\]/.test(opts.root))
    throw new TypeError("Invalid pod root");
  const root = normalizePodBase(opts.root);
  const parsed = new URL(root);
  if (
    parsed.protocol !== "https:" &&
    !(opts.allowInsecureLoopback && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))
  )
    throw new TypeError("HTTPS pod root required");
  const checked = (url: string) => podUrl(root, url);
  const transport = createPodFetch({ root, fetch: opts.fetch, canonical: checked });
  async function send(
    url: string,
    method: string,
    init: RequestInit,
    probe?: (lost: boolean) => Promise<Response | undefined>,
    beforeRetry?: () => Promise<void>,
  ): Promise<Response> {
    const target = checked(url);
    const read = method === "GET" || method === "HEAD";
    const request = () =>
      transport(target, { ...init, method, credentials: "omit", cache: "no-store" });
    try {
      return read || probe
        ? await withRetries(target, request, init.signal, probe, beforeRetry)
        : await request();
    } catch (error) {
      init.signal?.throwIfAborted();
      if (read && !pauseFor(error))
        throw new ResourceReadError(
          target,
          error instanceof Error ? error.message : String(error),
          error,
        );
      throw error;
    }
  }
  async function outcome(
    url: string,
    body: Uint8Array | string,
    init: Parameters<PodHttp["put"]>[2],
    lost: boolean,
  ) {
    const actual = await send(url, "GET", {
      headers: { Accept: init.contentType },
      signal: init.signal,
    });
    if (actual.status === 404 && init.ifNoneMatch) return undefined;
    if (actual.status === 401) throw new PauseError("signin", "Please sign in again");
    if (actual.status !== 200)
      throw new PauseError("network", "The new pod could not confirm the write");
    const emptyCreate = init.ifNoneMatch && body.length === 0;
    const type = actual.headers.get("content-type");
    const missingMark =
      emptyCreate && hasMarker(init.contentType) && couldBeUnmarkedPlaceholder(actual);
    let same = false;
    if (typeof body === "string" && extractMediaType(init.contentType) === "text/turtle") {
      // A folder listing is server-generated. Re-plan that ambiguous creation
      // without assuming an existing folder belongs to this request.
      if (url.endsWith("/")) throw new PauseError("network", "Check that the folder arrived");
      const expected = await parseRdf(body, "text/turtle", { baseIRI: url });
      same = isomorphic(expected, await parse(actual, url, undefined, init.signal, true));
    } else if (
      emptyCreate ? type === init.contentType || missingMark : finalFileType(type, init.contentType)
    ) {
      const expected = typeof body === "string" ? new TextEncoder().encode(body) : body;
      try {
        await readResourceBytes(actual, url, { expected });
        same = true;
      } catch (error) {
        if (pauseFor(error)) throw error;
      }
    } else await actual.body?.cancel();
    // Even when the bytes are empty, only the exact mark can establish
    // that this creation arrived. Never adopt or retry an unmarked one.
    if (same && missingMark) throw new UnconfirmedCreation();
    if (same) return new Response(null, { status: 205, headers: actual.headers });
    if (init.ifMatch && actual.headers.get("etag") === init.ifMatch) {
      // Cloudflare can hide its rejection of a request over 100 MB. Only infer
      // this after a successful check that the original file is still there.
      if (lost && body instanceof Uint8Array && body.byteLength > 100_000_000)
        throw new PodFullError();
      return undefined;
    }
    return new Response(null, { status: 412 });
  }
  return Object.freeze({
    root,
    get: (url, init = {}) =>
      send(url, "GET", { headers: { Accept: init.accept ?? "*/*" }, signal: init.signal }),
    head: (url, init = {}) => send(url, "HEAD", { signal: init.signal }),
    put: (url, body, init) => {
      const headers: Record<string, string> = { "Content-Type": init.contentType };
      if (init.ifNoneMatch) headers["If-None-Match"] = init.ifNoneMatch;
      if (init.ifMatch) headers["If-Match"] = init.ifMatch;
      return send(
        url,
        "PUT",
        {
          headers,
          // Authentication can replay a Blob without buffering a raw body (limited to 16 MiB).
          body: typeof body === "string" ? body : new Blob([body]),
          signal: init.signal,
        },
        init.ifMatch || init.ifNoneMatch ? (lost) => outcome(url, body, init, lost) : undefined,
        init.beforeRetry,
      );
    },
    delete: (url, init = {}) => {
      const probe = async () => {
        const head = await send(url, "HEAD", { signal: init.signal });
        if (head.status === 404) return new Response(null, { status: 204 });
        if (head.status === 401) throw new PauseError("signin", "Please sign in again");
        if (!head.ok) throw new PauseError("network", "The new pod could not confirm the removal");
        if (
          head.headers.get("etag") !== init.ifMatch ||
          (init.recheck && !(await init.recheck(head)))
        )
          return new Response(null, { status: 412 });
        return undefined;
      };
      return send(
        url,
        "DELETE",
        {
          signal: init.signal,
          headers: init.ifMatch ? { "If-Match": init.ifMatch } : undefined,
        },
        strongTag(init.ifMatch) ? probe : undefined,
      );
    },
  } satisfies PodHttp);
}
