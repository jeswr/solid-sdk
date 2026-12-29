// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { StorageClient } from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOwnerOnlyDestinationChecks,
  createOwnerOnlyDestinationVerifier,
  ownerPolicy,
  writeWac,
} from "./index.js";

// What the public gets from a name that does not exist in the pod: refused, as nothing above the
// pod is open to it.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const TEST_POD_ROOT = "https://pod.example/alice/";
const TEST_WEBID = "https://alice.example/profile#me";

function createMemoryPod() {
  const documents = new Map<string, string>([
    [TEST_POD_ROOT, ""],
    [
      `${TEST_POD_ROOT}.acl`,
      `
      @prefix acl: <http://www.w3.org/ns/auth/acl#>.
      <#owner> a acl:Authorization; acl:agent <${TEST_WEBID}>;
        acl:accessTo <${TEST_POD_ROOT}>; acl:default <${TEST_POD_ROOT}>;
        acl:mode acl:Read, acl:Write, acl:Control.
    `,
    ],
  ]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const children = [...documents.keys()].filter(
      (key) =>
        key !== url &&
        key.startsWith(url) &&
        !key.slice(url.length).replace(/\/$/, "").includes("/") &&
        !key.endsWith(".acl"),
    );
    if (init?.method === "DELETE") {
      if (children.length) return new Response(null, { status: 409 });
      documents.delete(url);
      return new Response(null, { status: 205 });
    }
    if (init?.method === "PUT") {
      documents.set(url, String(init.body ?? ""));
      let parent = new URL(".", url.replace(/\/$/, "")).href;
      while (!documents.has(parent)) {
        documents.set(parent, "");
        parent = new URL("../", parent).href;
      }
      return new Response(null, { status: 201, headers: { etag: '"created"' } });
    }
    const body = documents.get(url);
    if (body === undefined) return new Response(null, { status: 404 });
    const links = [`<${url}.acl>; rel="acl"`];
    if (url === TEST_POD_ROOT) links.push('<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
    const listing =
      url.endsWith("/") && children.length
        ? `<> <http://www.w3.org/ns/ldp#contains> ${children.map((child) => `<${child}>`).join(", ")}.`
        : "";
    return new Response(init?.method === "HEAD" ? null : body + listing, {
      headers: {
        link: links.join(", "),
        etag: '"observed"',
        "content-type": "text/turtle",
        // A WAC server (CSS) always reports the requester's permissions.
        "wac-allow": 'user="read write append control",public=""',
      },
    });
  };
  return { fetch, documents };
}

describe("owner-only destination verifier", () => {
  const root = TEST_POD_ROOT;
  const parent = `${root}integrations/`;
  const container = `${parent}bank-statements/`;
  const target = `${container}statement.ttl`;
  const ownerWebId = TEST_WEBID;

  function fixture(
    override?: (
      url: string,
      init?: RequestInit,
    ) => Response | undefined | Promise<Response | undefined>,
  ) {
    const pod = createMemoryPod();
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      return (await override?.(String(input), init)) ?? pod.fetch(input, init);
    });
    const backend = createSolidBackend({ root, fetch });
    const storage: StorageClient = {
      ...backend,
      features: {
        ...backend.features,
        accessControl: { state: "available", evidence: "fixture", detail: { model: "wac" } },
      },
    };
    const openStorage = vi.fn(() => storage);
    const verify = createOwnerOnlyDestinationVerifier({ podRoot: root, ownerWebId, openStorage });
    const requests = () => fetch.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`);
    return { pod, fetch, storage, openStorage, verify, requests };
  }

  async function seedPublicRead(fetch: typeof globalThis.fetch, url: string, members: boolean) {
    const policy = ownerPolicy(ownerWebId, true);
    const [owner] = policy.grants;
    if (!owner) throw new Error("Expected an owner grant");
    policy.grants.push({
      ...owner,
      modes: new Set(["read"]),
      who: [[{ kind: "public" }]],
      appliesTo: members ? "both" : "resource",
    });
    await fetch(`${url}.acl`, {
      method: "PUT",
      body: await writeWac(policy, url, `${url}.acl`),
    });
  }

  const writeOwnerOnly = async (fetch: typeof globalThis.fetch, url: string) => {
    const body = await writeWac(ownerPolicy(ownerWebId, false), url, `${url}.acl`);
    await fetch(`${url}.acl`, { method: "PUT", body });
  };

  it("reads the public parent policy before refusing to create its child", async () => {
    const { pod, verify, requests } = fixture();
    await seedPublicRead(pod.fetch, parent, true);
    expect(await verify(target)).toBe(false);
    expect(requests()).toEqual([`HEAD ${container}`, `HEAD ${parent}`, `GET ${parent}.acl`]);
  });

  it("creates a folder in a publicly readable pod root whose member defaults are private", async () => {
    // The Community Solid Server default. Refusing it left Calendar unable to create anything.
    const { pod, verify, requests } = fixture();
    await seedPublicRead(pod.fetch, root, false);
    expect(await verify(target)).toBe(true);
    expect(requests().filter((request) => request.startsWith("PUT "))).toEqual([
      `PUT ${parent}`,
      `PUT ${container}`,
    ]);
    // A document directly in that root sits in a public listing, so it still refuses.
    expect(await verify(`${root}note.ttl`)).toBe(false);
  });

  it("creates nothing in a pod root whose members would be public", async () => {
    const { pod, verify, requests } = fixture();
    await seedPublicRead(pod.fetch, root, true);
    expect(await verify(target)).toBe(false);
    expect(requests().some((request) => request.startsWith("PUT "))).toBe(false);
  });

  it("still refuses a folder below the root that is itself public", async () => {
    const { pod, verify } = fixture();
    await seedPublicRead(pod.fetch, parent, false);
    expect(await verify(target)).toBe(false);
  });

  it("stops at an unreadable ACL without attempting to create anything", async () => {
    const { verify, requests } = fixture((url) =>
      url === `${root}.acl` ? new Response(null, { status: 403 }) : undefined,
    );
    expect(await verify(target)).toBe(false);
    expect(requests()).toEqual([
      `HEAD ${container}`,
      `HEAD ${parent}`,
      `HEAD ${root}`,
      `GET ${root}.acl`,
    ]);
  });

  it("creates missing containers at their exact URLs, verifying each before proceeding", async () => {
    const { fetch, verify, requests, openStorage } = fixture();
    expect(await verify(target)).toBe(true);
    expect(requests()).toEqual([
      `HEAD ${container}`,
      `HEAD ${parent}`,
      `HEAD ${root}`,
      `GET ${root}.acl`,
      `PUT ${parent}`,
      `HEAD ${parent}`,
      `GET ${parent}.acl`,
      `HEAD ${root}`,
      `GET ${root}.acl`,
      `PUT ${container}`,
      `HEAD ${target}`,
      `HEAD ${container}`,
      `GET ${container}.acl`,
      // Without an access document of its own, every folder above is asked for at once.
      `HEAD ${parent}`,
      `HEAD ${root}`,
      `GET ${parent}.acl`,
      // The policy that decides is the last thing read before the write.
      `GET ${root}.acl`,
    ]);
    for (const [, init] of fetch.mock.calls.filter(([, init]) => init?.method === "PUT")) {
      expect(new Headers(init?.headers).get("if-none-match")).toBe("*");
      expect(new Headers(init?.headers).get("link")).toContain("ldp#BasicContainer");
      expect(init?.body).toBe("");
    }
    expect(await verify(`${container}other.ttl`)).toBe(true);
    expect(openStorage).toHaveBeenCalledTimes(1);
    expect(requests().filter((request) => request.startsWith("PUT "))).toHaveLength(2);
  });

  it("checks the guard before creating each missing container", async () => {
    const { verify, requests } = fixture();
    const puts = () => requests().filter((request) => request.startsWith("PUT "));
    const putsBeforeGuard: string[][] = [];
    const guard = () => {
      putsBeforeGuard.push(puts());
      return undefined;
    };

    await expect(verify.beforeWrite?.(target, guard)).resolves.toBe(true);
    expect(putsBeforeGuard).toEqual([[], [`PUT ${parent}`]]);
    expect(puts()).toEqual([`PUT ${parent}`, `PUT ${container}`]);
  });

  it.each([parent, container])("propagates a refusal before creating %s", async (blocked) => {
    const { storage, requests } = fixture();
    const refusal = new Error("The session refused further mutations");
    const guard = vi.fn(() =>
      blocked === parent || requests().includes(`PUT ${parent}`)
        ? Promise.reject(refusal)
        : undefined,
    );
    const { verifyPrivateDestination } = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });

    await expect(verifyPrivateDestination.beforeWrite?.(target, guard)).rejects.toBe(refusal);
    expect(requests().filter((request) => request.startsWith("PUT "))).toEqual(
      blocked === parent ? [] : [`PUT ${parent}`],
    );
    expect(requests()).not.toContain(`HEAD ${target}`);
  });

  it.each([
    "owner-only",
    "public",
  ])("checks the resulting %s container after a concurrent create", async (access) => {
    const { pod, verify, requests } = fixture(async (url, init) => {
      if (url !== container || init?.method !== "PUT") return;
      await pod.fetch(url, init);
      if (access === "public") await seedPublicRead(pod.fetch, container, true);
      return new Response(null, { status: 412 });
    });
    expect(await verify(target)).toBe(access === "owner-only");
    const recorded = requests();
    const afterCreate = recorded.slice(recorded.indexOf(`PUT ${container}`) + 1);
    expect(afterCreate.slice(0, 3)).toEqual([
      `HEAD ${target}`,
      `HEAD ${container}`,
      `GET ${container}.acl`,
    ]);
    expect(afterCreate.slice(-2)).toEqual(
      access === "public"
        ? // The refusal then lists the parent it created: holding the raced container, it stays.
          [`GET ${container}.acl`, `GET ${parent}`]
        : [`GET ${parent}.acl`, `GET ${root}.acl`],
    );
    expect(recorded.some((request) => request.startsWith("DELETE "))).toBe(false);
  });

  it("refuses errors other than a precondition conflict during creation", async () => {
    const { verify, requests } = fixture((url, init) =>
      url === parent && init?.method === "PUT" ? new Response(null, { status: 403 }) : undefined,
    );
    await expect(verify(target)).rejects.toMatchObject({ status: 403 });
    expect(requests().at(-1)).toBe(`PUT ${parent}`);
    expect(requests()).not.toContain(`PUT ${container}`);
  });

  it("checks an existing resource's policy even with owner-only member defaults", async () => {
    const { pod, verify, requests } = fixture();
    await pod.fetch(target, { method: "PUT", body: "" });
    await seedPublicRead(pod.fetch, target, false);
    expect(await verify(target)).toBe(false);
    expect(requests()).toEqual([`HEAD ${container}`, `HEAD ${target}`, `GET ${target}.acl`]);
    // Closing that document alone does not make an open folder private.
    await writeOwnerOnly(pod.fetch, target);
    expect(await verify(target)).toBe(true);
    await seedPublicRead(pod.fetch, container, true);
    expect(await verify(target)).toBe(false);
    expect(requests().every((request) => !request.startsWith("PUT "))).toBe(true);
  });

  it("rejects an out-of-scope target before opening storage", async () => {
    const { openStorage, verify, requests } = fixture();
    await expect(verify(new URL("../bob/statement.ttl", root).href)).rejects.toThrow();
    expect(openStorage).not.toHaveBeenCalled();
    expect(requests()).toEqual([]);
  });

  it.each([
    { protocol: "lws" },
    { root: new URL("../", root).href },
  ] as const)("refuses a mismatched storage backend (%j) before any requests", async (mismatch) => {
    const { storage, requests } = fixture();
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => ({ ...storage, ...mismatch }),
    });
    expect(await verify(target)).toBe(false);
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => ({ ...storage, ...mismatch }),
    });
    expect(await checks.confirmPrivateWrite(target, {})).toBe(false);
    expect(requests()).toEqual([]);
  });

  it("refuses a missing pod root without creating containers", async () => {
    const { verify, requests } = fixture((url) =>
      url === root ? new Response(null, { status: 404 }) : undefined,
    );
    expect(await verify(target)).toBe(false);
    expect(requests()).toEqual([`HEAD ${container}`, `HEAD ${parent}`, `HEAD ${root}`]);
  });

  it.each([{ status: 206 }, { url: parent }, { kind: "resource" }] satisfies Partial<
    Awaited<ReturnType<StorageClient["head"]>>
  >[])("rejects unexpected container metadata (%j)", async (metadata) => {
    const { pod, storage, verify, requests } = fixture();
    await pod.fetch(container, { method: "PUT", body: "" });
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => ({
      ...(await head(url, options)),
      ...metadata,
    }));
    await expect(verify(target)).rejects.toThrow("Unexpected destination metadata.");
    expect(requests()).toEqual([`HEAD ${container}`]);
  });

  it("propagates cancellation before sending requests and before returning success", async () => {
    const controller = new AbortController();
    const { pod, storage, requests } = fixture();
    await pod.fetch(container, { method: "PUT" });
    const read = storage.read;
    vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
      try {
        return await read(url, options);
      } finally {
        controller.abort();
      }
    });
    const openStorage = vi.fn(() => storage);
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage,
      signal: controller.signal,
    });
    await expect(verify(target)).rejects.toMatchObject({ name: "AbortError" });
    expect(requests().at(-1)).toBe(`GET ${container}.acl`);
    const count = requests().length;
    await expect(verify(target)).rejects.toMatchObject({ name: "AbortError" });
    expect(requests()).toHaveLength(count);
    expect(openStorage).toHaveBeenCalledExactlyOnceWith();
  });

  it("confirms with an independent client after the run is cancelled", async () => {
    const controller = new AbortController();
    const { pod, storage, requests, fetch } = fixture();
    const runHead = vi.fn(storage.head);
    const openStorage = vi.fn((signal?: AbortSignal) =>
      signal ? { ...storage, head: runHead } : storage,
    );
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage,
      signal: controller.signal,
    });

    expect(await checks.verifyPrivateDestination(target)).toBe(true);
    expect(openStorage.mock.calls[0]).toEqual([controller.signal]);
    expect(runHead).toHaveBeenCalledWith(target, {
      revalidate: true,
      signal: controller.signal,
    });
    // Review int3 A-7: a dispatched container create is not abortable by the run.
    const puts = fetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(puts).toHaveLength(2);
    // Review r3 a2: each create carries its own deadline instead, which the run cannot abort.
    for (const [, init] of puts) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.signal).not.toBe(controller.signal);
    }
    expect(openStorage.mock.calls).toEqual([[controller.signal], []]);

    await pod.fetch(target, { method: "PUT", body: "" });
    const beforeAbort = runHead.mock.calls.length;
    controller.abort();
    fetch.mockClear();

    const observe = vi.fn();
    expect(await checks.confirmPrivateWrite(target, { etag: '"observed"' }, observe)).toBe(true);
    expect(observe).toHaveBeenCalledExactlyOnceWith('"observed"');
    expect(requests().filter((request) => request === `HEAD ${target}`)).toHaveLength(3);
    expect(requests().every((request) => /^(HEAD|GET) /.test(request))).toBe(true);
    expect(await checks.confirmPrivateWrite(target, {})).toBe(true);
    expect(openStorage.mock.calls).toEqual([[controller.signal], []]);
    expect(runHead).toHaveBeenCalledTimes(beforeAbort);
  });

  it.each([
    ["missing ETag", null],
    ["weak ETag", 'W/"observed"'],
    ["different ETag", '"replacement"'],
    ["weak write ETag", '"observed"', 'W/"observed"'],
    ["weak write ETag of another version", '"replacement"', 'W/"observed"'],
  ] as const)("refuses the first HEAD with %s", async (_case, etag, written = '"observed"') => {
    const { pod, storage, requests } = fixture();
    await pod.fetch(target, { method: "PUT" });
    const head = storage.head;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => ({
      ...(await head(url, options)),
      etag,
    }));
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    const observe = vi.fn();
    expect(await checks.confirmPrivateWrite(target, { etag: written }, observe)).toBe(false);
    expect(requests()).toEqual([`HEAD ${target}`]);
    // Review int3 A-3: a bound confirmation never reports another version's validator. A weak
    // write ETag cannot bind, but its opaque tag still identifies the strong validator for cleanup.
    expect(observe.mock.calls).toEqual(written === `W/${etag}` ? [[etag]] : []);
  });

  it.each([404, 410])("rejects confirmation when the target HEAD returns %s", async (status) => {
    const { storage, requests } = fixture(() => new Response(null, { status }));
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    await expect(checks.confirmPrivateWrite(target, {})).rejects.toMatchObject({ status });
    expect(requests()).toEqual([`HEAD ${target}`]);
  });

  it.each([
    target,
    container,
  ])("refuses confirmation when %s has public access", async (publicUrl) => {
    const { pod, storage } = fixture();
    await pod.fetch(target, { method: "PUT" });
    // Keep the target's own policy private so the containing policy must be checked separately.
    if (publicUrl === container)
      await pod.fetch(`${target}.acl`, {
        method: "PUT",
        body: await writeWac(ownerPolicy(ownerWebId, false), target, `${target}.acl`),
      });
    await seedPublicRead(pod.fetch, publicUrl, publicUrl === container);
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    expect(await checks.confirmPrivateWrite(target, { etag: '"observed"' })).toBe(false);
  });

  it("refuses confirmation when the version changes during otherwise successful policy reads", async () => {
    let stored = false;
    let resourceHeads = 0;
    const { pod, storage, requests } = fixture(async (url, init) => {
      if (!stored || url !== target || init?.method !== "HEAD") return;
      if (++resourceHeads === 2)
        await pod.fetch(url, { method: "PUT", body: "Concurrent version" });
      const response = await pod.fetch(url, init);
      response.headers.set("etag", resourceHeads === 1 ? '"imported"' : '"concurrent"');
      return response;
    });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    expect(await checks.verifyPrivateDestination(target)).toBe(true);
    await pod.fetch(target, { method: "PUT", body: "Imported version" });
    stored = true;
    await expect(checks.confirmPrivateWrite(target, { etag: '"imported"' })).resolves.toBe(false);
    expect(resourceHeads).toBe(3);
    expect(requests().at(-1)).toBe(`HEAD ${target}`);
  });

  it.each([
    ["after the policy reads", [3]],
    ["during the policy reads", [2, 3]],
    ["during the policy reads and then returns to the write ETag", [2]],
  ] as const)("refuses confirmation when the version changes %s", async (_case, changedHeads) => {
    let resourceHeads = 0;
    const { pod, storage, requests } = fixture((url, init) => {
      if (url !== target || init?.method !== "HEAD") return;
      resourceHeads++;
      if (changedHeads.some((n) => n === resourceHeads))
        return new Response(null, {
          headers: {
            etag: '"replacement"',
            link: `<${target}.acl>; rel="acl"`,
            "wac-allow": 'user="read write append control",public=""',
          },
        });
    });
    await pod.fetch(target, { method: "PUT" });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    expect(await checks.confirmPrivateWrite(target, { etag: '"observed"' })).toBe(false);
    expect(resourceHeads).toBe(3);
    expect(requests().at(-1)).toBe(`HEAD ${target}`);
  });
});

describe("owner-only destination checks: review int3 A-3 to A-7", () => {
  const root = TEST_POD_ROOT;
  const container = `${root}integrations/`;
  const target = `${container}statement.ttl`;
  const ownerWebId = TEST_WEBID;

  function storageFor(
    override?: (url: string, init?: RequestInit) => Promise<Response | undefined>,
    model: "wac" | "acp" = "wac",
    base = createMemoryPod().fetch,
  ) {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (input, init) => (await override?.(String(input), init)) ?? base(input, init),
    );
    const backend = createSolidBackend({ root, fetch });
    const storage: StorageClient = {
      ...backend,
      features: {
        ...backend.features,
        accessControl: { state: "available", evidence: "fixture", detail: { model } },
      },
    };
    return { storage, fetch, base };
  }

  const stall = (signal?: AbortSignal | null) =>
    new Promise<Response>((_, reject) =>
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true }),
    );

  it("A-3: an unbound confirmation reports the only validator it observed", async () => {
    const { storage, base } = storageFor();
    await base(target, { method: "PUT", body: "" });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    const observe = vi.fn();
    expect(await checks.confirmPrivateWrite(target, {}, observe)).toBe(true);
    expect(observe).toHaveBeenCalledExactlyOnceWith('"observed"');
  });

  it("A-4: confirmation refuses at its deadline when a policy read stalls", async () => {
    let stalled = false;
    const { storage, base, fetch } = storageFor(async (url, init) => {
      if (url !== `${root}.acl` || init?.method === "HEAD" || !stalled) return;
      return stall(init?.signal);
    });
    await base(target, { method: "PUT", body: "" });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      confirmationTimeoutMs: 20,
    });
    stalled = true;
    expect(await checks.confirmPrivateWrite(target, { etag: '"observed"' })).toBe(false);
    // The stalled read carried the deadline, so the transport cancelled it.
    const stalledCall = fetch.mock.calls.find(
      ([url, init]) => url === `${root}.acl` && init?.method !== "HEAD",
    );
    expect(stalledCall?.[1]?.signal?.aborted).toBe(true);
  });

  it("A-4: confirmation refuses at its deadline even if a request ignores it", async () => {
    let release: () => void = () => {};
    const late = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { storage, base } = storageFor();
    await base(target, { method: "PUT", body: "" });
    const head = storage.head;
    let first = true;
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      const result = await head(url, options);
      if (first) {
        first = false;
        await late;
      }
      return result;
    });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      confirmationTimeoutMs: 10,
    });
    const observe = vi.fn();
    expect(await checks.confirmPrivateWrite(target, {}, observe)).toBe(false);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The abandoned confirmation never reports a validator after its refusal.
    expect(observe).not.toHaveBeenCalled();
  });

  it("A-4: the default deadline leaves a prompt confirmation alone", async () => {
    const { storage, base } = storageFor();
    await base(target, { method: "PUT", body: "" });
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    expect(await checks.confirmPrivateWrite(target, { etag: '"observed"' })).toBe(true);
    expect(timeout).toHaveBeenCalledWith(30_000);
    timeout.mockRestore();
  });

  it("A-4: a pre-write policy read observes the run signal", async () => {
    const controller = new AbortController();
    const { storage, base } = storageFor(async (url, init) => {
      if (url !== `${root}.acl` || init?.method === "HEAD") return;
      controller.abort();
      return stall(init?.signal);
    });
    await base(container, { method: "PUT", body: "" });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      signal: controller.signal,
    });
    await expect(checks.verifyPrivateDestination(target)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("A-5: verifies ACP pods with a trusted dialect, or the one their documents show", async () => {
    const acr = (resource: string, member: boolean) => `
      @prefix acl: <http://www.w3.org/ns/auth/acl#>.
      @prefix acp: <http://www.w3.org/ns/solid/acp#>.
      <> a acp:AccessControlResource; acp:resource <${resource}>; acp:accessControl <#c>
        ${member ? "; acp:memberAccessControl <#c>" : ""}.
      <#c> acp:apply <#p>.
      <#p> acp:allow acl:Read, acl:Write, acl:Control; acp:allOf <#m>.
      <#m> acp:agent <${ownerWebId}>.`;
    const documents = new Map([
      [root, ""],
      [`${root}.acr`, acr(root, true)],
      [container, ""],
      [`${container}.acr`, acr(container, true)],
      [target, "data"],
      [`${target}.acr`, acr(target, false)],
    ]);
    const acpPod: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const body = documents.get(url);
      if (body === undefined) return new Response(null, { status: 404 });
      const links = [`<${url}.acr>; rel="acl"`];
      if (url === root) links.push('<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
      return new Response(init?.method === "HEAD" ? null : body, {
        headers: { link: links.join(", "), etag: '"v1"', "content-type": "text/turtle" },
      });
    };
    const { storage } = storageFor(undefined, "acp", acpPod);
    for (const acpDialect of [undefined, "css"] as const) {
      const options = { podRoot: root, ownerWebId, openStorage: () => storage };
      const dialect = acpDialect && { acpDialect };
      const checks = createOwnerOnlyDestinationChecks({ ...options, ...dialect });
      const verify = createOwnerOnlyDestinationVerifier({ ...options, ...dialect });
      expect(await verify(target)).toBe(true);
      expect(await checks.verifyPrivateDestination(target)).toBe(true);
      expect(await checks.confirmPrivateWrite(target, { etag: '"v1"' })).toBe(true);
    }
  });

  it.each([
    ["an owner-only", ownerWebId, true],
    ["somebody else's", "https://eve.example/profile/card#me", false],
  ])("creates a container in %s CSS-dialect ACP root (%s): %s", async (_, agent, allowed) => {
    const acr = (resource: string, who: string) => `
      @prefix acl: <http://www.w3.org/ns/auth/acl#>.
      @prefix acp: <http://www.w3.org/ns/solid/acp#>.
      <> a acp:AccessControlResource; acp:resource <${resource}>;
        acp:accessControl <#c>; acp:memberAccessControl <#c>.
      <#c> acp:apply <#p>.
      <#p> acp:allow acl:Read, acl:Write, acl:Control; acp:allOf <#m>.
      <#m> acp:agent <${who}>.`;
    const documents = new Map([
      [root, ""],
      [`${root}.acr`, acr(root, agent)],
    ]);
    const created: string[] = [];
    const { storage } = storageFor(undefined, "acp", async (input, init) => {
      const url = String(input);
      if (init?.method === "PUT") {
        created.push(url);
        documents.set(url, "").set(`${url}.acr`, acr(url, ownerWebId));
        return new Response(null, { status: 201 });
      }
      const body = documents.get(url);
      if (body === undefined) return new Response(null, { status: 404 });
      const links = [`<${url}.acr>; rel="acl"`];
      if (url === root) links.push('<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
      return new Response(init?.method === "HEAD" ? null : body, {
        headers: { link: links.join(", "), etag: '"v1"', "content-type": "text/turtle" },
      });
    });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      acpDialect: "css",
    });
    expect(await checks.verifyPrivateDestination(target)).toBe(allowed);
    expect(created).toEqual(allowed ? [container] : []);
  });

  it("A-6: a rejected open is not cached for verification or confirmation", async () => {
    const controller = new AbortController();
    const { storage, base } = storageFor();
    await base(target, { method: "PUT", body: "" });
    let failures = 2;
    const openStorage = vi.fn(async () => {
      if (failures-- > 0) throw new Error("transient");
      return storage;
    });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage,
      signal: controller.signal,
    });
    await expect(checks.verifyPrivateDestination(target)).rejects.toThrow("transient");
    await expect(checks.confirmPrivateWrite(target, {})).rejects.toThrow("transient");
    expect(await checks.verifyPrivateDestination(target)).toBe(true);
    expect(await checks.confirmPrivateWrite(target, {})).toBe(true);
    expect(openStorage).toHaveBeenCalledTimes(4);
  });

  it("A-6: a synchronous open failure is not cached either", async () => {
    const { storage } = storageFor();
    let fail = true;
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => {
        if (fail) {
          fail = false;
          throw new Error("transient");
        }
        return storage;
      },
    });
    await expect(verify(target)).rejects.toThrow("transient");
    expect(await verify(target)).toBe(true);
  });

  it("A-7: a cancelled run lets a dispatched container create finish", async () => {
    const controller = new AbortController();
    const { storage, fetch } = storageFor(async (_url, init) => {
      if (init?.method === "PUT") controller.abort();
      return undefined;
    });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      signal: controller.signal,
    });
    await expect(checks.verifyPrivateDestination(target)).rejects.toMatchObject({
      name: "AbortError",
    });
    const puts = fetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(puts.map(([url]) => url)).toEqual([container]);
    // The create finished, so the rejection's clean-up (r4 M3) knew to remove the container.
    const deletes = fetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes.map(([url]) => url)).toEqual([container]);
    await expect(storage.head(container)).rejects.toMatchObject({ status: 404 });
  });

  it("r3 a2: a container create that never settles fails at its own deadline", async () => {
    const controller = new AbortController();
    const { storage, fetch } = storageFor(async (_url, init) => {
      if (init?.method !== "PUT") return undefined;
      controller.abort();
      return stall(init.signal);
    });
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      signal: controller.signal,
      confirmationTimeoutMs: 20,
    });
    await expect(checks.verifyPrivateDestination(target)).rejects.toMatchObject({
      name: "TimeoutError",
    });
    const [put] = fetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(put?.[1]?.signal?.aborted).toBe(true);
  });

  it("r3 a2: the create deadline holds even if the client ignores the signal", async () => {
    const { storage } = storageFor();
    vi.spyOn(storage, "create").mockImplementation(() => new Promise(() => {}));
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      confirmationTimeoutMs: 10,
    });
    await expect(checks.verifyPrivateDestination(target)).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  it.each([
    -1,
    0,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    2 ** 31,
  ])("r3 a3: refuses confirmationTimeoutMs %s at construction", (confirmationTimeoutMs) => {
    const { storage } = storageFor();
    expect(() =>
      createOwnerOnlyDestinationChecks({
        podRoot: root,
        ownerWebId,
        openStorage: () => storage,
        confirmationTimeoutMs,
      }),
    ).toThrow(RangeError);
  });

  it("r3 a3: accepts the bounds of confirmationTimeoutMs", () => {
    const { storage } = storageFor();
    for (const confirmationTimeoutMs of [1, 2 ** 31 - 1])
      expect(
        createOwnerOnlyDestinationChecks({
          podRoot: root,
          ownerWebId,
          openStorage: () => storage,
          confirmationTimeoutMs,
        }).confirmPrivateWrite,
      ).toBeTypeOf("function");
  });

  it("A-7: refuses to create through a mismatched unsignalled client", async () => {
    const controller = new AbortController();
    const { storage, fetch } = storageFor();
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: (signal) => (signal ? storage : { ...storage, protocol: "lws" as const }),
      signal: controller.signal,
    });
    expect(await checks.verifyPrivateDestination(target)).toBe(false);
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });
});

