// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { NS } from "@jeswr/suite-vocab";
import { Writer } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTypeIndex, type TypeIndexOptions } from "./index.js";
import { createMemoryStorage as testingMemory } from "./testing.js";

const ROOT = "https://pod.example/alice/";
const WEBID = `${ROOT}profile/card#me`;
const UNNORMALIZED_WEBID = "https://POD.EXAMPLE:443/alice/profile/card#me";
const CARD = `${ROOT}profile/card`;
const CLASS = `${NS.POD_DOCS}Document`;
const LEGACY = "https://w3id.org/jeswr/pod-docs#Document";
const LOCATION = { container: `${ROOT}documents/` };
const IDX = `${ROOT}settings/privateTypeIndex.ttl`;
const PREF = `${ROOT}settings/prefs.ttl`;
const prefix = `@prefix solid: <${NS.SOLID}>. @prefix pim: <${NS.PIM}>. `;
const reg = (classIri = CLASS, target = LOCATION.container) =>
  `<#r> a solid:TypeRegistration; solid:forClass <${classIri}>; solid:instanceContainer <${target}>.`;
const fail = (code: ConstructorParameters<typeof StorageError>[0], status: number | null = null) =>
  new StorageError(code, { status, method: "GET", url: CARD });
async function put(storage: StorageClient, url: string, body: string, contentType = "text/turtle") {
  await storage.write(url, prefix + body, { contentType, ifMatch: "*" });
}
async function setup(card = "", more: Partial<TypeIndexOptions> = {}) {
  const storage = testingMemory({ root: ROOT });
  await put(storage, CARD, card);
  const index = createTypeIndex({ storage, features: storage.features, profile: WEBID, ...more });
  return { storage, index };
}
async function linkLegacy(storage: StorageClient, body = reg()) {
  await put(storage, CARD, `<${WEBID}> solid:privateTypeIndex <${IDX}>.`);
  await put(storage, IDX, `<> a solid:TypeIndex. ${body}`);
}

afterEach(() => vi.restoreAllMocks());

describe.each([
  ["instance", "instance", "résumé.ttl"],
  ["container", "instanceContainer", "résumé/"],
] as const)("normalized %s locations", (kind, predicate, path) => {
  it("recognizes existing raw RDF IRIs as idempotent registrations", async () => {
    const { storage, index } = await setup();
    const raw = `${ROOT}${path}`;
    await linkLegacy(
      storage,
      `<#r> a solid:TypeRegistration; solid:forClass <${CLASS}>; solid:${predicate} <${raw}>.`,
    );
    const encoded = new URL(raw).href;
    expect(await index.find(CLASS)).toEqual([encoded]);
    const before = await (await storage.read(IDX)).text();
    const write = vi.spyOn(storage, "writeRdf");
    const create = vi.spyOn(storage, "create");
    await index.register(CLASS, { [kind]: raw });
    await index.register(CLASS, { [kind]: encoded });
    expect(write).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(await (await storage.read(IDX)).text()).toBe(before);
  });

  it.each(["raw", "encoded"])("removes the original RDF IRI using a %s URL", async (form) => {
    const { storage, index } = await setup();
    const raw = `${ROOT}${path}`;
    await linkLegacy(
      storage,
      `<#unicode> a solid:TypeRegistration; solid:forClass <${CLASS}>; solid:${predicate} <${raw}>; <urn:annotation> "keep". ${reg()}`,
    );
    const encoded = new URL(raw).href;
    expect(await index.find(CLASS)).toEqual([encoded, LOCATION.container]);
    const write = vi.spyOn(storage, "writeRdf");
    await index.unregister(CLASS, { [kind]: form === "raw" ? raw : encoded });
    expect(write).toHaveBeenCalledTimes(1);
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    const { dataset } = await storage.readRdf(IDX);
    expect([...dataset].filter((quad) => quad.subject.value === `${IDX}#unicode`)).toMatchObject([
      { predicate: { value: "urn:annotation" }, object: { value: "keep" } },
    ]);
  });
});

