// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { removePrivateCopy } from "@jeswr/pkg-memory";
import { describe, expect, it, vi } from "vitest";
import { readRdf, readResource, search } from "../src/pod.js";
import { createFetchPodPort } from "../src/pod-port.js";
import { containerTurtle, makeFakePod } from "./fake-pod.js";

const ROOT = "https://alice.example/pod/";
const FILE = `${ROOT}note.txt`;

function responding(status = 200, headers: HeadersInit = {}) {
  return vi.fn<typeof fetch>(async () => new Response(null, { status, headers }));
}

describe("fetch PodPort", () => {
  it("revalidates strict reads, including cleanup confirmation", async () => {
    const fetch = responding();
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    await pod.read(FILE, { redirect: "error" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      FILE,
      expect.objectContaining({ method: "GET", cache: "no-cache", redirect: "manual" }),
    );
  });

  it.each([
    "redirect",
    "alias",
    "already followed",
  ])("does not confirm cleanup using another address's 404 (%s)", async (kind) => {
    const other = `${ROOT}gone`;
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      if (String(url) === FILE && kind === "redirect")
        return new Response(null, { status: 302, headers: { location: other } });
      return Object.defineProperties(new Response(null, { status: 404 }), {
        url: { value: kind === "already followed" ? FILE : other },
        redirected: { value: kind === "already followed" },
      });
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    await expect(removePrivateCopy(pod, FILE, '"written"')).rejects.toThrow(
      "could not be confirmed",
    );
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([FILE, FILE]);
  });

  it.each([
    202, 204, 206, 207,
  ])("rejects incomplete HTTP %i reads and access metadata", async (status) => {
    const pod = createFetchPodPort({
      fetch: responding(status, { etag: '"whole"' }),
      podRoot: ROOT,
    });
    await expect(pod.read(FILE, { redirect: "error" })).rejects.toThrow();
    await expect(pod.head?.(FILE)).rejects.toThrow();
  });

  it("rejects another resource's ETag on an exact read and releases its body", async () => {
    const cancel = vi.fn();
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Object.defineProperty(
        new Response(
          new ReadableStream(
            { cancel, pull: (controller) => controller.close() },
            { highWaterMark: 0 },
          ),
          { headers: { etag: '"other"' } },
        ),
        "url",
        {
          value: `${ROOT}other`,
        },
      ),
    );
    await expect(
      createFetchPodPort({ fetch, podRoot: ROOT }).read(FILE, { redirect: "error" }),
    ).rejects.toThrow(/redirect/);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([200, 404])("discovers relative WAC ACL metadata on HEAD HTTP %s", async (status) => {
    const fetch = responding(status, {
      link: '<other>; title="view, not an ACL"; rel="alternate", <permissions>; rel="acl"',
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    expect(await pod.head?.(FILE)).toEqual({
      acl: `${ROOT}permissions`,
      auxiliaryResources: [`${ROOT}permissions`],
      exists: status !== 404,
    });
    expect(fetch).toHaveBeenCalledWith(
      FILE,
      expect.objectContaining({ method: "HEAD", redirect: "manual", cache: "no-cache" }),
    );
    await expect(pod.head?.("https://evil.example/private")).rejects.toThrow("scope");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    '<a>; rel="acl", <b>; rel="acl"',
    '<a>; rel="acl"; anchor="other"',
    '<a>; rel="acl"; rel="alternate"',
    '<a>; rel="acl", malformed',
  ])("rejects unusable WAC metadata: %s", async (link) => {
    const pod = createFetchPodPort({ fetch: responding(200, { link }), podRoot: ROOT });
    await expect(pod.head?.(FILE)).rejects.toThrow();
  });

  it.each([200, 404])("returns complete ACP associations on HEAD HTTP %s", async (status) => {
    const pod = createFetchPodPort({
      fetch: responding(status, {
        link: '<policy>; rel="http://www.w3.org/ns/solid/acp#accessControl", <permissions>; rel="acl", <meta>; rel="describedby"',
      }),
      podRoot: ROOT,
    });
    expect(await pod.head?.(FILE)).toEqual({
      acr: [`${ROOT}policy`],
      aclError: true,
      describedby: [`${ROOT}meta`],
      auxiliaryResources: [`${ROOT}policy`, `${ROOT}permissions`, `${ROOT}meta`],
      exists: status !== 404,
    });
  });

  it.each([
    "",
    '<a>; rel="alternate"; title="rel=acl"',
  ])("retains an empty association set for valid metadata without auxiliary links: %s", async (link) => {
    const pod = createFetchPodPort({ fetch: responding(200, { link }), podRoot: ROOT });
    expect((await pod.head?.(FILE))?.acl).toBeUndefined();
  });

  it.each([
    200, 404,
  ])("retains all relative describedby targets on HEAD HTTP %s", async (status) => {
    const pod = createFetchPodPort({
      fetch: responding(status, {
        link: '<permissions>; rel="acl", <meta/one>; rel="describedby", <meta/two?ext=acr>; rel="DESCRIBEDBY alternate"',
      }),
      podRoot: ROOT,
    });
    expect(await pod.head?.(FILE)).toEqual({
      acl: `${ROOT}permissions`,
      describedby: [`${ROOT}meta/one`, `${ROOT}meta/two?ext=acr`],
      auxiliaryResources: [`${ROOT}permissions`, `${ROOT}meta/one`, `${ROOT}meta/two?ext=acr`],
      exists: status !== 404,
    });
  });

  it.each([
    301, 302, 307, 401, 403, 500,
  ])("refuses HEAD HTTP %s even with an ACL link", async (status) => {
    const fetch = responding(status, { link: '<permissions>; rel="acl"', location: FILE });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    await expect(pod.head?.(FILE)).rejects.toThrow("WAC ACL discovery failed");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    "redirected",
    "different URL",
  ])("refuses a successful but misattributed ACP HEAD (%s) before reading any rules", async (kind) => {
    const cancel = vi.fn(async () => {
      throw new Error("Response already closed");
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Object.defineProperties(
        new Response(new ReadableStream({ cancel }), {
          headers: { link: '<note.txt.acr>; rel="acl"' },
        }),
        {
          url: { value: kind === "redirected" ? FILE : `${ROOT}other` },
          redirected: { value: kind === "redirected" },
        },
      ),
    );
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    await expect(pod.audience?.(FILE, `${ROOT}profile#me`)).rejects.toThrow(
      "WAC ACL discovery failed",
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      FILE,
      expect.objectContaining({ method: "HEAD" }),
    );
  });

  it.each([
    301, 302, 303, 307, 308,
  ])("follows an in-pod %i read but refuses a redirected write", async (status) => {
    const next = `${ROOT}next.txt`;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input) === FILE
        ? new Response(null, { status, headers: { location: next } })
        : new Response("followed"),
    );
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    expect(new TextDecoder().decode((await pod.read(FILE)).body)).toBe("followed");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([FILE, next]);
    fetch.mockClear();
    await expect(pod.write(FILE, new Uint8Array([1]), "text/plain", {})).rejects.toThrow(
      /redirect/i,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("retains raw bytes, normalized media type and ETag", async () => {
    const bytes = new Uint8Array([0, 255, 127]);
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(bytes, {
          headers: { "content-type": "IMAGE/PNG; charset=binary", etag: '"v1"' },
        }),
    );
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    expect(pod.root).toBe(ROOT);
    expect(pod.webId).toBe("");
    expect(await pod.read(FILE)).toEqual({ body: bytes, contentType: "image/png", etag: '"v1"' });
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("manual");
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("accept")).toBeNull();
  });

  it("negotiates RDF only for RDF reads, preserving generic resource representations", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      const rdf =
        new Headers(init?.headers).get("accept") ===
        "text/turtle, application/ld+json;q=0.9, application/lws+json;q=0.8";
      return new Response(
        rdf ? '<#subject> <http://schema.org/name> "RDF view" .' : "default view",
        {
          headers: { "content-type": rdf ? "text/turtle" : "text/plain" },
        },
      );
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    expect((await readResource(pod, FILE)).text).toBe("default view");
    expect((await readRdf(pod, FILE)).turtle).toContain("RDF view");
  });

  it("requests RDF for configured off-pod profile discovery", async () => {
    const webId = "https://identity.example/card#me";
    const index = `${ROOT}index.ttl`;
    const solid = "http://www.w3.org/ns/solid/terms#";
    const fixture = makeFakePod({
      [ROOT]: { body: containerTurtle(ROOT, []), contentType: "text/turtle" },
      [index]: {
        body: `<#registration> <${solid}instance> <${ROOT}favorite.txt> .`,
        contentType: "text/turtle",
      },
      [`${ROOT}favorite.txt`]: { body: "readable instance", contentType: "text/plain" },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (String(input) !== webId) return fixture.fetch(input, init);
      const rdf =
        new Headers(init?.headers).get("accept") === "text/turtle, application/ld+json;q=0.9";
      return new Response(
        rdf ? `<${webId}> <${solid}publicTypeIndex> <${index}> .` : "<html>profile</html>",
        {
          headers: { "content-type": rdf ? "text/turtle" : "text/html" },
        },
      );
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, webId });
    expect((await search(pod, "favorite")).map((match) => match.url)).toContain(
      `${ROOT}favorite.txt`,
    );
  });

  it("supports a missing content type and ETag", async () => {
    const pod = createFetchPodPort({ fetch: responding(), podRoot: ROOT });
    expect(await pod.read(FILE)).toEqual({
      body: new Uint8Array(),
      contentType: "",
      etag: undefined,
    });
  });

  it.each([
    "URL on redirect hop",
    "type link on redirect hop",
    "type link on final response",
  ])("retains container identity from %s even without Response.url", async (kind) => {
    const alias = `${ROOT}alias`;
    const intermediate = `${ROOT}listing/`;
    const finalUrl = `${ROOT}rendered`;
    const link =
      '<urn:other>; title="other, view"; rel="alternate", <http://www.w3.org/ns/ldp#DirectContainer>; rel="type"';
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url === alias)
        return new Response(null, {
          status: 302,
          headers: {
            location: kind === "URL on redirect hop" ? intermediate : finalUrl,
            ...(kind === "type link on redirect hop" ? { link } : {}),
          },
        });
      if (url === intermediate)
        return new Response(null, { status: 302, headers: { location: finalUrl } });
      return new Response("server-managed listing", {
        headers: {
          "content-type": "text/html",
          ...(kind === "type link on final response" ? { link } : {}),
        },
      });
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    expect(await pod.read(alias)).toMatchObject({ url: finalUrl, isContainer: true });
    // Returning raw bytes here is the adapter contract; all public read paths
    // must honor the retained container signal before returning those bytes.
    pod.list = vi.fn(async () => []);
    const result = await readResource(pod, alias);
    expect(result.contentType).toBe("text/turtle");
    expect(result.text).not.toContain("server-managed listing");
    expect(pod.list).toHaveBeenCalledWith(finalUrl);
  });

  it.each([
    ["Container", '"type"'],
    ["BasicContainer", "type"],
    ["DirectContainer", '"alternate type"'],
    ["IndirectContainer", '"ty\\pe"'],
  ])("projects slashless containers advertised as ldp:%s with rel=%s", async (type, rel) => {
    const fetch = responding(200, {
      "content-type": "text/html",
      link: `<http://www.w3.org/ns/ldp#${type}>; title="listing, view"; REL=${rel}`,
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    pod.list = vi.fn(async () => []);
    expect((await readResource(pod, FILE)).contentType).toBe("text/turtle");
    expect(pod.list).toHaveBeenCalledWith(FILE);
  });

  it.each([
    '<http://www.w3.org/ns/ldp#Container>; rel="describedby"; title="rel=type"',
    '<http://www.w3.org/ns/ldp#Container>; rel="describedby"; title="listing; rel=type details"',
  ])("preserves an ordinary document with an unrelated Link relation: %s", async (link) => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response("ordinary HTML", {
          headers: { "content-type": "text/html", link },
        }),
    );
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    pod.list = vi.fn(async () => []);
    expect((await readResource(pod, FILE)).text).toBe("ordinary HTML");
    expect(pod.list).not.toHaveBeenCalled();
  });

  it.each(["legacy", "PodPort"])("defaults headerless RDF reads to Turtle via %s", async (mode) => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(
          new TextEncoder().encode('<#subject> <http://schema.org/name> "Headerless RDF" .'),
        ),
    );
    const config = { fetch, podRoot: ROOT };
    const source = mode === "legacy" ? config : createFetchPodPort(config);
    const { dataset, turtle } = await readRdf(source, FILE);
    expect(dataset.getSubjects(null, null, null).map((subject) => subject.value)).toEqual([
      `${FILE}#subject`,
    ]);
    expect(turtle).toContain('"Headerless RDF"');
  });

  it.each([
    "legacy",
    "PodPort",
  ])("discovers Type Index hints from a headerless profile via %s", async (mode) => {
    const webId = "https://identity.example/card#me";
    const index = `${ROOT}index.ttl`;
    const instance = `${ROOT}favorite.txt`;
    const solid = "http://www.w3.org/ns/solid/terms#";
    const fixture = makeFakePod({
      [ROOT]: { body: containerTurtle(ROOT, []), contentType: "text/turtle" },
      [index]: {
        body: `<#registration> <${solid}instance> <${instance}> .`,
        contentType: "text/turtle",
      },
      [instance]: { body: "readable instance", contentType: "text/plain" },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (String(input) !== webId) return fixture.fetch(input, init);
      return new Response(
        new TextEncoder().encode(`<${webId}> <${solid}publicTypeIndex> <${index}> .`),
      );
    });
    const config = { fetch, podRoot: ROOT, webId };
    const source = mode === "legacy" ? config : createFetchPodPort(config);
    expect(await search(source, "favorite")).toEqual([
      { url: instance, name: "favorite.txt", snippet: "type-index instance" },
    ]);
  });

  it("preserves portable listing fields and legacy metadata", async () => {
    const fixture = makeFakePod({
      [ROOT]: {
        body: containerTurtle(ROOT, [{ name: "notes/", container: true }]),
        contentType: "text/turtle",
      },
    });
    const pod = createFetchPodPort({ fetch: fixture.fetch, podRoot: ROOT });
    expect(await pod.list(ROOT)).toEqual([
      expect.objectContaining({
        url: `${ROOT}notes/`,
        name: "notes",
        isContainer: true,
        type: expect.any(Array),
      }),
    ]);
  });

  it("preserves the configured external WebID exception only for discovery", async () => {
    const webId = "https://identity.example/card#me";
    const fetch = responding();
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, webId });
    expect(pod.webId).toBe(webId);
    await pod.read(webId);
    expect(fetch.mock.calls[0]?.[0]).toBe(webId);
    await expect(pod.read("https://identity.example/other")).rejects.toThrow(/pod-scope/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never follows an off-pod WebID redirect to an internal service", async () => {
    const webId = "https://identity.example/card#me";
    const fetch = responding(302, { location: "http://169.254.169.254/internal" });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, webId });
    await expect(pod.read(webId)).rejects.toThrow(/HTTP 302/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe(webId);
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("snapshots the configured capability", async () => {
    const config = { fetch: responding(), podRoot: ROOT, readOnly: true };
    const pod = createFetchPodPort(config);
    config.podRoot = "https://evil.example/";
    config.readOnly = false;
    await expect(pod.read("https://evil.example/x")).rejects.toThrow(/pod-scope/);
    await expect(pod.write(FILE, new Uint8Array(), "text/plain", {})).rejects.toThrow(/read-only/);
    expect(config.fetch).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 500])("fails closed on read HTTP %s", async (status) => {
    const pod = createFetchPodPort({ fetch: responding(status), podRoot: ROOT });
    await expect(pod.read(FILE)).rejects.toThrow(new RegExp(String(status)));
  });

  it("rejects a read redirect outside the pod before following it", async () => {
    const fetch = responding(302, { location: "https://evil.example/leak" });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    await expect(pod.read(FILE)).rejects.toThrow(/pod-scope/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("resolves relative RDF IRIs against the final in-pod redirect URL", async () => {
    const finalUrl = `${ROOT}nested/data.ttl`;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      if (String(input) === FILE)
        return new Response(null, { status: 302, headers: { location: finalUrl } });
      const response = new Response('<#subject> <http://schema.org/name> "fixture" .', {
        headers: { "content-type": "text/turtle" },
      });
      Object.defineProperty(response, "url", { value: finalUrl });
      return response;
    });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT });
    const { dataset } = await readRdf(pod, FILE);
    expect(dataset.getSubjects(null, null, null).map((subject) => subject.value)).toContain(
      `${finalUrl}#subject`,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([FILE, finalUrl]);
  });

  it("forwards byte writes and conditional headers, returning the ETag", async () => {
    const fetch = responding(201, { etag: '"new"' });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    const bytes = new Uint8Array([0, 255]);
    expect(await pod.write(FILE, bytes, "application/octet-stream", { ifMatch: '"old"' })).toEqual({
      etag: '"new"',
    });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.method).toBe("PUT");
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("if-match")).toBe('"old"');
    expect(new Headers(init?.headers).get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(init?.body as Buffer)).toEqual(bytes);
    expect(await pod.write(FILE, bytes, "text/plain", { ifNoneMatch: "*" })).toEqual({
      etag: '"new"',
    });
    expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get("if-none-match")).toBe("*");
  });

  it("supports a successful write without an ETag and conditional deletes", async () => {
    const fetch = responding(204);
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    expect(await pod.write(FILE, new Uint8Array(), "text/plain", {})).toEqual({ etag: undefined });
    await pod.delete(FILE, { ifMatch: '"old"' });
    const init = fetch.mock.calls[1]?.[1];
    expect(init?.method).toBe("DELETE");
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get("content-type")).toBeNull();
    expect(new Headers(init?.headers).get("if-match")).toBe('"old"');
    await pod.delete(FILE);
    expect(new Headers(fetch.mock.calls[2]?.[1]?.headers).get("if-match")).toBeNull();
  });

  it.each([undefined, true])("disables both mutations when readOnly is %s", async (readOnly) => {
    const fetch = responding();
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly });
    await expect(pod.write(FILE, new Uint8Array(), "text/plain", {})).rejects.toThrow(/read-only/);
    await expect(pod.delete(FILE)).rejects.toThrow(/read-only/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ROOT,
    ROOT.slice(0, -1),
    "https://evil.example/x",
    `${ROOT}../x`,
  ])("rejects mutation target %s", async (url) => {
    const fetch = responding();
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    await expect(pod.write(url, new Uint8Array(), "text/plain", {})).rejects.toThrow(/pod-scope/);
    await expect(pod.delete(url)).rejects.toThrow(/pod-scope/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    202, 206, 207, 301, 302, 303, 307, 308, 401, 403, 412, 500,
  ])("rejects mutation HTTP %s without following redirects", async (status) => {
    const fetch = responding(status, { location: `${ROOT}other` });
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    await expect(pod.write(FILE, new Uint8Array(), "text/plain", {})).rejects.toThrow(
      new RegExp(String(status)),
    );
    await expect(pod.delete(FILE)).rejects.toThrow(new RegExp(String(status)));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("refuses a mutation receipt for a different resource", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Object.defineProperty(
        new Response(null, { status: 201, headers: { etag: '"other"' } }),
        "url",
        {
          value: `${ROOT}other`,
        },
      ),
    );
    const pod = createFetchPodPort({ fetch, podRoot: ROOT, readOnly: false });
    await expect(
      pod.write(FILE, new Uint8Array(), "text/plain", { ifNoneMatch: "*" }),
    ).rejects.toThrow();
    await expect(pod.delete(FILE, { ifMatch: '"old"' })).rejects.toThrow();
  });
});
