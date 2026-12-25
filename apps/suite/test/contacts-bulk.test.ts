// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ContactsController } from "../src/apps/contacts/state/controller";
import { ContactsReadCache, contactsCacheKey } from "../src/apps/contacts/state/offline-cache";
import { ContactsOutbox, contactsOutboxKey } from "../src/apps/contacts/state/outbox";
import { PrivateContainerError } from "../src/lib/private-container-error";
import {
  ALICE,
  BOB,
  BOOK,
  FRIENDS,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  PEOPLE,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const IDS = [`${ALICE}#this`, `${BOB}#this`];
const LABEL = `${FRIENDS}#this`;

async function harness(prepareFolder?: () => Promise<Response | undefined>) {
  const { pod } = await setup();
  listContainers(pod);
  pod.seed(
    PEOPLE,
    `${VCARD_PREFIX} <${ALICE}#this> vcard:fn "Alice"; vcard:inAddressBook <${BOOK}#this>.
     <${BOB}#this> vcard:fn "Bob"; vcard:inAddressBook <${BOOK}#this>.`,
  );
  pod.seed(BOB, `${VCARD_PREFIX} <#this> a vcard:Individual; vcard:fn "Bob".`);
  pod.seed(`${ROOT}profile/card`, "<#me> <https://example.org/p> <https://example.org/o> .");
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. ${VCARD_PREFIX} <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>.`,
  );
  const link = { offline: false };
  const errors = vi.fn();
  const deleted = vi.fn();
  const storage = new MemoryIntentStorage();
  const controller = new ContactsController(
    async (input, init) => {
      if (link.offline) throw new TypeError("Failed to fetch");
      return pod.fetch(input, init);
    },
    ROOT,
    WEBID,
    errors,
    () => storage,
    deleted,
    new ContactsReadCache(new MemoryIntentStorage(), contactsCacheKey(WEBID, ROOT), {
      offline: () => link.offline,
    }),
    new ContactsOutbox(new MemoryIntentStorage(), contactsOutboxKey(WEBID, ROOT)),
    prepareFolder,
  );
  await controller.refresh();
  expect(controller.getSnapshot().status, String(controller.getSnapshot().error)).toBe("ready");
  const names = () => controller.getSnapshot().data.people.map((person) => person.data.name);
  const members = () => controller.getSnapshot().data.groups[0]?.data.members ?? [];
  return { controller, pod, link, errors, deleted, names, members, storage };
}

describe("changing several contacts at once", () => {
  it("moves them to the trash with one reload, and one undo brings all of them back", async () => {
    const { controller, pod, deleted, names, members } = await harness();
    const books = () => pod.requests.filter((request) => request.url === INDEX).length;
    const deletion = controller.deleteMany([...IDS, IDS[0] as string]);
    // Shown at once, before anything is written.
    expect(names()).toEqual([]);
    expect(controller.getSnapshot().data.trash).toHaveLength(2);
    const before = books();
    const tokens = await deletion;
    expect(tokens).toHaveLength(2);
    expect(books()).toBe(before);
    expect([pod.files.has(ALICE), pod.files.has(BOB)]).toEqual([false, false]);
    // The caller announces them together.
    expect(deleted).not.toHaveBeenCalled();
    await controller.undoMany(tokens);
    expect(names().sort()).toEqual(["Alice", "Bob"]);
    expect(members()).toEqual([IDS[0]]);
    expect(controller.getSnapshot().data.trash).toEqual([]);
    // A single delete still announces itself.
    await controller.delete(IDS[1] as string);
    expect(deleted).toHaveBeenCalledOnce();
  });

  it("keeps going when one delete is refused, and returns the ones that can be undone", async () => {
    const { controller, pod, errors, names } = await harness();
    pod.fail = (url, method) =>
      url === ALICE && method === "DELETE" ? new Response(null, { status: 403 }) : undefined;
    const tokens = await controller.deleteMany(IDS);
    expect(tokens).toHaveLength(1);
    expect(names()).toEqual(["Alice"]);
    expect(errors).toHaveBeenCalled();
  });

  it("rejects when none could be deleted", async () => {
    const { controller, names } = await harness();
    await expect(controller.deleteMany([`${ROOT}contacts/people/gone.ttl#this`])).rejects.toThrow(
      "Contact no longer exists.",
    );
    expect(names()).toHaveLength(2);
  });

  it("queues the deletes made offline, and undo takes them out of the queue", async () => {
    const { controller, link, deleted, names } = await harness();
    link.offline = true;
    await controller.refresh();
    const tokens = await controller.deleteMany(IDS);
    expect(names()).toEqual([]);
    expect(controller.getSnapshot().queued).toBe(2);
    expect(deleted).not.toHaveBeenCalled();
    await controller.undoMany(tokens);
    expect(names()).toEqual(["Alice", "Bob"]);
    expect(controller.getSnapshot().queued).toBeUndefined();
  });

  it("labels them in one write, and says which it changed so the same call undoes it", async () => {
    const { controller, pod, members } = await harness();
    const writes = pod.writes.length;
    const labelling = controller.setLabels([...IDS, ...IDS], LABEL, true);
    expect(members()).toEqual(IDS);
    // Alice already had the label.
    expect(await labelling).toEqual([IDS[1]]);
    expect(pod.writes.slice(writes).map((request) => request.url)).toEqual([FRIENDS]);
    expect(await controller.setLabels(IDS, LABEL, true)).toEqual([]);
    expect(pod.writes).toHaveLength(writes + 1);
    await controller.setLabels([IDS[1] as string], LABEL, false);
    expect((await controller.model.loadGroup(FRIENDS)).data.members).toEqual([IDS[0]]);
  });

  it("starts a label that had no members, and leaves out a contact deleted meanwhile", async () => {
    const { controller } = await harness();
    const label = await controller.createLabel("Walkers");
    const group = controller.getSnapshot().data.groups.at(-1);
    delete group?.data.members;
    const removal = controller.delete(IDS[0] as string);
    const labelling = controller.setLabels(IDS, label, true);
    await removal;
    await labelling;
    expect((await controller.model.loadGroup(label)).data.members).toEqual([IDS[1]]);
  });

  it("queues labels chosen offline", async () => {
    const { controller, link, members } = await harness();
    link.offline = true;
    await controller.refresh();
    expect(await controller.setLabels(IDS, LABEL, true)).toEqual([IDS[1]]);
    expect(members()).toEqual(IDS);
    expect(controller.getSnapshot().queued).toBe(1);
  });
});

