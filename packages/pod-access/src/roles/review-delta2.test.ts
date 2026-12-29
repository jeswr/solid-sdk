// AUTHORED-BY Claude Opus 5.5
// Regression tests for the second delta review of f70d01c86 (its probes inverted): path-parameter
// and Windows-alias spellings of an access service (E1, LWS and Solid), advertised endpoints with
// escapes or path parameters (E2), and trailing-dot hosts for requesters.
import type { StorageClient } from "@jeswr/storage-client";
import { describe, expect, test } from "vitest";
import { lwsSetup } from "../../test/lws-roles-helpers.js";
import { createAccessClient } from "../index.js";
import { agentUrl } from "../requests-solid/http.js";
import {
  decideLwsRequest,
  isGrantableTarget,
  type LwsRequestEntry,
  listLwsRequests,
  type RoleGrant,
  readLwsRequest,
  setLwsGrants,
} from "./index.js";
import { isReservedTarget, reservedTargets } from "./lws.js";
import { isCanonicalTarget } from "./targets.js";

const BOB = "https://id.example/bob";
const NOW = new Date("2026-12-01T00:00:00.000Z");
const viewer: RoleGrant = {
  agent: { type: "webid", id: BOB },
  role: "viewer",
  inherited: false,
  source: "",
};

// Each spelling of `…/root/<name>/` (the grants service) a server may route onto it.
const name = (g: string) => g.replace(/^.*\/root\//, "").replace(/\/$/, "");
const SPELLINGS: [string, (g: string) => string][] = [
  ["path parameter", (g) => g.replace(/\/$/, ";x/")],
  ["slashless path parameter", (g) => g.replace(/\/$/, ";x")],
  ["empty path parameter", (g) => g.replace(/\/$/, ";/")],
  ["..; traversal", (g) => g.replace("/root/", "/root/x/..;/")],
  ["..; back into root", (g) => g.replace("/root/", "/root/..;/root/")],
  ["trailing dot", (g) => g.replace(/\/$/, "./")],
  ["trailing encoded space", (g) => g.replace(/\/$/, "%20/")],
  ["data stream", (g) => g.replace(/\/$/, "::$DATA/")],
];

async function setup() {
  const s = await lwsSetup();
  const ask = (access: unknown[]) => s.seed(s.doc(access, "AccessRequest"), s.requests);
  const find = async (id: string) =>
    (await listLwsRequests(s.options)).requests.find((e) => e.id === id) as LwsRequestEntry;
  return { ...s, ask, find };
}

describe("E1: path parameters and Windows aliases of an access service (LWS)", () => {
  test.each(SPELLINGS)("%s is not canonical", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    expect(t).toContain(name(s.grants));
    expect(isCanonicalTarget(t)).toBe(false);
  });
  test.each(SPELLINGS)("%s is listed non-canonical and never approved", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    const entry = await s.find(await s.ask([s.policy(BOB, [t], ["read", "modify", "create"])]));
    expect(entry).toMatchObject({ status: "unreadable", reason: "non-canonical" });
    await expect(
      decideLwsRequest(entry, { approve: true }, { ...s.options, now: () => NOW }),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(await s.bodies()).toEqual([]);
  });
  test.each(
    SPELLINGS,
  )("setLwsGrants refuses %s as target and comments container", async (_n, f) => {
    const s = await setup();
    const t = f(s.grants);
    await expect(setLwsGrants([t], [viewer], s.options)).rejects.toMatchObject({
      code: "unsupported",
      url: t,
    });
    await expect(
      setLwsGrants([s.target], [viewer], { ...s.options, commentsContainer: t }),
    ).rejects.toMatchObject({ code: "unsupported", url: t });
    expect(s.storage.create).not.toHaveBeenCalled();
    expect(s.storage.listAll).not.toHaveBeenCalled();
  });
  test("an encoded semicolon is a literal character and stays grantable", async () => {
    const s = await setup();
    const t = `${s.target}%3Bx`;
    expect(isCanonicalTarget(t)).toBe(true);
    const entry = await s.find(await s.ask([s.policy(BOB, [t], ["read"])]));
    expect(entry.status).toBe("pending");
    expect(isCanonicalTarget(s.grants.replace(/\/$/, "%3Bx/"))).toBe(true);
    // Not the service: the server decodes %3B after stripping parameters.
    expect(isReservedTarget(s.grants.replace(/\/$/, "%3Bx/"), reservedTargets(s.storage))).toBe(
      false,
    );
  });
});

describe("E1: the same spellings on the Solid path (isGrantableTarget)", () => {
  const Pod = "https://pod.example/";
  test.each([
    `${Pod}x/..;/settings/prefs.ttl`,
    `${Pod}settings;x/prefs.ttl`,
    `${Pod}notes;x/a.ttl`,
    `${Pod}notes./a.ttl`,
    `${Pod}notes%20/a.ttl`,
    `${Pod}notes/a.ttl::$DATA`,
  ])("%s is refused", (target) => {
    expect(isGrantableTarget(target, Pod)).toBe(false);
  });
  test("ordinary and encoded-semicolon names stay grantable", () => {
    expect(isGrantableTarget(`${Pod}notes/a.ttl`, Pod)).toBe(true);
    expect(isGrantableTarget(`${Pod}notes/a%3Bb.ttl`, Pod)).toBe(true);
    expect(isGrantableTarget(`${Pod}notes/a%20b.ttl`, Pod)).toBe(true);
  });
});

