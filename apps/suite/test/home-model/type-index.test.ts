// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { NS } from "@jeswr/suite-vocab";
import { describe, expect, it, vi } from "vitest";
import { discoverDomainItems } from "../../src/apps/home/lib/model/discovery";
import { DiscoveryBudget } from "../../src/apps/home/lib/model/discovery-budget";
import { readTypeIndexes, registrationsFrom } from "../../src/apps/home/lib/model/type-index";
import { fixtureFetch, rdf, STORAGE, WEB_ID } from "./fixtures";

describe("Type Index read model", () => {
  it("ports typed registrations, including legacy classes and both location forms", async () => {
    const dataset = await rdf(
      `
      <#a> a solid:TypeRegistration ; solid:forClass old:Book, "bad" ; solid:instance <book.ttl>, "bad" ; solid:instanceContainer <books/> .
      <#b> a solid:TypeRegistration ; solid:forClass schema:Event .
      <#c> a solid:TypeRegistration ; solid:instance <orphan.ttl> .
      <#notRegistration> solid:forClass schema:Book ; solid:instance <ignore.ttl> .
    `,
      `${STORAGE}index.ttl`,
    );
    expect(registrationsFrom(dataset)).toEqual([
      { forClass: `${NS.SCHEMA}Book`, instance: `${STORAGE}book.ttl` },
      { forClass: `${NS.SCHEMA}Book`, container: `${STORAGE}books/` },
    ]);
  });

  it("merges public and private indexes and reads a shared link just once", async () => {
    const profile = await rdf(
      "<#me> solid:publicTypeIndex <../public.ttl> ; solid:privateTypeIndex <../private.ttl>, <../public.ttl> .",
      WEB_ID,
    );
    const fetch = fixtureFetch({
      [`${STORAGE}public.ttl`]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <books/one.ttl> .",
      [`${STORAGE}private.ttl`]:
        "<#r> a solid:TypeRegistration ; solid:forClass <https://custom.example/Unknown> ; solid:instanceContainer <custom/> .",
    });
    const result = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE);
    expect(result.locations).toHaveLength(2);
    expect(result.failures).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await readTypeIndexes(fetch, WEB_ID, await rdf(""), STORAGE)).toEqual({
      locations: [],
      failures: [],
      truncated: false,
    });
  });

  it("follows preferences and reads WebID-subject index links once across both documents", async () => {
    const prefs = `${STORAGE}settings/prefs.ttl`;
    const publicIndex = `${STORAGE}public.ttl`;
    const privateIndex = `${STORAGE}private.ttl`;
    const profile = await rdf(
      `<#me> solid:publicTypeIndex <${publicIndex}> ;
      <http://www.w3.org/ns/pim/space#preferencesFile> <${prefs}>, "bad" .`,
      WEB_ID,
    );
    const fetch = fixtureFetch({
      [publicIndex]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <books/one.ttl> .",
      [prefs]: `<${WEB_ID}> solid:privateTypeIndex <${privateIndex}>, <${publicIndex}>, "bad" .
        <#someoneElse> solid:privateTypeIndex <ignore.ttl> .`,
      [privateIndex]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instanceContainer <outside-fallback/> .",
    });
    const result = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE);
    expect(result).toEqual({
      locations: [
        { forClass: `${NS.SCHEMA}Book`, instance: `${STORAGE}books/one.ttl` },
        { forClass: `${NS.SCHEMA}Book`, container: `${STORAGE}outside-fallback/` },
      ],
      failures: [],
      truncated: false,
    });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      publicIndex,
      prefs,
      privateIndex,
    ]);
  });

  it("counts preferences in the budget and keeps registrations already read", async () => {
    const profile = await rdf(
      `<#me> solid:publicTypeIndex <../public.ttl> ;
      <http://www.w3.org/ns/pim/space#preferencesFile> <../prefs.ttl> .`,
      WEB_ID,
    );
    const fetch = fixtureFetch({
      [`${STORAGE}public.ttl`]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <book.ttl> .",
      [`${STORAGE}prefs.ttl`]: `<${WEB_ID}> solid:privateTypeIndex <private.ttl> .`,
    });
    const budget = new DiscoveryBudget({ maxRequests: 2 });
    const result = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { budget });
    expect(result.locations).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(result.failures).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const items = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      budget,
      typeIndex: result.locations,
    });
    expect(items.truncated).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reports unreadable and off-storage preferences and private index links without fetching foreign URLs", async () => {
    const foreign = "https://foreign.example/prefs.ttl";
    const missing = `${STORAGE}missing-prefs.ttl`;
    const denied = `${STORAGE}denied-prefs.ttl`;
    const prefs = `${STORAGE}prefs.ttl`;
    const foreignIndex = "https://foreign.example/private.ttl";
    const profile = await rdf(
      `<#me> <http://www.w3.org/ns/pim/space#preferencesFile>
      <${foreign}>, <${missing}>, <${denied}>, <${prefs}> .`,
      WEB_ID,
    );
    const fetch = fixtureFetch({
      [denied]: 403,
      [prefs]: `<${WEB_ID}> solid:privateTypeIndex <${foreignIndex}>, <private.ttl> .`,
      [`${STORAGE}private.ttl`]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <book.ttl> .",
    });
    const result = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE);
    expect(result.locations).toHaveLength(1);
    expect(result.truncated).toBe(false);
    expect(result.failures.map(({ url }) => url)).toEqual([foreign, missing, denied, foreignIndex]);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      missing,
      denied,
      prefs,
      `${STORAGE}private.ttl`,
    ]);
  });

  it("propagates caller cancellation during preferences discovery", async () => {
    const profile = await rdf(
      "<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <../prefs.ttl> .",
      WEB_ID,
    );
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      controller.abort();
      init?.signal?.throwIfAborted();
      throw new Error("unreachable");
    });
    await expect(
      readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { signal: controller.signal }),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("caps many index links, retains partial registrations and shares requests with traversal", async () => {
    const profile = await rdf(
      `<#me> solid:publicTypeIndex ${Array.from({ length: 20 }, (_, i) => `<../index-${i}.ttl>`).join(", ")} .`,
      WEB_ID,
    );
    const fetch = fixtureFetch({
      [`${STORAGE}index-0.ttl`]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <book.ttl> .",
      [`${STORAGE}book.ttl`]: '<#it> a schema:Book ; schema:name "A book" .',
    });
    const capped = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { maxRequests: 1 });
    expect(capped.truncated).toBe(true);
    expect(capped.locations).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);

    fetch.mockClear();
    const budget = new DiscoveryBudget({ maxRequests: 3 });
    const indexes = await readTypeIndexes(
      fetch,
      WEB_ID,
      await rdf("<#me> solid:publicTypeIndex <../index-0.ttl>, <../missing.ttl> .", WEB_ID),
      STORAGE,
      { budget },
    );
    expect(indexes.truncated).toBe(false);
    expect(indexes.failures).toHaveLength(1);
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      typeIndex: indexes.locations,
      budget,
    });
    expect(result.items.map((item) => item.title)).toEqual(["A book"]);
    expect(result.truncated).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3); // Includes the failed index read.
  });

  it("propagates cancellation before and during index reads through the injected signal", async () => {
    const profile = await rdf("<#me> solid:publicTypeIndex <../index.ttl> .", WEB_ID);
    const before = new AbortController();
    before.abort();
    const fetch = fixtureFetch({});
    await expect(
      readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { signal: before.signal }),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();

    const during = new AbortController();
    const pendingFetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      during.abort();
      init?.signal?.throwIfAborted();
      throw new Error("unreachable");
    });
    await expect(
      readTypeIndexes(pendingFetch, WEB_ID, profile, STORAGE, { signal: during.signal }),
    ).rejects.toThrow();
    expect(pendingFetch).toHaveBeenCalledTimes(1);
  });

  it("carries caller cancellation from completed index reads into traversal", async () => {
    const controller = new AbortController();
    const budget = new DiscoveryBudget({ signal: controller.signal });
    const profile = await rdf("<#me> solid:publicTypeIndex <../index.ttl> .", WEB_ID);
    const fetch = fixtureFetch({
      [`${STORAGE}index.ttl`]:
        "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <book.ttl> .",
    });
    const indexes = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { budget });
    expect(indexes.truncated).toBe(false);
    expect(indexes.failures).toEqual([]);
    expect(indexes.locations).toHaveLength(1);

    const reason = new Error("Discovery cancelled");
    fetch.mockImplementationOnce(async () => {
      controller.abort(reason);
      throw reason;
    });
    await expect(
      discoverDomainItems("media", {
        storage: STORAGE,
        fetch,
        typeIndex: indexes.locations,
        budget,
      }),
    ).rejects.toBe(reason);
    expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([
      `${STORAGE}index.ttl`,
      `${STORAGE}book.ttl`,
    ]);
    expect(fetch.mock.calls.every(([, init]) => init?.signal === budget.signal)).toBe(true);
  });

  it("retains completed registrations when a later index reaches the shared deadline", async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    try {
      const budget = new DiscoveryBudget();
      const profile = await rdf(
        "<#me> solid:publicTypeIndex <../public.ttl> ; solid:privateTypeIndex <../private.ttl> .",
        WEB_ID,
      );
      const fixtures = fixtureFetch({
        [`${STORAGE}public.ttl`]:
          "<#r> a solid:TypeRegistration ; solid:forClass schema:Book ; solid:instance <book.ttl> .",
      });
      const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        if (String(input) === `${STORAGE}private.ttl`) {
          // Both indexes are asked for together; this one is still pending when time runs out.
          await new Promise((resolve) => setTimeout(resolve, 20));
          deadline.abort();
          throw deadline.signal.reason;
        }
        return fixtures(input, init);
      });
      const indexes = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { budget });
      expect(indexes).toEqual({
        locations: [{ forClass: `${NS.SCHEMA}Book`, instance: `${STORAGE}book.ttl` }],
        failures: [],
        truncated: true,
      });
      const result = await discoverDomainItems("media", {
        storage: STORAGE,
        fetch,
        typeIndex: indexes.locations,
        budget,
      });
      expect(result.items).toEqual([]);
      expect(result.failures).toEqual([]);
      expect(result.truncated).toBe(true);
      expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([
        `${STORAGE}public.ttl`,
        `${STORAGE}private.ttl`,
      ]);
      expect(fetch.mock.calls.every(([, init]) => init?.signal === budget.signal)).toBe(true);
      expect(timeout).toHaveBeenCalledTimes(1);
    } finally {
      timeout.mockRestore();
    }
  });

  it.each([
    "indexes",
    "preferences",
    "items",
  ])("aborts a pending %s read at the deadline and reports incomplete results", async (phase) => {
    const profile = await rdf("<#me> solid:publicTypeIndex <../index.ttl> .", WEB_ID);
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    const result =
      phase !== "items"
        ? await readTypeIndexes(
            fetch,
            WEB_ID,
            phase === "preferences"
              ? await rdf(
                  "<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <../prefs.ttl> .",
                  WEB_ID,
                )
              : profile,
            STORAGE,
            { timeoutMs: 10 },
          )
        : await discoverDomainItems("media", { storage: STORAGE, fetch, timeoutMs: 10 });
    expect(result.truncated).toBe(true);
    expect(result.failures).toEqual([]);
    // The two folders of an items scan are read together.
    expect(fetch).toHaveBeenCalledTimes(phase === "items" ? 2 : 1);
  });

  it("keeps the original deadline between phases and discards late responses", async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    try {
      const budget = new DiscoveryBudget();
      expect(timeout).toHaveBeenCalledWith(30_000);
      const profile = await rdf("<#me> solid:publicTypeIndex <../index.ttl> .", WEB_ID);
      const fetch = fixtureFetch({ [`${STORAGE}index.ttl`]: "" });
      expect((await readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { budget })).truncated).toBe(
        false,
      );
      deadline.abort();
      expect(
        (await discoverDomainItems("media", { storage: STORAGE, fetch, budget })).truncated,
      ).toBe(true);
      expect((await readTypeIndexes(fetch, WEB_ID, profile, STORAGE, { budget })).truncated).toBe(
        true,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(timeout).toHaveBeenCalledTimes(1);
    } finally {
      timeout.mockRestore();
    }

    const lateDeadline = new AbortController();
    const lateTimeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(lateDeadline.signal);
    try {
      const fetch: typeof globalThis.fetch = async () => {
        lateDeadline.abort();
        return new Response("", { headers: { "content-type": "text/turtle" } });
      };
      const result = await readTypeIndexes(
        fetch,
        WEB_ID,
        await rdf("<#me> solid:publicTypeIndex <../index.ttl> .", WEB_ID),
        STORAGE,
      );
      expect(result).toEqual({ locations: [], failures: [], truncated: true });
    } finally {
      lateTimeout.mockRestore();
    }
  });

  it("discards a response that completes after a concurrent read exhausted the budget", async () => {
    const budget = new DiscoveryBudget({ maxRequests: 1 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetch = vi.fn(async () => {
      await gate;
      return new Response("<#a> <#b> <#c> .", { headers: { "content-type": "text/turtle" } });
    });
    const first = budget.read(fetch, `${STORAGE}a.ttl`);
    await expect(budget.read(fetch, `${STORAGE}b.ttl`)).resolves.toBeUndefined();
    release();
    await expect(first).resolves.toBeUndefined();
    expect(budget.truncated).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("validates index request and deadline limits", async () => {
    const profile = await rdf("");
    for (const maxRequests of [0, -1, 0.1, Number.NaN])
      await expect(
        readTypeIndexes(fixtureFetch({}), WEB_ID, profile, STORAGE, { maxRequests }),
      ).rejects.toThrow("budget");
    for (const timeoutMs of [0, -1, 0.1, Number.NaN, 2_147_483_648])
      await expect(
        readTypeIndexes(fixtureFetch({}), WEB_ID, profile, STORAGE, { timeoutMs }),
      ).rejects.toThrow("timeout");
  });

  it("returns explicit absent, unreadable and out-of-scope failures without leaking credentials", async () => {
    const profile = await rdf(
      "<#me> solid:publicTypeIndex <../missing.ttl>, <https://foreign.example/index.ttl> ; solid:privateTypeIndex <../private.ttl> .",
      WEB_ID,
    );
    const fetch = fixtureFetch({ [`${STORAGE}private.ttl`]: 403 });
    const result = await readTypeIndexes(fetch, WEB_ID, profile, STORAGE);
    expect(result.locations).toEqual([]);
    expect(result.failures).toHaveLength(3);
    expect(result.failures.map((failure) => failure.url)).toContain(
      "https://foreign.example/index.ttl",
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