describe("Solid discovery and bootstrap adversarial cases", () => {
  it("keeps named creates for adapters that handle ordinary settings files", async () => {
    const { storage, index } = await setup();
    const create = vi.spyOn(storage, "create");
    await index.register(CLASS, LOCATION);
    const documents = create.mock.calls.filter(([, body]) => body !== null);
    expect(documents.map(([, , options]) => [options?.name, options?.exactUrl])).toEqual([
      ["privateTypeIndex.ttl", undefined],
      ["prefs.ttl", undefined],
    ]);
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  });

  it.each([
    ["solid:privateTypeIndex", "index:old.ttl"],
    ["pim:preferencesFile", "preferences+old.ttl"],
  ])("creates missing %s at its exact linked URL", async (predicate, name) => {
    const url = `${ROOT}settings/${name}`;
    const { storage, index } = await setup(`<${WEBID}> ${predicate} <${url}>.`);
    await index.register(CLASS, LOCATION);
    expect((await storage.readRdf(url)).url).toBe(url);
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    const create = vi.spyOn(storage, "create");
    await index.register(CLASS, LOCATION);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])("keeps the lexical WebID for discovery via preferences (%s)", async (viaPrefs) => {
    const profile = `${CARD}#José`;
    const pointer = `<${profile}> solid:privateTypeIndex <${IDX}>.`;
    const { storage } = await setup(
      viaPrefs ? `<${profile}> pim:preferencesFile <${PREF}>.` : pointer,
    );
    if (viaPrefs) await put(storage, PREF, pointer);
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    const index = createTypeIndex({ storage, features: storage.features, profile });
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    await index.register(CLASS, LOCATION, { index: "public" });
    const { dataset } = await storage.readRdf(CARD);
    expect([...dataset].map((q) => q.subject.value)).toEqual([profile, profile]);
    expect(await index.find(CLASS, { sources: ["public"] })).toEqual([LOCATION.container]);
  });

  it.each([
    ["public", UNNORMALIZED_WEBID, "#me"],
    ["public", "https://POD.EXAMPLE:443/alice/profile/card", ""],
    ["private", `${ROOT}profilé/card#me`, "#me"],
    ["private", "https://POD.EXAMPLE:443/alice/profile/card#José", "#José"],
    ["public", `${CARD}#José`, "#Jos%C3%A9"],
  ] as const)("reuses the %s index linked from WebID %s via <%s>", async (visibility, profile, fragment) => {
    const storage = testingMemory({ root: ROOT });
    const card = new URL(profile);
    card.hash = "";
    const url = `${ROOT}settings/custom.ttl`;
    if (visibility === "private") {
      await put(storage, card.href, `<${fragment}> pim:preferencesFile <${PREF}>.`);
      await put(storage, PREF, `<${card.href}${fragment}> solid:privateTypeIndex <${url}>.`);
    } else {
      await put(storage, card.href, `<${fragment}> solid:publicTypeIndex <${url}>.`);
    }
    await put(storage, url, `<> a solid:TypeIndex. ${reg()}`);
    const index = createTypeIndex({ storage, features: storage.features, profile });
    const create = vi.spyOn(storage, "create");
    const write = vi.spyOn(storage, "writeRdf");
    expect(await index.findRegistrations(CLASS)).toEqual([
      { location: LOCATION.container, source: visibility },
    ]);
    await index.register(CLASS, LOCATION, { index: visibility });
    expect(create).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await index.unregister(CLASS, LOCATION, { index: visibility });
    expect(write.mock.calls.map(([target]) => target)).toEqual([url]);
    expect(await index.find(CLASS)).toEqual([]);
  });

  it("uses the relative WebID's resolved subject for new profile and preferences links", async () => {
    const { storage, index } = await setup("<#me> a <urn:Person>.");
    const client = createTypeIndex({
      storage,
      features: storage.features,
      profile: UNNORMALIZED_WEBID,
    });
    await client.register(CLASS, LOCATION);
    for (const url of [CARD, PREF]) {
      const { dataset } = await storage.readRdf(url);
      expect(new Set([...dataset].map((q) => q.subject.value))).toEqual(new Set([WEBID]));
    }
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  });

  it("prefers the exact WebID on each document without mixing subjects", async () => {
    const profile = UNNORMALIZED_WEBID;
    const { storage } = await setup(
      `<#me> solid:publicTypeIndex <${ROOT}public>. <${profile}> pim:preferencesFile <${PREF}>.`,
    );
    await put(
      storage,
      PREF,
      `<${WEBID}> solid:privateTypeIndex <${ROOT}other>. <${profile}> solid:privateTypeIndex <${IDX}>.`,
    );
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    const index = createTypeIndex({ storage, features: storage.features, profile });
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.findRegistrations(CLASS)).toEqual([
      { location: LOCATION.container, source: "private" },
    ]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD, PREF, IDX]);
  });

  it("checks resolved preferences links for conflicts with an exact legacy WebID", async () => {
    const profile = UNNORMALIZED_WEBID;
    const { storage } = await setup(
      `<${profile}> solid:privateTypeIndex <${IDX}>; pim:preferencesFile <${PREF}>.`,
    );
    await put(storage, PREF, `<${WEBID}> solid:privateTypeIndex <${ROOT}other>.`);
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    const index = createTypeIndex({ storage, features: storage.features, profile });
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(write).not.toHaveBeenCalled();
  });

  it("exports the public memory fixture and makes no request for an empty batch", async () => {
    expect(testingMemory).toBe(createMemoryStorage);
    const { storage, index } = await setup();
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.findAll([])).toEqual(new Map());
    expect(read).not.toHaveBeenCalled();
    await expect(index.listClasses()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("uses canonical and legacy registrations, tolerant multi-values and blank nodes", async () => {
    const { storage, index } = await setup();
    await linkLegacy(
      storage,
      `
      _:r a solid:TypeRegistration, "garbage"; solid:forClass <${LEGACY}>, "bad";
        solid:instance <${ROOT}one>, "bad", <https://foreign.example/secret>;
        solid:instanceContainer <${LOCATION.container}>, <javascript:alert(1)>.
      <#duplicate> a solid:TypeRegistration; solid:forClass <${CLASS}>; solid:instance <${ROOT}one>.
      <#other> a solid:TypeRegistration; solid:forClass <urn:other>; solid:instance <${ROOT}other>.
    `,
    );
    expect(await index.find(CLASS)).toEqual([`${ROOT}one`, LOCATION.container]);
    expect(await index.find(LEGACY)).toEqual([`${ROOT}one`, LOCATION.container]);
    await index.register(CLASS, LOCATION);
    const write = vi.spyOn(storage, "writeRdf");
    await index.register(CLASS, LOCATION);
    expect(write).not.toHaveBeenCalled();
  });

  it("shares duplicate document pointers across public/private/preferences", async () => {
    const { storage, index } = await setup(
      `<${WEBID}> solid:publicTypeIndex <${IDX}>, <${IDX}#alias>; solid:privateTypeIndex <${IDX}>; pim:preferencesFile <${CARD}>.`,
    );
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD, IDX]);
  });

  it("ignores foreign and malformed pointers without fetching them", async () => {
    const { storage, index } = await setup(
      `<${WEBID}> solid:publicTypeIndex <https://foreign.example/index>, "bad"; pim:preferencesFile <https://foreign.example/prefs>.`,
    );
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.find(CLASS)).toEqual([]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD]);
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION, { index: "public" })).rejects.toMatchObject({
      code: "scope",
      url: ROOT,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("drops missing linked index/preferences documents", async () => {
    const { index } = await setup(
      `<${WEBID}> solid:publicTypeIndex <${ROOT}absent>; pim:preferencesFile <${PREF}>.`,
    );
    expect(await index.find(CLASS)).toEqual([]);
  });

  it.each(["find", "register"])("does not create a missing profile (%s)", async (method) => {
    const { storage, index } = await setup();
    await storage.delete(CARD, { ifMatch: (await storage.head(CARD)).etag as string });
    const create = vi.spyOn(storage, "create");
    await expect(
      method === "find" ? index.find(CLASS) : index.register(CLASS, LOCATION),
    ).rejects.toMatchObject({ code: "not-found" });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["forbidden", 403],
    ["unauthenticated", 401],
    ["not-found", 410],
    ["network", null],
    ["not-rdf", null],
  ] as const)("never treats %s/%s as absence", async (code, status) => {
    const { storage, index } = await setup(`<${WEBID}> pim:preferencesFile <${PREF}>.`);
    const original = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, opts) => {
      if (url === PREF) throw fail(code, status);
      return original(url, opts);
    });
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code, status });
    await expect(index.find(CLASS)).rejects.toMatchObject({ code, status });
    expect(create).not.toHaveBeenCalled();
  });

  it("preserves existing unlinked preferences and adopts a pre-existing default index", async () => {
    const { storage, index } = await setup();
    await put(storage, PREF, `<${WEBID}> <urn:setting> "keep".`);
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    const create = vi.spyOn(storage, "create");
    await index.register(CLASS, LOCATION);
    expect(create).not.toHaveBeenCalled();
    expect(await (await storage.read(PREF)).text()).toContain("keep");
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  });

  it("repairs a missing linked preferences document and missing public index", async () => {
    const { storage, index } = await setup(
      `<${WEBID}> pim:preferencesFile <${PREF}>; solid:publicTypeIndex <${ROOT}settings/public.ttl>.`,
    );
    await index.register(CLASS, LOCATION);
    await index.register(CLASS, { instance: `${ROOT}one` }, { index: "public" });
    expect(await index.find(CLASS)).toEqual([LOCATION.container, `${ROOT}one`]);
    expect(await (await storage.read(`${ROOT}settings/public.ttl`)).text()).toContain(
      "ListedDocument",
    );
  });

  it("does not overwrite a conflicting default-path document", async () => {
    const { storage, index } = await setup();
    await put(storage, IDX, '<> <urn:unrelated> "keep".');
    const create = vi.spyOn(storage, "create");
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(create).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    null,
    "*",
    'W/"weak"',
    '"one", "two"',
  ])("requires an observed strong ETag (%s)", async (etag) => {
    const { storage, index } = await setup();
    await linkLegacy(storage);
    const original = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, opts) => ({
      ...(await original(url, opts)),
      etag,
    }));
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.register("urn:another", LOCATION)).rejects.toMatchObject({
      code: "precondition-required",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("conditionally re-reads and merges an intervening registration on 412", async () => {
    const { storage, index } = await setup();
    await linkLegacy(storage, "");
    const original = storage.writeRdf;
    const write = vi
      .spyOn(storage, "writeRdf")
      .mockImplementationOnce(async (url, dataset, opts) => {
        await put(
          storage,
          IDX,
          `<> a solid:TypeIndex. <#concurrent> a solid:TypeRegistration; solid:forClass <urn:concurrent>; solid:instance <${ROOT}concurrent>.`,
        );
        return original(url, dataset, opts);
      });
    await index.register(CLASS, LOCATION);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[0]?.[2].ifMatch).not.toBe(write.mock.calls[1]?.[2].ifMatch);
    expect(await index.find("urn:concurrent")).toEqual([`${ROOT}concurrent`]);
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  });

  it("reports an abort during a 412 as the abort, without retrying", async () => {
    const { storage, index } = await setup();
    await linkLegacy(storage, "");
    const controller = new AbortController();
    const reason = new Error("stop");
    const write = vi.spyOn(storage, "writeRdf").mockImplementation(async () => {
      controller.abort(reason);
      throw fail("precondition-failed", 412);
    });
    await expect(
      index.register(CLASS, LOCATION, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "network", retryable: false, cause: reason });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("reconciles concurrent creates without duplicate registrations", async () => {
    const { index } = await setup();
    await Promise.all([index.register(CLASS, LOCATION), index.register(CLASS, LOCATION)]);
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  });

  it("bounds repeated precondition failures and propagates non-storage failures", async () => {
    const { storage, index } = await setup();
    await linkLegacy(storage, "");
    const write = vi.spyOn(storage, "writeRdf").mockRejectedValue(fail("precondition-failed", 412));
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(write).toHaveBeenCalledTimes(3);
    write.mockRejectedValueOnce(new Error("transport failed"));
    await expect(index.register(CLASS, LOCATION)).rejects.toThrow("transport failed");
  });

  it.each([
    `<${WEBID}> solid:privateTypeIndex <${IDX}>, <${ROOT}second>.`,
    `<${WEBID}> pim:preferencesFile <${PREF}>, <${ROOT}second>.`,
  ])("refuses ambiguous write destinations", async (card) => {
    const { index, storage } = await setup(card);
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    `<${WEBID}> solid:privateTypeIndex "bad".`,
    `<${WEBID}> pim:preferencesFile <https://foreign.example/prefs>.`,
  ])("rejects malformed write pointers", async (card) => {
    const { index } = await setup(card);
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "scope" });
  });

  it("refuses query-bearing mutation documents", async () => {
    const { index } = await setup(`<${WEBID}> solid:privateTypeIndex <${IDX}?query=yes>.`);
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "bad-request" });
  });

  it.each([
    null,
    { write: false, control: true },
    { write: true, control: false },
  ])("requires known root Write and Control for bootstrap (%j)", async (allow) => {
    const { index, storage } = await setup();
    const original = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, opts) => ({
      ...(await original(url, opts)),
      allow: allow as never,
    }));
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
    expect(create).not.toHaveBeenCalled();
  });

  describe("a root whose HEAD does not show the session's own access", () => {
    const Owner = { read: true, append: true, write: true, control: true };
    const Listed = { ...Owner, append: false, write: false, control: false };
    /** `access` answers the root's access document; `root` and `settings` are their own `allow`. */
    async function listed(
      access: unknown,
      {
        root = null,
        settings = Owner,
        document = `${ROOT}.acl`,
        ownerOnlyInside,
      }: {
        root?: unknown;
        settings?: unknown;
        document?: string;
        ownerOnlyInside?: TypeIndexOptions["ownerOnlyInside"];
      } = {},
    ) {
      const made = await setup("", ownerOnlyInside && { ownerOnlyInside });
      const original = made.storage.head;
      vi.spyOn(made.storage, "head").mockImplementation(async (url, opts) => {
        if (url === document) {
          if (access instanceof Error) throw access;
          return { ...(await original(ROOT, opts)), url, allow: access as never };
        }
        const head = await original(url, opts);
        if (url === `${ROOT}settings/`) return { ...head, allow: settings as never };
        if (url !== ROOT) return head;
        const links = new Map([["acl", [{ target: document, params: {} }]]]);
        return { ...head, allow: root as never, links };
      });
      return { ...made, create: vi.spyOn(made.storage, "create") };
    }

    it("bootstraps when the root's access document shows Write and Control", async () => {
      const { index } = await listed(Owner);
      await index.register(CLASS, LOCATION);
      expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    });

    it.each([
      ["shows no Control", { ...Owner, control: false }, {}],
      ["reports no access", null, {}],
      ["is unreadable", fail("forbidden", 403), {}],
      ["is missing", fail("not-found", 404), {}],
      ["is outside the storage", Owner, { document: "https://other.example/.acl" }],
      ["would contradict the root's own answer", Owner, { root: Listed }],
    ])("creates nothing when that document %s", async (_name, access, more) => {
      const { index, create } = await listed(access, more);
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
      expect(create).not.toHaveBeenCalled();
    });

    it("does not read a failing server as a refusal", async () => {
      const { index } = await listed(fail("unavailable" as never, 503));
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ status: 503 });
    });

    it("creates no private document where the root passes its public access on", async () => {
      const { index, storage, create } = await listed(Owner, { settings: null });
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
      expect(create.mock.calls.map(([parent]) => parent)).toEqual([ROOT]);
      await expect(storage.head(`${ROOT}settings/prefs.ttl`)).rejects.toMatchObject({
        status: 404,
      });
      await index.register(CLASS, LOCATION, { index: "public" });
      expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    });

    it("creates no preferences there either, beside an index that already exists", async () => {
      const { index, storage, create } = await listed(Owner, { settings: null });
      const existing = `${ROOT}settings/privateTypeIndex.ttl`;
      await put(storage, existing, `<> a solid:TypeIndex. ${reg()}`);
      create.mockClear();
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
      expect(create).not.toHaveBeenCalled();
    });

    describe("on a server that reports access nowhere, as with ACP", () => {
      const silent = { root: null, settings: null };

      it("asks the caller about the root and the settings folder, and then creates", async () => {
        const ownerOnlyInside = vi.fn(async () => true);
        const { index } = await listed(null, { ...silent, ownerOnlyInside });
        await index.register(CLASS, LOCATION);
        expect(await index.find(CLASS)).toEqual([LOCATION.container]);
        const asked = ownerOnlyInside.mock.calls as unknown as [string, AbortSignal][];
        expect(new Set(asked.map(([url]) => url))).toEqual(new Set([ROOT, `${ROOT}settings/`]));
        expect(asked.every(([, signal]) => signal instanceof AbortSignal)).toBe(true);
        // Rules may already wait for a private document under its own name.
        const documents = (ownerOnlyInside.mock.calls as unknown as string[][])
          .filter(([url]) => url !== ROOT)
          .map((call) => call[2]);
        expect(new Set(documents)).toEqual(new Set([PREF, `${ROOT}settings/privateTypeIndex.ttl`]));
      });

      it.each([
        ["no", false],
        ["something that is not a plain yes", { private: false }],
      ])("creates nothing when the caller answers %s about the root", async (_name, answer) => {
        const ownerOnlyInside = async () => answer as boolean;
        const { index, create } = await listed(null, { ...silent, ownerOnlyInside });
        await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
        expect(create).not.toHaveBeenCalled();
      });

      it("creates no private document when only the settings folder is open to others", async () => {
        const ownerOnlyInside = async (url: string) => url === ROOT;
        const { index, create } = await listed(null, { ...silent, ownerOnlyInside });
        await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
        expect(create.mock.calls.map(([parent]) => parent)).toEqual([ROOT]);
      });

      it.each([503, 401])("rejects with what the caller's check throws (%i)", async (status) => {
        const ownerOnlyInside = async () => {
          throw fail("unavailable" as never, status);
        };
        const { index, create } = await listed(null, { ...silent, ownerOnlyInside });
        await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ status });
        expect(create).not.toHaveBeenCalled();
      });

      it.each([
        ["the root", Owner, { root: Listed, settings: Owner }],
        ["the root's access document", { ...Owner, control: false }, silent],
        ["the settings folder", Owner, { root: null, settings: Listed }],
      ])("never lets the caller overrule what the server says of %s", async (_n, access, more) => {
        const ownerOnlyInside = vi.fn(async () => true);
        const { index } = await listed(access, { ...more, ownerOnlyInside });
        await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
        expect(ownerOnlyInside).not.toHaveBeenCalled();
      });

      it("does not ask when the root's access document cannot be read", async () => {
        const ownerOnlyInside = vi.fn(async () => true);
        const denied = fail("forbidden", 403);
        const { index } = await listed(denied, { ...silent, ownerOnlyInside });
        await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
        expect(ownerOnlyInside).not.toHaveBeenCalled();
      });
    });
  });

  describe("a session that signs every request, so that it always sees its own access", () => {
    const header = (value: string) => new Response(null, { headers: { "wac-allow": value } });
    const secret = async (storage: StorageClient) =>
      (await Promise.all([IDX, PREF].map((url) => storage.head(url).catch(() => undefined))))
        .filter((found) => found !== undefined)
        .map(({ url }) => url);

    it.each([
      ["answers without a sign-in", { publicFetch: async () => new Response(null) }],
      [
        "says that everyone reads it",
        { fetch: async () => header('user="read write",public="read"') },
      ],
    ])("takes a private document away that %s, before it holds anything", async (_name, more) => {
      const { storage, index } = await setup("", more);
      const written: string[] = [];
      const create = storage.create;
      vi.spyOn(storage, "create").mockImplementation(async (parent, body, options) => {
        written.push(String(body));
        return create(parent, body, options);
      });
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
      expect(written.join()).not.toContain("documents/");
      expect(await secret(storage)).toEqual([]);
      // What is meant for everyone is still fine.
      await index.register(CLASS, LOCATION, { index: "public" });
      expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    });

    it("takes only the preferences away where only they are open", async () => {
      const publicFetch: typeof fetch = async (url) =>
        new Response(null, { status: url === PREF ? 200 : 401 });
      const { storage, index } = await setup("", { publicFetch });
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
      expect(await secret(storage)).toEqual([IDX]);
      expect(await index.find(CLASS)).toEqual([]);
    });

    it.each([
      ["nobody else gets in", { publicFetch: async () => new Response(null, { status: 401 }) }],
      [
        "only the owner reads",
        { fetch: async () => header('user="read write control",public=""') },
      ],
      ["no such header is sent", { fetch: async () => new Response(null) }],
      [
        "the header can't be asked for",
        {
          fetch: async () => {
            throw new TypeError("offline");
          },
        },
      ],
    ])("fills both documents when %s", async (_name, more) => {
      const { storage, index } = await setup("", more);
      await index.register(CLASS, LOCATION);
      expect(await secret(storage)).toEqual([IDX, PREF]);
      expect(await index.findRegistrations(CLASS)).toEqual([
        { location: LOCATION.container, source: "private" },
      ]);
    });

    it("removes nothing it can't tell from what someone else wrote", async () => {
      const publicFetch = async () => new Response(null);
      const { storage, index } = await setup("", { publicFetch });
      const head = storage.head;
      vi.spyOn(storage, "head").mockImplementation(async (url, options) => ({
        ...(await head(url, options)),
        etag: null,
      }));
      await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
      expect(await (await storage.read(IDX)).text()).not.toContain("documents/");
    });

    it("creates nothing to keep when it can't be asked who reads it", async () => {
      const publicFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline"));
      const { storage, index } = await setup("", { publicFetch });
      await expect(index.register(CLASS, LOCATION)).rejects.toThrow("offline");
      expect(publicFetch).toHaveBeenCalledExactlyOnceWith(
        IDX,
        expect.objectContaining({ method: "HEAD", credentials: "omit", redirect: "manual" }),
      );
      expect(await secret(storage)).toEqual([]);
    });

    it("takes its blank back also when the person stops during the check", async () => {
      const stop = new AbortController();
      const publicFetch = async () => {
        stop.abort();
        throw new TypeError("aborted");
      };
      const { storage, index } = await setup("", { publicFetch });
      const remove = vi.spyOn(storage, "delete");
      await expect(index.register(CLASS, LOCATION, { signal: stop.signal })).rejects.toThrow();
      expect(remove.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
      expect(await secret(storage)).toEqual([]);
    });

    it.each([
      "is open",
      "can't be checked",
    ])("never fills a blank that an earlier try left behind, when it %s", async (why) => {
      const publicFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline"));
      const { storage, index } = await setup("", { publicFetch });
      const remove = vi.spyOn(storage, "delete").mockRejectedValue(fail("network"));
      await expect(index.register(CLASS, LOCATION)).rejects.toThrow("offline");
      expect(await secret(storage)).toEqual([IDX]);
      remove.mockRestore();
      if (why === "is open") publicFetch.mockResolvedValue(new Response(null));
      await expect(index.register(CLASS, LOCATION)).rejects.toThrow();
      // It is not known to be this app's any more, so it stays, and stays empty.
      expect(await (await storage.read(IDX)).text()).not.toContain("documents/");
      publicFetch.mockResolvedValue(new Response(null, { status: 401 }));
      await index.register(CLASS, LOCATION);
      expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    });

    describe("documents that are there already", () => {
      const linked = async (more: Partial<TypeIndexOptions>) => {
        const made = await setup(`<${WEBID}> pim:preferencesFile <${PREF}>.`, more);
        await put(made.storage, PREF, `<${WEBID}> solid:privateTypeIndex <${IDX}>.`);
        await put(made.storage, IDX, "<> a solid:TypeIndex.");
        return made;
      };
      it.each([
        ["an open list", IDX, 200],
        ["open preferences", PREF, 206],
        ["a list whose server fails", IDX, 500],
        ["preferences that lead elsewhere", PREF, 302],
      ])("get nothing private with %s", async (_name, open, status) => {
        const publicFetch = vi.fn<typeof fetch>(
          async (url) => new Response(null, { status: url === open ? status : 403 }),
        );
        const { storage, index } = await linked({ publicFetch });
        const write = vi.spyOn(storage, "writeRdf");
        await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
        expect(write).not.toHaveBeenCalled();
        expect(await secret(storage)).toEqual([IDX, PREF]);
        // What is meant for everyone needs no such check.
        publicFetch.mockClear();
        await index.register(CLASS, LOCATION, { index: "public" });
        expect(publicFetch).not.toHaveBeenCalled();
      });

      it("are asked for once, and only when something is added", async () => {
        const publicFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
        const { storage, index } = await linked({ publicFetch });
        const write = storage.writeRdf;
        const spy = vi.spyOn(storage, "writeRdf").mockImplementationOnce(async () => {
          throw fail("precondition-failed", 412);
        });
        spy.mockImplementation(write);
        await index.register(CLASS, LOCATION);
        expect(publicFetch.mock.calls.map(([url]) => url)).toEqual([IDX, PREF]);
        publicFetch.mockResolvedValue(new Response(null));
        await index.register(CLASS, LOCATION);
        // Taking something out of an open list is always right.
        await index.unregister(CLASS, LOCATION);
        expect(publicFetch).toHaveBeenCalledTimes(2);
        expect(await index.find(CLASS)).toEqual([]);
      });

      it("checks a list that the profile itself leads to, not the profile", async () => {
        const publicFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
        const { storage, index } = await setup("", { publicFetch });
        await linkLegacy(storage, "");
        await index.register(CLASS, LOCATION);
        expect(publicFetch.mock.calls.map(([url]) => url)).toEqual([IDX]);
      });

      it("are written as before without a way to ask", async () => {
        const { index } = await linked({ fetch: async () => header('public="read"') });
        await index.register(CLASS, LOCATION);
        expect(await index.find(CLASS)).toEqual([LOCATION.container]);
      });
    });
  });

  it.each([
    "forbidden",
    "not-found",
  ] as const)("does not create unsafe/unreadable linked parents (%s)", async (code) => {
    const { index, storage } = await setup(
      `<${WEBID}> solid:publicTypeIndex <${ROOT}arbitrary/index.ttl>.`,
    );
    const original = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, opts) => {
      if (url === `${ROOT}arbitrary/`) throw fail(code, code === "not-found" ? 404 : 403);
      return original(url, opts);
    });
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION, { index: "public" })).rejects.toMatchObject({
      code,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("avoids collision with an existing registration subject", async () => {
    const { storage, index } = await setup();
    await linkLegacy(storage, '<#registration-taken> <urn:annotation> "keep".');
    const random = vi
      .spyOn(crypto, "randomUUID")
      .mockReturnValueOnce("taken")
      .mockReturnValueOnce("free");
    await index.register(CLASS, LOCATION);
    expect(random).toHaveBeenCalledTimes(2);
    expect(await (await storage.read(IDX)).text()).toContain("keep");
  });

  it("propagates serialization failures during a confirmed create", async () => {
    const { index } = await setup();
    vi.spyOn(Writer.prototype, "end").mockImplementationOnce(function (callback) {
      callback(new Error("serialization"), "");
      return this;
    });
    await expect(index.register(CLASS, LOCATION)).rejects.toThrow("serialization");
  });

  it("ignores named-graph registrations on read and refuses to rewrite named graphs", async () => {
    const { storage, index } = await setup(`<${WEBID}> solid:privateTypeIndex <${IDX}>.`);
    await put(storage, IDX, `<> a solid:TypeIndex. <urn:graph> { ${reg()} }`, "application/trig");
    expect(await index.find(CLASS)).toEqual([]);
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "not-rdf" });
  });

  it("bounds discovered documents including preferences, without silent truncation", async () => {
    const { index, storage } = await setup(
      `<${WEBID}> solid:publicTypeIndex ${Array.from({ length: 64 }, (_, i) => `<${ROOT}index-${i}>`).join(", ")}.`,
    );
    const read = vi.spyOn(storage, "readRdf");
    await expect(index.find(CLASS)).rejects.toMatchObject({ code: "invalid-response" });
    expect(read).toHaveBeenCalledTimes(64);
  });

  it("bounds matching results at 10,000", async () => {
    const { storage, index } = await setup();
    await linkLegacy(
      storage,
      `<#r> a solid:TypeRegistration; solid:forClass <${CLASS}>; solid:instance ${Array.from({ length: 10_001 }, (_, i) => `<${ROOT}r-${i}>`).join(", ")}.`,
    );
    await expect(index.find(CLASS)).rejects.toMatchObject({ code: "invalid-response" });
  });
});

