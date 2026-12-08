// AUTHORED-BY Claude Opus 5.5
// Regression tests for the delta review of 6f02c209e (its probes inverted): non-canonical target
// spellings (D1), unchanged agents with extra comments access (D2, D4), requests beyond the
// listing cap (D3), and https: spellings of agent classes.
import { describe, expect, test } from "vitest";
import { lwsSetup } from "../../test/lws-roles-helpers.js";
import { agentUrl } from "../requests-solid/http.js";
import {
  decideLwsRequest,
  type LwsRequestEntry,
  listLwsRequests,
  MAX_LWS_REQUESTS,
  type RoleGrant,
  readLwsGrants,
  readLwsRequest,
  setLwsGrants,
} from "./index.js";
import { isCanonicalTarget } from "./targets.js";

const BOB = "https://id.example/bob";
const CAROL = "https://id.example/carol";
const NOW = new Date("2026-12-01T00:00:00.000Z");
const row = (role: RoleGrant["role"], id = BOB): RoleGrant => ({
  agent: { type: "webid", id },
  role,
  inherited: false,
  source: "",
});

async function setup() {
  const s = await lwsSetup();
  const ask = (access: unknown[]) => s.seed(s.doc(access, "AccessRequest"), s.requests);
  const options = { ...s.options, now: () => NOW };
  const find = async (id: string) =>
    (await listLwsRequests(options)).requests.find((e) => e.id === id) as LwsRequestEntry;
  return { ...s, ask, options, find };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const pctEncode = (g: string) =>
  g.replace(/\/([^/]+)\/$/, (_m, n: string) => `/%${n.charCodeAt(0).toString(16)}${n.slice(1)}/`);
// Spellings of the grants service a server may map onto it.
const NON_CANONICAL: [string, (g: string) => string][] = [
  ["query on the slashless form", (g) => `${g.slice(0, -1)}?x=1`],
  ["query on the endpoint", (g) => `${g}?x=1`],
  ["percent-encoded unreserved character", pctEncode],
  ["empty segment", (g) => g.replace("/root/", "/root//")],
];
const RESERVED: [string, (g: string) => string][] = [
  ["slashless form", (g) => g.slice(0, -1)],
  ["child", (g) => `${g}record`],
  ["upper-case name", (g) => g.replace(/\/([^/]+)\/$/, (_m, n: string) => `/${n.toUpperCase()}/`)],
];

describe("D1: non-canonical and alternative spellings of an access service", () => {
  test.each(NON_CANONICAL)("%s is listed as non-canonical and never approved", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    const entry = await s.find(await s.ask([s.policy(BOB, [t], ["read", "modify", "create"])]));
    expect(entry).toMatchObject({ status: "unreadable", reason: "non-canonical" });
    await expect(decideLwsRequest(entry, { approve: true }, s.options)).rejects.toThrow();
    expect(await s.bodies()).toEqual([]);
  });
  test("a fragment is never decoded as a request target", async () => {
    const s = await setup();
    const entry = await s.find(await s.ask([s.policy(BOB, [`${s.grants}#x`], ["read"])]));
    expect(entry).toMatchObject({ status: "unreadable", reason: "malformed" });
  });
  test.each(RESERVED)("%s is listed as a reserved target", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    const entry = await s.find(await s.ask([s.policy(BOB, [t], ["read", "modify", "create"])]));
    expect(entry).toMatchObject({ status: "unreadable", reason: "reserved-target" });
  });
  test.each([
    ...NON_CANONICAL,
    ["fragment", (g: string) => `${g}#x`] as [string, (g: string) => string],
    ["dot segment", (g: string) => g.replace("/root/", "/root/x/../")] as [
      string,
      (g: string) => string,
    ],
  ])("setLwsGrants refuses the %s before any I/O", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    for (const options of [s.options, { ...s.options, commentsContainer: t }]) {
      const url = options === s.options ? t : s.target;
      await expect(setLwsGrants([url], [row("viewer")], options)).rejects.toMatchObject({
        name: expect.stringMatching(/Error/),
      });
    }
    expect(s.storage.create).not.toHaveBeenCalled();
    expect(s.storage.listAll).not.toHaveBeenCalled();
  });
  test.each(
    RESERVED,
  )("setLwsGrants refuses the %s as target and comments container", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    await expect(setLwsGrants([t], [row("viewer")], s.options)).rejects.toMatchObject({
      code: "unsupported",
      url: t,
    });
    await expect(
      setLwsGrants([s.target], [row("commenter")], {
        ...s.options,
        kind: "document",
        commentsContainer: t,
      }),
    ).rejects.toMatchObject({ code: "unsupported", url: t });
    expect(s.storage.create).not.toHaveBeenCalled();
  });
  test("non-canonical comments containers are refused with a typed error", async () => {
    const s = await setup();
    const t = pctEncode(s.grants);
    await expect(
      setLwsGrants([s.target], [row("viewer")], { ...s.options, commentsContainer: t }),
    ).rejects.toMatchObject({ code: "unsupported", url: t });
  });
  test("the advertised endpoint is canonicalised before comparison", async () => {
    const s = await setup();
    // The request service advertised with a query: its plain spelling is still reserved.
    const feature = s.memory.features.accessRequests;
    if (feature.state !== "available") throw new Error("fixture");
    feature.detail = { ...feature.detail, endpoint: `${s.requests.slice(0, -1)}?v=1#top` };
    await expect(setLwsGrants([s.requests], [row("viewer")], s.options)).rejects.toMatchObject({
      code: "unsupported",
    });
    await expect(
      setLwsGrants([s.requests.slice(0, -1)], [row("viewer")], s.options),
    ).rejects.toMatchObject({ code: "unsupported" });
  });
  test("ordinary canonical targets stay grantable", async () => {
    const s = await setup();
    const entry = await s.find(await s.ask([s.policy(BOB, [s.target], ["read"])]));
    expect(entry.status).toBe("pending");
    const r = await decideLwsRequest(entry, { approve: true }, s.options);
    expect(r.status).toBe("approved");
    expect((await setLwsGrants([s.other], [row("viewer")], s.options)).applied).toEqual([s.other]);
  });
  test("isCanonicalTarget", () => {
    expect(isCanonicalTarget("https://pod.example/a/b%20c")).toBe(true);
    expect(isCanonicalTarget("not a url")).toBe(false);
    expect(isCanonicalTarget("https://POD.example/a")).toBe(false);
    expect(isCanonicalTarget("https://pod.example/a/./b")).toBe(false);
    expect(isCanonicalTarget("https://pod.example/a/%2e%2e/b")).toBe(false);
    expect(isCanonicalTarget("https://pod.example/a/%2Fb")).toBe(false);
    expect(isCanonicalTarget("https://pod.example/a//b")).toBe(false);
    expect(isCanonicalTarget("https://pod.example/a?")).toBe(false);
    expect(isCanonicalTarget("https://pod.example/a#")).toBe(false);
  });
});

