// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { INDEX_LIMITS, MAX_RDF_BYTES } from "../src/apps/contacts/lib/model/transport";
import {
  ContactsController,
  ContactsOfflineError,
  OFFLINE_MESSAGE,
} from "../src/apps/contacts/state/controller";
import {
  CONTACTS_CACHE_PREFIX,
  ContactsReadCache,
  contactsCacheKey,
  MAX_CACHE_CHARS,
} from "../src/apps/contacts/state/offline-cache";
import { clearCopiedKeys } from "../src/lib/session/device-storage";
import {
  ALICE,
  BOOK,
  INDEX,
  MemoryIntentStorage,
  PEOPLE,
  PM,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const KEY = contactsCacheKey(WEBID, ROOT);
const DOC = `${ROOT}contacts/doc.ttl`;
const offlineError = () => new TypeError("Failed to fetch");
/** The device is known to be offline, so a network failure may use the saved copy. */
const OFFLINE = { offline: () => true };

/** Keep one load recording on `cache`; `save` saves it and starts the next. */
function recording(cache: ContactsReadCache) {
  let load = cache.begin();
  return (replace: boolean) => {
    cache.persist(load, replace);
    load = cache.begin();
  };
}

/** A pod double whose documents are plain strings, switchable offline. */
function network(files: Record<string, string | null> = {}) {
  const state = { offline: false };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (state.offline) throw offlineError();
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method !== "GET") return new Response(null, { status: 204 });
    const body = files[url.replace(/#.*/, "")];
    if (body === undefined) return new Response(null, { status: 404 });
    if (body === null) return new Response(null, { status: 500 });
    return new Response(body, { headers: { "content-type": "text/n3", etag: '"7"' } });
  });
  return { state, fetch: fetch as unknown as typeof globalThis.fetch, calls: fetch };
}

