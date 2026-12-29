// AUTHORED-BY GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, test, vi } from "vitest";
import { deriveFeatures } from "./features.js";
import { probe } from "./probe.js";
import type { StorageDescription } from "./types.js";
import { ACP } from "./vocab.js";

const ROOT = "https://pod.example/alice/";

describe("probe", () => {
  test("parses OPTIONS capability and permission headers with evidence", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(null, {
        headers: {
          "Accept-Patch": "text/n3, application/sparql-update",
          "Accept-Post": "text/turtle, application/ld+json",
          "WAC-Allow": 'user="read write control", public="read"',
          Link: `<.acl>; rel="acl", <.acr>; rel="${ACP.accessControl}"`,
          Allow: "GET, HEAD, OPTIONS, PUT, POST, DELETE",
        },
      }),
    );
    const signal = new AbortController().signal;
    const result = await probe(`${ROOT}#fragment`, fetch, { now: () => 42, signal });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(ROOT, {
      method: "OPTIONS",
      redirect: "manual",
      signal,
    });
    expect(result).toMatchObject({
      url: ROOT,
      observedAt: 42,
      acceptPatch: ["text/n3", "application/sparql-update"],
      acceptPost: ["text/turtle", "application/ld+json"],
      wacAllow: { user: ["read", "write", "control"], public: ["read"] },
      aclLink: `${ROOT}.acl`,
      acpLink: `${ROOT}.acr`,
      allow: ["GET", "HEAD", "OPTIONS", "PUT", "POST", "DELETE"],
    });
    expect(result.evidence.map((entry) => entry.header)).toEqual([
      "accept-patch",
      "accept-post",
      "allow",
      "link",
      "wac-allow",
    ]);
  });

  test.each([401, 403, 405, 501])("falls back to HEAD after OPTIONS %i", async (status) => {
    const cancelled = vi.fn();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(new ReadableStream({ cancel: cancelled }), { status }))
      .mockResolvedValueOnce(
        new Response(null, { status: 403, headers: { "WAC-Allow": 'user="read"' } }),
      );
    const result = await probe(ROOT, fetch);
    expect(cancelled).toHaveBeenCalledOnce();
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["OPTIONS", "HEAD"]);
    expect(result.wacAllow?.user).toEqual(["read"]);
    expect(result.observedAt).toBeGreaterThan(0);
  });

  test("falls back on transport failure but does not retry an aborted request", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response(null));
    expect(await probe(ROOT, fetch)).toMatchObject({ evidence: [] });
    const controller = new AbortController();
    controller.abort();
    fetch.mockClear().mockRejectedValue(new DOMException("Aborted", "AbortError"));
    await expect(probe(ROOT, fetch, { signal: controller.signal })).rejects.toMatchObject({
      code: "network",
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  test("reports a failed HEAD and refuses invalid URLs without fetching", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("offline"));
    await expect(probe(ROOT, fetch)).rejects.toMatchObject({ code: "network", url: ROOT });
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockClear();
    await expect(probe("file:///private", fetch)).rejects.toMatchObject({
      code: "description-invalid",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

/**
 * sst-2c9b: headers recorded from Community Solid Server 7.2.0 (file-acp.json and file.json,
 * anonymous requests, 16 Dec 2026). OPTIONS carries no Link; HEAD links the access document with
 * rel="acl" for ACP and WAC alike; only the ACR answers with acp:AccessControlResource.
 */
describe("probe: rel=acl classification", () => {
  const AcrType = '<http://www.w3.org/ns/solid/acp#AccessControlResource>; rel="type"';
  const RootLinks = (document: string) =>
    [
      '<http://www.w3.org/ns/pim/space#Storage>; rel="type"',
      '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      `<${ROOT}.meta>; rel="describedby"`,
      `<${ROOT}${document}>; rel="acl"`,
    ].join(", ");
  type Reply = { status: number; headers?: Record<string, string> } | Error;
  function server(replies: Record<string, Reply>) {
    const calls: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const key = `${init?.method} ${String(input)}`;
      calls.push(key);
      const reply = replies[key] ?? { status: 404 };
      if (reply instanceof Error) throw reply;
      return new Response(null, reply);
    });
    return { fetch, calls };
  }

  test("CSS 7.2 ACP: OPTIONS without links falls back to HEAD; the ACR's type decides ACP", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: { status: 204 },
      [`HEAD ${ROOT}`]: { status: 200, headers: { link: RootLinks(".acr") } },
      [`HEAD ${ROOT}.acr`]: {
        status: 401,
        headers: {
          link: [
            AcrType,
            '<http://www.w3.org/ns/auth/acl#Read>; rel="http://www.w3.org/ns/solid/acp#grant"',
          ].join(", "),
        },
      },
    });
    const result = await probe(ROOT, fetch);
    expect(calls).toEqual([`OPTIONS ${ROOT}`, `HEAD ${ROOT}`, `HEAD ${ROOT}.acr`]);
    expect(result).toMatchObject({ aclLink: `${ROOT}.acr`, aclLinkType: "acr" });
    expect(result.acpLink).toBeUndefined();
    expect(deriveFeatures(solidRoot(), result).accessControl).toEqual({
      state: "available",
      evidence: "header:Link",
      detail: { model: "acp" },
    });
  });

  test("CSS 7.2 WAC: an ACL answering without the ACR type is WAC", async () => {
    const { fetch } = server({
      [`OPTIONS ${ROOT}`]: { status: 204 },
      [`HEAD ${ROOT}`]: {
        status: 200,
        headers: { link: RootLinks(".acl"), "wac-allow": 'user="read",public="read"' },
      },
      [`HEAD ${ROOT}.acl`]: { status: 401 },
    });
    const result = await probe(ROOT, fetch);
    expect(result).toMatchObject({ aclLink: `${ROOT}.acl`, aclLinkType: "acl" });
    expect(deriveFeatures(solidRoot(), result).accessControl.detail.model).toBe("wac");
  });

  test.each([200, 204, 403])("an ACL answering %i without the ACR type is WAC", async (status) => {
    const { fetch } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { link: `<.acl>; rel="acl"` } },
      [`HEAD ${ROOT}.acl`]: { status },
    });
    expect((await probe(ROOT, fetch)).aclLinkType).toBe("acl");
  });

  test.each([
    ["a 404", { status: 404 }],
    ["a 500", { status: 500 }],
    ["a redirect", { status: 302, headers: { location: "https://elsewhere.example/" } }],
    ["a transport failure", new TypeError("offline")],
  ] as const)("an unverified target (%s) keeps the rel=acl WAC reading", async (_label, reply) => {
    // The classification only adds certainty: a target that cannot be checked (an ACL a WAC
    // server does not serve to HEAD, or one that does not exist yet) never proves ACP, so the
    // rel="acl" link keeps the WAC reading it had before the classification existed.
    const { fetch } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { link: `<.acl>; rel="acl"` } },
      [`HEAD ${ROOT}.acl`]: reply,
    });
    const result = await probe(ROOT, fetch);
    expect(result.aclLinkType).toBe("unverified");
    expect(deriveFeatures(solidRoot(), result).accessControl).toEqual({
      state: "available",
      evidence: "header:Link",
      detail: { model: "wac" },
    });
  });

  test.each([
    ["a 404", `<.acl>; rel="acl"`, { status: 404 }],
    ["a 500", `<.acl>; rel="acl"`, { status: 500 }],
    ["a redirect", `<.acl>; rel="acl"`, { status: 302, headers: { location: `${ROOT}x` } }],
    ["a transport failure", `<.acl>; rel="acl"`, new TypeError("offline")],
    ["another origin", `<https://other.example/alice/.acl>; rel="acl"`, { status: 200 }],
  ] as const)("an unverified target (%s) of a link only HEAD supplied is dropped: OPTIONS decides", async (_label, link, reply) => {
    // dec16 delta N2: before the supplementary HEAD, an OPTIONS without access link or WAC-Allow
    // read as unknown. A HEAD link whose target could not be checked must not turn that into WAC.
    const { fetch } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { "accept-patch": "text/n3" } },
      [`HEAD ${ROOT}`]: { status: 200, headers: { link } },
      [`HEAD ${ROOT}.acl`]: reply,
    });
    const result = await probe(ROOT, fetch);
    expect(result.aclLink).toBeUndefined();
    expect(result.aclLinkType).toBeUndefined();
    expect(result.acceptPatch).toEqual(["text/n3"]);
    expect(result.evidence.map(({ header }) => header.toLowerCase())).toEqual(["accept-patch"]);
    expect(deriveFeatures(solidRoot(), result).accessControl).toEqual({
      state: "unknown",
      evidence: "header:none",
      detail: { model: "none" },
    });
  });

  test("CSS 7.2 ACP whose ACR HEAD fails is unknown, never WAC", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: { status: 204 },
      [`HEAD ${ROOT}`]: { status: 200, headers: { link: RootLinks(".acr") } },
      [`HEAD ${ROOT}.acr`]: { status: 503 },
    });
    const result = await probe(ROOT, fetch);
    expect(calls).toEqual([`OPTIONS ${ROOT}`, `HEAD ${ROOT}`, `HEAD ${ROOT}.acr`]);
    expect(result.aclLink).toBeUndefined();
    expect(deriveFeatures(solidRoot(), result).accessControl.state).toBe("unknown");
  });

  test("a link only HEAD supplied stays when OPTIONS WAC-Allow already decides WAC", async () => {
    const { fetch } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { "wac-allow": 'user="read",public=""' } },
      [`HEAD ${ROOT}`]: { status: 200, headers: { link: `<.acl>; rel="acl"` } },
      [`HEAD ${ROOT}.acl`]: { status: 500 },
    });
    const result = await probe(ROOT, fetch);
    expect(result).toMatchObject({ aclLink: `${ROOT}.acl`, aclLinkType: "unverified" });
    expect(deriveFeatures(solidRoot(), result).accessControl.detail.model).toBe("wac");
  });

  test("an ACR type link anchored elsewhere does not make the target an ACR", async () => {
    const { fetch } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { link: `<.acl>; rel="acl"` } },
      [`HEAD ${ROOT}.acl`]: {
        status: 200,
        headers: { link: `${AcrType}; anchor="${ROOT}other"` },
      },
    });
    expect((await probe(ROOT, fetch)).aclLinkType).toBe("acl");
  });

  test.each([
    "https://other.example/alice/.acl",
    "http://pod.example/alice/.acl",
  ])("never requests a target on another origin (%s)", async (target) => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { link: `<${target}>; rel="acl"` } },
    });
    expect((await probe(ROOT, fetch)).aclLinkType).toBe("unverified");
    expect(calls).toEqual([`OPTIONS ${ROOT}`]);
  });

  test("a non-HTTP target is never requested", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { link: `<urn:x:acl>; rel="acl"` } },
    });
    expect((await probe(ROOT, fetch)).aclLinkType).toBe("unverified");
    expect(calls).toEqual([`OPTIONS ${ROOT}`]);
  });

  test("several distinct rel=acl targets are ambiguous and not requested", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: {
        status: 204,
        headers: { link: `<.acl>; rel="acl", <.acr>; rel="acl"` },
      },
    });
    const result = await probe(ROOT, fetch);
    expect(result).toMatchObject({ aclLink: `${ROOT}.acl`, aclLinkType: "ambiguous" });
    expect(calls).toEqual([`OPTIONS ${ROOT}`]);
    expect(deriveFeatures(solidRoot(), result).accessControl).toEqual({
      state: "unknown",
      evidence: "header:Link",
      detail: { model: "none" },
    });
  });

  test("HEAD only adds access-control links to the OPTIONS observation", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: {
        status: 204,
        headers: { "accept-patch": "text/n3", "wac-allow": 'user="read",public=""' },
      },
      [`HEAD ${ROOT}`]: {
        status: 200,
        headers: {
          link: `<.acl>; rel="acl"`,
          "accept-patch": "application/sparql-update",
          allow: "GET, HEAD",
        },
      },
      [`HEAD ${ROOT}.acl`]: { status: 200 },
    });
    const result = await probe(ROOT, fetch);
    expect(calls).toEqual([`OPTIONS ${ROOT}`, `HEAD ${ROOT}`, `HEAD ${ROOT}.acl`]);
    expect(result).toMatchObject({
      acceptPatch: ["text/n3"],
      wacAllow: { user: ["read"], public: [] },
      aclLink: `${ROOT}.acl`,
      aclLinkType: "acl",
    });
    expect(result.allow).toBeUndefined();
    expect(result.evidence.map(({ header }) => header.toLowerCase()).sort()).toEqual([
      "accept-patch",
      "link",
      "wac-allow",
    ]);
  });

  test("ambiguous HEAD rel=acl links add nothing, so OPTIONS WAC-Allow still decides WAC", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: { status: 204, headers: { "wac-allow": 'user="read",public=""' } },
      [`HEAD ${ROOT}`]: { status: 200, headers: { link: `<.acl>; rel="acl", <.acr>; rel="acl"` } },
    });
    const result = await probe(ROOT, fetch);
    expect(calls).toEqual([`OPTIONS ${ROOT}`, `HEAD ${ROOT}`]);
    expect(result.aclLink).toBeUndefined();
    expect(result.aclLinkType).toBeUndefined();
    expect(deriveFeatures(solidRoot(), result).accessControl).toEqual({
      state: "available",
      evidence: "header:WAC-Allow",
      detail: { model: "wac" },
    });
  });

  test("a HEAD acp:accessControl link is adopted even beside ambiguous rel=acl links", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: { status: 204 },
      [`HEAD ${ROOT}`]: {
        status: 200,
        headers: {
          link: `<.acl>; rel="acl", <.acl2>; rel="acl", <.acr>; rel="${ACP.accessControl}"`,
        },
      },
    });
    const result = await probe(ROOT, fetch);
    expect(calls).toEqual([`OPTIONS ${ROOT}`, `HEAD ${ROOT}`]);
    expect(result).toMatchObject({ acpLink: `${ROOT}.acr`, aclLinkType: "ambiguous" });
    expect(deriveFeatures(solidRoot(), result).accessControl.detail.model).toBe("acp");
  });

  test("an acp:accessControl link needs no classification request", async () => {
    const { fetch, calls } = server({
      [`OPTIONS ${ROOT}`]: {
        status: 204,
        headers: { link: `<.acl>; rel="acl", <.acr>; rel="${ACP.accessControl}"` },
      },
    });
    const result = await probe(ROOT, fetch);
    expect(result.aclLinkType).toBeUndefined();
    expect(calls).toEqual([`OPTIONS ${ROOT}`]);
    expect(deriveFeatures(solidRoot(), result).accessControl.detail.model).toBe("acp");
  });

  test("keeps the OPTIONS observation when HEAD has no access link or fails", async () => {
    const options = { status: 204, headers: { "accept-patch": "text/n3" } };
    const plain = server({
      [`OPTIONS ${ROOT}`]: options,
      [`HEAD ${ROOT}`]: { status: 200, headers: { "accept-patch": "application/sparql-update" } },
    });
    expect((await probe(ROOT, plain.fetch)).acceptPatch).toEqual(["text/n3"]);
    const failing = server({ [`OPTIONS ${ROOT}`]: options, [`HEAD ${ROOT}`]: new TypeError("x") });
    expect((await probe(ROOT, failing.fetch)).acceptPatch).toEqual(["text/n3"]);
  });

  test("an abort during the fallback HEAD or the classification rethrows", async () => {
    for (const failing of [`HEAD ${ROOT}`, `HEAD ${ROOT}.acl`]) {
      const controller = new AbortController();
      const { fetch } = server({
        [`OPTIONS ${ROOT}`]: { status: 204 },
        [`HEAD ${ROOT}`]: { status: 200, headers: { link: `<.acl>; rel="acl"` } },
      });
      fetch.mockImplementation(async (input, init) => {
        const key = `${init?.method} ${String(input)}`;
        if (key === failing) {
          controller.abort();
          throw new DOMException("Aborted", "AbortError");
        }
        return key === `HEAD ${ROOT}`
          ? new Response(null, { headers: { link: `<.acl>; rel="acl"` } })
          : new Response(null, { status: 204 });
      });
      await expect(probe(ROOT, fetch, { signal: controller.signal })).rejects.toMatchObject({
        code: "network",
      });
    }
  });
});

function solidRoot(): StorageDescription {
  return {
    id: ROOT,
    root: ROOT,
    protocol: "solid",
    descriptionUrl: null,
    services: [],
    capabilities: [],
    owner: null,
    etag: null,
    fetchedAt: 0,
    maxAgeMs: 0,
    sources: ["probe"],
    verificationMethods: [],
  };
}