describe("https: and odrl spellings of agent classes", () => {
  const classes = [
    "https://www.w3.org/ns/solid/acp#PublicAgent",
    "https://www.w3.org/ns/solid/acp#AuthenticatedAgent",
    "https://www.w3.org/ns/auth/acl#AuthenticatedAgent",
    "https://xmlns.com/foaf/0.1/Agent",
    "http://www.w3.org/ns/odrl/2/All",
    "https://www.w3.org/ns/odrl/2/All",
  ];
  test.each(
    classes,
  )("%s is listed as an agent class and refused by setLwsGrants", async (agent) => {
    const s = await setup();
    const entry = await s.find(await s.ask([s.policy(agent, [s.target], ["read"])]));
    expect(entry).toMatchObject({ status: "unreadable", reason: "agent-class" });
    await expect(setLwsGrants([s.target], [row("viewer", agent)], s.options)).rejects.toMatchObject(
      { code: "unsupported" },
    );
    expect(() => agentUrl(agent)).toThrow(TypeError);
  });
  test("an ordinary https WebID is still a requester", () => {
    expect(agentUrl("https://www.w3.org/ns/solid/acp-people/alice")).toBe(
      "https://www.w3.org/ns/solid/acp-people/alice",
    );
  });
});

describe("D3: a request beyond the listing cap stays reachable", () => {
  test("readLwsRequest reads, classifies and lets the owner decide one record by id", async () => {
    const s = await setup();
    for (let i = 0; i < MAX_LWS_REQUESTS; i++) await s.ask([s.policy(BOB, [s.target], ["read"])]);
    await s.ask([s.policy(CAROL, [s.other], ["read"])]);
    const listing = await listLwsRequests(s.options);
    expect(listing.truncated).toBe(true);
    const listed = new Set(listing.requests.map((e) => e.id));
    const all: string[] = [];
    for await (const e of s.memory.listAll(s.requests)) all.push(e.url);
    const hidden = all.find((id) => !listed.has(id)) as string;
    expect(hidden).toBeDefined();
    s.storage.read.mockClear();
    const entry = (await readLwsRequest(hidden, s.options)) as LwsRequestEntry;
    expect(entry).toMatchObject({ id: hidden, status: "pending" });
    // Only that member is read.
    expect(s.storage.read).toHaveBeenCalledTimes(1);
    const r = await decideLwsRequest(entry, { approve: true }, s.options);
    expect(r).toMatchObject({ status: "approved", requestRemoved: true });
    expect(await readLwsRequest(hidden, s.options)).toBeUndefined();
  });
  test("ids outside the request service, and the service itself, are not read", async () => {
    const s = await setup();
    const grant = await s.seed();
    expect(await readLwsRequest(grant, s.options)).toBeUndefined();
    expect(await readLwsRequest(s.requests, s.options)).toBeUndefined();
    expect(s.storage.read).not.toHaveBeenCalled();
  });
  test("unreadable records are classified as in the listing", async () => {
    const s = await setup();
    const id = await s.ask([s.policy(BOB, [s.grants], ["read"])]);
    expect(await readLwsRequest(id, s.options)).toEqual(await s.find(id));
    expect(await readLwsRequest(id, s.options)).toMatchObject({ reason: "reserved-target" });
  });
});