describe("Contacts saved copy", () => {
  it("serves the last read body, type and ETag when the pod cannot be reached", async () => {
    const storage = new MemoryIntentStorage();
    const net = network({ [DOC]: "<a> <b> <c> ." });
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const saveCache = recording(cache);
    const fetch = cache.wrap(net.fetch);
    await (await fetch(`${DOC}#this`)).text();
    expect(storage.getItem(KEY)).toBeNull(); // Saved only once the load completes.
    saveCache(false);
    expect(JSON.parse(storage.getItem(KEY) ?? "")).toEqual([
      [DOC, { body: "<a> <b> <c> .", etag: '"7"', type: "text/n3" }],
    ]);
    net.state.offline = true;
    const fresh = new ContactsReadCache(storage, KEY, OFFLINE);
    const served = await fresh.wrap(net.fetch)(new URL(DOC));
    expect(served.status).toBe(200);
    expect(served.headers.get("etag")).toBe('"7"');
    expect(served.headers.get("content-type")).toBe("text/n3");
    expect(await served.text()).toBe("<a> <b> <c> .");
    expect([fresh.hits, fresh.failures]).toEqual([1, 1]);
    // A document never read, and any write, still fails.
    await expect(fresh.wrap(net.fetch)(`${ROOT}other.ttl`)).rejects.toThrow("Failed to fetch");
    await expect(fresh.wrap(net.fetch)(DOC, { method: "PUT", body: "" })).rejects.toThrow(
      "Failed to fetch",
    );
    expect([fresh.hits, fresh.failures]).toEqual([1, 3]);
  });

  it("reads the method and URL from a Request and never records writes", async () => {
    const storage = new MemoryIntentStorage();
    const net = network({ [DOC]: "x" });
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const saveCache = recording(cache);
    const fetch = cache.wrap(net.fetch);
    await fetch(new Request(DOC, { method: "PUT", body: "y" }));
    await fetch(DOC, { method: "delete" });
    saveCache(false);
    expect(storage.getItem(KEY)).toBe("[]");
    await fetch(new Request(DOC));
    saveCache(false);
    expect(JSON.parse(storage.getItem(KEY) ?? "")).toHaveLength(1);
  });

  it("keeps a missing ETag and defaults a missing content type", async () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "z", etag: null, type: "text/turtle" }]]));
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const served = await cache.wrap(async () => {
      throw offlineError();
    })(DOC);
    expect(served.headers.get("etag")).toBeNull();
    const plain = new ContactsReadCache(storage, KEY, OFFLINE);
    const savePlain = recording(plain);
    // A stream body carries no content type of its own.
    const untyped = new Blob(["q"]).stream();
    await plain.wrap(async () => new Response(untyped))(DOC);
    savePlain(true);
    expect(JSON.parse(storage.getItem(KEY) ?? "")).toEqual([
      [DOC, { body: "q", etag: null, type: "text/turtle" }],
    ]);
  });

  it("does not stand in for an aborted request", async () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "z", etag: null, type: "text/turtle" }]]));
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const controller = new AbortController();
    controller.abort();
    const aborted = new DOMException("Aborted", "AbortError");
    await expect(
      cache.wrap(async () => {
        throw aborted;
      })(DOC, { signal: controller.signal }),
    ).rejects.toBe(aborted);
    expect([cache.hits, cache.failures]).toEqual([0, 0]);
  });

  it("forgets documents found missing, and a full load drops documents it no longer reads", async () => {
    const storage = new MemoryIntentStorage();
    const other = `${ROOT}contacts/other.ttl`;
    const files: Record<string, string | null> = { [DOC]: "a", [other]: "b" };
    const net = network(files);
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const saveCache = recording(cache);
    const fetch = cache.wrap(net.fetch);
    await fetch(DOC);
    await fetch(other);
    saveCache(true);
    expect(JSON.parse(storage.getItem(KEY) ?? "")).toHaveLength(2);
    delete files[DOC];
    await fetch(DOC); // 404
    files[other] = null;
    await fetch(other); // 500: an HTTP error neither replaces nor removes the copy.
    saveCache(false);
    expect(JSON.parse(storage.getItem(KEY) ?? "").map(([url]: [string]) => url)).toEqual([other]);
    files[DOC] = "c";
    await fetch(DOC);
    saveCache(true);
    expect(JSON.parse(storage.getItem(KEY) ?? "").map(([url]: [string]) => url)).toEqual([DOC]);
  });

  it("keeps no partial copy when it is too large or storage refuses it", async () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(KEY, "[]");
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const saveCache = recording(cache);
    const body = "x".repeat(MAX_RDF_BYTES - 1);
    const fetch = cache.wrap(async () => new Response(body));
    for (let index = 0; index * body.length <= MAX_CACHE_CHARS; index++)
      await fetch(`${ROOT}contacts/${index}.ttl`);
    saveCache(false);
    expect(storage.getItem(KEY)).toBeNull();
    // In this tab the copy still stands in.
    const served = await cache.wrap(async () => {
      throw offlineError();
    })(`${ROOT}contacts/0.ttl`);
    expect((await served.text()).length).toBe(body.length);

    const refusing = {
      getItem: () => null,
      setItem: vi.fn(() => {
        throw new DOMException("Quota", "QuotaExceededError");
      }),
      removeItem: vi.fn(() => {
        throw new Error("blocked");
      }),
    };
    const blocked = new ContactsReadCache(refusing, KEY, OFFLINE);
    const saveBlocked = recording(blocked);
    await blocked.wrap(async () => new Response("a"))(DOC);
    expect(() => saveBlocked(false)).not.toThrow();
    expect(refusing.removeItem).toHaveBeenCalledWith(KEY);
    expect(() => blocked.clear()).not.toThrow();
    // No storage at all: memory only.
    const memory = new ContactsReadCache(null, KEY, OFFLINE);
    const saveMemory = recording(memory);
    await memory.wrap(async () => new Response("m"))(DOC);
    saveMemory(false);
    memory.clear();
    await expect(
      memory.wrap(async () => {
        throw offlineError();
      })(DOC),
    ).rejects.toThrow("Failed to fetch");
  });

  it("skips a body over the RDF limit and passes other read errors on", async () => {
    const storage = new MemoryIntentStorage();
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const saveCache = recording(cache);
    await cache.wrap(async () => new Response("y".repeat(INDEX_LIMITS.bytes + 1)))(DOC);
    saveCache(false);
    expect(storage.getItem(KEY)).toBe("[]");
    const broken = new ReadableStream({
      start(controller) {
        controller.error(new Error("stream broke"));
      },
    });
    await expect(cache.wrap(async () => new Response(broken))(DOC)).rejects.toThrow("stream broke");
  });

  it("ignores a corrupt or malformed copy", async () => {
    const offline = async () => {
      throw offlineError();
    };
    for (const stored of [
      "{",
      '{"not":"a list"}',
      JSON.stringify([
        "x",
        [DOC],
        [1, {}],
        [DOC, null],
        [DOC, { body: 1, etag: null, type: "t" }],
        [DOC, { body: "b", etag: 2, type: "t" }],
        [DOC, { body: "b", etag: null, type: 3 }],
      ]),
    ]) {
      const storage = new MemoryIntentStorage();
      storage.setItem(KEY, stored);
      await expect(new ContactsReadCache(storage, KEY, OFFLINE).wrap(offline)(DOC)).rejects.toThrow(
        "Failed to fetch",
      );
    }
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
      removeItem: () => {},
    };
    await expect(new ContactsReadCache(throwing, KEY, OFFLINE).wrap(offline)(DOC)).rejects.toThrow(
      "Failed to fetch",
    );
  });

  it("saves and serves nothing while offline copies are turned off", async () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "z", etag: null, type: "text/turtle" }]]));
    const net = network({ [DOC]: "a" });
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    cache.setEnabled(false);
    const saveCache = recording(cache);
    expect(storage.getItem(KEY)).toBeNull();
    await cache.wrap(net.fetch)(DOC);
    saveCache(false);
    expect(storage.getItem(KEY)).toBeNull();
    net.state.offline = true;
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "z", etag: null, type: "text/turtle" }]]));
    await expect(cache.wrap(net.fetch)(DOC)).rejects.toThrow("Failed to fetch");
    cache.setEnabled(true);
    expect(storage.getItem(KEY)).not.toBeNull();
  });

  it("clears every saved copy of one account and nothing else", () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(contactsCacheKey(WEBID, ROOT), "1");
    storage.setItem(contactsCacheKey(WEBID, "https://other.example/"), "2");
    storage.setItem(contactsCacheKey(`${WEBID}x`, ROOT), "3");
    storage.setItem("unrelated", "4");
    clearCopiedKeys([WEBID], storage);
    expect([...storage.values.keys()]).toEqual([contactsCacheKey(`${WEBID}x`, ROOT), "unrelated"]);
    expect(CONTACTS_CACHE_PREFIX).toBe("suite.contacts.cache.v1.");
    const blocked = {
      length: 1,
      key: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(() => clearCopiedKeys([WEBID], blocked as unknown as Storage)).not.toThrow();
    // Without a storage argument it uses the browser's, which this environment lacks.
    expect(() => clearCopiedKeys([WEBID])).not.toThrow();
  });
});

