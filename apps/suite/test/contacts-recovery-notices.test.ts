// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { INDEX_LIMITS } from "../src/apps/contacts/lib/model/transport";
import { readScan } from "../src/apps/contacts/lib/scan";
import {
  ContactsController,
  EditConflictError,
  writeMessage,
} from "../src/apps/contacts/state/controller";
import {
  IntentRefusedError,
  intentName,
  newIntent,
  refusalReason,
} from "../src/apps/contacts/state/intents";
import { type Intent, journalPrefix } from "../src/apps/contacts/state/journal";
import { ContactsOutbox, contactsOutboxKey } from "../src/apps/contacts/state/outbox";
import {
  ALICE,
  BOB,
  BOOK,
  FRIENDS,
  GROUPS,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  PEOPLE,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const ID = `${ALICE}#this`;
const NEW = `${ROOT}contacts/people/11111111-2222-4333-8444-555555555555.ttl`;
const refuse = (status: number) => new Response(null, { status });

async function harness(queue = false) {
  const { pod, model } = await setup();
  listContainers(pod);
  pod.seed(
    PEOPLE,
    `${VCARD_PREFIX} <${ID}> vcard:fn "Alice"; vcard:inAddressBook <${BOOK}#this>.
     <${BOB}#this> vcard:fn "Bob"; vcard:inAddressBook <${BOOK}#this>.`,
  );
  pod.seed(BOB, `${VCARD_PREFIX} <#this> a vcard:Individual; vcard:fn "Bob".`);
  pod.seed(`${ROOT}profile/card`, "<#me> <https://example.org/p> <https://example.org/o> .");
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. ${VCARD_PREFIX} <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>.`,
  );
  const errors = vi.fn();
  const storage = new MemoryIntentStorage();
  const outbox = new ContactsOutbox(new MemoryIntentStorage(), contactsOutboxKey(WEBID, ROOT));
  const make = () =>
    new ContactsController(
      // Read at call time, so a test can wrap it.
      (input, init) => pod.fetch(input, init),
      ROOT,
      WEBID,
      errors,
      () => storage,
      undefined,
      null,
      queue ? outbox : null,
    );
  const controller = make();
  await controller.refresh();
  expect(controller.getSnapshot().status).toBe("ready");
  pod.requests.length = 0;
  const names = (from = controller) =>
    from.getSnapshot().data.people.map((person) => person.data.name);
  const alice = (from = controller) =>
    from.getSnapshot().data.people.find((person) => person.url === ALICE)?.data;
  /** Another device saves a change to Alice. */
  const elsewhere = async (patch: object) => {
    const person = await model.loadContact(ALICE);
    await model.updateContact(await model.loadAddressBook(), person, { ...person.data, ...patch });
    pod.requests.length = 0;
  };
  return { pod, model, controller, make, errors, storage, outbox, names, alice, elsewhere };
}

describe("a refused save never hides the contacts", () => {
  it.each([
    ["the new contact", 403, NEW, "you don't have permission to change this address book."],
    ["the new contact", 507, NEW, "your storage is full."],
    ["the new contact", 405, NEW, "your storage refused it."],
  ])("a create refused at %s (%i) is given up, with the reason", async (_, status, url, reason) => {
    const { pod, controller, make, errors, storage, names } = await harness();
    pod.fail = (target) => (target === url ? refuse(status) : undefined);
    await expect(controller.create({ name: "Mira" }, NEW)).rejects.toBeInstanceOf(
      IntentRefusedError,
    );
    expect(errors).toHaveBeenCalledExactlyOnceWith(`“Mira” wasn't added: ${reason}`);
    expect(storage.length).toBe(0);
    for (const opened of [controller, make()]) {
      await opened.refresh();
      expect(names(opened)).toEqual(["Alice", "Bob"]);
      expect(opened.getSnapshot().unfinished).toBeUndefined();
    }
    expect(errors).toHaveBeenCalledOnce();
  });
  it("one that got part-way is kept, noted, and finished once it is allowed", async () => {
    const { pod, controller, make, storage, names } = await harness();
    pod.fail = (url, method) => (url === PEOPLE && method === "PUT" ? refuse(403) : undefined);
    await expect(controller.create({ name: "Mira" }, NEW)).rejects.toThrow();
    expect(storage.length).toBe(1);
    const reopened = make();
    await reopened.refresh();
    expect(names(reopened)).toEqual(["Alice", "Bob"]);
    expect(reopened.getSnapshot()).toMatchObject({ status: "ready", unfinished: ["“Mira”"] });
    // Other changes still work meanwhile, and don't lose the note.
    await reopened.update(ID, { note: "Hi" }).catch(() => {});
    expect(reopened.getSnapshot().unfinished).toEqual(["“Mira”"]);
    pod.fail = undefined;
    await reopened.refresh();
    expect(names(reopened)).toEqual(["Alice", "Bob", "Mira"]);
    expect(reopened.getSnapshot().unfinished).toBeUndefined();
    expect(storage.length).toBe(0);
  });
  it("gives up a refused record found at load, and still resumes the ones after it", async () => {
    const { pod, controller, make, errors, storage, names } = await harness();
    const second = `${ROOT}contacts/people/second.ttl`;
    pod.fail = (url, method) =>
      method === "PUT" && url.includes("/people/") ? refuse(503) : undefined;
    await expect(controller.create({ name: "Mira" }, NEW)).rejects.toThrow();
    await expect(controller.create({ name: "Second" }, second)).rejects.toThrow();
    expect(controller.getSnapshot().unfinished).toEqual(["“Mira”", "“Second”"]);
    errors.mockClear();
    pod.fail = (url, method) => (url === NEW && method === "PUT" ? refuse(403) : undefined);
    const reopened = make();
    await reopened.refresh();
    expect(names(reopened)).toEqual(["Alice", "Bob", "Second"]);
    expect(errors).toHaveBeenCalledExactlyOnceWith(
      "“Mira” wasn't added: you don't have permission to change this address book.",
    );
    expect(storage.length).toBe(0);
  });
  it("notes the rest without trying them when the storage is out of reach", async () => {
    const { pod, controller, make, storage } = await harness();
    pod.fail = (url, method) =>
      method === "PUT" && url.includes("/people/") ? refuse(503) : undefined;
    for (const name of ["one", "two"])
      await controller.create({ name }, `${ROOT}contacts/people/${name}.ttl`).catch(() => {});
    pod.fail = (_url, method) => {
      if (method === "PUT") throw new TypeError("Failed to fetch");
      return undefined;
    };
    pod.requests.length = 0;
    const reopened = make();
    await reopened.refresh();
    expect(reopened.getSnapshot().unfinished).toEqual(["“one”", "“two”"]);
    expect(pod.writes).toHaveLength(1);
    expect(storage.length).toBe(2);
  });
  it("shows the contacts beside a recovery record that can't be read", async () => {
    const { make, storage, names } = await harness();
    storage.setItem(`${journalPrefix(WEBID, BOOK)}broken`, "{");
    const reopened = make();
    await reopened.refresh();
    expect(names(reopened)).toEqual(["Alice", "Bob"]);
    expect(reopened.getSnapshot().unfinished).toEqual(["An earlier change"]);
  });
  it("a contact that would overfill the address book is refused before anything is recorded", async () => {
    const { pod, controller, errors, storage, names } = await harness();
    const put = vi.spyOn(storage, "setItem");
    pod.seed(
      PEOPLE,
      `${pod.files.get(PEOPLE)?.body} <#x> vcard:note ${Array.from(
        { length: 100 },
        (_, i) => `"${i}${"x".repeat(INDEX_LIMITS.bytes / 100 - 20)}"`,
      ).join(",")} .`,
    );
    await expect(controller.create({ name: "y".repeat(5_000) }, NEW)).rejects.toThrow(RangeError);
    expect(put).not.toHaveBeenCalled();
    expect(pod.writes).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Could not save this change: it is more than your address book can hold.",
    );
    expect(names()).toEqual(["Alice", "Bob"]);
    await expect(
      controller.restore(
        { url: NEW, etag: null, dataset: new Store(), data: { name: "y".repeat(5_000) } },
        [],
      ),
    ).rejects.toThrow(RangeError);
    expect(put).not.toHaveBeenCalled();
  });
  it("a merge refused before its first write reports that nothing changed", async () => {
    const { pod, controller, storage } = await harness();
    pod.fail = (_url, method) => (method === "PUT" ? refuse(403) : undefined);
    await expect(controller.merge(ID, [`${BOB}#this`], {})).rejects.toMatchObject({
      outcome: "unchanged",
    });
    expect(storage.length).toBe(0);
  });
  it("a new delete after an unfinished one removes the contact", async () => {
    const { pod, controller, names } = await harness();
    pod.fail = (url, method) =>
      method === "DELETE" || (url === PEOPLE && method === "PUT") ? refuse(503) : undefined;
    await expect(controller.delete(ID)).rejects.toThrow();
    pod.fail = undefined;
    const token = await controller.delete(ID);
    expect(names()).toEqual(["Bob"]);
    expect(pod.files.has(ALICE)).toBe(false);
    expect(pod.files.has(String(token.trash))).toBe(true);
  });
  it("says what can't succeed, and who an operation is about", async () => {
    expect(refusalReason(new Error("x"))).toBeUndefined();
    expect(writeMessage(new RangeError("x"))).toContain("more than your address book can hold");
    const book = newIntent("book", BOOK, INDEX);
    expect(await intentName(book)).toBe("Your address book");
  });
});

