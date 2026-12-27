// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { randomBytes } from "node:crypto";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createNodeGuardedFetch, refuseRedirects } from "@jeswr/guarded-fetch/node";
import { Agent, Container } from "@solid/object";
import { DataFactory } from "n3";

/** Resolve only the verified WebID; ambiguous storage requires operator selection. */
export async function podRootFor(webId: string, transport?: typeof fetch): Promise<string> {
  const profile = await profileFor(webId, transport);
  const roots = [...profile.storageUrls];
  if (roots.length !== 1) throw new Error("Expected exactly one advertised pod root");
  return roots[0] as string;
}

async function profileFor(webId: string, transport?: typeof fetch): Promise<Agent> {
  const url = new URL(webId);
  url.hash = "";
  const { dataset } = await fetchRdf(url.href, {
    fetch: refuseRedirects(
      transport ??
        createNodeGuardedFetch({ maxBytes: 1024 * 1024, timeoutMs: 8_000, maxRedirects: 0 }),
    ),
  });
  return new Agent(webId, dataset, DataFactory);
}

/** A fragment WebID is a profile identity, never an issuer discovery URL. */
export async function podLoginFor(
  input: string,
  transport?: typeof fetch,
): Promise<{ issuer: string; expectedWebId?: string }> {
  if (!new URL(input).hash) return { issuer: input };
  const issuers = [...(await profileFor(input, transport)).oidcIssuer];
  if (issuers.length !== 1) throw new Error("WebID must advertise exactly one issuer");
  return { issuer: issuers[0] as string, expectedWebId: input };
}

/** A mutex marker is only 32 bytes. Stop at the first difference, even when
 * a replacement resource is a large or never-ending stream. */
async function binaryValidator(request: Request, expected: Uint8Array, fetcher: typeof fetch) {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  signal.throwIfAborted();
  const read = await fetcher(request.url, {
    method: "GET",
    redirect: "manual",
    cache: "no-store",
    signal,
  });
  const reader = read.body?.getReader();
  const cancel = () => void reader?.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const etag = read.headers.get("etag");
    if (
      read.status !== 200 ||
      read.redirected ||
      (read.url && read.url !== request.url) ||
      read.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
        "application/octet-stream" ||
      !etag ||
      !/^"[\x21\x23-\x7e\x80-\xff]*"$/u.test(etag)
    )
      throw new Error("Cannot verify binary write validator");
    let offset = 0;
    while (reader) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      const bytes: Uint8Array = part.value;
      if (
        offset + bytes.length > expected.length ||
        !bytes.every((byte, index) => byte === expected[offset + index])
      )
        throw new Error("Binary write changed before verification");
      offset += bytes.length;
    }
    if (offset !== expected.length) throw new Error("Binary write changed before verification");
    return etag;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

/** Adapt CSS's PUT responses without relaxing conditional writes or ACL checks.
 * Recover binary validators only after byte-exact readback; an existing container
 * conflict becomes a create-only precondition failure only after typed discovery.
 */
export function withCssCompatibility(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    let request = new Request(input, init);
    const binary =
      request.method === "PUT" &&
      request.headers.get("content-type") === "application/octet-stream";
    // NanopubStore verifies its binary fallback itself. Even identical fact
    // bytes can be restored by a concurrent sync. Its GET validator must never
    // become a PUT receipt authorizing deletion after a failed privacy check.
    const fact = binary && /\/private\/pkg\/mcp\/[^/]+\.trig$/u.test(new URL(request.url).pathname);
    let expected =
      binary && !fact ? new Uint8Array(await request.clone().arrayBuffer()) : undefined;
    // The memory mutex body is opaque and never read by its writer. A unique
    // owner marker prevents a readback from adopting a concurrent writer's lock
    // after a delete/recreate race on servers that omit PUT ETags.
    if (
      expected?.length === 0 &&
      request.headers.get("if-none-match") === "*" &&
      new URL(request.url).pathname.endsWith("/private/pkg/mcp/.write-lock")
    ) {
      expected = randomBytes(32);
      request = new Request(request, { body: Buffer.from(expected) });
    }
    const response = await fetcher(request);
    if (
      response.status === 409 &&
      request.method === "PUT" &&
      new URL(request.url).pathname.endsWith("/") &&
      request.headers.get("if-none-match") === "*"
    ) {
      try {
        const { dataset } = await fetchRdf(request.url, {
          fetch: refuseRedirects(fetcher),
          maxBytes: 1024 * 1024,
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
        });
        const container = new Container(request.url, dataset, DataFactory);
        if (
          ["Container", "BasicContainer", "DirectContainer", "IndirectContainer"].some((type) =>
            container.type.has(`http://www.w3.org/ns/ldp#${type}`),
          )
        ) {
          void response.body?.cancel().catch(() => {});
          return new Response(null, { status: 412 });
        }
      } catch {
        /* Unverified conflicts retain their original failure. */
      }
      return response;
    }
    if (![200, 201, 204, 205].includes(response.status) || !binary) return response;
    if (response.redirected || (response.url && response.url !== request.url)) {
      void response.body?.cancel().catch(() => {});
      throw new Error("Cannot verify binary write location");
    }
    if (!expected || response.headers.has("etag")) return response;
    const etag = await binaryValidator(request, expected, fetcher).catch((error) => {
      void response.body?.cancel().catch(() => {});
      throw error;
    });
    const headers = new Headers(response.headers);
    headers.set("etag", etag);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