async function offlineSetup() {
  const { pod } = await setup();
  pod.seed(
    PEOPLE,
    `${VCARD_PREFIX} <${ALICE}#this> vcard:fn "Alice"; vcard:inAddressBook <${BOOK}#this>.`,
  );
  pod.seed(
    `${ROOT}profile/card`,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. <#me> solid:privateTypeIndex <${INDEX}>.`,
  );
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. @prefix vcard: <http://www.w3.org/2006/vcard/ns#>. <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>. <#pm> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}#it>.`,
  );
  // `device`: the device reports itself offline although the pod still answers reads.
  const link = { offline: false, writes: false, device: false };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (link.offline || (link.writes && (init?.method ?? "GET") !== "GET")) throw offlineError();
    return pod.fetch(input, init);
  };
  const errors = vi.fn();
  const intents = new MemoryIntentStorage();
  const saved = new MemoryIntentStorage();
  const cache = new ContactsReadCache(saved, KEY, {
    offline: () => link.offline || link.device,
  });
  const controller = new ContactsController(
    fetch,
    ROOT,
    WEBID,
    errors,
    () => intents,
    () => {},
    cache,
  );
  await controller.refresh();
  expect(controller.getSnapshot().status, String(controller.getSnapshot().error)).toBe("ready");
  return { controller, pod, link, errors, intents, saved };
}
const names = (controller: ContactsController) =>
  controller
    .getSnapshot()
    .data.people.map((person) => person.data.name)
    .sort();

