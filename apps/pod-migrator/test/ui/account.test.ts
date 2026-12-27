// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6

import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addRegistrations,
  addToProfile,
  arrived,
  missingFromProfile,
  movedRegistrations,
  newAddress,
  type Registration,
  readOldAccount,
} from "../../src/auth/account.js";
import type { MigrationPlan, MigrationResult, PodSide } from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { createPodHttp } from "../../src/engine/pod-http.js";

const client = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: client.create,
}));

const me = "https://id.inrupt.com/alice";
const old = "https://storage.inrupt.com/1111/";
const fresh = "https://alice.solidcommunity.net/";
const card = `${fresh}profile/card`;
const newMe = `${card}#me`;
const VCARD = "http://www.w3.org/2006/vcard/ns#";
const book = `${VCARD}AddressBook`;
const task = "http://www.w3.org/2005/01/wf/flow#Tracker";
const prefixes = `@prefix solid: <http://www.w3.org/ns/solid/terms#>. @prefix pim: <http://www.w3.org/ns/pim/space#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix vcard: <${VCARD}>.
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.\n`;

/** The old service: public and signed-in answers per address. */
function oldService(open: Record<string, string>, signedIn: Record<string, string> = {}) {
  const asked: string[] = [];
  const answer =
    (documents: Record<string, string>, refusal: number): typeof fetch =>
    async (input) => {
      const url = String(input);
      asked.push(url);
      const body = documents[url];
      return body === undefined
        ? new Response(null, { status: refusal })
        : new Response(prefixes + body, { headers: { "content-type": "text/turtle" } });
    };
  const reader = { publicFetch: answer(open, 401), fetch: answer({ ...open, ...signedIn }, 404) };
  const source: PodSide = {
    root: old,
    ownerWebId: me,
    http: createPodHttp({ root: old, fetch: reader.fetch }),
  };
  return { reader, source, asked };
}

describe("the old account", () => {
  it("reads name, photo and both lists through a PodSpaces extended profile", async () => {
    const { reader, source, asked } = oldService(
      {
        [me]: `<${me}> a foaf:Agent; pim:storage <${old}>; rdfs:seeAlso <${old}extendedProfile>, <https://elsewhere.example/me>.`,
      },
      {
        [`${old}extendedProfile`]: `<${me}> foaf:name "Alice"; vcard:hasPhoto <${old}photos/me.jpg>;
          solid:publicTypeIndex <${old}settings/public.ttl>; pim:preferencesFile <${old}settings/prefs.ttl>.`,
        [`${old}settings/prefs.ttl`]: `<${me}> solid:privateTypeIndex <${old}settings/private.ttl>, <${old}settings/public.ttl>.`,
        [`${old}settings/public.ttl`]: `<#1> a solid:TypeRegistration; solid:forClass <${book}>; solid:instance <${old}contacts/index.ttl#this>.`,
        [`${old}settings/private.ttl`]: `<#1> a solid:TypeRegistration; solid:forClass <${task}>; solid:instanceContainer <${old}tasks/>.
          <#2> a solid:TypeRegistration; solid:forClass "broken"; solid:instance "broken".`,
      },
    );
    expect(await readOldAccount(reader, source)).toEqual({
      name: "Alice",
      photo: `${old}photos/me.jpg`,
      registrations: [
        // The profile calls this list public, but only its owner can read it.
        {
          forClass: book,
          location: `${old}contacts/index.ttl#this`,
          folder: false,
          index: "private",
        },
        { forClass: task, location: `${old}tasks/`, folder: true, index: "private" },
      ],
    });
    // The sign-in goes to the old pod only, whatever the profile links to.
    expect(asked.every((url) => url === me || url.startsWith(old))).toBe(true);
  });

  const linked = {
    [me]: `<${me}> rdfs:seeAlso <${old}about>.`,
    [`${old}about`]: `<${me}> solid:publicTypeIndex <${old}lists/open>; solid:privateTypeIndex <${old}lists/open>.`,
    [`${old}lists/open`]: `<#1> a solid:TypeRegistration; solid:forClass <${book}>; solid:instance <${old}book>.`,
  };
  it.each([
    ["public", "everyone can read it and what leads to it", []],
    ["private", "only its owner can read it", [`${old}lists/open`]],
    ["private", "only its owner can read the document that names it", [`${old}about`]],
    ["private", "only its owner can read the account's own page", [me]],
  ])("calls a list %s when %s", async (index, _why, closed) => {
    const open = Object.entries(linked).filter(([url]) => !closed.includes(url));
    const { reader, source } = oldService(Object.fromEntries(open), linked);
    const { registrations } = await readOldAccount(reader, source);
    expect(registrations).toEqual([
      { forClass: book, location: `${old}book`, folder: false, index },
    ]);
  });

  it("calls a list private when it can't be asked who reads it, unless the person stopped", async () => {
    const { reader, source } = oldService(linked, linked);
    const { publicFetch } = reader;
    const stop = new AbortController();
    const offline: typeof fetch = async (input, init) => {
      if (input === `${old}lists/open`) throw new TypeError("offline");
      return publicFetch(input, init);
    };
    const read = () => readOldAccount({ ...reader, publicFetch: offline }, source, stop.signal);
    expect((await read()).registrations).toMatchObject([{ index: "private" }]);
    stop.abort(new Error("stop"));
    await expect(read()).rejects.toThrow();
  });

  it("finds a profile that says it is about the person, and offers nothing when lists are missing", async () => {
    const { reader, source } = oldService(
      { [me]: `<${old}about> foaf:primaryTopic <${me}>. <${old}other> foaf:primaryTopic <urn:x>.` },
      { [`${old}about`]: `<${me}> vcard:fn "Al"; solid:publicTypeIndex <${old}gone.ttl>.` },
    );
    expect(await readOldAccount(reader, source)).toEqual({ name: "Al", registrations: [] });
  });
});