describe("adding several contacts at once", () => {
  const people = ["Cleo", "Dov", "Edie"].map((name) => ({ name }));
  it("adds them all with one reload, reporting progress", async () => {
    const { controller, pod, names } = await harness();
    pod.requests.length = 0;
    const progress = vi.fn();
    const result = await controller.createMany(people, { onProgress: progress });
    expect(result.failed).toEqual([]);
    expect(result.created).toHaveLength(3);
    expect(names()).toEqual(["Alice", "Bob", "Cleo", "Dov", "Edie"]);
    expect(result.created).toEqual(
      controller
        .getSnapshot()
        .data.people.slice(2)
        .map((person) => `${person.url}#this`),
    );
    expect(progress.mock.calls).toEqual([[1], [2], [3]]);
    // Untouched contacts are read at most once however many were added.
    expect(pod.requests.filter(({ url }) => url === BOB).length).toBeLessThanOrEqual(1);
  });
  it.each([
    401, 429, 503,
  ])("counts what was lost when the pod starts answering %i", async (status) => {
    // A failed reload used to count every contact as imported.
    const { controller, pod, names } = await harness();
    const result = await controller.createMany(people, {
      onProgress: (done) => {
        if (done === 1) pod.fail = () => new Response(null, { status });
      },
    });
    expect(result.created).toHaveLength(1);
    expect(result.failed.map(({ index }) => index)).toEqual([1, 2]);
    expect(names()).toEqual(["Alice", "Bob", "Cleo"]);
  });
  it("says when a contact that was begun may still be added", async () => {
    const { controller, pod } = await harness();
    let begun = false;
    pod.fail = (url, method) => {
      if (begun) return new Response(null, { status: 503 });
      if (method === "PUT" && url.includes("/people/")) begun = true;
      return undefined;
    };
    const { created, failed } = await controller.createMany([{ name: "Cleo" }]);
    expect(created).toEqual([]);
    expect(failed).toEqual([{ index: 0, reason: expect.stringContaining("may still be added") }]);
  });
  it("gives the same reason for every contact refused alike", async () => {
    const { controller, pod } = await harness();
    pod.fail = (url, method) =>
      method === "PUT" && url.includes("/people/")
        ? new Response(null, { status: 403 })
        : undefined;
    const { failed } = await controller.createMany(people);
    expect(failed).toHaveLength(3);
    expect([...new Set(failed.map(({ reason }) => reason))]).toEqual([
      "You don't have permission to change this address book.",
    ]);
  });
  it("leaves out one that isn't valid or is refused, and says why", async () => {
    const { controller, pod, names } = await harness();
    let refused = "";
    pod.fail = (url, method) => {
      if (method !== "PUT" || !url.includes("/people/")) return undefined;
      refused ||= url;
      return url === refused ? new Response(null, { status: 403 }) : undefined;
    };
    const progress = vi.fn();
    const result = await controller.createMany([...people, { name: " " }], {
      onProgress: progress,
    });
    expect(result.failed).toEqual([
      { index: 0, reason: expect.any(String) },
      { index: 3, reason: "A name is required." },
    ]);
    expect(result.created).toHaveLength(2);
    expect(progress).toHaveBeenLastCalledWith(4);
    pod.fail = undefined;
    await controller.refresh();
    expect(names()).toContain("Dov");
  });
  // The folder used to be checked once for the whole batch, so sharing it part-way let the rest
  // be written, or left them waiting to be refused again by every later load.
  it("stops part-way through once other people can read the folder", async () => {
    let open = false;
    const refusal = "Other people can read your Contacts folder.";
    const { controller, pod, storage, names } = await harness(async () => {
      if (open) throw new PrivateContainerError("Contacts", refusal);
      return undefined;
    });
    const wanted = ["Ada", "Bo", "Cy", "Di"].map((name) => ({ name }));
    const { created, failed } = await controller.createMany(wanted, {
      onProgress: (done) => {
        open = done >= 2;
      },
    });
    expect(created).toHaveLength(2);
    expect(failed).toEqual([
      { index: 2, reason: refusal },
      { index: 3, reason: refusal },
    ]);
    expect(names()).toEqual(expect.arrayContaining(["Ada", "Bo"]));
    expect(storage.length).toBe(0);
    // Refused from the start: every contact says why, and nothing is written.
    const writes = pod.writes.length;
    const none = await controller.createMany(wanted.slice(0, 2));
    expect(none).toEqual({
      created: [],
      failed: [0, 1].map((index) => ({ index, reason: refusal })),
    });
    // The same holds for a bulk delete.
    let checks = 0;
    open = false;
    const partly = await harness(async () => {
      // Once for the change as a whole, then before each contact.
      if (++checks > 2) throw new PrivateContainerError("Contacts", refusal);
      return undefined;
    });
    expect(await partly.controller.deleteMany(IDS)).toHaveLength(1);
    expect(partly.names()).toEqual(["Bob"]);
    expect(partly.storage.length).toBe(0);
    expect(pod.writes).toHaveLength(writes);
  });
  it("rejects when the pod can't say whether its folder may be saved to", async () => {
    const { controller, pod, storage } = await harness(
      async () => new Response(null, { status: 503 }),
    );
    const writes = pod.writes.length;
    await expect(controller.createMany([{ name: "Ada" }])).rejects.toMatchObject({ status: 503 });
    expect(pod.writes).toHaveLength(writes);
    expect(storage.length).toBe(0);
  });
  it("writes nothing when none is valid", async () => {
    const { controller, pod } = await harness();
    const writes = pod.writes.length;
    const result = await controller.createMany([{ name: "" }]);
    expect(result).toEqual({ created: [], failed: [{ index: 0, reason: "A name is required." }] });
    expect(pod.writes).toHaveLength(writes);
  });
  it("queues them on this device while offline and saves them on reconnect", async () => {
    const { controller, link, pod, names } = await harness();
    link.offline = true;
    controller.setOnline(false);
    const progress = vi.fn();
    const result = await controller.createMany(people, { onProgress: progress });
    expect(result.created).toHaveLength(3);
    expect(progress.mock.calls).toEqual([[3]]);
    expect(controller.getSnapshot().queued).toBe(3);
    link.offline = false;
    controller.setOnline(true);
    await vi.waitFor(() => expect(controller.getSnapshot().queued).toBeUndefined());
    expect(names()).toEqual(["Alice", "Bob", "Cleo", "Dov", "Edie"]);
    expect(pod.files.get(PEOPLE)?.body).toContain("Edie");
  });
});

