// AUTHORED-BY Claude Fable 5.2
// Discovery of the health record: which fetch reads what, and what is never read.
import { describe, expect, it, vi } from "vitest";
import { discoverHealthResource, isInPod } from "./health-resource";

const WEB_ID = "https://id.example/alice#me";
const POD = "https://storage.example/alice/";
const PRIVATE_INDEX = `${POD}settings/privateTypeIndex.ttl`;
const PUBLIC_INDEX = "https://id.example/settings/publicTypeIndex.ttl";
const CONVENTIONAL = `${POD}health/record.ttl`;
const SOLID = "http://www.w3.org/ns/solid/terms#";

const profile = (...indexes: [string, string][]) =>
  indexes.map(([kind, url]) => `<${WEB_ID}> <${SOLID}${kind}TypeIndex> <${url}>.`).join("\n");
const registration = (predicate: "instance" | "instanceContainer", target: string) =>
  `@prefix solid: <${SOLID}>.
<#health> a solid:TypeRegistration;
  solid:forClass <https://jeswr.org/ns/sectors/health#HealthRecord>;
  solid:${predicate} <${target}>.`;

/** A fetch serving Turtle per URL; a number is an HTTP status; anything else is a 404. */
function serve(routes: Record<string, string | number>) {
  return vi.fn<typeof fetch>(async (input) => {
    const body = routes[String(input)];
    if (typeof body === "string")
      return new Response(body, { headers: { "content-type": "text/turtle" } });
    return new Response(null, { status: body ?? 404 });
  });
}
const urls = (mock: ReturnType<typeof serve>) => mock.mock.calls.map(([url]) => String(url));

describe("discoverHealthResource", () => {
  it("reads the profile publicly and an index inside the pod with the session fetch", async () => {
    const record = `${POD}records/mine.ttl`;
    const open = serve({ [WEB_ID]: profile(["private", PRIVATE_INDEX]) });
    const session = serve({ [PRIVATE_INDEX]: registration("instance", record) });
    expect(await discoverHealthResource(WEB_ID, POD, session, open)).toEqual({
      resourceUrl: record,
      isFallback: false,
    });
    expect(urls(open)).toEqual([WEB_ID]);
    expect(urls(session)).toEqual([PRIVATE_INDEX]);
  });

  it.each([
    "clinic",
    "clinic?view=recent#x",
  ])("resolves %s via an index outside the pod without the session credential", async (path) => {
    const open = serve({
      [WEB_ID]: profile(["public", PUBLIC_INDEX]),
      [PUBLIC_INDEX]: registration("instanceContainer", `${POD}${path}`),
    });
    const session = serve({});
    expect(await discoverHealthResource(WEB_ID, POD, session, open)).toEqual({
      resourceUrl: `${POD}clinic/record.ttl`,
      isFallback: false,
    });
    expect(urls(session)).toEqual([]);
    expect(urls(open)).toEqual([WEB_ID, PUBLIC_INDEX]);
  });

  it.each([
    ["instance", "https://evil.example/records/planted.ttl"],
    ["instance", "https://storage.example/bob/health/record.ttl"],
    ["instance", "https://storage.example/alice-evil/record.ttl"],
    ["instanceContainer", "https://evil.example/health/"],
    ["instance", "http://storage.example/alice/health/record.ttl"],
    ["instance", "https://x:y@storage.example/alice/health/record.ttl"],
    ["instance", "https://storage.example/alice/%2e%2e/bob/record.ttl"],
  ] as const)("never accepts a %s registration outside the pod: %s", async (predicate, target) => {
    const open = serve({ [WEB_ID]: profile(["private", PRIVATE_INDEX]) });
    const session = serve({ [PRIVATE_INDEX]: registration(predicate, target) });
    expect(await discoverHealthResource(WEB_ID, POD, session, open)).toEqual({
      resourceUrl: CONVENTIONAL,
      isFallback: true,
      reason: "outside",
    });
  });

  it("prefers a later registration inside the pod over one outside it", async () => {
    const record = `${POD}records/mine.ttl`;
    const open = serve({
      [WEB_ID]: profile(["public", PUBLIC_INDEX], ["private", PRIVATE_INDEX]),
      [PUBLIC_INDEX]: registration("instance", "https://evil.example/planted.ttl"),
    });
    const session = serve({ [PRIVATE_INDEX]: registration("instance", record) });
    expect(await discoverHealthResource(WEB_ID, POD, session, open)).toEqual({
      resourceUrl: record,
      isFallback: false,
    });
  });

  it.each([
    [401, "unreadable"],
    [403, "unreadable"],
    [500, "unreadable"],
    [404, "unregistered"],
    [410, "unregistered"],
  ] as const)("an index answering %s falls back as %s", async (status, reason) => {
    const open = serve({ [WEB_ID]: profile(["private", PRIVATE_INDEX]) });
    const session = serve({ [PRIVATE_INDEX]: status });
    expect(await discoverHealthResource(WEB_ID, POD, session, open)).toEqual({
      resourceUrl: CONVENTIONAL,
      isFallback: true,
      reason,
    });
  });

  it("falls back as unregistered when nothing is advertised or registered", async () => {
    const session = serve({ [PRIVATE_INDEX]: "" });
    for (const body of [profile(), profile(["private", PRIVATE_INDEX])]) {
      expect(await discoverHealthResource(WEB_ID, POD, session, serve({ [WEB_ID]: body }))).toEqual(
        { resourceUrl: CONVENTIONAL, isFallback: true, reason: "unregistered" },
      );
    }
  });

  it("falls back as unreadable when the profile cannot be read, without using the session", async () => {
    const session = serve({});
    expect(await discoverHealthResource(WEB_ID, POD, session, serve({ [WEB_ID]: 503 }))).toEqual({
      resourceUrl: CONVENTIONAL,
      isFallback: true,
      reason: "unreadable",
    });
    expect(urls(session)).toEqual([]);
  });

  it("uses the global fetch when no fetch is supplied", async () => {
    const ambient = vi.spyOn(globalThis, "fetch").mockImplementation(serve({ [WEB_ID]: "" }));
    try {
      expect((await discoverHealthResource(WEB_ID, POD)).reason).toBe("unregistered");
      expect(ambient).toHaveBeenCalledTimes(1);
    } finally {
      ambient.mockRestore();
    }
  });
});