describe("D2/D4: unchanged agents are not replanned", () => {
  const doc = (s: Setup) => ({
    ...s.options,
    kind: "document" as const,
    commentsContainer: s.comments,
  });
  async function roundTrip(s: Setup) {
    const o = doc(s);
    const before = await readLwsGrants(s.target, o);
    const ids = (await s.bodies()).map((b) => b.id);
    s.storage.delete.mockClear();
    const r = await setLwsGrants([s.target], [...before.grants, row("viewer")], {
      ...o,
      expected: before,
    });
    const after = await readLwsGrants(s.target, o);
    return { before, r, ids, after, now: (await s.bodies()).map((b) => b.id) };
  }
  test("a viewer who also reads the comments container no longer blocks an edit", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read"])]));
    await s.seed(s.doc([s.policy(CAROL, [s.comments], ["read"])]));
    const { before, r, ids, after, now } = await roundTrip(s);
    expect(before.grants.map((g) => [g.agent, g.role])).toEqual([
      [{ type: "webid", id: CAROL }, "viewer"],
    ]);
    expect(r.failed).toEqual([]);
    expect(r.applied).toEqual([s.target]);
    expect(r.kept).toEqual([
      { url: s.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" },
    ]);
    expect(s.storage.delete).not.toHaveBeenCalled();
    expect(now).toEqual(expect.arrayContaining(ids));
    expect(now).toHaveLength(ids.length + 1);
    expect(
      after.grants.map((g) => [g.agent.type === "webid" && g.agent.id, g.role]).sort(),
    ).toEqual([
      [BOB, "viewer"],
      [CAROL, "viewer"],
    ]);
  });
  test("a viewer's comments Append under other constraints survives and is reported", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read"])]));
    const purpose = [
      { leftOperand: "purpose", operator: "eq", rightOperand: "https://purpose.example/x" },
    ];
    const append = await s.seed(s.doc([s.policy(CAROL, [s.comments], ["create"], purpose)]));
    const { r, ids, now } = await roundTrip(s);
    expect(r.applied).toEqual([s.target]);
    expect(r.kept).toEqual([
      { url: s.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" },
    ]);
    expect(s.storage.delete).not.toHaveBeenCalled();
    expect(now).toContain(append);
    expect(now).toEqual(expect.arrayContaining(ids));
  });
  test("an unchanged commenter keeps its Append and reports only extra comments access", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read"])]));
    await s.seed(s.doc([s.policy(CAROL, [s.comments], ["create"])]));
    const plain = await roundTrip(s);
    expect(plain.before.grants.map((g) => g.role)).toEqual(["commenter"]);
    expect(plain.r.applied).toEqual([s.target]);
    expect(plain.r.kept).toEqual([]);
    expect(s.storage.delete).not.toHaveBeenCalled();

    const t = await setup();
    await t.seed(t.doc([t.policy(CAROL, [t.target], ["read"])]));
    await t.seed(t.doc([t.policy(CAROL, [t.comments], ["create"])]));
    await t.seed(t.doc([t.policy(CAROL, [t.comments], ["read"])], "AccessGrant"));
    // Read and Append on the comments container is no commenter: an unchanged viewer, kept.
    const mixed = await roundTrip(t);
    expect(mixed.before.grants.map((g) => g.role)).toEqual(["viewer"]);
    expect(mixed.r.applied).toEqual([t.target]);
    expect(mixed.r.kept).toEqual([
      { url: t.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" },
    ]);
    expect(t.storage.delete).not.toHaveBeenCalled();
    const u = await setup();
    await u.seed(u.doc([u.policy(CAROL, [u.target], ["read"])]));
    await u.seed(u.doc([u.policy(CAROL, [u.comments], ["create"])]));
    const purpose = [
      { leftOperand: "purpose", operator: "eq", rightOperand: "https://purpose.example/x" },
    ];
    await u.seed(u.doc([u.policy(CAROL, [u.comments], ["read"], purpose)]));
    const extra = await roundTrip(u);
    expect(extra.before.grants.map((g) => g.role)).toEqual(["commenter"]);
    expect(extra.r.applied).toEqual([u.target]);
    expect(extra.r.kept).toEqual([
      { url: u.target, agent: { type: "webid", id: CAROL }, reason: "comments-only" },
    ]);
    expect(u.storage.delete).not.toHaveBeenCalled();
  });
  test("an agent whose role changes still cannot drop comments access beyond Append", async () => {
    const s = await setup();
    await s.seed(s.doc([s.policy(CAROL, [s.target], ["read"])]));
    await s.seed(s.doc([s.policy(CAROL, [s.comments], ["read"])]));
    const o = doc(s);
    const before = await readLwsGrants(s.target, o);
    const r = await setLwsGrants([s.target], [row("editor", CAROL)], { ...o, expected: before });
    expect(r.applied).toEqual([]);
    expect(String(r.failed[0]?.error)).toMatch(/beyond Append/);
    expect(s.storage.delete).not.toHaveBeenCalled();
  });
});
