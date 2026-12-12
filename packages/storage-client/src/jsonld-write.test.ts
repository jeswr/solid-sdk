// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { describe, expect, test, vi } from "vitest";
import { createLwsBackend } from "./lws.js";
import { createSolidBackend } from "./solid.js";

const root = "https://pod.example/";
const url = `${root}graph`;
const contentType = "application/ld+json";
const ifMatch = 'W/"original"';
const { namedNode, literal, variable, quad } = DataFactory;
const s = namedNode("urn:s");
const p = namedNode("urn:p");

describe.each([createSolidBackend, createLwsBackend])("%s JSON-LD PUT", (backend) => {
  test("sends expanded data, the exact validator and keepalive through the ordinary PUT path", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(null, { status: 204, headers: { ETag: '"next"' } }),
    );
    const storage = backend({ root, fetch });
    const signal = new AbortController().signal;
    const graph = await parseRdf('<urn:s> <urn:p> "café"@fr .', "text/turtle");
    const options = {
      contentType,
      ifMatch,
      keepalive: true,
      signal,
      prefixes: { "ignored prefix": "https://unused.example/" },
      context: "https://unused.example/context",
    } as const;
    await expect(storage.writeRdf(url, graph, options)).resolves.toMatchObject({
      etag: '"next"',
      etagSource: "response",
      created: false,
      url,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [destination, init] = fetch.mock.calls[0] ?? [];
    expect(destination).toBe(url);
    expect(init).toMatchObject({ method: "PUT", redirect: "manual", keepalive: true, signal });
    expect(new Headers(init?.headers).get("Content-Type")).toBe(contentType);
    expect(new Headers(init?.headers).get("If-Match")).toBe(ifMatch);
    expect(JSON.parse(String(init?.body))).toEqual([
      { "@id": "urn:s", "urn:p": [{ "@value": "café", "@language": "fr" }] },
    ]);
    await storage.writeRdf(url, [], { contentType, ifMatch: "*" });
    const empty = fetch.mock.calls[1]?.[1];
    expect(empty?.body).toBe("[]");
    expect(new Headers(empty?.headers).get("If-Match")).toBe(
      storage.protocol === "solid" ? null : "*",
    );
  });

  test("invalid terms and oversized keepalive never reach fetch", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const storage = backend({ root, fetch });
    const valid = quad(s, p, literal("first"));
    for (const term of [
      variable("x"),
      literal("x", "en x"),
      literal("x", "ar--rtl"),
      namedNode("relative"),
    ]) {
      await expect(
        storage.writeRdf(url, [valid, quad(s, p, term)], { contentType, ifMatch }),
      ).rejects.toThrow(TypeError);
    }
    await expect(
      storage.writeRdf(url, [quad(s, p, literal("é".repeat(32768)))], {
        contentType,
        ifMatch,
        keepalive: true,
      }),
    ).rejects.toMatchObject({ code: "bad-request", retryable: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each([
    [415, "unsupported-media-type"],
    [412, "precondition-failed"],
  ] as const)("preserves a server %i without retry or format fallback", async (status, code) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(
        { title: "Rejected" },
        { status, headers: { ETag: '"current"', "Content-Type": "application/problem+json" } },
      ),
    );
    await expect(
      backend({ root, fetch }).writeRdf(url, [], { contentType, ifMatch }),
    ).rejects.toMatchObject({
      method: "PUT",
      url,
      status,
      code,
      retryable: false,
      problem: { title: "Rejected" },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.body).toBe("[]");
  });
});