describe("exact unregistration", () => {
  it.each([
    "missing",
    "empty",
    "matching",
  ])("unregisters a legacy private index with %s preferences", async (state) => {
    const { storage, index } = await setup(
      `<${WEBID}> solid:privateTypeIndex <${IDX}>; pim:preferencesFile <${PREF}>.`,
    );
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    if (state !== "missing")
      await put(
        storage,
        PREF,
        state === "matching" ? `<${WEBID}> solid:privateTypeIndex <${IDX}#alias>.` : "",
      );
    const write = vi.spyOn(storage, "writeRdf");
    await index.unregister(CLASS, LOCATION);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0]).toBe(IDX);
    expect(await index.find(CLASS)).toEqual([]);
  });

  it.each([
    false,
    true,
  ])("rejects distinct legacy/preferences private indexes before writing (legacy match: %s)", async (legacyMatch) => {
    const otherIndex = `${ROOT}settings/other-private.ttl`;
    const { storage, index } = await setup(
      `<${WEBID}> solid:privateTypeIndex <${IDX}>; pim:preferencesFile <${PREF}>.`,
    );
    await put(storage, IDX, legacyMatch ? reg() : "");
    await put(storage, PREF, `<${WEBID}> solid:privateTypeIndex <${otherIndex}>.`);
    await put(storage, otherIndex, reg());
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    const write = vi.spyOn(storage, "writeRdf");
    const create = vi.spyOn(storage, "create");
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(write).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  });

  it.each([
    '"bad"',
    "<https://foreign.example/private-index>",
  ])("rejects unsafe preferences index pointers despite a legacy pointer (%s)", async (pointer) => {
    const { storage, index } = await setup(
      `<${WEBID}> solid:privateTypeIndex <${IDX}>; pim:preferencesFile <${PREF}>.`,
    );
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    await put(storage, PREF, `<${WEBID}> solid:privateTypeIndex ${pointer}.`);
    const read = vi.spyOn(storage, "readRdf");
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({ code: "scope" });
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD, PREF]);
    expect(write).not.toHaveBeenCalled();
  });

  it("propagates unreadable preferences before editing a legacy private index", async () => {
    const { storage, index } = await setup(
      `<${WEBID}> solid:privateTypeIndex <${IDX}>; pim:preferencesFile <${PREF}>.`,
    );
    await put(storage, IDX, `<> a solid:TypeIndex. ${reg()}`);
    const original = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url, opts) => {
      if (url === PREF) throw fail("forbidden", 403);
      return original(url, opts);
    });
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    "bare",
    "missing-prefs",
    "prefs-no-index",
    "missing-index",
  ])("does not bootstrap when unregistering (%s)", async (state) => {
    const card = state === "bare" ? "" : `<${WEBID}> pim:preferencesFile <${PREF}>.`;
    const { storage, index } = await setup(card);
    if (state === "prefs-no-index") await put(storage, PREF, "");
    if (state === "missing-index")
      await put(storage, PREF, `<${WEBID}> solid:privateTypeIndex <${IDX}>.`);
    const create = vi.spyOn(storage, "create");
    await index.unregister(CLASS, LOCATION);
    await index.unregister(CLASS, LOCATION, { index: "public" });
    expect(create).not.toHaveBeenCalled();
  });

  it("removes matching instances/containers, retains annotations, and avoids no-op writes", async () => {
    const { storage, index } = await setup();
    await linkLegacy(
      storage,
      `_:r a solid:TypeRegistration; solid:forClass <${LEGACY}>; solid:instance <${ROOT}one>; <urn:annotation> "keep". ${reg()}`,
    );
    await index.unregister(CLASS, { instance: `${ROOT}one` });
    expect(await index.find(CLASS)).toEqual([LOCATION.container]);
    expect(await (await storage.read(IDX)).text()).toContain("keep");
    await index.unregister(CLASS, LOCATION);
    const write = vi.spyOn(storage, "writeRdf");
    await index.unregister(CLASS, LOCATION);
    expect(write).not.toHaveBeenCalled();
    expect(await index.find(CLASS)).toEqual([]);
  });

  it.each([
    `solid:forClass <${CLASS}>, <urn:other>; solid:instanceContainer <${LOCATION.container}>`,
    `solid:forClass <${CLASS}>; solid:instanceContainer <${LOCATION.container}>, <${ROOT}other/>`,
  ])("refuses ambiguous registration removal", async (content) => {
    const { storage, index } = await setup();
    await linkLegacy(storage, `<#r> a solid:TypeRegistration; ${content}.`);
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("mutating only verified index documents", () => {
  it.each([
    "privateTypeIndex",
    "publicTypeIndex",
    "preferencesFile",
  ])("rejects auxiliary URLs in %s before fetching or writing the document", async (predicate) => {
    const auxiliary = `${ROOT}settings/policy.%61cl`;
    const property = predicate === "preferencesFile" ? `pim:${predicate}` : `solid:${predicate}`;
    const { storage, index } = await setup(`<${WEBID}> ${property} <${auxiliary}>.`);
    const read = vi.spyOn(storage, "readRdf");
    const write = vi.spyOn(storage, "writeRdf");
    const create = vi.spyOn(storage, "create");
    await expect(
      index.register(CLASS, LOCATION, {
        index: predicate === "publicTypeIndex" ? "public" : "private",
      }),
    ).rejects.toMatchObject({ code: "invalid-response" });
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD]);
    expect(write).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    "acl",
    "describedby",
    "linkset",
  ])("rejects an index advertised as %s despite its RDF type", async (rel) => {
    const { storage, index } = await setup();
    await linkLegacy(storage);
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, opts) => {
      const result = await head(url, opts);
      if (url === `${ROOT}settings/`) result.links.set(rel, [{ target: IDX, params: {} }]);
      return result;
    });
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({
      code: "invalid-response",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("rejects a preferences pointer to an advertised opaque ACL before bootstrap", async () => {
    const { storage, index } = await setup(`<${WEBID}> pim:preferencesFile <${PREF}>.`);
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, opts) => {
      const result = await head(url, opts);
      if (url === CARD) result.links.set("acl", [{ target: PREF, params: {} }]);
      return result;
    });
    const write = vi.spyOn(storage, "writeRdf");
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({
      code: "invalid-response",
    });
    expect(write).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses to add or remove entries from a linked document typed only on a different subject", async () => {
    const { storage, index } = await setup(`<${WEBID}> solid:privateTypeIndex <${IDX}>.`);
    await put(storage, IDX, `<#other> a solid:TypeIndex. ${reg()}`);
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    await expect(index.unregister(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(write).not.toHaveBeenCalled();
  });

  it("lets callers catch an out-of-storage Solid profile and use a conventional container", async () => {
    const { storage } = await setup();
    const read = vi.spyOn(storage, "read");
    const head = vi.spyOn(storage, "head");
    const fallback = LOCATION.container;
    let location: string = fallback;
    try {
      const index = createTypeIndex({
        storage,
        features: storage.features,
        profile: "https://id.example/me#id",
      });
      location = (await index.find(CLASS))[0] ?? fallback;
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "scope") throw error;
    }
    expect(location).toBe(fallback);
    expect(read).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalled();
  });
});

it("refuses a mutation if RDF is returned for a different document than the one checked", async () => {
  const { storage, index } = await setup();
  await linkLegacy(storage);
  const read = storage.readRdf;
  vi.spyOn(storage, "readRdf").mockImplementation(async (url, opts) => {
    const result = await read(url, opts);
    return url === IDX ? { ...result, url: `${ROOT}settings/.acl` } : result;
  });
  const write = vi.spyOn(storage, "writeRdf");
  await expect(index.register(CLASS, { instance: `${ROOT}new` })).rejects.toMatchObject({
    code: "invalid-response",
  });
  expect(write).not.toHaveBeenCalled();
});

it("never probes a parent outside storage for the slashless root alias", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 404 }));
  const storage = createSolidBackend({ root: ROOT, fetch });
  const index = createTypeIndex({
    storage,
    features: storage.features,
    profile: `${ROOT.slice(0, -1)}#me`,
  });
  await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "not-found" });
  expect(fetch.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
    [ROOT, "HEAD"],
    [ROOT, "GET"],
  ]);
});