// sst-uxnd E3 and E4: a refusal removes the empty containers the verification created, and
// destination checks can detect the access-control model and ACP dialect themselves.
describe("owner-only destination checks: clean-up on refusal and detected dialect", () => {
  const root = TEST_POD_ROOT;
  const parent = `${root}docs/`;
  const container = `${parent}folder/`;
  const target = `${container}note.ttl`;
  const ownerWebId = TEST_WEBID;

  /** The memory pod, with each new container's own ACL unreadable (as on a pod whose ACLs refuse). */
  function fixture(
    override?: (
      url: string,
      init?: RequestInit,
    ) => Response | undefined | Promise<Response | undefined>,
  ) {
    const pod = createMemoryPod();
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (input, init) => (await override?.(String(input), init)) ?? pod.fetch(input, init),
    );
    const backend = createSolidBackend({ root, fetch });
    const storage: StorageClient = {
      ...backend,
      features: {
        ...backend.features,
        accessControl: { state: "available", evidence: "fixture", detail: { model: "wac" } },
      },
    };
    const requests = () => fetch.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`);
    const deletes = () => requests().filter((request) => request.startsWith("DELETE "));
    return { pod, fetch, storage, requests, deletes };
  }
  const unreadable = (blocked: string) => (url: string) =>
    url === `${blocked}.acl` ? new Response(null, { status: 403 }) : undefined;

  it("E3: removes the containers it created, deepest first, when it then refuses", async () => {
    const { pod, fetch, storage, deletes } = fixture(unreadable(container));
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    expect(await checks.verifyPrivateDestination(target)).toBe(false);
    expect(deletes()).toEqual([`DELETE ${container}`, `DELETE ${parent}`]);
    for (const [, init] of fetch.mock.calls.filter(([, init]) => init?.method === "DELETE"))
      expect(new Headers(init?.headers).get("if-match")).toBe('"observed"');
    expect(pod.documents.has(container)).toBe(false);
    expect(pod.documents.has(parent)).toBe(false);
  });

  it("E3: the plain verifier cleans up too, and never removes what it did not create", async () => {
    const { pod, storage, deletes } = fixture(unreadable(container));
    await pod.fetch(parent, { method: "PUT", body: "" });
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    expect(await verify(target)).toBe(false);
    expect(deletes()).toEqual([`DELETE ${container}`]);
    expect(pod.documents.has(parent)).toBe(true);
  });

  it("checks side by side that need the same new folders wait for the one that makes them", async () => {
    const { storage, requests, deletes } = fixture();
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
    });
    const several = ["one", "two", "three"].map((name) => `${container}${name}.ttl`);
    expect(await Promise.all(several.map((url) => checks.verifyPrivateDestination(url)))).toEqual([
      true,
      true,
      true,
    ]);
    const made = requests().filter((request) => request.startsWith("PUT "));
    expect(new Set(made)).toEqual(new Set([`PUT ${parent}`, `PUT ${container}`]));
    // On their own they would ask six times.
    expect(made.length).toBeLessThan(4);
    expect(deletes()).toEqual([]);
  });

  it("E3: a container another writer created first (412) is left alone", async () => {
    const raced = fixture(async (url, init) => {
      if (url === `${container}.acl`) return new Response(null, { status: 403 });
      if (url !== container || init?.method !== "PUT") return;
      await raced.pod.fetch(url, init);
      return new Response(null, { status: 412 });
    });
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => raced.storage,
    });
    expect(await verify(target)).toBe(false);
    // The parent it created goes only if empty, and the raced container is still in it.
    expect(raced.deletes()).toEqual([]);
    expect(raced.requests()).toContain(`GET ${parent}`);
    expect(raced.pod.documents.has(container)).toBe(true);
  });

  it("E3: keeps a container that is no longer empty, or whose listing has no validator", async () => {
    for (const listing of [
      new Response(`<> <http://www.w3.org/ns/ldp#contains> <other.ttl>.`, {
        headers: { "content-type": "text/turtle", etag: '"observed"' },
      }),
      new Response("", { headers: { "content-type": "text/turtle" } }),
    ]) {
      const run = fixture((url, init) =>
        url === container && (init?.method ?? "GET") === "GET"
          ? listing.clone()
          : unreadable(container)(url),
      );
      const verify = createOwnerOnlyDestinationVerifier({
        podRoot: root,
        ownerWebId,
        openStorage: () => run.storage,
      });
      expect(await verify(target)).toBe(false);
      expect(run.deletes()).toEqual([]);
      expect(run.pod.documents.has(container)).toBe(true);
    }
  });

  it("E3: a failed delete ends the clean-up, leaving the parents", async () => {
    const run = fixture((url, init) =>
      init?.method === "DELETE" ? new Response(null, { status: 409 }) : unreadable(container)(url),
    );
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => run.storage,
    });
    expect(await verify(target)).toBe(false);
    expect(run.deletes()).toEqual([`DELETE ${container}`]);
    expect(run.pod.documents.has(parent)).toBe(true);
  });

  it("E3: asks the session guard before each delete and stops, without rejecting, on a refusal", async () => {
    const run = fixture(unreadable(container));
    let calls = 0;
    const guard = vi.fn(() =>
      ++calls > 2 ? Promise.reject(new Error("The session refused further mutations")) : undefined,
    );
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => run.storage,
    });
    expect(await verify.beforeWrite?.(target, guard)).toBe(false);
    expect(guard).toHaveBeenCalledTimes(3);
    expect(run.deletes()).toEqual([]);
  });

  it("E3: a refusal of the target itself, with nothing created, deletes nothing", async () => {
    const run = fixture(unreadable(target));
    await run.pod.fetch(target, { method: "PUT", body: "" });
    const verify = createOwnerOnlyDestinationVerifier({
      podRoot: root,
      ownerWebId,
      openStorage: () => run.storage,
    });
    expect(await verify(target)).toBe(false);
    expect(run.deletes()).toEqual([]);
  });

  it("E4: detects WAC, and ACP with its dialect, when asked to", async () => {
    const run = fixture();
    const wac = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => run.storage,
      acpDialect: "detect",
    });
    expect(await wac.verifyPrivateDestination(target)).toBe(true);
    await run.pod.fetch(target, { method: "PUT", body: "data" });
    expect(await wac.confirmPrivateWrite(target, {})).toBe(true);

    for (const dialect of ["css", "ess"] as const) {
      // ESS manages an ACR through acp:access, so its own policies grant no Control mode.
      const modes = dialect === "css" ? "acl:Read, acl:Write, acl:Control" : "acl:Read, acl:Write";
      const access = dialect === "css" ? "" : "; acp:access <#p>";
      const acr = (resource: string, member: boolean) => `
        @prefix acl: <http://www.w3.org/ns/auth/acl#>.
        @prefix acp: <http://www.w3.org/ns/solid/acp#>.
        <> a acp:AccessControlResource; acp:resource <${resource}>; acp:accessControl <#c>
          ${member ? "; acp:memberAccessControl <#c>" : ""}${access}.
        <#c> acp:apply <#p>.
        <#p> acp:allow ${modes}; acp:allOf <#m>.
        <#m> acp:agent <${ownerWebId}>.`;
      const acpTarget = `${root}note.ttl`;
      const documents = new Map([
        [root, ""],
        [`${root}.acr`, acr(root, true)],
        [acpTarget, "data"],
        [`${acpTarget}.acr`, acr(acpTarget, false)],
      ]);
      const acpPod = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = String(input);
        const body = documents.get(url);
        if (body === undefined) return new Response(null, { status: 404 });
        const links = [`<${url}.acr>; rel="acl"`];
        if (url === root) links.push('<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
        return new Response(init?.method === "HEAD" ? null : body, {
          headers: { link: links.join(", "), etag: '"v1"', "content-type": "text/turtle" },
        });
      });
      const storage = createSolidBackend({ root, fetch: acpPod });
      const publicFetch = vi.fn(async () => new Response(null, { status: 401 }));
      for (const acpDialect of ["detect", dialect === "css" ? "ess" : "css"] as const) {
        const checks = createOwnerOnlyDestinationChecks({
          podRoot: root,
          ownerWebId,
          openStorage: () => storage,
          acpDialect,
          publicFetch,
        });
        const expected = acpDialect === "detect";
        expect(await checks.verifyPrivateDestination(acpTarget)).toBe(expected);
        expect(await checks.confirmPrivateWrite(acpTarget, { etag: '"v1"' })).toBe(expected);
      }
      const asked = createOwnerOnlyDestinationChecks({
        podRoot: root,
        ownerWebId,
        openStorage: () => storage,
        acpDialect: "detect",
        publicFetch,
        signedInAbove: async (above) => (above === root ? "open" : "closed"),
      });
      expect(await asked.verifyPrivateDestination(acpTarget)).toBe(dialect !== "css");
      // Only CSS applies the rules of the folders above the pod.
      if (dialect === "css") expect(publicFetch).toHaveBeenCalled();
      else expect(publicFetch).not.toHaveBeenCalled();
    }
  });

  it("checks a missing document's pre-set ACL before writing only when asked to", async () => {
    const { pod, storage, requests } = fixture();
    const publicAcl = `
      @prefix acl: <http://www.w3.org/ns/auth/acl#>.
      @prefix foaf: <http://xmlns.com/foaf/0.1/>.
      <#owner> a acl:Authorization; acl:agent <${ownerWebId}>; acl:accessTo <${target}>;
        acl:mode acl:Read, acl:Write, acl:Control.
      <#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${target}>;
        acl:mode acl:Read.`;
    await pod.fetch(`${target}.acl`, { method: "PUT", body: publicAcl });
    const options = { podRoot: root, ownerWebId, openStorage: () => storage };
    expect(await createOwnerOnlyDestinationVerifier(options)(target)).toBe(true);
    const checked = createOwnerOnlyDestinationVerifier({ ...options, checkPresetAccess: true });
    expect(await checked(target)).toBe(false);
    expect(requests()).toContain(`GET ${target}.acl`);
    const { signal } = new AbortController();
    const checks = createOwnerOnlyDestinationChecks({
      ...options,
      signal,
      checkPresetAccess: true,
    });
    expect(await checks.verifyPrivateDestination(target)).toBe(false);
    expect(await checks.verifyPrivateDestination(`${container}other.ttl`)).toBe(true);
    // The containers existed already: a refusal removes nothing.
    expect(requests().some((request) => request.startsWith("DELETE "))).toBe(false);
  });

  // r4 review M3: a verification that rejects after creating containers removes them too.
  describe("r4 M3: clean-up when verification rejects", () => {
    it("removes created containers when the target's HEAD fails, then rejects", async () => {
      const run = fixture((url, init) =>
        url === target && init?.method === "HEAD" ? new Response(null, { status: 500 }) : undefined,
      );
      const verify = createOwnerOnlyDestinationVerifier({
        podRoot: root,
        ownerWebId,
        openStorage: () => run.storage,
      });
      await expect(verify(target)).rejects.toThrow();
      expect(run.deletes()).toEqual([`DELETE ${container}`, `DELETE ${parent}`]);
      expect(run.pod.documents.has(parent)).toBe(false);
    });

    it("removes the parent it created when a later create fails other than with 412", async () => {
      const run = fixture((url, init) =>
        url === container && init?.method === "PUT"
          ? new Response(null, { status: 500 })
          : undefined,
      );
      const checks = createOwnerOnlyDestinationChecks({
        podRoot: root,
        ownerWebId,
        openStorage: () => run.storage,
      });
      await expect(checks.verifyPrivateDestination(target)).rejects.toThrow();
      expect(run.deletes()).toEqual([`DELETE ${parent}`]);
      expect(run.pod.documents.has(parent)).toBe(false);
    });

    it("removes the created containers through the unsignalled client after an abort", async () => {
      const controller = new AbortController();
      const reason = new Error("cancelled");
      const run = fixture(async (url, init) => {
        if (url !== parent || init?.method !== "PUT") return;
        const response = await run.pod.fetch(url, init);
        controller.abort(reason);
        return response;
      });
      const checks = createOwnerOnlyDestinationChecks({
        podRoot: root,
        ownerWebId,
        signal: controller.signal,
        openStorage: () => run.storage,
      });
      await expect(checks.verifyPrivateDestination(target)).rejects.toBe(reason);
      expect(run.deletes()).toEqual([`DELETE ${parent}`]);
      expect(run.pod.documents.has(parent)).toBe(false);
    });

    it("a guard refusal after a create still removes nothing", async () => {
      const run = fixture();
      let calls = 0;
      const refusal = new Error("The session refused further mutations");
      const guard = vi.fn(() => (++calls > 1 ? Promise.reject(refusal) : undefined));
      const verify = createOwnerOnlyDestinationVerifier({
        podRoot: root,
        ownerWebId,
        openStorage: () => run.storage,
      });
      await expect(verify.beforeWrite?.(target, guard)).rejects.toBe(refusal);
      expect(run.deletes()).toEqual([]);
      expect(run.pod.documents.has(parent)).toBe(true);
    });
  });
});