const plan = {
  resources: [
    { sourceUrl: old, targetUrl: fresh, kind: "container" },
    { sourceUrl: `${old}tasks/`, targetUrl: `${fresh}tasks/`, kind: "container" },
    { sourceUrl: `${old}a:b`, targetUrl: `${fresh}a%3Ab`, kind: "resource" },
    { sourceUrl: `${old}empty/`, targetUrl: `${fresh}empty/`, kind: "container" },
  ],
} as unknown as MigrationPlan;
const result = (change: Partial<MigrationResult>) =>
  ({ copied: [], skipped: [], ...change }) as unknown as MigrationResult;

describe("where things are now", () => {
  const entry = (location: string, change: Partial<Registration> = {}): Registration => ({
    forClass: book,
    location,
    folder: location.endsWith("/"),
    index: "private",
    ...change,
  });
  it("keeps only places that move, once each, at their new address", () => {
    expect(newAddress(plan, `${old}a:b#it`)).toBe(`${fresh}a%3Ab#it`);
    expect(newAddress(plan, "https://elsewhere.example/")).toBeUndefined();
    const all = [
      entry(`${old}tasks/`),
      entry(`${old}tasks/`),
      entry(`${old}a:b#it`),
      entry("https://elsewhere.example/x"),
    ];
    expect(movedRegistrations(plan, all)).toEqual([
      entry(`${fresh}tasks/`),
      entry(`${fresh}a%3Ab#it`),
    ]);
    expect(movedRegistrations(plan, all, (url) => url === `${old}tasks/`)).toHaveLength(1);
  });
  it("knows what arrived", () => {
    expect(arrived(plan, result({ copied: [`${fresh}a%3Ab`] }), `${fresh}a%3Ab#it`)).toBe(true);
    expect(arrived(plan, result({}), `${fresh}a%3Ab#it`)).toBe(false);
    expect(arrived(plan, result({ copied: [`${fresh}tasks/1`] }), `${fresh}tasks/`)).toBe(true);
    expect(arrived(plan, result({}), `${fresh}empty/`)).toBe(true);
    expect(arrived(plan, result({ folders: [`${fresh}tasks/`] }), `${fresh}tasks/`)).toBe(true);
    expect(arrived(plan, result({ folders: [] }), `${fresh}empty/`)).toBe(false);
    expect(arrived(plan, result({}), `${fresh}unknown/`)).toBe(false);
    const file = plan.resources.find(({ targetUrl }) => targetUrl === `${fresh}a%3Ab`);
    const resumed = (reason: string) =>
      result({ skipped: [{ url: file?.sourceUrl as string, reason }] });
    expect(arrived(plan, resumed(reasons.already), `${fresh}a%3Ab#it`)).toBe(true);
    expect(arrived(plan, resumed(reasons.tooBig), `${fresh}a%3Ab#it`)).toBe(false);
    const skipped = (reason: string) => result({ skipped: [{ url: `${old}tasks/`, reason }] });
    expect(arrived(plan, skipped(reasons.already), `${fresh}tasks/`)).toBe(true);
    expect(arrived(plan, skipped(reasons.leftOut), `${fresh}tasks/`)).toBe(false);
  });
});

