// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ContactsModel } from "../src/apps/contacts/lib/model/book";
import { ContactsController } from "../src/apps/contacts/state/controller";
import { ContactsOutbox } from "../src/apps/contacts/state/outbox";
import {
  BOOK,
  GROUPS,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  MemoryPod,
  PEOPLE,
  ROOT,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const PROFILE = `${ROOT}profile/card`;
const PREFS = `${ROOT}settings/prefs.ttl`;
const refused = (status: number) => new Response(null, { status });

/** A pod straight after sign-up: a profile and nothing else. */
async function newPerson() {
  const pod = new MemoryPod();
  listContainers(pod);
  pod.seed(PROFILE, '<#me> <http://xmlns.com/foaf/0.1/name> "Robin".');
  const errors = vi.fn();
  /** Another device: it shares nothing with the first but the pod. */
  const device = async (fetch: typeof globalThis.fetch = (...args) => pod.fetch(...args)) => {
    const storage = new MemoryIntentStorage();
    const controller = new ContactsController(
      fetch,
      ROOT,
      WEBID,
      errors,
      () => storage,
      undefined,
      null,
      new ContactsOutbox(new MemoryIntentStorage(), "queue"),
    );
    await controller.refresh();
    return controller;
  };
  const names = (controller: ContactsController) =>
    controller
      .getSnapshot()
      .data.people.map(({ data }) => data.name)
      .sort();
  const written = (url: string) => pod.files.get(url)?.body ?? "";
  return { pod, errors, device, names, written };
}

describe("a person without an address book", () => {
  it("reads as an empty list, and nothing is written until something is saved", async () => {
    const { device, pod, errors } = await newPerson();
    const controller = await device();
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", data: { people: [] } });
    expect(controller.addressBookUrl).toBe(BOOK);
    expect(pod.writes).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("gets one with the first contact, listed for other apps", async () => {
    const { device, names, written, errors } = await newPerson();
    const controller = await device();
    const url = `${ROOT}contacts/people/${crypto.randomUUID()}.ttl`;
    expect(await controller.create({ name: "Hazel" }, url)).toBe(`${url}#this`);
    expect(names(controller)).toEqual(["Hazel"]);
    expect(written(BOOK)).toContain("AddressBook");
    await vi.waitFor(() => expect(written(INDEX)).toContain(`${BOOK}#this`));
    expect(written(PROFILE)).toContain("Robin");
    expect(controller.getSnapshot().unfinished).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
  });

  it("gets one with the first label, import or photo", async () => {
    const first: ((controller: ContactsController) => Promise<unknown>)[] = [
      (controller) => controller.createLabel("Family"),
      async (controller) => {
        const progress = vi.fn();
        const result = await controller.createMany([{ name: "Ada" }, { name: "" }], {
          onProgress: progress,
        });
        expect(result.created).toHaveLength(1);
        expect(result.failed).toHaveLength(1);
        expect(progress).toHaveBeenLastCalledWith(2);
      },
      // The picture itself is refused, after the folder it goes in was made ready.
      (controller) => controller.savePhoto(new Blob(["no picture"])).catch(() => {}),
    ];
    for (const change of first) {
      const { device, written } = await newPerson();
      const controller = await device();
      await change(controller);
      expect(written(BOOK)).toContain("AddressBook");
      expect(controller.getSnapshot().data.book?.url).toBe(BOOK);
    }
  });

  it("makes no address book for an import with nobody to add", async () => {
    const { device, pod } = await newPerson();
    await (await device()).createMany([{ name: "" }]);
    expect(pod.writes).toEqual([]);
  });

  it("says which contacts of an import weren't added when the address book can't be made", async () => {
    const { device, pod } = await newPerson();
    const controller = await device();
    pod.fail = (url, method) => (url === PEOPLE && method === "PUT" ? refused(403) : undefined);
    const done = vi.fn();
    const result = await controller.createMany([{ name: "Hazel" }, { name: "" }, { name: "Ivy" }], {
      onProgress: done,
    });
    expect(result.created).toEqual([]);
    expect(result.failed.map(({ index }) => index)).toEqual([0, 1, 2]);
    expect(done).toHaveBeenLastCalledWith(3);
  });

  it.each([
    ["can't be read", 403],
    ["isn't there", 404],
  ])("doesn't say a contact is saved when the address book it made %s", async (_name, status) => {
    const { device, pod } = await newPerson();
    const controller = await device();
    pod.fail = (url, method) =>
      url === BOOK && method === "GET" && pod.files.has(BOOK) ? refused(status) : undefined;
    await expect(controller.create({ name: "Hazel" })).rejects.toThrow();
    pod.fail = undefined;
    await controller.refresh();
    expect(controller.getSnapshot().data.people).toEqual([]);
  });

  it("changes nothing before the contacts were read", async () => {
    const { pod } = await newPerson();
    const controller = new ContactsController(
      (...args) => pod.fetch(...args),
      ROOT,
      WEBID,
      vi.fn(),
      () => new MemoryIntentStorage(),
    );
    pod.fail = () => refused(503);
    await expect(controller.createLabel("Friends")).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  });

  it("moves contacts kept by another app into a new address book", async () => {
    const { device, pod, names } = await newPerson();
    pod.seed(`${ROOT}old/pat.ttl`, `${VCARD_PREFIX} <#it> a vcard:Individual; vcard:fn "Pat".`);
    pod.seed(
      INDEX,
      `@prefix solid: <http://www.w3.org/ns/solid/terms#>. ${VCARD_PREFIX} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${ROOT}old/pat.ttl#it>.`,
    );
    const controller = await device();
    expect(controller.getSnapshot().data.flat).toHaveLength(1);
    expect(await controller.migrate()).toEqual({ moved: 1, failed: 0 });
    expect(names(controller)).toEqual(["Pat"]);
  });

  // A failed read must never pass for "there is none".
  it.each([
    PROFILE,
    INDEX,
    BOOK,
    PEOPLE,
  ])("makes none while %s can't be read, and says the contact isn't saved", async (unreadable) => {
    const { device, pod, errors, names } = await newPerson();
    const controller = await device();
    pod.fail = (url, method) => (url === unreadable && method === "GET" ? refused(503) : undefined);
    await expect(controller.create({ name: "Hazel" })).rejects.toThrow();
    expect(await controller.createMany([{ name: "Ada" }])).toMatchObject({
      created: [],
      failed: [{ index: 0 }],
    });
    expect(pod.writes).toEqual([]);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("Could not save your contacts"));
    pod.fail = undefined;
    await controller.create({ name: "Hazel" });
    expect(names(controller)).toEqual(["Hazel"]);
  });

  it("uses the one that another app listed meanwhile, wherever it is", async () => {
    const { device, pod, written, errors } = await newPerson();
    const controller = await device();
    const elsewhere = `${ROOT}people/index.ttl`;
    pod.seed(
      elsewhere,
      `${VCARD_PREFIX} <#this> a vcard:AddressBook; vcard:fn "Mine"; vcard:nameEmailIndex <people.ttl>; vcard:groupIndex <groups.ttl>.`,
    );
    pod.seed(`${ROOT}people/people.ttl`, "");
    pod.seed(`${ROOT}people/groups.ttl`, "");
    pod.seed(
      INDEX,
      `@prefix solid: <http://www.w3.org/ns/solid/terms#>. ${VCARD_PREFIX} <#a> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${elsewhere}#this>.`,
    );
    const name = `${crypto.randomUUID()}.ttl`;
    // The form had named the contact's document before the address book was found.
    const id = await controller.create({ name: "Hazel" }, `${ROOT}contacts/people/${name}`);
    expect(id).toBe(`${ROOT}people/people/${name}#this`);
    expect(controller.addressBookUrl).toBe(elsewhere);
    expect(written(`${ROOT}people/people.ttl`)).toContain("Hazel");
    expect(pod.files.has(BOOK)).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it("ends with one address book and every contact when two devices save at the same moment", async () => {
    for (let round = 0; round < 5; round++) {
      const { pod, device, names, errors } = await newPerson();
      const devices = await Promise.all([device(), device(), device()]);
      await Promise.all(devices.map((one, index) => one.create({ name: `Person ${index}` })));
      const created = pod.writes.filter(
        ({ url, headers }) => url === BOOK && headers.get("if-none-match"),
      );
      expect(created.length).toBeGreaterThan(0);
      const later = await device();
      expect(names(later)).toEqual(["Person 0", "Person 1", "Person 2"]);
      expect(errors).not.toHaveBeenCalled();
    }
  });

  it("makes one address book for two changes made together in a tab", async () => {
    const { device, pod, names } = await newPerson();
    const controller = await device();
    await Promise.all([
      controller.create({ name: "Ada" }),
      controller.createLabel("Family"),
      controller.create({ name: "Hazel" }),
    ]);
    expect(names(controller)).toEqual(["Ada", "Hazel"]);
    expect(controller.getSnapshot().data.groups).toHaveLength(1);
    expect(pod.writes.filter(({ url }) => url === BOOK)).toHaveLength(1);
  });

  it("finishes one that was cut short, with the next save", async () => {
    const { device, pod, errors, names } = await newPerson();
    pod.fail = (url, method) => (url === GROUPS && method === "PUT" ? refused(503) : undefined);
    const controller = await device();
    await expect(controller.create({ name: "Hazel" })).rejects.toThrow();
    expect(errors).toHaveBeenCalledOnce();
    pod.fail = undefined;
    // Nothing is left half-done on the screen meanwhile.
    const reopened = await device();
    expect(reopened.getSnapshot()).toMatchObject({ status: "ready", data: { book: null } });
    expect(reopened.getSnapshot().unfinished).toBeUndefined();
    await reopened.create({ name: "Hazel" });
    expect(names(reopened)).toEqual(["Hazel"]);
  });

  it("adds the first contacts offline, and makes the address book on reconnect", async () => {
    const { device, pod, errors, names, written } = await newPerson();
    const controller = await device();
    controller.setOnline(false);
    const id = await controller.create({ name: "Hazel" });
    await controller.createMany([{ name: "Ada" }]);
    expect(names(controller)).toEqual(["Ada", "Hazel"]);
    expect(pod.writes).toEqual([]);
    // Back, but the pod refuses for now: they keep waiting, without a word.
    pod.fail = (url, method) => (url === BOOK && method === "PUT" ? refused(503) : undefined);
    controller.setOnline(true);
    await vi.waitFor(() => expect(pod.writes.some(({ url }) => url === BOOK)).toBe(true));
    await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(false));
    expect(controller.getSnapshot().queued).toBe(2);
    expect(errors).not.toHaveBeenCalled();
    // One try per visit or reconnect, not one after another.
    const tries = pod.writes.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pod.writes).toHaveLength(tries);
    pod.fail = undefined;
    await controller.refresh();
    await vi.waitFor(() => expect(controller.getSnapshot().queued).toBeUndefined());
    expect(names(controller)).toEqual(["Ada", "Hazel"]);
    expect(written(PEOPLE)).toContain(id.replace("#this", ""));
    expect(errors).not.toHaveBeenCalled();
  });
});

it("says once why the first contacts, added offline, can't be saved", async () => {
  const { device, pod, errors } = await newPerson();
  const controller = await device();
  controller.setOnline(false);
  await controller.create({ name: "Hazel" });
  pod.fail = (url, method) => (url === BOOK && method === "PUT" ? refused(403) : undefined);
  controller.setOnline(true);
  await vi.waitFor(() => expect(errors).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(false));
  const tries = pod.writes.length;
  await controller.refresh();
  await vi.waitFor(() => expect(pod.writes.length).toBeGreaterThan(tries));
  await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(false));
  expect(errors).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().queued).toBe(1);
});