/**
 * Access that changes while a document is being written, at every point where it can. Each check
 * reads a policy once, so these say what that one reading has to be worth.
 */
describe("owner-only destination checks: access that changes during a write", () => {
  const root = TEST_POD_ROOT;
  const folder = `${root}integrations/bank/`;
  const target = `${folder}june.ttl`;
  const ownerWebId = TEST_WEBID;

  /** Who may read, in the server's own access language. */
  const wac = (url: string, open: boolean) => `
    @prefix acl: <http://www.w3.org/ns/auth/acl#>.
    <#owner> a acl:Authorization; acl:agent <${ownerWebId}>;
      acl:accessTo <${url}>; acl:default <${url}>; acl:mode acl:Read, acl:Write, acl:Control.
    ${open ? `<#all> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${url}>; acl:default <${url}>; acl:mode acl:Read.` : ""}`;
  const acp = (url: string, open: boolean) => `
    @prefix acl: <http://www.w3.org/ns/auth/acl#>.
    @prefix acp: <http://www.w3.org/ns/solid/acp#>.
    <> a acp:AccessControlResource; acp:resource <${url}>;
      acp:accessControl <#c>; acp:memberAccessControl <#c>.
    <#c> acp:apply <#p>${open ? ", <#o>" : ""}.
    <#p> acp:allow acl:Read, acl:Write, acl:Control; acp:allOf <#m>.
    <#m> acp:agent <${ownerWebId}>.
    ${open ? "<#o> acp:allow acl:Read; acp:allOf <#n>. <#n> acp:agent acp:PublicAgent." : ""}`;

  function pod(
    model: "wac" | "acp",
    before: { existing: boolean; opened: string; shareReads?: boolean },
  ) {
    const suffix = model === "wac" ? ".acl" : ".acr";
    const write = model === "wac" ? wac : acp;
    const documents = new Map<string, string>([
      [root, ""],
      [`${root}${suffix}`, write(root, false)],
      [`${root}integrations/`, ""],
      [folder, ""],
      ...(before.existing ? [[target, "old"] as [string, string]] : []),
    ]);
    let version = 1;
    const events: string[] = [];
    /** Opens access just before this request reaches the server; -1 never does. */
    let flipAt = -1;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (events.length === flipAt) {
        documents.set(`${before.opened}${suffix}`, write(before.opened, true));
        version++;
        events.push("OPENED");
      }
      events.push(`${method} ${url}`);
      if (method === "PUT") {
        documents.set(url, String(init?.body));
        return new Response(null, { status: 201 });
      }
      const body = documents.get(url);
      if (body === undefined) return new Response(null, { status: 404 });
      const links = [`<${url}${suffix}>; rel="acl"`];
      if (url === root) links.push('<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
      return new Response(method === "HEAD" ? null : body, {
        headers: {
          link: links.join(", "),
          etag: `"${url.endsWith(suffix) ? version : "document"}"`,
          "content-type": "text/turtle",
          ...(model === "wac" && { "wac-allow": 'user="read write append control",public=""' }),
        },
      });
    };
    const backend = createSolidBackend({ root, fetch });
    const storage: StorageClient = {
      ...backend,
      features: {
        ...backend.features,
        accessControl: { state: "available", evidence: "fixture", detail: { model } },
      },
    };
    const checks = createOwnerOnlyDestinationChecks({
      podRoot: root,
      ownerWebId,
      openStorage: () => storage,
      ...(before.shareReads !== undefined && { shareReads: before.shareReads }),
    });
    return {
      events,
      checks,
      flip: (at: number) => {
        flipAt = at;
      },
      /** What a connector does for one document. */
      async store(url = target): Promise<"refused" | "stored" | "exposed"> {
        if (!(await checks.verifyPrivateDestination(url))) return "refused";
        await fetch(url, { method: "PUT", body: "new" });
        return (await checks.confirmPrivateWrite(url, {})) ? "stored" : "exposed";
      },
    };
  }

  const cases = (["wac", "acp"] as const).flatMap((model) =>
    [false, true].flatMap((existing) =>
      [
        ["the pod", root],
        ["a folder above", `${root}integrations/`],
        ["the folder", folder],
        ["the document", target],
      ].map(([where, opened]) => ({ model, existing, where, opened: opened as string })),
    ),
  );
  it.each(
    cases,
  )("$model: never calls it private when $where opens up first (existing: $existing)", async ({
    model,
    existing,
    opened,
  }) => {
    const calm = pod(model, { existing, opened });
    expect(await calm.store()).toBe("stored");
    const total = calm.events.length;
    const outcomes = new Set<string>();
    for (let at = 0; at < total; at++) {
      const one = pod(model, { existing, opened });
      one.flip(at);
      const outcome = await one.store();
      outcomes.add(outcome);
      const put = one.events.indexOf(`PUT ${target}`);
      const opens = one.events.indexOf("OPENED");
      if (put === -1) expect(outcome).toBe("refused");
      // Open before the write: the write may already be on its way, but it is always found out.
      else if (opens < put) expect(outcome).toBe("exposed");
      else if (outcome === "stored") {
        // Open afterwards, and not seen: then every policy was read, after the write, closed.
        const read = one.events.slice(put, opens).filter((event) => event.startsWith("GET "));
        const own = model === "wac" ? ".acl" : ".acr";
        const known = one.events.slice(put, opens);
        expect(read.length).toBeGreaterThan(0);
        // Only a document that wasn't there has rules of its own that nobody had to read.
        if (existing || opened !== target) expect(known).toContain(`GET ${opened}${own}`);
      }
    }
    // The loop reached all of them. Rules under the name of a document that isn't there yet are
    // only looked at beforehand with `checkPresetAccess`.
    const unseen = !existing && opened === target;
    expect([...outcomes].sort()).toEqual(["exposed", ...(unseen ? [] : ["refused"]), "stored"]);
  });

  const several = Array.from({ length: 5 }, (_, at) => `${folder}month-${at}.ttl`);

  it.each(
    (["wac", "acp"] as const).flatMap((model) =>
      [root, folder].flatMap((opened) =>
        [true, false].map((shareReads) => ({ model, opened, shareReads })),
      ),
    ),
  )("$model: documents stored side by side are each as sure as one alone ($opened, shared reads: $shareReads)", async ({
    model,
    opened,
    shareReads,
  }) => {
    /** Later ones start while the earlier ones are being checked, written or confirmed. */
    const storeAll = (one: ReturnType<typeof pod>) =>
      Promise.all(
        several.map(async (url, at) => {
          for (let turn = 0; turn < at * 25; turn++) await Promise.resolve();
          return one.store(url);
        }),
      );
    const calm = pod(model, { existing: false, opened, shareReads });
    expect(await storeAll(calm)).toEqual(several.map(() => "stored"));
    const outcomes = new Set<string>();
    for (let at = 0; at < calm.events.length; at++) {
      const one = pod(model, { existing: false, opened, shareReads });
      one.flip(at);
      const opens = () => one.events.indexOf("OPENED");
      for (const [index, outcome] of (await storeAll(one)).entries()) {
        outcomes.add(outcome);
        const put = one.events.indexOf(`PUT ${several[index]}`);
        if (put === -1) expect(outcome).toBe("refused");
        // However it was shared, what was read before the write opened up is never relied on after.
        else if (opens() < put) expect(outcome).toBe("exposed");
        else expect(["stored", "exposed"]).toContain(outcome);
      }
    }
    expect([...outcomes].sort()).toEqual(["exposed", "refused", "stored"]);
    // Every moment of five writes is tried: under a second alone, over 5 s on a busy machine.
  }, 30_000);

  it("documents stored side by side ask for what they share once, when the host allows it", async () => {
    const policies = (one: ReturnType<typeof pod>) =>
      one.events.filter((event) => event === `GET ${root}.acl`).length;
    const alone = pod("wac", { existing: false, opened: root });
    for (const url of several) await alone.store(url);
    expect(policies(alone)).toBe(2 * several.length);
    const separate = pod("wac", { existing: false, opened: root });
    await Promise.all(several.map((url) => separate.store(url)));
    expect(policies(separate)).toBe(2 * several.length);
    const together = pod("wac", { existing: false, opened: root, shareReads: true });
    await Promise.all(several.map((url) => together.store(url)));
    expect(policies(together)).toBeLessThan(several.length);
  });

  it.each([
    "wac",
    "acp",
  ] as const)("%s: one check never leans on what an earlier one read", async (model) => {
    const one = pod(model, { existing: true, opened: root });
    expect(await one.store()).toBe("stored");
    const policy = `GET ${root}${model === "wac" ? ".acl" : ".acr"}`;
    const reads = () => one.events.filter((event) => event === policy).length;
    // Once before the write and once after it, not once for the two.
    expect(reads()).toBe(2);
    expect(await one.checks.verifyPrivateDestination(target)).toBe(true);
    expect(reads()).toBe(3);
    one.flip(one.events.length);
    expect(await one.checks.verifyPrivateDestination(target)).toBe(false);
    expect(reads()).toBe(4);
  });

  it.each([
    "wac",
    "acp",
  ] as const)("%s: one check asks for nothing twice, but for the version of the document", async (model) => {
    const one = pod(model, { existing: true, opened: root });
    await one.checks.verifyPrivateDestination(target);
    expect(new Set(one.events).size).toBe(one.events.length);
    one.events.length = 0;
    await one.checks.confirmPrivateWrite(target, {});
    const again = one.events.filter((event, index) => one.events.indexOf(event) !== index);
    // The version is asked for before, during and after the policies are read.
    expect(again).toEqual([`HEAD ${target}`, `HEAD ${target}`]);
    expect(one.events.at(-1)).toBe(`HEAD ${target}`);
  });
});