describe("undoing an import", () => {
  const people = (count: number) => Array.from({ length: count }, (_, n) => ({ name: `New ${n}` }));

  it("takes back what is still there, and says which it couldn't move", async () => {
    const { controller, pod, names } = await harness();
    const { created } = await controller.createMany(people(4));
    await controller.delete(created[1] as string);
    const stuck = (created[2] as string).replace(/#this$/, "");
    pod.fail = (url, method) =>
      url === stuck && method === "DELETE" ? new Response(null, { status: 403 }) : undefined;
    expect(await controller.undoImport(created)).toEqual({ moved: 2, left: [created[2]] });
    expect(names()).toHaveLength(3);
    pod.fail = undefined;
    expect(await controller.undoImport([created[2] as string])).toEqual({ moved: 1, left: [] });
    expect(names().sort()).toEqual(["Alice", "Bob"]);
    expect(await controller.undoImport(created)).toEqual({ moved: 0, left: [] });
  });

  // The rest of a batch that lost its connection used to arrive after "Import undone".
  it("leaves nothing to appear later when the import was cut short", async () => {
    const { controller, link, names, storage } = await harness();
    const { created, pending } = await controller.createMany(people(40), {
      onProgress: (done) => {
        link.offline = done >= 8;
      },
    });
    expect(pending?.length).toBeGreaterThan(0);
    const all = [...created, ...(pending ?? [])];
    // Still offline: the ones that may be added are kept for another try.
    expect((await controller.undoImport(all)).left).toEqual(expect.arrayContaining(pending ?? []));
    link.offline = false;
    await controller.refresh();
    await controller.undoImport(all);
    await controller.refresh();
    expect(names().sort()).toEqual(["Alice", "Bob"]);
    expect(storage.length).toBe(0);
  });

  // Offline, the list is the copy saved before the import. What it lacked was taken for gone.
  it("doesn't call an import undone from a copy that never had it", async () => {
    const { controller, link, names } = await harness();
    const { created, pending } = await controller.createMany(people(40), {
      onProgress: (done) => {
        link.offline = done >= 8;
      },
    });
    const all = [...created, ...(pending ?? [])];
    const first = await controller.undoImport(all);
    expect(first.moved + first.left.length).toBe(40);
    link.offline = false;
    await controller.refresh();
    const second = await controller.undoImport(first.left);
    expect(second.left).toEqual([]);
    await controller.refresh();
    expect(names().sort()).toEqual(["Alice", "Bob"]);
  });

  it("can be tried again when the pod answers nothing", async () => {
    const { controller, pod, names } = await harness();
    pod.fail = (url, method) =>
      url === PEOPLE && method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    const { created, pending } = await controller.createMany(people(2));
    const all = [...created, ...(pending ?? [])];
    expect(all).toHaveLength(2);
    pod.fail = () => new Response(null, { status: 503 });
    const { moved, left } = await controller.undoImport(all);
    expect({ moved, left: left.sort() }).toEqual({ moved: 0, left: all.sort() });
    pod.fail = undefined;
    expect(await controller.undoImport(left)).toEqual({ moved: 2, left: [] });
    expect(names().sort()).toEqual(["Alice", "Bob"]);
  });

  it("goes on offline when one of them is already gone", async () => {
    const { controller, link, names } = await harness();
    const { created } = await controller.createMany(people(3));
    await controller.delete(created[1] as string);
    link.offline = true;
    await controller.refresh();
    expect(await controller.undoImport(created)).toEqual({ moved: 2, left: [] });
    expect(names().sort()).toEqual(["Alice", "Bob"]);
  });
});

describe("a delete that loses its connection at the last step", () => {
  // Recovery read the saved copy, which still listed the contact, and removed the Trash copy.
  it("keeps the contact in the list or in Trash", async () => {
    const { controller, link, pod, names } = await harness();
    const original = pod.fetch.bind(pod);
    pod.fetch = async (input, init) => {
      const response =
        init?.method === "DELETE" && String(input) === ALICE
          ? undefined
          : await original(input, init);
      if (response) return response;
      link.offline = true;
      throw new TypeError("Failed to fetch");
    };
    await controller.delete(IDS[0] as string).catch(() => {});
    pod.fetch = original;
    link.offline = false;
    await controller.refresh();
    await controller.refresh();
    const trashed = controller.getSnapshot().data.trash.map(({ data }) => data.original);
    expect([...names(), ...trashed.map(() => "Alice")].sort()).toEqual(["Alice", "Bob"]);
  });
});