describe("a contact saved again after its add failed", () => {
  async function interruptedScan(lost: string, queue = false) {
    const { pod, controller, model, outbox, make, errors } = await harness(queue);
    const scan = readScan("MECARD:N:Lane,Petra;EMAIL:petra@example.org;;", {
      origin: "https://suite.example",
    });
    if (scan.kind !== "person") throw new Error("Expected a contact");
    const draft = { ...scan.data, note: "Met at the conference" };
    const send = pod.fetch;
    let disconnected = false;
    pod.fetch = async (input, init) => {
      if (disconnected) throw new TypeError("Failed to fetch");
      const response = await send(input, init);
      if (String(input) === lost && init?.method === "PUT" && response.ok) {
        disconnected = true;
        throw new TypeError("Failed to fetch");
      }
      return response;
    };
    await expect(controller.create(draft, NEW)).rejects.toThrow();
    expect(disconnected).toBe(true);
    expect(controller.getSnapshot().refreshError).toBeDefined();
    const person = await model.loadContact(NEW);
    await model.updateContact(await model.loadAddressBook(), person, {
      ...person.data,
      jobTitle: "Editor",
    });
    pod.fetch = send;
    // Sometimes recovery has already finished by the time the person presses Save.
    if (lost === PEOPLE) await controller.refresh();
    return { controller, model, draft, pod, outbox, make, errors };
  }
  it.each([
    NEW,
    PEOPLE,
  ])("keeps another device's edits on an unchanged retry after losing %s", async (lost) => {
    const { controller, model, draft, pod } = await interruptedScan(lost);
    const writes = () => pod.writes.filter(({ url }) => url === NEW).length;
    const before = writes();
    await controller.create(draft, NEW);
    expect((await model.loadContact(NEW)).data).toMatchObject({
      jobTitle: "Editor",
      note: draft.note,
    });
    expect(writes()).toBe(before);
  });
  it.each([
    NEW,
    PEOPLE,
  ])("applies only subsequent edits to a recovered scan after losing %s", async (lost) => {
    const { controller, model, draft } = await interruptedScan(lost);
    const { note: _cleared, ...edited } = draft;
    await controller.create({ ...edited, organization: "Orchard" }, NEW);
    const { data } = await model.loadContact(NEW);
    expect(data).toMatchObject({ jobTitle: "Editor", organization: "Orchard" });
    expect(data.note).toBeUndefined();
  });
  it("asks before changing the same field as another device on a recovered scan", async () => {
    const { controller, model, draft } = await interruptedScan(PEOPLE);
    await expect(controller.create({ ...draft, jobTitle: "Writer" }, NEW)).rejects.toMatchObject({
      fields: ["jobTitle"],
      current: { jobTitle: "Editor" },
    });
    expect((await model.loadContact(NEW)).data.jobTitle).toBe("Editor");
  });
  it.each([
    NEW,
    PEOPLE,
  ])("keeps later changes retried offline after losing %s, even across a reload", async (lost) => {
    const { controller, model, draft, outbox, make } = await interruptedScan(lost, true);
    controller.setOnline(false);
    const { note: _cleared, ...edited } = draft;
    await controller.create({ ...edited, organization: "Orchard" }, NEW);
    expect(outbox.list().length).toBeGreaterThan(0);
    const shown = controller.getSnapshot().data.people.find((person) => person.url === NEW)?.data;
    expect(shown?.organization).toBe("Orchard");
    expect(shown?.note).toBeUndefined();
    if (lost === PEOPLE) expect(shown?.jobTitle).toBe("Editor");
    const next = make();
    await next.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    const { data } = await model.loadContact(NEW);
    expect(data).toMatchObject({ organization: "Orchard", jobTitle: "Editor" });
    expect(data.note).toBeUndefined();
    expect(next.getSnapshot().data.people.filter((person) => person.url === NEW)).toHaveLength(1);
  });
  it("asks about a known conflict before queueing a retry while offline", async () => {
    const { controller, draft, outbox } = await interruptedScan(PEOPLE, true);
    controller.setOnline(false);
    await expect(controller.create({ ...draft, jobTitle: "Writer" }, NEW)).rejects.toMatchObject({
      fields: ["jobTitle"],
      current: { jobTitle: "Editor" },
      created: { url: NEW, base: { name: draft.name } },
    });
    expect(outbox.list()).toEqual([]);
  });
  it.each([
    true,
    false,
  ])("keeps both versions for review on reconnect and saves the choice (mine: %s)", async (mine) => {
    const { controller, draft, outbox, model, make } = await interruptedScan(NEW, true);
    controller.setOnline(false);
    await controller.create({ ...draft, jobTitle: "Writer", organization: "Orchard" }, NEW);
    await controller.update(ID, { note: "Unrelated edit" });
    controller.setOnline(true);
    await vi.waitFor(() => expect(controller.getSnapshot().reviews).toHaveLength(1));
    await vi.waitFor(() => expect(outbox.list()).toHaveLength(1));
    expect((await model.loadContact(ALICE)).data.note).toBe("Unrelated edit");
    expect((await model.loadContact(NEW)).data.jobTitle).toBe("Editor");
    const next = make();
    await next.refresh();
    const review = next.getSnapshot().reviews?.[0];
    if (!review) throw new Error("The draft should survive a reload");
    expect(review).toMatchObject({
      fields: ["jobTitle"],
      current: { jobTitle: "Editor" },
      mine: { jobTitle: "Writer" },
    });
    await next.resolveRetry(review, mine);
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(next.getSnapshot().reviews).toBeUndefined();
    expect((await model.loadContact(NEW)).data).toMatchObject({
      jobTitle: mine ? "Writer" : "Editor",
      organization: "Orchard",
    });
  });
  it("does not apply an old choice to a newer edit of the draft", async () => {
    const { controller, draft, outbox, model } = await interruptedScan(NEW, true);
    controller.setOnline(false);
    await controller.create({ ...draft, jobTitle: "Writer" }, NEW);
    controller.setOnline(true);
    await vi.waitFor(() => expect(controller.getSnapshot().reviews).toHaveLength(1));
    const review = controller.getSnapshot().reviews?.[0];
    if (!review) throw new Error("Missing review");
    outbox.queueUpdate(NEW, { jobTitle: "Author" }, draft);
    await controller.resolveRetry(review, true);
    expect(controller.getSnapshot().reviews?.[0]?.mine.jobTitle).toBe("Author");
    expect((await model.loadContact(NEW)).data.jobTitle).toBe("Editor");
  });
  it("keeps a retry if the other device edits the field just as the queue writes", async () => {
    const { controller, draft, model, outbox } = await interruptedScan(PEOPLE, true);
    controller.setOnline(false);
    await controller.create({ ...draft, organization: "Orchard" }, NEW);
    const load = controller.model.loadContact.bind(controller.model);
    let changed = false;
    vi.spyOn(controller.model, "loadContact").mockImplementation(async (url) => {
      const person = await load(url);
      if (person.url === NEW && !changed) {
        changed = true;
        await model.updateContact(await model.loadAddressBook(), person, {
          ...person.data,
          organization: "Meadow",
        });
      }
      return person;
    });
    controller.setOnline(true);
    await vi.waitFor(() =>
      expect(controller.getSnapshot().reviews?.[0]).toMatchObject({
        fields: ["organization"],
        mine: { organization: "Orchard" },
        current: { organization: "Meadow" },
      }),
    );
    expect(outbox.list()).toHaveLength(1);
    expect((await model.loadContact(NEW)).data.organization).toBe("Meadow");
  });
  const stopIndex = (url: string, method: string) =>
    url === PEOPLE && method === "PUT" ? refuse(503) : undefined;
  it("finishes the first attempt with the details as they are now", async () => {
    const { pod, controller, names } = await harness();
    pod.fail = stopIndex;
    await expect(controller.create({ name: "Mira" }, NEW)).rejects.toThrow();
    pod.fail = undefined;
    await controller.create({ name: "Mira Vale", note: "Hello" }, NEW);
    expect(names()).toEqual(["Alice", "Bob", "Mira Vale"]);
    expect((await controller.model.loadContact(NEW)).data.note).toBe("Hello");
    // Saved already, with nothing new: nothing is written.
    const writes = pod.writes.length;
    await controller.create({ name: "Mira Vale", note: "Hello" }, NEW);
    expect(pod.writes).toHaveLength(writes);
  });
  it("counts as saved when the reload finished it", async () => {
    const { pod, controller, errors, names } = await harness();
    let stopped = false;
    pod.fail = (url, method) => {
      if (stopped) return undefined;
      const response = stopIndex(url, method);
      stopped = response !== undefined;
      return response;
    };
    await expect(controller.create({ name: "Mira" }, NEW)).resolves.toBe(`${NEW}#this`);
    expect(errors).not.toHaveBeenCalled();
    expect(names()).toContain("Mira");
  });
  it("adds it afresh when the first attempt was discarded and never landed", async () => {
    const { pod, controller, storage, names } = await harness();
    pod.fail = (url, method) => (url === NEW && method === "PUT" ? refuse(503) : undefined);
    await expect(controller.create({ name: "Mira" }, NEW)).rejects.toThrow();
    const [key, value] = [...storage.values][0] as [string, string];
    storage.setItem(key, JSON.stringify({ ...(JSON.parse(value) as Intent), abandoned: true }));
    pod.fail = undefined;
    await controller.create({ name: "Mira Vale" }, NEW);
    expect(names()).toContain("Mira Vale");
  });
});