describe("Contacts offline", () => {
  it("shows the saved copy offline, refuses changes, and returns to the pod on reconnect", async () => {
    const { controller, pod, link, errors, saved } = await offlineSetup();
    expect(controller.getSnapshot().offline).toBeUndefined();
    expect(saved.getItem(KEY)).not.toBeNull();
    const online = names(controller);
    expect(online.length).toBeGreaterThan(0);

    link.offline = true;
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", offline: true });
    expect(names(controller)).toEqual(online);
    expect(controller.getSnapshot().data.flat.length).toBeGreaterThan(0);

    const writes = pod.writes.length;
    const created = controller.create({ name: "Offline Olly" });
    await expect(created).rejects.toBeInstanceOf(ContactsOfflineError);
    await expect(controller.migrate()).rejects.toThrow(OFFLINE_MESSAGE);
    expect(errors).toHaveBeenCalledWith(OFFLINE_MESSAGE);
    expect(pod.writes).toHaveLength(writes);

    link.offline = false;
    await controller.refresh();
    expect(controller.getSnapshot().offline).toBeUndefined();
    await controller.create({ name: "Online Olive" });
    expect(names(controller)).toContain("Online Olive");
    expect(controller.getSnapshot().offline).toBeUndefined();
  });

  it("refuses changes while the device is known to be offline, before any write", async () => {
    const { controller, pod, errors } = await offlineSetup();
    const writes = pod.writes.length;
    controller.setOnline(false);
    await expect(
      controller.update(controller.getSnapshot().data.people[0]?.url ?? "", {}),
    ).rejects.toBeInstanceOf(ContactsOfflineError);
    expect(errors).toHaveBeenCalledWith(OFFLINE_MESSAGE);
    expect(pod.writes).toHaveLength(writes);
    controller.setOnline(true);
    await controller.create({ name: "Back Bea" });
    expect(names(controller)).toContain("Back Bea");
  });

  it("without a saved copy an offline load is still an error", async () => {
    const { controller, link, saved } = await offlineSetup();
    saved.removeItem(KEY);
    const fresh = new ContactsController(
      async () => {
        throw offlineError();
      },
      ROOT,
      WEBID,
      () => {},
      () => new MemoryIntentStorage(),
      () => {},
      new ContactsReadCache(saved, KEY, OFFLINE),
    );
    await fresh.refresh();
    expect(fresh.getSnapshot().status).toBe("error");
    expect(fresh.getSnapshot().offline).toBeUndefined();
    link.offline = true;
    expect(controller.getSnapshot().status).toBe("ready");
  });

  it("keeps a journaled change pending offline and finishes it on reconnect", async () => {
    const { controller, link, intents, errors } = await offlineSetup();
    // The create is journaled, then its first write cannot reach the pod.
    link.writes = true;
    await expect(controller.create({ name: "Pending Pat" })).rejects.toThrow();
    // Reads still reach the pod: the contacts are shown, with the change noted.
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      unfinished: ["“Pending Pat”"],
    });
    expect(intents.values.size).toBe(1);

    link.offline = true;
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", offline: true });
    expect(names(controller)).not.toContain("Pending Pat");
    expect(intents.values.size).toBe(1);

    link.offline = false;
    link.writes = false;
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({ status: "ready" });
    expect(controller.getSnapshot().offline).toBeUndefined();
    expect(names(controller)).toContain("Pending Pat");
    expect(intents.values.size).toBe(0);
    expect(errors).toHaveBeenCalled();
  });

  it("a recovery that cannot reach the pod is noted, and never hides the contacts", async () => {
    const { controller, link, intents } = await offlineSetup();
    link.device = true;
    link.writes = true;
    await expect(controller.create({ name: "Stuck Sam" })).rejects.toThrow();
    expect(intents.values.size).toBe(1);
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      unfinished: ["“Stuck Sam”"],
    });
    expect(names(controller)).toContain("Alice");
    expect(controller.getSnapshot().offline).toBeUndefined();
  });

  it("a recovery the pod refuses for now is noted, and never hides the contacts", async () => {
    const { controller, pod, intents } = await offlineSetup();
    pod.fail = (_url, method) =>
      method === "GET" ? undefined : new Response(null, { status: 500 });
    await expect(controller.create({ name: "Refused Rae" })).rejects.toThrow();
    expect(intents.values.size).toBe(1);
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      unfinished: ["“Refused Rae”"],
    });
    expect(names(controller)).toContain("Alice");
  });
});