it("propagates a parent access failure that started after the destination was checked", async () => {
  const { storage, index } = await setup();
  await put(storage, IDX, "");
  await storage.delete(IDX, { ifMatch: (await storage.head(IDX)).etag as string });
  const head = storage.head;
  vi.spyOn(storage, "head").mockImplementation(async (url, opts) => {
    if (url === `${ROOT}settings/` && !opts?.revalidate) throw fail("forbidden", 403);
    return head(url, opts);
  });
  const create = vi.spyOn(storage, "create");
  await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
  expect(create).not.toHaveBeenCalled();
});

// mashlib 3.1.2 (solid-logic 6.2.0) keeps both links in preferences.
describe("SolidOS preferences and the two index documents", () => {
  const listed = `${ROOT}settings/custom-public.ttl`;
  const card = `<#me> pim:preferencesFile <${PREF}>.`;
  const both = `<${WEBID}> solid:publicTypeIndex <${listed}>; solid:privateTypeIndex <${IDX}>.`;

  it("finds an index listed in preferences when the card has no public pointer", async () => {
    const { index, storage } = await setup(card);
    await put(storage, PREF, both);
    await put(storage, listed, `<> a solid:TypeIndex, solid:ListedDocument. ${reg()}`);
    expect(await index.findRegistrations(CLASS)).toEqual([
      { location: LOCATION.container, source: "public" },
    ]);
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.find(CLASS, { sources: ["public"] })).toEqual([]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD]);
  });

  it("uses the existing public document rather than making a second one", async () => {
    const { index, storage } = await setup(card);
    await put(storage, PREF, both);
    await put(storage, listed, `<> a solid:TypeIndex, solid:ListedDocument. ${reg()}`);
    const before = (await storage.readRdf(listed)).dataset;
    const create = vi.spyOn(storage, "create");
    const location = { instance: `${ROOT}one` };
    await index.register(CLASS, location, { index: "public" });
    expect(create).not.toHaveBeenCalled();
    const after = (await storage.readRdf(listed)).dataset;
    for (const quad of before) expect(after.has(quad)).toBe(true);
    expect(after.size).toBe(before.size + 3);
    await index.unregister(CLASS, location, { index: "public" });
    expect((await storage.readRdf(listed)).dataset.size).toBe(before.size);
  });

  it("does not treat a public pointer in preferences as private via another link", async () => {
    const { index, storage } = await setup(
      `${card} <#me> solid:privateTypeIndex <${listed}#alias>.`,
    );
    await put(storage, PREF, `<${WEBID}> solid:publicTypeIndex <${listed}>.`);
    await put(storage, listed, `<> a solid:TypeIndex. ${reg()}`);
    const read = vi.spyOn(storage, "readRdf");
    expect(await index.findRegistrations(CLASS, { sources: ["private"] })).toEqual([]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([CARD, PREF]);
    expect(await index.findRegistrations(CLASS)).toEqual([
      { location: LOCATION.container, source: "public" },
    ]);
  });

  it("ignores an explicitly listed document reached by a private link", async () => {
    const { index, storage } = await setup(card);
    await put(storage, PREF, both);
    await put(storage, IDX, `<> a solid:TypeIndex, solid:ListedDocument. ${reg()}`);
    expect(await index.find(CLASS, { sources: ["private"] })).toEqual([]);
  });

  it.each([
    ["one link for both indexes", card, both.replace(listed, `${IDX}#public`)],
    ["public fallback on the card", `${card} <#me> solid:publicTypeIndex <${IDX}>.`, ""],
    ["preferences on the card", `<#me> pim:preferencesFile <${CARD}>.`, ""],
    ["preferences at the index", card, both.replace(IDX, PREF)],
    ["the profile as an index", `<#me> solid:privateTypeIndex <${CARD}>.`, ""],
    ["two private documents", `${card} <#me> solid:privateTypeIndex <${listed}>.`, both],
    ["preferences listed publicly", `${card} <#me> solid:publicTypeIndex <${PREF}>.`, ""],
  ])("refuses private writes with %s before creating anything", async (_, profile, prefs) => {
    const { index, storage } = await setup(profile);
    await put(storage, PREF, prefs);
    const write = vi.spyOn(storage, "writeRdf");
    const create = vi.spyOn(storage, "create");
    await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "conflict" });
    expect(write).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(await (await storage.read(CARD)).text()).toContain(profile);
  });

  it.each([
    ["private", "ListedDocument", IDX],
    ["public", "UnlistedDocument", listed],
  ] as const)("refuses a conflicting type on the %s destination", async (visibility, type, url) => {
    const { index, storage } = await setup(`${card} <#me> solid:publicTypeIndex <${listed}>.`);
    await put(storage, PREF, both);
    await put(storage, url, `<> a solid:TypeIndex, solid:${type}.`);
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.register(CLASS, LOCATION, { index: visibility })).rejects.toMatchObject({
      code: "conflict",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("will not link an existing private document as the public index", async () => {
    const { index, storage } = await setup(card);
    await put(
      storage,
      PREF,
      `<${WEBID}> solid:privateTypeIndex <${ROOT}settings/publicTypeIndex.ttl>.`,
    );
    await put(storage, `${ROOT}settings/publicTypeIndex.ttl`, "<> a solid:TypeIndex.");
    const write = vi.spyOn(storage, "writeRdf");
    await expect(index.register(CLASS, LOCATION, { index: "public" })).rejects.toMatchObject({
      code: "conflict",
    });
    expect(write).not.toHaveBeenCalled();
  });
});
