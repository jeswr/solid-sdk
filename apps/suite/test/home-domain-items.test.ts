// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  domainStore,
  type HomeSession,
  PROFILE_TIMEOUT_MS,
} from "../src/apps/home/state/use-domain-items";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

let events: EventTarget;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  events = new EventTarget();
  vi.stubGlobal("window", events);
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function setup(liveUpdates = true) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const fetch = vi.fn(pod.fetch);
  const subscribe = vi.fn(pod.subscribe);
  const session: HomeSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: DEMO_NAME,
    storageUrl: DEMO_ROOT,
    fetch,
    subscribe,
    reset: async () => {},
    caps: { liveUpdates },
  };
  return { pod, fetch, subscribe, session, store: domainStore(session) };
}

async function registerCustomNote(pod: ReturnType<typeof createDemoPod>) {
  // Outside the first-party and integrations discovery paths.
  await pod.fetch(`${DEMO_ROOT}custom-notes/new.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: '<#it> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "Registered later".',
  });
  const index = `${DEMO_ROOT}settings/privateTypeIndex.ttl`;
  const previousIndex = await pod.fetch(index);
  await pod.fetch(index, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${await previousIndex.text()}\n<#registration> a <http://www.w3.org/ns/solid/terms#TypeRegistration>; <http://www.w3.org/ns/solid/terms#forClass> <https://schema.org/TextDigitalDocument>; <http://www.w3.org/ns/solid/terms#instanceContainer> <${DEMO_ROOT}custom-notes/>.`,
  });
  return index;
}