describe("Contacts saved copy: only a real network failure stands in (F6)", () => {
  const savedCopy = () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "z", etag: null, type: "text/turtle" }]]));
    return storage;
  };
  const throwing = (error: unknown) => async () => {
    throw error;
  };

  it("rethrows a session error instead of serving the copy, and does not count it", async () => {
    const cache = new ContactsReadCache(savedCopy(), KEY, { offline: () => true });
    const session = new Error("Account session is unavailable");
    await expect(cache.wrap(throwing(session))(DOC)).rejects.toBe(session);
    expect([cache.hits, cache.failures]).toEqual([0, 0]);
  });

  it("rethrows a TypeError while the device still reports itself online", async () => {
    const online = { value: true };
    const cache = new ContactsReadCache(savedCopy(), KEY, { offline: () => !online.value });
    const bug = new TypeError("Cannot read properties of undefined");
    await expect(cache.wrap(throwing(bug))(DOC)).rejects.toBe(bug);
    expect([cache.hits, cache.failures]).toEqual([0, 0]);
    online.value = false;
    expect((await cache.wrap(throwing(offlineError()))(DOC)).status).toBe(200);
    expect([cache.hits, cache.failures]).toEqual([1, 1]);
  });

  it("by default trusts only the browser's own offline flag", async () => {
    const cache = new ContactsReadCache(savedCopy(), KEY);
    const flag = vi.spyOn(globalThis, "navigator", "get");
    try {
      flag.mockReturnValue({ onLine: true } as Navigator);
      await expect(cache.wrap(throwing(offlineError()))(DOC)).rejects.toThrow("Failed to fetch");
      flag.mockReturnValue(undefined as unknown as Navigator);
      await expect(cache.wrap(throwing(offlineError()))(DOC)).rejects.toThrow("Failed to fetch");
      flag.mockReturnValue({ onLine: false } as Navigator);
      expect((await cache.wrap(throwing(offlineError()))(DOC)).status).toBe(200);
    } finally {
      flag.mockRestore();
    }
  });

  it("a session error during a load ends in an error, not the saved copy", async () => {
    const { controller, link, saved } = await offlineSetup();
    const fresh = new ContactsController(
      throwing(new Error("Account session is unavailable")),
      ROOT,
      WEBID,
      () => {},
      () => new MemoryIntentStorage(),
      () => {},
      new ContactsReadCache(saved, KEY, { offline: () => true }),
    );
    await fresh.refresh();
    expect(fresh.getSnapshot().status).toBe("error");
    expect(fresh.getSnapshot().offline).toBeUndefined();
    link.offline = true;
    expect(controller.getSnapshot().status).toBe("ready");
  });
});