describe("a failed background refresh", () => {
  it("keeps the contacts and says they may be out of date", async () => {
    const { pod, controller, names } = await harness();
    pod.fail = (url) => (url === BOB ? refuse(500) : undefined);
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      refreshError: { status: 500 },
    });
    expect(names()).toEqual(["Alice", "Bob"]);
    // The next save reads everything again, and clears the note.
    pod.fail = undefined;
    await controller.update(ID, { note: "Hi" });
    expect(controller.getSnapshot().refreshError).toBeUndefined();
  });
  it("is still an error when nothing was ever read", async () => {
    const { pod, make } = await harness();
    pod.fail = (url) => (url === BOB ? refuse(500) : undefined);
    const opened = make();
    await opened.refresh();
    expect(opened.getSnapshot()).toMatchObject({ status: "error", error: { status: 500 } });
    expect(opened.getSnapshot().refreshError).toBeUndefined();
  });
});

describe("saving reads only what it changed", () => {
  const reads = (pod: { requests: { url: string; method: string }[] }) =>
    pod.requests.filter(({ method }) => method === "GET").map(({ url }) => url);
  it("an edit doesn't read the other contacts, labels or trash", async () => {
    const { pod, controller, alice } = await harness();
    await controller.update(ID, { note: "Hi" });
    expect(alice()?.note).toBe("Hi");
    expect(new Set(reads(pod))).toEqual(new Set([ALICE, PEOPLE]));
  });
  it("a label change reads the label alone", async () => {
    const { pod, controller } = await harness();
    await controller.setLabel(`${BOB}#this`, `${FRIENDS}#this`, true);
    expect(reads(pod)).toEqual([FRIENDS]);
    expect(controller.getSnapshot().data.groups[0]?.data.members).toHaveLength(2);
  });
  it("a new label, a delete and its undo leave the lists right", async () => {
    const { pod, controller, names } = await harness();
    await controller.createLabel("Walkers");
    expect(reads(pod)).not.toContain(ALICE);
    expect(controller.getSnapshot().data.groups.map((group) => group.data.name)).toEqual([
      "Friends",
      "Walkers",
    ]);
    const first = await controller.delete(ID);
    pod.requests.length = 0;
    await controller.delete(`${BOB}#this`);
    expect(controller.getSnapshot().data.trash).toHaveLength(2);
    // Alice's trash copy is not read again.
    expect(reads(pod)).not.toContain(first.trash);
    await controller.undo(first);
    expect(names()).toEqual(["Alice"]);
    expect(controller.getSnapshot().data.trash).toHaveLength(1);
  });
  it("shows what another device added to an index it rewrote", async () => {
    const { pod, controller, names, model } = await harness();
    await model.createContact(await model.loadAddressBook(), { name: "Elsewhere" });
    await controller.create({ name: "Here" });
    expect(names()).toEqual(["Alice", "Bob", "Elsewhere", "Here"]);
    expect(reads(pod).filter((url) => url === GROUPS)).toEqual([]);
  });
  it("runs a refresh that a save overtook once the save is done", async () => {
    const { controller, alice, elsewhere, names } = await harness();
    await elsewhere({ note: "From the phone" });
    const overtaken = controller.refresh();
    await controller.update(`${BOB}#this`, { name: "Robert" });
    await overtaken;
    await vi.waitFor(() => expect(alice()?.note).toBe("From the phone"));
    expect(names()).toEqual(["Alice", "Robert"]);
  });
  it("knows its own writes from another app's", async () => {
    const { pod, controller } = await harness();
    const seen: boolean[] = [];
    const { fetch } = pod;
    pod.fetch = (input, init) => {
      if (init?.method === "PUT") seen.push(controller.isWriting(String(input)));
      return fetch(input, init);
    };
    await controller.setLabel(ID, `${FRIENDS}#this`, false);
    expect(seen).toEqual([true]);
    expect(controller.isWriting(FRIENDS)).toBe(false);
  });
});