describe("E2: advertised endpoints are compared in canonical form", () => {
  const storage = (endpoint: string) =>
    ({
      features: {
        accessGrants: { state: "available", detail: { endpoint } },
        accessRequests: { state: "unavailable" },
      },
    }) as unknown as StorageClient;
  test.each([
    ["https://pod.example/~/grants/", "https://pod.example/grants"],
    ["https://pod.example/%7e/grants/", "https://pod.example/Grants/x"],
    ["https://pod.example/~//grants/", "https://pod.example/grants/x"],
    ["https://pod.example/~%2fgrants/", "https://pod.example/grants"],
    ["https://pod.example/.lws/grants/", "https://pod.example/~/.LWS/grants/x"],
    ["https://pod.example/base/~/requests/", "https://pod.example/base/requests/x"],
    ["https://pod.example/%67rants/", "https://pod.example/grants/"],
    ["https://pod.example/%67rants/", "https://pod.example/grants"],
    ["https://pod.example/grants;v=1/", "https://pod.example/grants/x"],
    ["https://pod.example/a;p/grants;v=1", "https://pod.example/a/grants"],
    ["https://pod.example/Grants/", "https://pod.example/grants/x"],
    ["https://pod.example/gr%C3%A0nts/", "https://pod.example/gr%C3%A0nts/x"],
    ["https://pod.example/gr%c3%a0nts/", "https://pod.example/gr%C3%A0nts/x"],
    ["https://pod.example:443/grants?q#f", "https://pod.example/grants/x"],
  ])("%s reserves %s", (endpoint, target) => {
    expect(isCanonicalTarget(target)).toBe(true);
    expect(isReservedTarget(target, reservedTargets(storage(endpoint)))).toBe(true);
  });
  test("siblings of the endpoint are not reserved", () => {
    const reserved = reservedTargets(storage("https://pod.example/%67rants;v=1/"));
    expect(reserved).toEqual(["https://pod.example/grants"]);
    expect(isReservedTarget("https://pod.example/grantsx", reserved)).toBe(false);
    expect(isReservedTarget("https://pod.example/notes/", reserved)).toBe(false);
    expect(isReservedTarget("https://pod.example/~name/grants", reserved)).toBe(false);
    expect(isReservedTarget("https://pod.example/~/grants-old", reserved)).toBe(false);
    expect(isReservedTarget("https://elsewhere.example/~/grants", reserved)).toBe(false);
  });
});

describe("tilde aliases of advertised access services", () => {
  test.each([
    "grants",
    "requests",
  ] as const)("refuses %s aliases for grants, comments and approvals", async (kind) => {
    const s = await setup();
    const service = s[kind];
    const alias = service.replace("/root/", "/root/~/");
    const client = createAccessClient(s.options);
    for (const target of [
      service,
      alias,
      alias.slice(0, -1),
      `${alias}item`,
      alias.replace("~", "%7E"),
      alias.replace("~/", "~//"),
      alias.replace("~/", "~%2F"),
    ]) {
      await expect(setLwsGrants([s.target, target], [viewer], s.options)).rejects.toMatchObject({
        code: "unsupported",
      });
      await expect(
        setLwsGrants([s.target], [viewer], { ...s.options, commentsContainer: target }),
      ).rejects.toMatchObject({ code: "unsupported" });
      await expect(
        client.share(target, { agent: BOB, modes: ["write"] }, {}),
      ).rejects.toMatchObject({ code: "unsupported" });
    }
    expect(s.storage.listAll).not.toHaveBeenCalled();
    expect(s.storage.create).not.toHaveBeenCalled();
    const id = await s.ask([s.policy(), s.policy(BOB, [alias], ["read"])]);
    const entry = await s.find(id);
    expect(entry).toMatchObject({ status: "unreadable", reason: "reserved-target" });
    expect(await readLwsRequest(id, s.options)).toEqual(entry);
    await expect(decideLwsRequest(entry, { approve: true }, s.options)).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(s.storage.create).not.toHaveBeenCalled();
    expect(s.storage.delete).not.toHaveBeenCalled();
    const unrelated = `${s.storage.root}~/notes`;
    expect((await setLwsGrants([unrelated], [viewer], s.options)).applied).toEqual([unrelated]);
    expect((await client.grants(unrelated)).map((g) => g.agent)).toEqual([BOB]);
  });
});

describe("trailing-dot hosts are not requesters", () => {
  test.each([
    "https://www.w3.org./ns/solid/acp#PublicAgent",
    "https://id.example./bob",
  ])("%s is refused", (agent) => {
    expect(() => agentUrl(agent)).toThrow(TypeError);
  });
  test("the LWS listing refuses a trailing-dot class", async () => {
    const s = await setup();
    const entry = await s.find(
      await s.ask([s.policy("https://www.w3.org./ns/solid/acp#PublicAgent", [s.target])]),
    );
    expect(entry).toMatchObject({ status: "unreadable", reason: "agent-class" });
  });
});