describe("Contacts saved copy: settings not yet known, and overlapping loads (F10)", () => {
  it("writes nothing until the setting is known, then writes the last load if it is on", async () => {
    const storage = new MemoryIntentStorage();
    const net = network({ [DOC]: "a" });
    const cache = new ContactsReadCache(storage, KEY, { ...OFFLINE, enabled: null });
    const load = cache.begin();
    await cache.wrap(net.fetch)(DOC);
    cache.persist(load, true);
    expect(storage.getItem(KEY)).toBeNull();
    // The load's documents still stand in for this tab meanwhile.
    net.state.offline = true;
    expect(await (await cache.wrap(net.fetch)(DOC)).text()).toBe("a");
    cache.setEnabled(true);
    expect(JSON.parse(storage.getItem(KEY) ?? "")).toHaveLength(1);
    // Known and on: nothing more is pending.
    storage.removeItem(KEY);
    cache.setEnabled(true);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("never writes a load finished while the setting was unknown when it turns out off", async () => {
    const storage = new MemoryIntentStorage();
    const cache = new ContactsReadCache(storage, KEY, { ...OFFLINE, enabled: null });
    const load = cache.begin();
    await cache.wrap(async () => new Response("a"))(DOC);
    cache.persist(load, true);
    cache.setEnabled(false);
    cache.setEnabled(true);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("a superseded load cannot overwrite a newer one's copy", async () => {
    const storage = new MemoryIntentStorage();
    const files: Record<string, string | null> = { [DOC]: "old" };
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const fetch = cache.wrap(network(files).fetch);
    const older = cache.begin();
    await fetch(DOC);
    files[DOC] = "new";
    const newer = cache.begin();
    await fetch(DOC);
    cache.persist(newer, true);
    cache.persist(older, true);
    expect(JSON.parse(storage.getItem(KEY) ?? "")[0][1].body).toBe("new");
  });

  it("a load saves only what was read while it ran, not an earlier offline load's reads", async () => {
    const storage = new MemoryIntentStorage();
    const other = `${ROOT}contacts/other.ttl`;
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const fetch = cache.wrap(network({ [DOC]: "a", [other]: "b" }).fetch);
    const offline = cache.begin();
    await fetch(other);
    cache.end(offline); // Ended without saving (it used the copy).
    const load = cache.begin();
    await fetch(DOC);
    cache.persist(load, true);
    expect(JSON.parse(storage.getItem(KEY) ?? "").map(([url]: [string]) => url)).toEqual([DOC]);
    // Reads with no load running are not recorded at all.
    await fetch(other);
    const empty = cache.begin();
    cache.persist(empty, false);
    expect(JSON.parse(storage.getItem(KEY) ?? "").map(([url]: [string]) => url)).toEqual([DOC]);
    // Ending a load twice, or persisting an ended one, is harmless.
    cache.end(load);
    cache.persist(load, true);
    expect(JSON.parse(storage.getItem(KEY) ?? "").map(([url]: [string]) => url)).toEqual([DOC]);
  });
});

describe("Contacts saved copy: a full device storage (F7)", () => {
  it("drops this account's copy on a quota error and leaves other saved data alone", async () => {
    class FullStorage extends MemoryIntentStorage {
      full = false;
      override setItem(key: string, value: string) {
        if (this.full) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        super.setItem(key, value);
      }
    }
    const storage = new FullStorage();
    storage.setItem(KEY, JSON.stringify([[DOC, { body: "old", etag: null, type: "text/turtle" }]]));
    storage.setItem("suite.notes.capture-queue.v1.x", "keep");
    storage.full = true;
    const cache = new ContactsReadCache(storage, KEY, OFFLINE);
    const load = cache.begin();
    await cache.wrap(async () => new Response("new"))(DOC);
    expect(() => cache.persist(load, true)).not.toThrow();
    // The stale copy is gone (freeing its space), nothing else is touched.
    expect([...storage.values.keys()]).toEqual(["suite.notes.capture-queue.v1.x"]);
    // This tab still has the fresh documents in memory.
    const served = await cache.wrap(async () => {
      throw offlineError();
    })(DOC);
    expect(await served.text()).toBe("new");
    // Once there is room again, the next load saves normally.
    storage.full = false;
    const next = cache.begin();
    await cache.wrap(async () => new Response("newer"))(DOC);
    cache.persist(next, true);
    expect(JSON.parse(storage.getItem(KEY) ?? "")[0][1].body).toBe("newer");
  });
});
