// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ContactsController } from "../src/apps/contacts/state/controller";
import { BATCH_CHARS, BATCH_SIZE, batches } from "../src/apps/contacts/state/import-batch";
import { ContactsReadCache, contactsCacheKey } from "../src/apps/contacts/state/offline-cache";
import { ContactsOutbox, contactsOutboxKey } from "../src/apps/contacts/state/outbox";
import {
  ALICE,
  BOOK,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  PEOPLE,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const PHOTOS = `${ROOT}contacts/photos/`;
const jpeg = () =>
  new Blob(["\xff\xd8\xff\xe0 a picture"].map((s) => Uint8Array.from(s, (c) => c.charCodeAt(0))));
const people = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `Person ${index}` }));
const status = (code: number) => new Response(null, { status: code });
const isPerson = (url: string, method: string) => method === "PUT" && url.includes("/people/");
const isIndex = (url: string, method: string) => method === "PUT" && url === PEOPLE;

async function harness() {
  const { pod } = await setup();
  listContainers(pod);
  pod.seed(
    PEOPLE,
    `${VCARD_PREFIX} <${ALICE}#this> vcard:fn "Alice"; vcard:inAddressBook <${BOOK}#this>.`,
  );
  pod.seed(`${ROOT}profile/card`, "<#me> <https://example.org/p> <https://example.org/o> .");
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. ${VCARD_PREFIX} <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>.`,
  );
  const storage = new MemoryIntentStorage();
  const queue = new MemoryIntentStorage();
  const photos = new Map<string, Blob>();
  const errors = vi.fn();
  const load = { now: 0, most: 0 };
  /** Called for each request; may answer it, or throw as a lost connection does. */
  const hooks: { before?: (url: string, method: string) => Response | undefined } = {};
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    load.most = Math.max(load.most, ++load.now);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const answer = hooks.before?.(url, method);
      if (answer) return answer;
      if (!url.startsWith(PHOTOS)) return await pod.fetch(input, init);
      pod.requests.push({ url, method, headers: new Headers(init?.headers), body: undefined });
      if (method === "PUT") photos.set(url, init?.body as Blob);
      const found = photos.has(url);
      if (method === "DELETE") photos.delete(url);
      return status(found ? 200 : 404);
    } finally {
      load.now--;
    }
  };
  const open = async () => {
    const controller = new ContactsController(
      fetch,
      ROOT,
      WEBID,
      errors,
      () => storage,
      () => {},
      new ContactsReadCache(new MemoryIntentStorage(), contactsCacheKey(WEBID, ROOT)),
      new ContactsOutbox(queue, contactsOutboxKey(WEBID, ROOT)),
    );
    await controller.refresh();
    return controller;
  };
  const controller = await open();
  const names = (from = controller) =>
    from.getSnapshot().data.people.map((person) => person.data.name);
  const documents = () => [...pod.files.keys()].filter((url) => url.includes("/people/"));
  return { controller, open, pod, photos, storage, errors, hooks, names, documents, load };
}

describe("importing many contacts", () => {
  it("writes several at a time and the people index once for each batch", async () => {
    const { controller, pod, names, load } = await harness();
    pod.requests.length = 0;
    load.most = 0;
    const { created, failed } = await controller.createMany(people(100));
    expect(failed).toEqual([]);
    expect(created).toHaveLength(100);
    expect(names()).toHaveLength(101);
    // Batches of 1, 1, 2, 4, 8, 16, 32 and the 36 left.
    expect(pod.writes.filter(({ url }) => url === PEOPLE)).toHaveLength(8);
    expect(pod.writes).toHaveLength(108);
    // Each contact is read once, by the reload: not before it is written.
    expect(pod.requests.length).toBeLessThan(108 + 100 + 30);
    expect(load.most).toBeGreaterThan(4);
    expect(load.most).toBeLessThanOrEqual(12);
  });
  it("starts small, and never records more at once than the browser's storage can hold", () => {
    const sizes = (count: number, size: number) =>
      [...batches(Array.from({ length: count }), () => size)].map((batch) => batch.length);
    expect(sizes(10, 1)).toEqual([1, 1, 2, 4, 2]);
    expect(Math.max(...sizes(1000, 1))).toBe(BATCH_SIZE);
    expect(sizes(8, BATCH_CHARS / 2)).toEqual([1, 1, 2, 2, 2]);
    expect(sizes(3, BATCH_CHARS * 2)).toEqual([1, 1, 1]);
    expect(sizes(0, 1)).toEqual([]);
  });
  it("is finished by the next load when the connection is lost part-way", async () => {
    const { controller, open, hooks, names, storage, documents } = await harness();
    let written = 0;
    hooks.before = (url, method) => {
      if (isPerson(url, method)) written++;
      if (written > 20) throw new TypeError("Failed to fetch");
      return undefined;
    };
    const { created, failed } = await controller.createMany(people(40));
    expect(created).toHaveLength(16);
    expect(failed[0]?.reason).toContain("may still be added");
    expect(storage.length).toBeGreaterThan(0);
    hooks.before = undefined as never;
    const next = await open();
    // The batch that had begun is whole; nothing later was sent, and nothing is there twice.
    expect(names(next)).toHaveLength(33);
    expect(new Set(names(next)).size).toBe(33);
    expect(documents()).toHaveLength(33);
    expect(storage.length).toBe(0);
  });
  it("lists them once the index can be written, leaving out one deleted meanwhile", async () => {
    const { controller, open, hooks, names, storage, documents, pod } = await harness();
    hooks.before = (url, method) => (isIndex(url, method) ? status(503) : undefined);
    const { created, failed } = await controller.createMany(people(2));
    expect(created).toEqual([]);
    expect(failed).toHaveLength(2);
    expect(storage.length).toBe(2);
    pod.files.delete(documents().at(-1) as string);
    hooks.before = undefined as never;
    expect(names(await open())).toEqual(["Alice", "Person 0"]);
    expect(storage.length).toBe(0);
  });
  it("takes back what it wrote when the index refuses the contacts for good", async () => {
    const { controller, hooks, names, storage, photos, documents } = await harness();
    hooks.before = (url, method) => (isIndex(url, method) ? status(403) : undefined);
    const { created, failed } = await controller.createMany(people(2), {
      photos: new Map([[0, jpeg]]),
    });
    expect(created).toEqual([]);
    expect(failed.map(({ reason }) => reason)).toEqual(
      Array(2).fill("You don't have permission to change this address book."),
    );
    expect(documents()).toEqual([ALICE]);
    expect(photos.size).toBe(0);
    expect(storage.length).toBe(0);
    expect(names()).toEqual(["Alice"]);
  });
  it("takes them back on a later load when that fails too", async () => {
    const { controller, open, hooks, storage, documents } = await harness();
    hooks.before = (url, method) =>
      isIndex(url, method) ? status(403) : method === "DELETE" ? status(503) : undefined;
    const { failed } = await controller.createMany(people(1));
    // It is going, so it isn't said to be on its way.
    expect(failed[0]?.reason).toContain("permission");
    expect(storage.length).toBe(1);
    hooks.before = undefined as never;
    await open();
    expect(documents()).toEqual([ALICE]);
    expect(storage.length).toBe(0);
  });
  it("tries again the ones a busy pod turned away", async () => {
    const { controller, hooks } = await harness();
    const turned = new Set<string>();
    hooks.before = (url, method) => {
      if (!isPerson(url, method) || turned.has(url) || turned.size >= 3) return undefined;
      turned.add(url);
      return status(429);
    };
    const { created, failed } = await controller.createMany(people(8));
    expect(turned.size).toBe(3);
    expect(failed).toEqual([]);
    expect(created).toHaveLength(8);
  });
  it("stops asking a pod that stays busy, and keeps the rest for later", async () => {
    const { controller, open, hooks, names, storage } = await harness();
    let landed = 0;
    let asked = 0;
    hooks.before = (url, method) => {
      if (!isPerson(url, method)) return undefined;
      asked++;
      return landed++ < 6 ? undefined : status(503);
    };
    const { created, failed } = await controller.createMany(people(8));
    expect(created).toHaveLength(6);
    expect(failed).toHaveLength(2);
    // One more try after the pause by the save, then the reload tries what was recorded.
    expect(asked).toBeLessThan(14);
    expect(storage.length).toBe(1);
    hooks.before = undefined as never;
    expect(names(await open())).toHaveLength(9);
    expect(storage.length).toBe(0);
  });
  it("adds to the index as it is now when it changed meanwhile", async () => {
    const { controller, hooks, pod } = await harness();
    let changes = 1;
    hooks.before = (url, method) => {
      if (isIndex(url, method) && changes-- > 0)
        pod.seed(
          PEOPLE,
          `${pod.files.get(PEOPLE)?.body} <${ROOT}contacts/people/new.ttl#this> <http://www.w3.org/2006/vcard/ns#fn> "Elsewhere".`,
          `"changed ${++pod.revision}"`,
        );
      return undefined;
    };
    expect((await controller.createMany(people(1))).created).toHaveLength(1);
    expect(pod.files.get(PEOPLE)?.body).toContain("Elsewhere");
    expect(pod.files.get(PEOPLE)?.body).toContain("Person 0");
    // Someone who never stops changing it is not waited for: the next load lists the contact.
    changes = Number.POSITIVE_INFINITY;
    expect((await controller.createMany(people(1))).failed[0]?.reason).toContain("may still");
  });
  it("adopts a contact whose answer was lost, and leaves alone what isn't its own", async () => {
    const { controller, hooks, pod, storage } = await harness();
    let tries = 0;
    hooks.before = (url, method) => {
      if (!isPerson(url, method)) return undefined;
      tries++;
      // Another document is in the way of the first; the second is there but wasn't confirmed.
      if (tries === 1)
        pod.seed(url, `${VCARD_PREFIX} <#this> a vcard:Individual; vcard:fn "Other".`);
      if (tries === 2) {
        void pod.fetch(url, {
          method: "PUT",
          headers: { "If-None-Match": "*", "content-type": "text/turtle" },
          body: pod.requests.at(-1)?.body ?? "",
        });
        return status(503);
      }
      return undefined;
    };
    const { failed } = await controller.createMany(people(1));
    expect(failed).toHaveLength(1);
    expect([...pod.files.values()].some(({ body }) => body.includes('"Other"'))).toBe(true);
    expect(storage.length).toBe(0);
  });
  it("says which ones were refused when a later load finishes the import", async () => {
    const { controller, open, hooks, errors, storage } = await harness();
    hooks.before = (url, method) => (isPerson(url, method) ? status(401) : undefined);
    await controller.createMany(people(4));
    expect(storage.length).toBe(3);
    hooks.before = (url, method) => (isPerson(url, method) ? status(403) : undefined);
    errors.mockClear();
    await open();
    expect(errors.mock.calls.map(([message]) => message)).toEqual([
      "“Person 0” couldn't be added: you don't have permission to change this address book.",
      "“Person 1” couldn't be added: you don't have permission to change this address book.",
      "“Person 2” and 1 more couldn't be added: you don't have permission to change this address book.",
    ]);
    expect(storage.length).toBe(0);
  });
  it("says so when a later load finds something else in a contact's place", async () => {
    const { controller, open, hooks, errors, pod } = await harness();
    let place = "";
    hooks.before = (url, method) => {
      if (!isPerson(url, method)) return undefined;
      place = url;
      return status(401);
    };
    await controller.createMany(people(1));
    hooks.before = undefined as never;
    pod.seed(place, `${VCARD_PREFIX} <#this> a vcard:Individual; vcard:fn "Other".`);
    errors.mockClear();
    await open();
    expect(errors).toHaveBeenCalledWith(
      "“Person 0” couldn't be added: its place in your address book is taken.",
    );
  });
  it("refuses one contact that is more than a document can hold, and saves the others", async () => {
    const { controller } = await harness();
    const { created, failed } = await controller.createMany([
      { name: "Long", note: "x".repeat(600_000) },
      { name: "Short" },
    ]);
    expect(created).toHaveLength(1);
    expect(failed).toEqual([{ index: 0, reason: "It is more than your address book can hold." }]);
  });
});