describe("listing the address book for other apps", () => {
  const documents: [string, string][] = [
    [INDEX, "<> a <http://www.w3.org/ns/solid/terms#TypeIndex>."],
    [
      PREFS,
      `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${INDEX}>; <https://example.org/keep> "home".`,
    ],
    [PROFILE, '<#me> <https://example.org/keep> "home".'],
  ];
  // Home sets up the same documents a few seconds after sign-up. Contacts said "Contacts changed
  // elsewhere, so an unfinished operation was stopped" and asked for "Retry registration".
  it.each(
    documents,
  )("goes on without a word when another app writes %s first", async (url, body) => {
    const { device, pod, errors, written } = await newPerson();
    let raced = false;
    pod.fail = (target, method) => {
      if (target !== url || method !== "PUT" || raced) return undefined;
      raced = true;
      pod.seed(url, body, '"home"');
      return undefined; // The pod's own If-Match and If-None-Match answer 412.
    };
    const controller = await device();
    await controller.createBook();
    expect(raced).toBe(true);
    expect(errors).not.toHaveBeenCalled();
    expect(controller.getSnapshot().data.registrationPending).toBe(false);
    expect(written(INDEX)).toContain(`${BOOK}#this`);
    if (url !== INDEX) expect(written(url)).toContain("home");
  });

  it("waits for a document that is being written (409)", async () => {
    const { device, pod, errors, written } = await newPerson();
    let busy = 2;
    pod.fail = (url, method) =>
      url === INDEX && method === "PUT" && busy-- > 0 ? refused(409) : undefined;
    await (await device()).createBook();
    expect(written(INDEX)).toContain(`${BOOK}#this`);
    expect(errors).not.toHaveBeenCalled();
  });

  it.each([
    412, 503, 403,
  ])("is left for the next visit, quietly, when it keeps failing (%i)", async (status) => {
    const { device, pod, errors, names, written } = await newPerson();
    pod.fail = (url, method) => (url === INDEX && method === "PUT" ? refused(status) : undefined);
    const controller = await device();
    await controller.create({ name: "Hazel" });
    await controller.createBook();
    const tries = pod.writes.filter(({ url }) => url === INDEX).length;
    expect(tries).toBeLessThanOrEqual(5);
    await controller.refresh();
    expect(pod.writes.filter(({ url }) => url === INDEX)).toHaveLength(tries);
    expect(names(controller)).toEqual(["Hazel"]);
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      data: { registrationPending: true },
    });
    expect(controller.getSnapshot().unfinished).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
    pod.fail = undefined;
    const next = await device();
    await vi.waitFor(() =>
      expect(next.getSnapshot().data).toMatchObject({ registrationPending: false }),
    );
    expect(written(INDEX)).toContain(`${BOOK}#this`);
  });
});

it("keeps both contacts when two devices add one to the same address book", async () => {
  const { device, errors, names, pod } = await newPerson();
  await (await device()).createBook();
  const [one, two] = await Promise.all([device(), device()]);
  await Promise.all([one.create({ name: "Ada" }), two.create({ name: "Hazel" })]);
  const book = await new ContactsModel(pod.fetch, ROOT).loadAddressBook();
  const people = await new ContactsModel(pod.fetch, ROOT).loadPeople(book);
  expect(people.data.map(({ name }) => name).sort()).toEqual(["Ada", "Hazel"]);
  expect(names(await device())).toEqual(["Ada", "Hazel"]);
  expect(errors).not.toHaveBeenCalled();
});