describe("an edit of a field that changed elsewhere", () => {
  it("is not saved over the newer value", async () => {
    const { pod, controller, errors, alice, elsewhere } = await harness();
    const base = alice() as { name: string };
    await elsewhere({ note: "door code 4411" });
    // The live refresh brings the newer note, and its ETag, in before Save.
    await controller.refresh();
    const failure = await controller
      .update(ID, { note: "likes tea" }, base)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EditConflictError);
    expect(failure).toMatchObject({ fields: ["note"], current: { note: "door code 4411" } });
    expect(pod.writes).toEqual([]);
    expect(alice()?.note).toBe("door code 4411");
    // The form asks; nothing is announced over it.
    expect(errors).not.toHaveBeenCalled();
    expect(writeMessage(failure)).toContain("changed elsewhere");
    // Chosen knowingly, it is saved.
    await controller.update(ID, { note: "likes tea" }, { ...base, note: "door code 4411" });
    expect(alice()?.note).toBe("likes tea");
  });
  it("is found when the change has not been read yet, and other fields are combined", async () => {
    const { controller, alice, elsewhere } = await harness();
    const base = alice() as { name: string };
    await elsewhere({ organization: "Observatory" });
    await controller.update(ID, { note: "likes tea" }, base);
    expect(alice()).toMatchObject({ note: "likes tea", organization: "Observatory" });
    await elsewhere({ emails: ["mailto:new@example.org"] });
    await expect(
      controller.update(ID, { emails: ["mailto:mine@example.org"] }, base),
    ).rejects.toMatchObject({ fields: ["emails"] });
    expect(alice()?.emails).toEqual(["mailto:new@example.org"]);
  });
  it("is also asked about when the edit would be queued on this device", async () => {
    const { controller, outbox, alice, elsewhere } = await harness(true);
    const base = alice() as { name: string };
    await elsewhere({ note: "door code 4411" });
    await controller.refresh();
    controller.setOnline(false);
    await expect(controller.update(ID, { note: "likes tea" }, base)).rejects.toBeInstanceOf(
      EditConflictError,
    );
    expect(outbox.list()).toEqual([]);
    await controller.update(ID, { name: "Alicia" }, base);
    expect(alice()).toMatchObject({ name: "Alicia", note: "door code 4411" });
  });
});

describe("undoing and emptying in bulk", () => {
  it("brings back the rest when one contact can't come back", async () => {
    const { pod, controller, names } = await harness(true);
    controller.setOnline(false);
    const queued = await controller.delete(ID);
    controller.setOnline(true);
    await vi.waitFor(() => expect(controller.getSnapshot().queued).toBeUndefined());
    const trashed = await controller.delete(`${BOB}#this`);
    // The first one's trash copy was deleted for ever elsewhere.
    const copy = controller.getSnapshot().data.trash.find((item) => item.data.original === ALICE);
    pod.files.delete(String(copy?.url));
    await expect(controller.undoMany([queued, trashed])).rejects.toThrow();
    expect(names()).toEqual(["Bob"]);
  });
  it("empties only what the person was shown", async () => {
    const { controller } = await harness();
    const { trash } = await controller.delete(ID);
    const later = await controller.delete(`${BOB}#this`);
    await controller.emptyTrash([String(trash)]);
    expect(controller.getSnapshot().data.trash.map((item) => item.url)).toEqual([later.trash]);
  });
});