describe("isInPod", () => {
  it.each([
    [`${POD}health/record.ttl`, POD, true],
    [`${POD}health/record.ttl`, POD.slice(0, -1), true],
    [POD, POD, true],
    [POD.slice(0, -1), POD, false],
    [`${POD}a%2fb`, POD, false],
    [`${POD}a%5Cb`, POD, false],
    ["https://storage.example:8443/alice/x", POD, false],
    ["https://u@storage.example/alice/x", POD, false],
    ["relative/x", POD, false],
    [`${POD}x`, "not a url", false],
    ["blob:https://storage.example/alice/x", "blob:https://storage.example/alice/", false],
  ])("%s in %s → %s", (url, pod, expected) => {
    expect(isInPod(url, pod)).toBe(expected);
  });
});

describe("isInPod — guarded-fetch decides, the earlier refusals stay (sst-gy6b)", () => {
  it.each([
    [`${POD}health/../records/mine.ttl`, POD, true],
    [`${POD}./health/record.ttl`, POD, true],
    [`${POD}health/../../bob/record.ttl`, POD, false],
    [`${POD}.%2E/bob/record.ttl`, POD, false],
    [`${POD}%2e%2e%2fbob/record.ttl`, POD, false],
    ["https://storage.example/alice\\..\\bob/record.ttl", POD, false],
    [`${POD}health/2026%2E05.ttl`, POD, false],
    ["https://storage.example.evil.example/alice/health/record.ttl", POD, false],
    ["https://storage.example/alice-evil/record.ttl", POD, false],
    ["https://storage.example/", POD, false],
    ["http://storage.example/alice/health/record.ttl", POD, false],
    ["https://storage.example/alice?x=/alice/", POD, false],
    ["//storage.example/alice/health/record.ttl", POD, false],
    ["", POD, false],
    // A root that is not a plain container address is refused whole.
    [`${POD}health/record.ttl`, "https://u:p@storage.example/alice/", false],
    [`${POD}health/record.ttl`, "https://storage.example/a%2Fb/", false],
    ["https://storage.example/alicex/record.ttl", "https://storage.example/alice?x", false],
    [`${POD}health/record.ttl`, "", false],
  ])("%s in %s → %s", (url, pod, expected) => {
    expect(isInPod(url, pod)).toBe(expected);
  });
});

// A scheme with no "//" parses alone as another host, but resolves against the root as a path.
describe("isInPod — a scheme-only address on another host (round 3 review F1)", () => {
  it.each([
    "https:evil.example/mail/",
    "https:evil.example/",
    "https:/evil.example/x/",
    "https:pod.example/elsewhere/",
  ])("refuses %s", (address) => {
    expect(isInPod(address, "https://pod.example/alice/")).toBe(false);
  });
  it("still accepts an address inside the root", () => {
    expect(isInPod("https://pod.example/alice/data/", "https://pod.example/alice/")).toBe(true);
  });
});