describe("Home session discovery cache", () => {
  it("gives every domain a budget and retains listed but unread cached cards beyond 256 requests", async () => {
    const { store, session, pod, fetch } = await setup();
    await pod.fetch(`${DEMO_ROOT}bookmarks/unknown.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: '<#it> a <https://unknown.example/Thing>; <https://schema.org/name> "Unknown".',
    });
    await store.refresh();
    const original = store.getSnapshot().items;
    const originalNote = original.find((item) => item.dataType?.id === "notes");
    expect(originalNote).toBeDefined();
    for (let index = 0; index < 300; index++)
      await pod.fetch(`${DEMO_ROOT}notes/aaa-${index}.ttl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: `<#it> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "Note ${index}".`,
      });
    fetch.mockClear();
    await store.refresh();
    const refreshed = store.getSnapshot();
    expect(refreshed.truncated).toBe(true);
    expect(refreshed.items).toContain(originalNote);
    // bookmarks/unknown.ttl is an uncategorised card that the Documents scan reads and discards;
    // only the Other scan, truncated here, can vouch for it.
    expect(
      original.some(
        (card) => card.domain.id === "other" && card.url === `${DEMO_ROOT}bookmarks/unknown.ttl`,
      ),
    ).toBe(true);
    for (const card of original)
      expect(refreshed.items.some((item) => item.url === card.url)).toBe(true);
    expect(fetch.mock.calls.length).toBeGreaterThan(256);
    const cold = domainStore({ ...session });
    await cold.refresh();
    expect(cold.getSnapshot().counts.get("calendar")).toBeGreaterThan(0);
    expect(cold.getSnapshot().counts.get("socials")).toBe(3);
    expect(cold.getSnapshot().counts.get("media")).toBe(3);
    // A successfully read listing can still confirm removal during a capped scan.
    await pod.fetch(originalNote?.url as string, { method: "DELETE" });
    await store.refresh();
    expect(store.getSnapshot().items.some((item) => item.url === originalNote?.url)).toBe(false);
  });
  it("counts nested files in authoritative storage metadata accounting", async () => {
    const { store, pod } = await setup();
    await store.refresh();
    const before = store.getSnapshot().used as number;
    expect(before).toBeGreaterThan(0);
    await pod.fetch(`${DEMO_ROOT}drive/nested/deep/file.bin`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(1024 * 1024),
    });
    await store.refresh();
    expect(store.getSnapshot().used).toBe(before + 1024 * 1024);
  });
  it("retries registrations that failed rather than permanently caching their failure", async () => {
    const { store, fetch, pod } = await setup();
    fetch.mockImplementation(async (input, init) =>
      String(input).includes("privateTypeIndex")
        ? new Response("Unavailable", { status: 403 })
        : pod.fetch(input, init),
    );
    await store.refresh();
    expect(store.getSnapshot().failures).toHaveLength(1);
    fetch.mockImplementation(pod.fetch);
    await store.refresh();
    expect(store.getSnapshot().failures).toEqual([]);
    expect(
      fetch.mock.calls.filter(([url]) => String(url).includes("privateTypeIndex")),
    ).toHaveLength(2);
  });
  it("queues one reconciliation for changes received during an in-flight scan", async () => {
    const { store, fetch, pod } = await setup();
    let release = () => {};
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetch.mockImplementationOnce(async (input, init) => {
      await barrier;
      return pod.fetch(input, init);
    });
    const first = store.refresh();
    expect(store.refresh()).toBe(first);
    release();
    await first;
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(1));
    expect(store.getSnapshot().refreshing).toBe(false);
  });

  it("shares all-domain reads, counts and prepared cards within a session, revalidating registrations on refresh", async () => {
    const { store, session, fetch } = await setup();
    expect(domainStore(session)).toBe(store);
    expect(domainStore({ ...session })).not.toBe(store);
    expect(store.getSnapshot().status).toBe("loading");
    await store.refresh();
    const first = store.getSnapshot();
    expect(first.status).toBe("ready");
    expect(first.counts.get("media")).toBe(3);
    expect(first.counts.get("socials")).toBe(3);
    expect(first.counts.get("mobility")).toBe(0);
    expect(first.views.size).toBe(first.items.length);
    expect(first.used).toBeGreaterThan(0);
    const count = fetch.mock.calls.length;
    store.ensureLoaded();
    expect(fetch).toHaveBeenCalledTimes(count);
    const refreshing = store.refresh();
    expect(store.getSnapshot().refreshing).toBe(true);
    expect(store.getSnapshot().items).toBe(first.items);
    await refreshing;
    expect(store.getSnapshot().updated).toBe(1);
    expect(
      fetch.mock.calls.filter(([url]) => String(url).includes("privateTypeIndex")),
    ).toHaveLength(2);
  });
  it("debounces live changes and removes the subscription when the last consumer leaves", async () => {
    const { pod, store, subscribe } = await setup();
    const changed = vi.fn();
    const stop = store.subscribe(changed);
    const stopSecond = store.subscribe(vi.fn());
    expect(subscribe).toHaveBeenCalledTimes(1);
    store.ensureLoaded();
    store.ensureLoaded();
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));
    await pod.fetch(`${DEMO_ROOT}notes/new.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: '<#it> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "New note".',
    });
    await vi.advanceTimersByTimeAsync(299);
    expect(store.getSnapshot().updated).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(1));
    expect(store.getSnapshot().items.some((item) => item.title === "New note")).toBe(true);
    stop();
    stopSecond();
    changed.mockClear();
    await pod.fetch(`${DEMO_ROOT}notes/new.ttl`, { method: "DELETE" });
    await vi.advanceTimersByTimeAsync(500);
    expect(changed).not.toHaveBeenCalled();
  });
  it("uses focus refresh when live updates are disabled, at most once per minute", async () => {
    const { store, subscribe } = await setup(false);
    const stop = store.subscribe(vi.fn());
    await store.refresh();
    expect(subscribe).not.toHaveBeenCalled();
    events.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(1));
    events.dispatchEvent(new Event("focus"));
    expect(store.getSnapshot().refreshing).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    events.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(2));
    stop();
  });
  // AUTHORED-BY Claude Opus 5.6
  it("reads the whole pod for window focus at most once a minute, but a real change at once", async () => {
    const { pod, store, fetch, subscribe } = await setup();
    const stop = store.subscribe(vi.fn());
    await store.refresh();
    const count = fetch.mock.calls.length;
    // The session reports focus as a change of the storage root, beside the window's own event.
    const report = subscribe.mock.calls[0]?.[0] as (url: string) => void;
    const focus = async () => {
      events.dispatchEvent(new Event("focus"));
      report(DEMO_ROOT);
      await vi.advanceTimersByTimeAsync(2_000);
    };
    await focus();
    await focus();
    expect(fetch).toHaveBeenCalledTimes(count);
    await pod.fetch(`${DEMO_ROOT}notes/new.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: '<#it> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "New note".',
    });
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(1));
    await vi.advanceTimersByTimeAsync(60_000);
    await focus();
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(2));
    await focus();
    expect(store.getSnapshot().updated).toBe(2);
    stop();
  });
  it("retains saved cards offline and after transport failures, and resumes on reconnect", async () => {
    const { store, fetch } = await setup();
    const stop = store.subscribe(vi.fn());
    await store.refresh();
    const saved = store.getSnapshot();
    vi.stubGlobal("navigator", { onLine: false });
    await store.refresh();
    expect(store.getSnapshot().items.map((item) => item.url)).toEqual(
      saved.items.map((item) => item.url),
    );
    vi.stubGlobal("navigator", { onLine: true });
    fetch.mockRejectedValueOnce(new Error("Offline"));
    await store.refresh();
    expect(store.getSnapshot().items.map((item) => item.url)).toEqual(
      saved.items.map((item) => item.url),
    );
    expect(store.getSnapshot().failures).toHaveLength(1);
    events.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(store.getSnapshot().failures).toEqual([]));
    stop();
  });
  it("exposes first-load errors and permits retry", async () => {
    const { store, fetch, pod } = await setup();
    fetch.mockRejectedValue(new Error("Unavailable"));
    await store.refresh();
    expect(store.getSnapshot().status).toBe("error");
    fetch.mockImplementation(pod.fetch);
    // This press may join the automatic second read, which began before the pod answered.
    await store.refresh();
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));
  });
  it.each([
    "timeout",
    "503",
    "parse",
  ])("loads known containers when the profile fails on first load: %s", async (failure) => {
    const { store, session, fetch, pod } = await setup();
    const profile = session.webId.split("#")[0];
    fetch.mockImplementation(async (input, init) => {
      if (String(input) !== profile) return pod.fetch(input, init);
      if (failure === "timeout") throw new DOMException("Timed out", "TimeoutError");
      return failure === "503"
        ? new Response(null, { status: 503 })
        : new Response("invalid Turtle", { headers: { "content-type": "text/turtle" } });
    });
    await store.refresh();
    const result = store.getSnapshot();
    expect(result.status).toBe("ready");
    expect(result.counts.get("media")).toBe(3);
    expect(result.items.some((item) => item.title === "Launch plan")).toBe(true);
    expect(result.failures).toEqual([{ url: profile, error: expect.any(Error) }]);
    const asked = () => fetch.mock.calls.filter(([input]) => String(input) === profile).length;
    // It is read once more without being asked, and only once.
    await vi.waitFor(() => expect(store.getSnapshot().loadedAt).toBeDefined());
    await vi.waitFor(() => expect(store.getSnapshot().updated).toBe(1));
    expect(store.getSnapshot().refreshing).toBe(false);
    expect(asked()).toBe(2);
    fetch.mockImplementation(pod.fetch);
    await store.refresh();
    expect(store.getSnapshot().failures).toEqual([]);
    // Who the owner is, and how to reach them.
    expect(store.getSnapshot().counts.get("personal")).toBe(2);
  });
  it("finds everything by itself after a profile that failed once", async () => {
    const { store, session, fetch, pod } = await setup();
    const profile = session.webId.split("#")[0];
    fetch.mockImplementationOnce(async () => new Response(null, { status: 503 }));
    await store.refresh();
    expect(String(fetch.mock.calls[0]?.[0])).toBe(profile);
    expect(store.getSnapshot().failures).toHaveLength(1);
    await vi.waitFor(() => expect(store.getSnapshot().failures).toEqual([]));
    expect(store.getSnapshot().counts.get("personal")).toBe(2);
    // The next failure gets its own second try.
    fetch.mockImplementationOnce(async () => new Response(null, { status: 503 }));
    await store.refresh();
    expect(store.getSnapshot().failures).toHaveLength(1);
    fetch.mockImplementation(pod.fetch);
    await vi.waitFor(() => expect(store.getSnapshot().failures).toEqual([]));
  });
  it("gives container discovery a fresh deadline after the profile request times out", async () => {
    const { store, session, fetch, pod } = await setup();
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce((ms) => {
      // A slow phone took more than five seconds, and the cards then claimed to be incomplete.
      expect(ms).toBe(PROFILE_TIMEOUT_MS);
      expect(ms).toBeGreaterThanOrEqual(20_000);
      setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
      return controller.signal;
    });
    fetch.mockImplementation((input, init) =>
      String(input) === session.webId.split("#")[0]
        ? new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            });
          })
        : pod.fetch(input, init),
    );
    const loading = store.refresh();
    await vi.advanceTimersByTimeAsync(PROFILE_TIMEOUT_MS);
    await loading;
    expect(store.getSnapshot().status).toBe("ready");
    expect(store.getSnapshot().counts.get("media")).toBe(3);
    expect(store.getSnapshot().truncated).toBe(false);
    expect(store.getSnapshot().failures).toHaveLength(1);
  });
  it("retains partial cards with failures and retries the scan", async () => {
    const { store, fetch, pod } = await setup();
    fetch.mockImplementation(async (input, init) =>
      String(input).endsWith("notes/")
        ? new Response("Unavailable", { status: 403 })
        : pod.fetch(input, init),
    );
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
    expect(store.getSnapshot().failures).toHaveLength(1);
    expect(store.getSnapshot().counts.get("media")).toBe(3);
    fetch.mockImplementation(pod.fetch);
    await store.refresh();
    expect(store.getSnapshot().failures).toEqual([]);
    expect(store.getSnapshot().items.some((item) => item.dataType?.id === "notes")).toBe(true);
  });

  it.each([
    { webId: "https://identity.example/card#me", storageUrl: DEMO_ROOT },
    { webId: DEMO_WEBID, storageUrl: `${DEMO_ROOT}private/` },
  ])("reads external profile $webId without the session transport or credentials", async ({
    webId,
    storageUrl,
  }) => {
    const { session, fetch } = await setup();
    const anonymous = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(
          `<#me> a <http://xmlns.com/foaf/0.1/Person>; <http://xmlns.com/foaf/0.1/name> "Alice".`,
          { headers: { "content-type": "text/turtle" } },
        ),
    );
    vi.stubGlobal("fetch", anonymous);
    const store = domainStore({ ...session, webId, storageUrl });
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
    expect(anonymous).toHaveBeenCalledExactlyOnceWith(
      webId.split("#")[0],
      expect.objectContaining({ credentials: "omit", redirect: "error" }),
    );
    expect(fetch.mock.calls.some(([input]) => String(input) === webId.split("#")[0])).toBe(false);
    expect(fetch).toHaveBeenCalled();
  });

  it.each([
    { path: "notes/", failure: 503 },
    { path: "notes/", failure: new TypeError("Connection lost") },
    { path: "notes/weekend.ttl", failure: 503 },
    { path: "notes/weekend.ttl", failure: new TypeError("Connection lost") },
  ])("preserves cached notes after a mid-scan $path failure: $failure", async ({
    path,
    failure,
  }) => {
    const { store, fetch, pod } = await setup();
    await store.refresh();
    const saved = store.getSnapshot();
    const notes = saved.items.filter((item) => item.dataType?.id === "notes");
    expect(notes.length).toBeGreaterThan(0);
    fetch.mockImplementation(async (input, init) => {
      if (String(input) === `${DEMO_ROOT}${path}`) {
        if (failure instanceof Error) throw failure;
        return new Response(null, { status: failure });
      }
      return pod.fetch(input, init);
    });
    await store.refresh();
    const next = store.getSnapshot();
    expect(next.status).toBe("ready");
    expect(next.failures).toHaveLength(1);
    expect(next.items.filter((item) => item.dataType?.id === "notes")).toEqual(notes);
    expect(next.counts.get("documents")).toBe(saved.counts.get("documents"));
    for (const note of notes) expect(next.views.get(note)).toEqual(saved.views.get(note));
    fetch.mockImplementation(pod.fetch);
    await store.refresh();
    expect(store.getSnapshot().failures).toEqual([]);
  });

  it("keeps unvisited registered cards after an index failure while removing confirmed deletions", async () => {
    const { store, pod, fetch } = await setup();
    const index = await registerCustomNote(pod);
    await store.refresh();
    const custom = store.getSnapshot().items.find((item) => item.title === "Registered later");
    expect(custom).toBeDefined();
    await pod.fetch(`${DEMO_ROOT}notes/weekend.ttl`, { method: "DELETE" });
    fetch.mockImplementation(async (input, init) =>
      String(input) === index ? new Response(null, { status: 503 }) : pod.fetch(input, init),
    );
    await store.refresh();
    expect(store.getSnapshot().failures).toHaveLength(1);
    expect(store.getSnapshot().items).toContain(custom);
    expect(
      store.getSnapshot().items.some((item) => item.url === `${DEMO_ROOT}notes/weekend.ttl`),
    ).toBe(false);
    fetch.mockImplementation(async (input, init) =>
      String(input) === index ? new Response(null, { status: 403 }) : pod.fetch(input, init),
    );
    await store.refresh();
    expect(store.getSnapshot().items.some((item) => item.title === "Registered later")).toBe(false);
  });

  it.each(
    [401, 403, 404, 410].flatMap((status) => [
      { status, unavailable: "public" },
      { status, unavailable: "private" },
    ]),
  )("preserves only the affected index's cards with $unavailable HTTP $status and the other index's 503", async ({
    status,
    unavailable,
  }) => {
    const { store, pod, fetch } = await setup();
    const privateIndex = await registerCustomNote(pod);
    const publicIndex = `${DEMO_ROOT}settings/publicTypeIndex.ttl`;
    const publicNote = `${DEMO_ROOT}public-notes/one.ttl`;
    await pod.fetch(publicNote, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: '<#it> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "Public note".',
    });
    await pod.fetch(publicIndex, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `<#r> a <http://www.w3.org/ns/solid/terms#TypeRegistration>;
        <http://www.w3.org/ns/solid/terms#forClass> <https://schema.org/TextDigitalDocument>;
        <http://www.w3.org/ns/solid/terms#instance> <${publicNote}#it>.`,
    });
    const profileUrl = DEMO_WEBID.split("#")[0] as string;
    const profile = await pod.fetch(profileUrl);
    await pod.fetch(profileUrl, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `${await profile.text()}\n<${DEMO_WEBID}> <http://www.w3.org/ns/solid/terms#publicTypeIndex> <${publicIndex}>.`,
    });
    await store.refresh();
    const saved = store.getSnapshot();
    const privateCard = saved.items.find((item) => item.title === "Registered later");
    const publicCard = saved.items.find((item) => item.url === publicNote);
    expect(privateCard).toBeDefined();
    expect(publicCard).toBeDefined();
    fetch.mockImplementation(async (input, init) => {
      if (String(input) === publicIndex)
        return new Response(null, { status: unavailable === "public" ? status : 503 });
      if (String(input) === privateIndex)
        return new Response(null, { status: unavailable === "private" ? status : 503 });
      return pod.fetch(input, init);
    });
    await store.refresh();
    const next = store.getSnapshot();
    expect(next.status).toBe("ready");
    expect(next.failures.map((failure) => failure.url)).toEqual([publicIndex, privateIndex]);
    expect(next.items).toContain(unavailable === "public" ? privateCard : publicCard);
    expect(next.items).not.toContain(unavailable === "public" ? publicCard : privateCard);
    expect(next.counts.get("media")).toBe(3);
  });

  it.each([
    401, 403, 404, 410,
  ])("evicts a cached profile after confirmed HTTP %s", async (status) => {
    const { store, session, fetch, pod } = await setup();
    await store.refresh();
    const profileUrl = session.webId.split("#")[0];
    expect(store.getSnapshot().items.some((item) => item.url === profileUrl)).toBe(true);
    fetch.mockImplementation(async (input, init) =>
      String(input) === profileUrl ? new Response(null, { status }) : pod.fetch(input, init),
    );
    await store.refresh();
    expect(store.getSnapshot().items.some((item) => item.url === profileUrl)).toBe(false);
    expect(store.getSnapshot().counts.get("media")).toBe(3);
  });

  it.each([
    401, 403, 404, 410,
  ])("evicts an external cached profile after confirmed HTTP %s and keeps scanning storage", async (status) => {
    const { session, fetch } = await setup();
    const webId = "https://identity.example/card#me";
    const anonymous = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(
          `<${webId}> a <http://xmlns.com/foaf/0.1/Person>; <http://xmlns.com/foaf/0.1/name> "Alice".`,
          { headers: { "content-type": "text/turtle" } },
        ),
    );
    vi.stubGlobal("fetch", anonymous);
    const store = domainStore({ ...session, webId });
    await store.refresh();
    expect(store.getSnapshot().counts.get("personal")).toBe(1);
    anonymous.mockResolvedValueOnce(new Response(null, { status }));
    await store.refresh();
    expect(store.getSnapshot().counts.get("personal")).toBe(0);
    expect(store.getSnapshot().counts.get("media")).toBe(3);
    expect(store.getSnapshot().failures).toEqual([
      { url: webId.split("#")[0], error: expect.any(Error) },
    ]);
    expect(
      fetch.mock.calls.some(([url]) => String(url).startsWith("https://identity.example/")),
    ).toBe(false);
  });

  it.each([401, 403, 404, 410])("drops cached notes after confirmed HTTP %s", async (status) => {
    const { store, fetch, pod } = await setup();
    await store.refresh();
    expect(store.getSnapshot().items.some((item) => item.dataType?.id === "notes")).toBe(true);
    fetch.mockImplementation(async (input, init) =>
      String(input) === `${DEMO_ROOT}notes/`
        ? new Response(null, { status })
        : pod.fetch(input, init),
    );
    await store.refresh();
    expect(store.getSnapshot().items.some((item) => item.dataType?.id === "notes")).toBe(false);
    expect(store.getSnapshot().counts.get("media")).toBe(3);
  });

  it("settles an offline demo pod cold open on the offline state without reading it", async () => {
    // The browser demo pod behaves like a remote server: unreachable while offline.
    const { session, fetch } = await setup();
    vi.stubGlobal("navigator", { onLine: false });
    const cold = domainStore({ ...session });
    cold.ensureLoaded();
    await vi.waitFor(() => expect(cold.getSnapshot().status).toBe("offline"));
    expect(cold.getSnapshot().items).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows what the phone app saved when it opens offline, without dating it", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    const { session, fetch } = await setup();
    vi.stubGlobal("navigator", { onLine: false });
    // The phone's page cache answers in the session's own fetch.
    const cold = domainStore({ ...session, mode: "solid" as const });
    await cold.refresh();
    expect(cold.getSnapshot().status).toBe("ready");
    expect(cold.getSnapshot().items.length).toBeGreaterThan(0);
    expect(cold.getSnapshot().loadedAt).toBeUndefined();
    // Asking again offline would say the same.
    fetch.mockClear();
    await cold.refresh();
    expect(fetch).not.toHaveBeenCalled();
    // Nothing saved, whether the reads fail one by one or all at once.
    for (const failing of [
      vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
      vi.fn<typeof globalThis.fetch>(() => {
        throw new TypeError("Failed to fetch");
      }),
    ]) {
      const empty = domainStore({ ...session, mode: "solid" as const, fetch: failing });
      await empty.refresh();
      expect(empty.getSnapshot().status).toBe("offline");
    }
  });

  it("settles an offline network cold open without reading the network or another account's cards", async () => {
    const { session } = await setup();
    const network = { ...session, mode: "solid" as const };
    const warm = domainStore(network);
    await warm.refresh();
    expect(warm.getSnapshot().items.length).toBeGreaterThan(0);
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("navigator", { onLine: false });
    const cold = domainStore({ ...network, webId: "https://bob.example/card#me", fetch });
    await cold.refresh();
    expect(cold.getSnapshot().status).toBe("offline");
    expect(cold.getSnapshot().items).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    const saved = warm.getSnapshot();
    await warm.refresh();
    expect(warm.getSnapshot().items).toBe(saved.items);
  });

  it.each([
    "retry",
    "focus",
    "live",
  ])("discovers newly registered containers on %s", async (trigger) => {
    const { store, pod, fetch } = await setup();
    const stop = store.subscribe(vi.fn());
    await store.refresh();
    const index = await registerCustomNote(pod);
    if (trigger === "retry") await store.refresh();
    else if (trigger === "focus") events.dispatchEvent(new Event("focus"));
    else await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() =>
      expect(store.getSnapshot().items.some((item) => item.title === "Registered later")).toBe(
        true,
      ),
    );
    expect(fetch.mock.calls.filter(([url]) => String(url) === index)).toHaveLength(2);
    stop();
  });
});