describe("pictures in an import", () => {
  const withPhotos = (...places: number[]) => ({
    photos: new Map(places.map((place) => [place, jpeg] as const)),
  });
  it("are stored in the address book's folder before the contact that links to them", async () => {
    const { controller, pod, photos } = await harness();
    const { withoutPhoto } = await controller.createMany(people(2), withPhotos(1));
    expect(withoutPhoto).toBeUndefined();
    const [url] = photos.keys();
    const person = controller.getSnapshot().data.people.find((p) => p.data.name === "Person 1");
    expect(person?.data.photo).toBe(url);
    const order = pod.writes.map((request) => request.url);
    expect(order.indexOf(url as string)).toBeLessThan(order.indexOf(person?.url as string));
  });
  it("don't stop a contact from being saved when they are damaged or refused", async () => {
    const { controller, hooks, photos } = await harness();
    hooks.before = (url) => (url.startsWith(PHOTOS) ? status(413) : undefined);
    const result = await controller.createMany(people(3), {
      photos: new Map([
        [0, jpeg],
        [2, () => new Blob(["not a picture"])],
      ]),
    });
    expect(result).toMatchObject({ failed: [], withoutPhoto: [0, 2] });
    expect(controller.getSnapshot().data.people.map((p) => p.data.photo)).toEqual(
      Array(4).fill(undefined),
    );
    expect(photos.size).toBe(0);
  });
  it("are removed again when their contact is refused", async () => {
    const { controller, hooks, photos } = await harness();
    hooks.before = (url, method) =>
      isPerson(url, method) ? status(403) : method === "DELETE" ? status(500) : undefined;
    await controller.createMany(people(1), withPhotos(0));
    // Removing it is tried, and never keeps the import from going on.
    expect(photos.size).toBe(1);
    hooks.before = (url, method) => (isPerson(url, method) ? status(403) : undefined);
    await controller.createMany(people(1), withPhotos(0));
    expect(photos.size).toBe(1);
  });
  it("are kept by a later load when they were stored, and left out when they weren't", async () => {
    const { controller, open, hooks, photos } = await harness();
    let stored = 0;
    hooks.before = (url, method) => {
      if (url.startsWith(PHOTOS) && method === "PUT" && ++stored > 1)
        throw new TypeError("Failed to fetch");
      return isPerson(url, method) ? status(401) : undefined;
    };
    await controller.createMany(people(2), withPhotos(0, 1));
    hooks.before = (url, method) =>
      url.startsWith(PHOTOS) && method === "HEAD" ? status(500) : undefined;
    // Not known to be missing: asked again by the load after.
    await open();
    hooks.before = undefined as never;
    const next = await open();
    const photo = Object.fromEntries(
      next.getSnapshot().data.people.map(({ data }) => [data.name, data.photo]),
    );
    expect([...photos.keys()]).toHaveLength(1);
    expect([photo["Person 0"], photo["Person 1"]]).toEqual([[...photos.keys()][0], undefined]);
  });
  it("count as stored when only the answer was lost", async () => {
    const { controller, hooks, photos } = await harness();
    const url = () => [...photos.keys()][0];
    let tries = 0;
    hooks.before = (at, method) => {
      if (!at.startsWith(PHOTOS) || method !== "PUT") return undefined;
      tries++;
      if (tries === 1) {
        photos.set(at, jpeg());
        return status(503);
      }
      return status(412);
    };
    const { withoutPhoto } = await controller.createMany(people(1), withPhotos(0));
    expect(withoutPhoto).toBeUndefined();
    expect(controller.getSnapshot().data.people[1]?.data.photo).toBe(url());
  });
  it("aren't kept in the queue on this device", async () => {
    const { controller } = await harness();
    controller.setOnline(false);
    const result = await controller.createMany(people(2), withPhotos(1));
    expect(result).toMatchObject({ failed: [], withoutPhoto: [1] });
    expect(result.created).toHaveLength(2);
  });
});
