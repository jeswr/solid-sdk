// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Codex GPT-6.1-Sol
import { assertSafeUrl, createGuardedFetch, SsrfError } from "@jeswr/guarded-fetch";
import { describe, expect, it, vi } from "vitest";
import { iterateObjects } from "../src/granary.js";
import { fetchGranary, GranaryFetchError } from "../src/remote.js";
import { rssFeed } from "./fixtures.js";

/** A stubbed (already-SSRF-safe) fetch returning a granary AS2 JSON body. */
function jsonFetch(body: unknown, status = 200, contentType = "application/activity+json") {
  return vi.fn(
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "content-type": contentType },
      }),
  ) as unknown as typeof globalThis.fetch;
}

describe("fetchGranary", () => {
  it("rejects malformed UTF-8 inside otherwise parseable JSON", async () => {
    const fetch = async () => new Response(Uint8Array.of(123, 34, 120, 34, 58, 34, 255, 34, 125));
    await expect(fetchGranary("https://example.org/", { fetch })).rejects.toMatchObject({
      name: "GranaryFetchError",
      status: 200,
      cause: expect.any(TypeError),
    });
  });
  it("wraps interrupted response streams with the response status and cause", async () => {
    const cause = new Error("interrupted");
    const fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(cause);
          },
        }),
      );
    await expect(fetchGranary("https://example.org/", { fetch })).rejects.toMatchObject({
      name: "GranaryFetchError",
      status: 200,
      cause,
    });
  });

  it("cancels an oversized stream before collecting the rest", async () => {
    const cancel = vi.fn();
    const fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(8));
            controller.enqueue(new Uint8Array(1));
          },
          pull(controller) {
            controller.close();
          },
          cancel,
        }),
      );
    await expect(fetchGranary("https://example.org/", { fetch, maxBytes: 4 })).rejects.toThrow(
      "exceeds",
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects array roots instead of treating them as an empty post", async () => {
    await expect(
      fetchGranary("https://example.org/", { fetch: jsonFetch([]) }),
    ).rejects.toBeInstanceOf(GranaryFetchError);
  });

  it("returns the parsed AS2 payload from a granary endpoint", async () => {
    const payload = await fetchGranary("https://granary.io/url?output=as2", {
      fetch: jsonFetch(rssFeed),
    });
    expect([...iterateObjects(payload)]).toHaveLength(2);
  });

  it("sends an AS2-preferring Accept header", async () => {
    const f = jsonFetch(rssFeed);
    await fetchGranary("https://granary.io/x", { fetch: f });
    const init = (f as unknown as { mock: { calls: [unknown, RequestInit][] } }).mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string> | undefined)?.accept).toContain(
      "application/activity+json",
    );
  });

  it("throws GranaryFetchError on a non-2xx status", async () => {
    await expect(
      fetchGranary("https://granary.io/x", { fetch: jsonFetch({}, 502) }),
    ).rejects.toBeInstanceOf(GranaryFetchError);
  });

  it("throws GranaryFetchError on unparseable JSON", async () => {
    await expect(
      fetchGranary("https://granary.io/x", { fetch: jsonFetch("<<not json>>") }),
    ).rejects.toMatchObject({ name: "GranaryFetchError" });
  });

  it("throws GranaryFetchError on a non-object payload", async () => {
    await expect(
      fetchGranary("https://granary.io/x", { fetch: jsonFetch("42") }),
    ).rejects.toMatchObject({ name: "GranaryFetchError" });
  });

  it("enforces the parse-time byte cap", async () => {
    const huge = JSON.stringify({ type: "Note", content: "x".repeat(2000) });
    await expect(
      fetchGranary("https://granary.io/x", { fetch: jsonFetch(huge), maxBytes: 100 }),
    ).rejects.toMatchObject({ message: expect.stringContaining("exceeds") });
  });

  it("the byte cap counts ENCODED utf-8 bytes, not utf-16 code units", async () => {
    // 60 emoji = 60 code units (text.length) but 240 utf-8 bytes. A cap between the
    // two (100) must REJECT — proving we measure bytes, not code units.
    const emoji = "😀".repeat(60);
    const body = JSON.stringify({ type: "Note", content: emoji });
    expect(body.length).toBeLessThan(new TextEncoder().encode(body).length);
    await expect(
      fetchGranary("https://granary.io/x", { fetch: jsonFetch(body), maxBytes: 150 }),
    ).rejects.toMatchObject({ message: expect.stringContaining("exceeds") });
  });

  it("passes redirect:'manual' to the underlying fetch (fail-closed on an injected fetch)", async () => {
    const f = jsonFetch(rssFeed);
    await fetchGranary("https://granary.io/x", { fetch: f });
    const init = (f as unknown as { mock: { calls: [unknown, RequestInit][] } }).mock.calls[0]?.[1];
    expect(init?.redirect).toBe("manual");
  });

  it("fails closed on a 3xx redirect (does not follow it)", async () => {
    const cancel = vi.fn();
    const f = vi.fn(
      async () =>
        new Response(new ReadableStream({ cancel }), {
          status: 302,
          headers: { location: "https://evil/" },
        }),
    ) as unknown as typeof globalThis.fetch;
    await expect(fetchGranary("https://granary.io/x", { fetch: f })).rejects.toMatchObject({
      name: "GranaryFetchError",
      message: expect.stringContaining("redirect"),
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("fails closed on an opaqueredirect response", async () => {
    const opaque = Object.create(Response.prototype, {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      text: { value: async () => "" },
    }) as Response;
    const f = vi.fn(async () => opaque) as unknown as typeof globalThis.fetch;
    await expect(fetchGranary("https://granary.io/x", { fetch: f })).rejects.toMatchObject({
      name: "GranaryFetchError",
      message: expect.stringContaining("redirect"),
    });
  });

  it("wraps a thrown network error as GranaryFetchError", async () => {
    const f = vi.fn(async () => {
      throw new Error("boom");
    }) as unknown as typeof globalThis.fetch;
    await expect(fetchGranary("https://granary.io/x", { fetch: f })).rejects.toBeInstanceOf(
      GranaryFetchError,
    );
  });
});

describe("SSRF guard wiring (the real @jeswr/guarded-fetch policy)", () => {
  it("retains redirect refusal when the transport is a real guarded fetch", async () => {
    const transport = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "/next" } }),
    );
    const fetch = createGuardedFetch({
      // Inert fixture transport: no socket or independent DNS lookup is opened.
      pinningFetch: transport,
      dnsLookup: async () => [{ address: "8.8.8.8", family: 4 }],
    });
    await expect(fetchGranary("https://granary.io/x", { fetch })).rejects.toThrow(/redirect/i);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  // These prove the guard we route through actually refuses dangerous targets — so
  // the default path (nodeGuardedFetch) cannot reach private/loopback/metadata hosts.
  it("refuses the cloud-metadata address", async () => {
    await expect(assertSafeUrl("https://169.254.169.254/latest/meta-data/")).rejects.toBeInstanceOf(
      SsrfError,
    );
  });
  it("refuses loopback", async () => {
    await expect(assertSafeUrl("https://127.0.0.1/")).rejects.toBeInstanceOf(SsrfError);
  });
  it("refuses a private RFC1918 literal", async () => {
    await expect(assertSafeUrl("https://10.0.0.5/")).rejects.toBeInstanceOf(SsrfError);
  });
  it("refuses a non-https scheme", async () => {
    await expect(assertSafeUrl("http://granary.io/")).rejects.toBeInstanceOf(SsrfError);
  });
  it("refuses userinfo in the URL", async () => {
    await expect(assertSafeUrl("https://user:pass@granary.io/")).rejects.toBeInstanceOf(SsrfError);
  });
});