describe("the new account", () => {
  let storage: ReturnType<typeof createMemoryStorage>;
  const publicFetch = vi.fn<typeof fetch>();
  const account = { root: fresh, webId: newMe, fetch: vi.fn<typeof fetch>(), publicFetch };
  const put = (url: string, body: string) =>
    storage.write(url, prefixes + body, { contentType: "text/turtle", ifMatch: "*" });
  const text = async (url: string) => (await storage.read(url)).text();
  beforeEach(async () => {
    publicFetch.mockReset().mockResolvedValue(new Response(null, { status: 401 }));
    storage = createMemoryStorage({ root: fresh });
    client.create.mockReset().mockImplementation(async () => ({
      storage,
      features: storage.features,
    }));
    await put(
      card,
      `<${newMe}> solid:publicTypeIndex <${fresh}settings/publicTypeIndex.ttl>; pim:preferencesFile <${fresh}settings/prefs.ttl>.`,
    );
    await put(
      `${fresh}settings/prefs.ttl`,
      `<${newMe}> solid:privateTypeIndex <${fresh}settings/privateTypeIndex.ttl>.`,
    );
    await put(
      `${fresh}settings/publicTypeIndex.ttl`,
      `<> a solid:TypeIndex. <#there> a solid:TypeRegistration; solid:forClass <${task}>; solid:instance <${fresh}mine.ttl#it>.`,
    );
    await put(`${fresh}settings/privateTypeIndex.ttl`, "<> a solid:TypeIndex.");
  });
  const contacts: Registration = {
    forClass: book,
    location: `${fresh}contacts/index.ttl#this`,
    folder: false,
    index: "public",
  };
  const tasks: Registration = {
    forClass: task,
    location: `${fresh}tasks/`,
    folder: true,
    index: "private",
  };

  it("adds each place to the matching list and keeps what was there", async () => {
    const progress = vi.fn();
    expect(await addRegistrations(account, [contacts, tasks], { onProgress: progress })).toEqual({
      added: [contacts, tasks],
      failed: [],
    });
    expect(progress.mock.calls).toEqual([[1], [2]]);
    const open = await text(`${fresh}settings/publicTypeIndex.ttl`);
    const secret = await text(`${fresh}settings/privateTypeIndex.ttl`);
    expect(open).toContain("mine.ttl#it");
    expect(open).toContain("contacts/index.ttl#this");
    expect(open).not.toContain("tasks/");
    expect(secret).toContain("tasks/");
    expect(secret).not.toContain("contacts/");
  });

  it("puts no private place in a new list that everyone could read", async () => {
    const list = `${fresh}settings/privateTypeIndex.ttl`;
    const { etag } = await storage.head(list);
    await storage.delete(list, { ifMatch: etag as string });
    publicFetch.mockResolvedValue(new Response(null));
    expect(await addRegistrations(account, [tasks, contacts])).toEqual({
      added: [contacts],
      failed: [tasks],
    });
    publicFetch.mockResolvedValue(new Response(null, { status: 401 }));
    expect(await addRegistrations(account, [tasks])).toEqual({ added: [tasks], failed: [] });
  });

  it("puts no private place in a list that is there and that everyone can read", async () => {
    publicFetch.mockResolvedValue(new Response(null));
    expect(await addRegistrations(account, [tasks, contacts])).toEqual({
      added: [contacts],
      failed: [tasks],
    });
    expect(await text(`${fresh}settings/privateTypeIndex.ttl`)).not.toContain("tasks/");
  });

  it("reports what could not be added, and everything when the account cannot be reached", async () => {
    const foreign = { ...tasks, location: "https://elsewhere.example/tasks/" };
    expect(await addRegistrations(account, [foreign, contacts])).toEqual({
      added: [contacts],
      failed: [foreign],
    });
    client.create.mockRejectedValue(new Error("offline"));
    expect(await addRegistrations(account, [contacts])).toEqual({ added: [], failed: [contacts] });
    const stop = AbortSignal.abort(new Error("stop"));
    await expect(addRegistrations(account, [contacts], { signal: stop })).rejects.toThrow("stop");
  });

  const newSide = (
    body: string,
    webId = newMe,
  ): [Parameters<typeof missingFromProfile>[0], PodSide] => {
    const { reader } = oldService({ [card]: body });
    return [reader, { root: fresh, ownerWebId: webId, http: {} as PodSide["http"] }];
  };
  it("sees what the new profile lacks", async () => {
    expect(await missingFromProfile(...newSide(`<${newMe}> foaf:name "A".`))).toEqual({
      name: false,
      photo: true,
    });
    // A profile kept outside the new pod is not this app's to change.
    expect(await missingFromProfile(...newSide("", "https://id.example/a"))).toEqual({
      name: false,
      photo: false,
    });
  });

  it("adds a name and photo without touching the rest or a name that is there", async () => {
    const photo = `${fresh}me.jpg`;
    expect(await addToProfile(account, { name: "Alice", photo })).toBe(true);
    const first = await text(card);
    expect(first).toContain("Alice");
    expect(first).toContain("me.jpg");
    expect(first).toContain("publicTypeIndex");
    expect(await addToProfile(account, { name: "Other" })).toBe(true);
    expect(await text(card)).not.toContain("Other");
  });

  it("says when the profile could not be changed", async () => {
    vi.spyOn(storage, "patch").mockRejectedValue(new Error("refused"));
    expect(await addToProfile(account, { name: "Alice" })).toBe(false);
    const read = storage.readRdf.bind(storage);
    vi.spyOn(storage, "readRdf").mockImplementation(async (...args) => ({
      ...(await read(...args)),
      etag: null,
    }));
    expect(await addToProfile(account, { name: "Alice" })).toBe(false);
  });
});
