// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { describe, expect, it, vi } from "vitest";
import { ContactsModel } from "../src/apps/contacts/lib/model";
import { openDocument, saveDocument } from "../src/apps/contacts/lib/model/intent";
import { ContactsWriteError, PartialWriteError } from "../src/apps/contacts/lib/model/transport";
import type { QueuedDeleteToken } from "../src/apps/contacts/state/controller";
import { ContactsController } from "../src/apps/contacts/state/controller";
import { type DeleteToken, IntentRunner, newIntent } from "../src/apps/contacts/state/intents";
import { type Intent, IntentJournal } from "../src/apps/contacts/state/journal";
import { PrivateContainerError } from "../src/lib/private-container-error";
import {
  ALICE,
  BOOK,
  FRIENDS,
  GROUPS,
  INDEX,
  MemoryIntentStorage,
  MemoryPod,
  PEOPLE,
  PM,
  ROOT,
  setup,
  VCARD_PREFIX,
} from "./contacts-support";

const WEBID = `${ROOT}profile/card#me`;
const PROFILE = `${ROOT}profile/card`;
const PREFS = `${ROOT}settings/prefs.ttl`;
async function harness(webId = WEBID) {
  const { pod } = await setup();
  pod.seed(
    PEOPLE,
    `${VCARD_PREFIX} <${ALICE}#this> vcard:fn "Alice"; vcard:inAddressBook <${BOOK}#this>.`,
  );
  pod.seed(
    PROFILE,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. <#me> solid:privateTypeIndex <${INDEX}>.`,
  );
  pod.seed(
    INDEX,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. @prefix vcard: <http://www.w3.org/2006/vcard/ns#>. <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>. <#pm> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}#it>.`,
  );
  const storage = new MemoryIntentStorage();
  const errors = vi.fn();
  const deleted = vi.fn<(token: DeleteToken | QueuedDeleteToken) => void>();
  const fresh = () =>
    new ContactsController(pod.fetch, ROOT, webId, errors, () => storage, deleted);
  const controller = fresh();
  await controller.refresh();
  const intents = () => [...storage.values.values()].map((value) => JSON.parse(value) as Intent);
  return { pod, storage, errors, deleted, fresh, controller, intents };
}
function ready(controller: ContactsController) {
  expect(controller.getSnapshot().status, String(controller.getSnapshot().error)).toBe("ready");
}

describe("Contacts durable intent recovery across controller lifetimes", () => {
  it.each([
    "503",
    "lost-person-response",
  ])("CON-01: recovers an unindexed creation (%s) at its original URL and UID", async (failure) => {
    const { pod, controller, fresh, intents, storage } = await harness();
    const destination = `${ROOT}contacts/people/new.ttl`;
    let journalAtFirstWrite: Intent | undefined;
    pod.fail = (url, method) => {
      if (method === "PUT" && url === destination) {
        journalAtFirstWrite = intents()[0];
        if (failure === "lost-person-response") {
          pod.seed(destination, pod.requests.at(-1)?.body as string, '"created"');
          throw new Error("connection lost after PUT");
        }
      }
      if (url === PEOPLE && method === "PUT") return new Response(null, { status: 503 });
      return undefined;
    };
    await expect(controller.create({ name: "Mira", note: "Keep" }, destination)).rejects.toThrow();
    expect(journalAtFirstWrite).toMatchObject({
      kind: "create",
      destination,
      completed: [],
      bookUrl: BOOK,
    });
    expect(journalAtFirstWrite?.person?.turtle).toContain("urn:uuid:");
    expect(pod.files.has(destination)).toBe(true);
    ready(controller);
    expect(controller.getSnapshot().unfinished).toEqual(["“Mira”"]);
    pod.fail = undefined;
    const reopened = fresh();
    expect(reopened.getSnapshot().status).toBe("loading");
    await reopened.refresh();
    ready(reopened);
    expect(
      reopened.getSnapshot().data.people.filter((person) => person.url === destination),
    ).toHaveLength(1);
    expect((await reopened.model.loadContact(destination)).data.note).toBe("Keep");
    expect(pod.writes.filter((write) => write.url === destination)).toHaveLength(1);
    expect(storage.length).toBe(0);
    await fresh().refresh();
    expect(pod.writes.filter((write) => write.url === destination)).toHaveLength(1);
  });

  it("recovers an interrupted write after remount when journal writes fail but reads work", async () => {
    const { controller, pod, storage, fresh, errors } = await harness(
      `${WEBID}-${crypto.randomUUID()}`,
    );
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const destination = `${ROOT}contacts/people/quota.ttl`;
    pod.fail = (url, method) =>
      url === PEOPLE && method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    await expect(controller.create({ name: "Quota recovery" }, destination)).rejects.toThrow();
    expect(storage.length).toBe(0);
    expect(pod.files.has(destination)).toBe(true);
    pod.fail = undefined;
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().data.people.map((person) => person.url)).toContain(destination);
    expect(pod.writes.filter((write) => write.url === destination)).toHaveLength(1);
    expect(
      errors.mock.calls.filter(([message]) => message.includes("lost on reload")),
    ).toHaveLength(1);
    const writes = pod.writes.length;
    await fresh().refresh();
    expect(pod.writes).toHaveLength(writes);
  });

  it("releases a stale migration after remount, retaining the changed source and visible copy with one toast", async () => {
    const { controller, pod, fresh, intents, storage, errors, deleted } = await harness();
    pod.fail = (url, method) =>
      url === PM && method === "DELETE" ? new Response(null, { status: 503 }) : undefined;
    expect(await controller.migrate()).toEqual({ moved: 0, failed: 1 });
    const pending = intents()[0] as Intent;
    const destination = pod.files.get(pending.destination);
    const edited = String(pod.files.get(PM)?.body).replace("Original note", "Concurrent edit");
    pod.seed(PM, edited, '"concurrent"');
    pod.fail = undefined;
    errors.mockClear();
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().data.people.map((person) => person.data.name)).toEqual([
      "Alice",
      "Pat Morgan",
    ]);
    expect(reopened.getSnapshot().data.flat[0]?.data.note).toBe("Concurrent edit");
    expect(pod.files.get(PM)).toEqual({ body: edited, etag: '"concurrent"' });
    expect(pod.files.get(pending.destination)).toEqual(destination);
    expect(storage.length).toBe(0);
    expect(deleted).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("created copies were kept"));
    const writes = pod.writes.length;
    await reopened.refresh();
    const again = fresh();
    await again.refresh();
    ready(again);
    expect(pod.writes).toHaveLength(writes);
    expect(errors).toHaveBeenCalledOnce();
    await again.create({ name: "Still usable" }, `${ROOT}contacts/people/usable.ttl`);
    ready(again);
    expect(again.getSnapshot().data.people).toHaveLength(3);
  });

  it.each([
    "create",
    "restore",
    "migrate",
    "delete",
    "book",
  ] as const)("releases an unresolved %s conflict during remount and continues subsequent intents and loading", async (kind) => {
    const { controller, pod, fresh, storage, errors, deleted } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const destination = kind === "delete" ? ALICE : `${ROOT}contacts/people/conflict.ttl`;
    const plan = await controller.model.planContact(
      await controller.model.loadAddressBook(),
      { name: "Kept copy" },
      destination,
    );
    const intent = newIntent(kind, BOOK, kind === "book" ? INDEX : destination, {
      person: await saveDocument(
        kind === "delete" ? await controller.model.loadContact(ALICE) : plan.document,
      ),
      source: await saveDocument(await controller.model.loadFlatContacts(PM)),
      labels: kind === "delete" ? [FRIENDS] : [],
    });
    intent.startedAt = "2026-01-01";
    journal.put(intent);
    const next = newIntent("book", BOOK, INDEX);
    next.completed = ["done"];
    journal.put(next);
    const source = pod.files.get(PM);
    const alice = pod.files.get(ALICE);
    pod.fail = (url, method) =>
      url === (kind === "book" ? INDEX : PEOPLE) && method === "PUT"
        ? new Response(null, { status: 412 })
        : undefined;
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().data.people[0]?.data.name).toBe("Alice");
    expect(pod.files.get(ALICE)).toEqual(alice);
    expect(pod.files.get(PM)).toEqual(source);
    if (kind !== "delete" && kind !== "book") expect(pod.files.has(destination)).toBe(true);
    expect(pod.writes.filter((write) => write.method === "DELETE")).toEqual([]);
    expect(storage.length).toBe(0);
    expect(deleted).not.toHaveBeenCalled();
    // A record of making the address book, from an earlier version, stops nothing: the book is
    // there, and listing it for other apps is tried again without a word.
    const reported = kind === "book" ? 0 : 1;
    expect(errors).toHaveBeenCalledTimes(reported);
    if (reported)
      expect(errors).toHaveBeenCalledWith(
        expect.stringContaining("unfinished operation was stopped"),
      );
    const contacts = () => pod.writes.filter(({ url }) => url !== INDEX).length;
    const writes = contacts();
    await reopened.refresh();
    const again = fresh();
    await again.refresh();
    ready(again);
    expect(contacts()).toBe(writes);
    expect(errors).toHaveBeenCalledTimes(reported);
  });

  it("releases nested partial-write conflicts during a mutation without replaying or showing a second toast", async () => {
    const { controller, pod, storage, errors, fresh } = await harness();
    vi.spyOn(controller.model.transport, "commit").mockRejectedValueOnce(
      new PartialWriteError(
        [PEOPLE],
        new PartialWriteError([], new ContactsWriteError(412, PEOPLE, null)),
      ),
    );
    await expect(controller.create({ name: "Conflict" })).rejects.toBeInstanceOf(
      ContactsWriteError,
    );
    ready(controller);
    expect(storage.length).toBe(0);
    expect(errors).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining("unfinished operation was stopped"),
    );
    const writes = pod.writes.length;
    await fresh().refresh();
    expect(pod.writes).toHaveLength(writes);
    expect(errors).toHaveBeenCalledOnce();
  });

  it.each([
    "forward",
    "rollback",
  ] as const)("releases a delete whose %s repair conflicts, retaining the source without a deletion toast", async (phase) => {
    const { controller, pod, storage, fresh, errors, deleted } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const person = await saveDocument(await controller.model.loadContact(ALICE));
    const intent = newIntent("delete", BOOK, ALICE, { person, labels: [FRIENDS] });
    intent.phase = phase;
    if (phase === "rollback") {
      intent.completed = ["index"];
      intent.repairs = ["index"];
      pod.seed(PEOPLE, "");
    }
    journal.put(intent);
    pod.fail = (url, method) => {
      if (url === ALICE && method === "DELETE") return new Response(null, { status: 412 });
      if (
        url === PEOPLE &&
        method === "PUT" &&
        (phase === "rollback" || !pod.files.get(PEOPLE)?.body.includes("Alice"))
      )
        return new Response(null, { status: 412 });
      return undefined;
    };
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect((await reopened.model.loadContact(ALICE)).data.name).toBe("Alice");
    expect(storage.length).toBe(0);
    expect(deleted).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledOnce();
    const writes = pod.writes.length;
    await fresh().refresh();
    expect(pod.writes).toHaveLength(writes);
  });

  it("persists failed-delete repairs, their RDF and fresh memberships before any destructive write", async () => {
    const { pod, controller, fresh, intents, storage, deleted } = await harness();
    await controller.update(`${ALICE}#this`, { note: "Latest confirmed note" });
    const confirmed = await controller.model.loadContact(ALICE);
    let removed = false;
    pod.fail = (url, method) => {
      if (url === FRIENDS && method === "PUT") {
        expect(intents()[0]).toMatchObject({ kind: "delete", labels: [FRIENDS] });
        expect(intents()[0]?.person?.turtle).toContain("Latest confirmed note");
      }
      if (url === PEOPLE && method === "PUT") {
        if (removed) return new Response(null, { status: 503 });
        removed = true;
      }
      return url === ALICE && method === "DELETE" ? new Response(null, { status: 503 }) : undefined;
    };
    await expect(controller.delete(`${ALICE}#this`)).rejects.toThrow();
    expect(controller.getSnapshot().unfinished).toEqual(["“Alice”"]);
    expect(intents()[0]).toMatchObject({
      phase: "rollback",
      completed: ["trash", FRIENDS, "index"],
    });
    // A second mount says so too while the repair still cannot finish.
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().unfinished).toEqual(["“Alice”"]);
    pod.fail = undefined;
    const recovered = fresh();
    await recovered.refresh();
    ready(recovered);
    expect(recovered.getSnapshot().data.people[0]?.data.note).toBe("Latest confirmed note");
    expect(recovered.getSnapshot().data.groups[0]?.data.members).toContain(`${ALICE}#this`);
    expect(
      isomorphic([...(await recovered.model.loadContact(ALICE)).dataset], [...confirmed.dataset]),
    ).toBe(true);
    expect(deleted).not.toHaveBeenCalled();
    expect(storage.length).toBe(0);
    // The surviving contact's trash copy was discarded by the rollback.
    expect([...pod.files.keys()].some((url) => url.includes("/.trash/"))).toBe(false);
  });

  it("returns Undo's serialized confirmed snapshot after queued edits settle, and restores it from a fresh controller", async () => {
    const { controller, fresh, pod } = await harness();
    pod.seed(ALICE, `${pod.files.get(ALICE)?.body}\n<#extra> <https://example.org/custom> "keep".`);
    await controller.refresh();
    const stale = controller.getSnapshot().data.people[0];
    const update = controller.update(`${ALICE}#this`, {
      note: "Saved immediately before deletion",
    });
    const deletion = controller.delete(`${ALICE}#this`);
    await update;
    const token = (await deletion) as DeleteToken;
    expect(token.person.turtle).toContain("Saved immediately before deletion");
    expect(stale?.data.note).not.toBe("Saved immediately before deletion");
    const reopened = fresh();
    await reopened.refresh();
    await reopened.undo(token);
    ready(reopened);
    const restored = await reopened.model.loadContact(ALICE);
    expect(restored.data.note).toBe("Saved immediately before deletion");
    expect(restored.dataset.match(DataFactory.namedNode(`${ALICE}#extra`)).size).toBe(1);
    expect((await reopened.model.loadGroup(FRIENDS)).data.members).toContain(`${ALICE}#this`);
  });

  it("treats a DELETE persisted before throwing as absence after remount, with actionable Undo of the latest RDF", async () => {
    const { controller, pod, fresh, deleted, storage } = await harness();
    const update = controller.update(`${ALICE}#this`, { note: "Newest note" });
    let deletedAtServer = false;
    pod.fail = (url, method) => {
      if (url !== ALICE) return undefined;
      if (method === "DELETE") {
        pod.files.delete(ALICE);
        deletedAtServer = true;
        throw new Error("lost DELETE response");
      }
      if (method === "GET" && deletedAtServer) return new Response(null, { status: 503 });
      return undefined;
    };
    const deletion = controller.delete(`${ALICE}#this`);
    await update;
    await expect(deletion).rejects.toThrow();
    ready(controller);
    expect(controller.getSnapshot().unfinished).toEqual(["“Alice”"]);
    expect(storage.length).toBe(1);
    pod.fail = undefined;
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().data.people).toEqual([]);
    expect(deleted).toHaveBeenCalledOnce();
    const token = deleted.mock.calls[0]?.[0] as DeleteToken;
    expect(token.person.turtle).toContain("Newest note");
    expect(storage.length).toBe(0);
    await reopened.undo(token);
    expect((await reopened.model.loadContact(ALICE)).data.note).toBe("Newest note");
    expect((await reopened.model.loadGroup(FRIENDS)).data.members).toContain(`${ALICE}#this`);
  });

  it.each([
    PEOPLE,
    PM,
  ])("reopens a migration failed at %s without minting another destination", async (failedUrl) => {
    const { pod, controller, fresh, intents, storage } = await harness();
    pod.fail = (url, method) =>
      url === failedUrl && method === (url === PM ? "DELETE" : "PUT")
        ? new Response(null, { status: 503 })
        : undefined;
    expect(await controller.migrate()).toEqual({ moved: 0, failed: 1 });
    const pending = intents()[0] as Intent;
    expect(pending).toMatchObject({ kind: "migrate", source: { url: PM } });
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().unfinished).toEqual(["“Pat Morgan”"]);
    expect(intents()[0]?.destination).toBe(pending.destination);
    pod.fail = undefined;
    await reopened.refresh();
    ready(reopened);
    expect(
      reopened.getSnapshot().data.people.filter((person) => person.data.name === "Pat Morgan"),
    ).toHaveLength(1);
    expect(pod.files.has(PM)).toBe(false);
    expect(
      pod.writes.filter((write) => write.method === "PUT" && write.url === pending.destination),
    ).toHaveLength(1);
    expect(storage.length).toBe(0);
    expect(await reopened.migrate()).toEqual({ moved: 0, failed: 0 });
  });

  it.each([
    GROUPS,
    BOOK,
    INDEX,
    PREFS,
    PROFILE,
  ])("resumes address-book bootstrap failed at %s across a fresh controller", async (failedUrl) => {
    const { controller, pod, fresh, storage, errors } = await harness();
    for (const url of [BOOK, PEOPLE, GROUPS, INDEX]) pod.files.delete(url);
    pod.seed(PROFILE, "");
    await controller.refresh();
    pod.fail = (url, method) =>
      url === failedUrl && method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    // The book itself is needed; listing it for other apps can wait for the next visit.
    const book = failedUrl === GROUPS || failedUrl === BOOK;
    if (book) await expect(controller.createBook()).rejects.toThrow();
    else await controller.createBook();
    // Nothing is kept on the device: what the pod holds says how far it got.
    expect(storage.length).toBe(0);
    expect(errors).toHaveBeenCalledTimes(book ? 1 : 0);
    const peopleEtag = pod.files.get(PEOPLE)?.etag;
    pod.fail = undefined;
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    if (book) await reopened.createBook();
    expect(reopened.getSnapshot().data.book?.url).toBe(BOOK);
    await vi.waitFor(() => expect(reopened.getSnapshot().data.registrationPending).toBe(false));
    expect(errors).toHaveBeenCalledTimes(book ? 1 : 0);
    expect(pod.files.get(PEOPLE)?.etag).toBe(peopleEtag);
    expect(pod.files.get(PROFILE)?.body).toContain("preferencesFile");
    expect(pod.files.get(INDEX)?.body).toContain("contacts-");
    expect(storage.length).toBe(0);
  });

  it("replays a partially completed Undo after remount without replacing RDF or unrelated memberships", async () => {
    const { controller, pod, fresh, storage } = await harness();
    const token = await controller.delete(`${ALICE}#this`);
    pod.fail = (url, method) =>
      url === PEOPLE && method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    await expect(controller.undo(token)).rejects.toThrow();
    const etag = pod.files.get(ALICE)?.etag;
    pod.fail = undefined;
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(pod.files.get(ALICE)?.etag).toBe(etag);
    expect((await reopened.model.loadGroup(FRIENDS)).data.members).toContain(`${ALICE}#this`);
    expect(storage.length).toBe(0);
  });

  it("does not replay another WebID's or book's intents", async () => {
    const { controller, storage } = await harness();
    const other = new IntentJournal("https://other.example/#me", BOOK, vi.fn(), () => storage);
    storage.setItem(`${other.prefix}invalid`, "invalid JSON");
    const anotherBook = new IntentJournal(WEBID, `${ROOT}other/book.ttl`, vi.fn(), () => storage);
    storage.setItem(`${anotherBook.prefix}invalid`, "invalid JSON");
    await controller.refresh();
    ready(controller);
    expect(storage.length).toBe(2);
  });

  it("replays an interrupted delete and the completed notification checkpoint without re-deleting a restored person", async () => {
    const { controller, fresh, storage, deleted } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const saved = await saveDocument(await controller.model.loadContact(ALICE));
    const intent = newIntent("delete", BOOK, ALICE, { person: saved, labels: [FRIENDS] });
    journal.put(intent);
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().data.people).toEqual([]);
    expect(deleted).toHaveBeenCalledOnce();
    await reopened.undo(deleted.mock.calls[0]?.[0] as DeleteToken);
    intent.completed = ["done"];
    journal.put(intent); // Simulates a lost journal-removal acknowledgement.
    const another = fresh();
    await another.refresh();
    ready(another);
    expect((await another.model.loadContact(ALICE)).data.name).toBe("Alice");
    expect(deleted).toHaveBeenCalledTimes(2);
  });

  it("finishes a rollback whose person vanished meanwhile and ignores labels never removed", async () => {
    const { controller, pod, storage } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const person = await saveDocument(await controller.model.loadContact(ALICE));
    const intent = newIntent("delete", BOOK, ALICE, { person, labels: [FRIENDS] });
    intent.phase = "rollback";
    intent.repairs = [];
    const deleted = vi.fn();
    const runner = new IntentRunner(controller.model, WEBID, deleted);
    journal.put(intent);
    await runner.run(journal, intent);
    expect((await controller.model.loadGroup(FRIENDS)).data.members).toContain(`${ALICE}#this`);
    expect(deleted).not.toHaveBeenCalled();
    const vanished = newIntent("delete", BOOK, ALICE, { person, labels: [FRIENDS] });
    vanished.phase = "rollback";
    pod.files.delete(ALICE);
    journal.put(vanished);
    await runner.run(journal, vanished);
    expect(deleted).toHaveBeenCalledOnce();
    expect(
      (await controller.model.loadPeople(await controller.model.loadAddressBook())).data,
    ).toEqual([]);
    expect(storage.length).toBe(0);
  });

  it("leaves an existing book as it is, and retains transport-confirmed partial steps", async () => {
    const { controller, storage, pod } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const runner = new IntentRunner(controller.model, WEBID, vi.fn());
    const intent = newIntent("book", BOOK, INDEX);
    journal.put(intent);
    const written = pod.writes.length;
    await runner.run(journal, intent);
    expect(pod.writes).toHaveLength(written);
    expect(storage.length).toBe(0);
    const plan = await controller.model.planContact(
      await controller.model.loadAddressBook(),
      { name: "Mira" },
      `${ROOT}contacts/people/mira.ttl`,
    );
    const create = newIntent("create", BOOK, plan.document.url, {
      person: await saveDocument(plan.document),
    });
    const commit = controller.model.transport.commit.bind(controller.model.transport);
    vi.spyOn(controller.model.transport, "commit").mockImplementationOnce(async (changes) => {
      await commit(changes);
      throw new PartialWriteError([plan.document.url], new Error("lost outer response"));
    });
    await expect(runner.run(journal, create)).rejects.toBeInstanceOf(PartialWriteError);
    expect(journal.list()[0]?.completed).toContain(plan.document.url);
    await runner.run(journal, journal.list()[0] as Intent);
    expect(storage.length).toBe(0);
  });

  it("makes the address book that an earlier version had begun, also when a list it made is gone", async () => {
    const pod = new MemoryPod();
    pod.seed(PROFILE, "<#me> <https://example.org/p> <https://example.org/o> .");
    const storage = new MemoryIntentStorage();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const intent = newIntent("book", BOOK, INDEX);
    intent.completed = [PEOPLE];
    journal.put(intent);
    await new IntentRunner(new ContactsModel(pod.fetch, ROOT), WEBID, vi.fn()).run(journal, intent);
    expect([PEOPLE, GROUPS, BOOK].every((url) => pod.files.has(url))).toBe(true);
    expect(storage.length).toBe(0);
  });

  it("retries an in-flight create by its durable destination before a refresh, including unrelated records", async () => {
    const { controller, storage, pod } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const destination = `${ROOT}contacts/people/mira.ttl`;
    const book = await controller.model.loadAddressBook();
    const plan = await controller.model.planContact(book, { name: "Mira" }, destination);
    const unrelated = newIntent("book", BOOK, INDEX);
    unrelated.completed = ["done"];
    journal.put(unrelated);
    journal.put(
      newIntent("create", BOOK, `${ROOT}contacts/people/another.ttl`, {
        person: await saveDocument(
          (
            await controller.model.planContact(
              book,
              { name: "Another" },
              `${ROOT}contacts/people/another.ttl`,
            )
          ).document,
        ),
      }),
    );
    journal.put(
      newIntent("create", BOOK, destination, { person: await saveDocument(plan.document) }),
    );
    await controller.create({ name: "Mira" }, destination);
    ready(controller);
    expect(
      controller.getSnapshot().data.people.filter((person) => person.data.name === "Mira"),
    ).toHaveLength(1);
    expect(pod.writes.filter((write) => write.url === destination)).toHaveLength(1);
    expect(storage.length).toBe(0);
  });

  it("retries durable delete and Undo records using their original snapshots", async () => {
    const { controller, storage } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const person = await saveDocument(await controller.model.loadContact(ALICE));
    const irrelevant = newIntent("book", BOOK, INDEX);
    irrelevant.completed = ["done"];
    journal.put(irrelevant);
    const otherDelete = newIntent("delete", BOOK, "other");
    otherDelete.completed = ["done", "rolled-back"];
    journal.put(otherDelete);
    journal.put(newIntent("delete", BOOK, ALICE, { person, labels: [FRIENDS] }));
    const token = (await controller.delete(`${ALICE}#this`)) as DeleteToken;
    journal.put(irrelevant);
    const otherRestore = newIntent("restore", BOOK, "other");
    otherRestore.completed = ["done"];
    journal.put(otherRestore);
    journal.put(newIntent("restore", BOOK, ALICE, { person, labels: [FRIENDS] }));
    await controller.restore(await openDocument(token.person), [`${FRIENDS}#this`]);
    ready(controller);
    expect((await controller.model.loadContact(ALICE)).data.name).toBe("Alice");
    expect(storage.length).toBe(0);
  });

  it("reuses a journaled migration on Retry before remount and cleans completed historical records", async () => {
    const { controller, storage } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    const destination = `${ROOT}contacts/people/pat.ttl`;
    const { plan, source } = await controller.model.planMigration(
      await controller.model.loadAddressBook(),
      PM,
      destination,
    );
    const unrelated = newIntent("book", BOOK, INDEX);
    unrelated.completed = ["done"];
    journal.put(unrelated);
    const historical = newIntent("migrate", BOOK, `${ROOT}contacts/historical.ttl`);
    historical.completed = ["done"];
    journal.put(historical);
    journal.put(
      newIntent("migrate", BOOK, destination, {
        person: await saveDocument(plan.document),
        source: await saveDocument(source),
      }),
    );
    expect(await controller.migrate()).toEqual({ moved: 1, failed: 0 });
    ready(controller);
    expect(
      controller.getSnapshot().data.people.filter((person) => person.url === destination),
    ).toHaveLength(1);
    expect(storage.length).toBe(0);
  });

  it("discovers and recovers an alternate book under its normalized document URL", async () => {
    const { controller, storage, fresh, pod } = await harness();
    const alternate = `${ROOT}contacts/other.ttl`;
    pod.seed(alternate, `${VCARD_PREFIX} <#this> a vcard:AddressBook; vcard:fn "Other book".`);
    pod.seed(
      INDEX,
      `@prefix solid: <http://www.w3.org/ns/solid/terms#>. ${VCARD_PREFIX} <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${alternate}#this>.`,
    );
    const book = await controller.model.loadAddressBook(alternate);
    const destination = `${ROOT}contacts/people/alternate.ttl`;
    const plan = await controller.model.planContact(book, { name: "Alternate" }, destination);
    const journal = new IntentJournal(WEBID, alternate, vi.fn(), () => storage);
    journal.put(
      newIntent("create", alternate, destination, { person: await saveDocument(plan.document) }),
    );
    const reopened = fresh();
    await reopened.refresh();
    ready(reopened);
    expect(reopened.getSnapshot().data.book?.url).toBe(alternate);
    expect(reopened.getSnapshot().data.people[0]?.data.name).toBe("Alternate");
    await reopened.createBook();
    expect(pod.files.get(INDEX)?.body).toContain(`${alternate}#this`);
    expect(storage.length).toBe(0);
  });

  it("serializes two freshly opened controllers recovering the same migration", async () => {
    const { controller, pod, fresh, storage } = await harness();
    pod.fail = (url, method) =>
      url === PM && method === "DELETE" ? new Response(null, { status: 503 }) : undefined;
    expect(await controller.migrate()).toEqual({ moved: 0, failed: 1 });
    pod.fail = undefined;
    const first = fresh();
    const second = fresh();
    await Promise.all([first.refresh(), second.refresh()]);
    for (const opened of [first, second]) {
      ready(opened);
      expect(opened.getSnapshot().data.flat).toEqual([]);
      expect(
        opened.getSnapshot().data.people.filter((person) => person.data.name === "Pat Morgan"),
      ).toHaveLength(1);
    }
    expect(
      pod.writes.filter(
        (write) => write.method === "PUT" && write.headers.get("if-none-match") === "*",
      ),
    ).toHaveLength(1);
    expect(storage.length).toBe(0);
  });

  it("opens the list with an unfinished change its folder may not take yet", async () => {
    const { controller, pod, fresh, errors, storage } = await harness();
    pod.fail = (url, method) =>
      url === PEOPLE && method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    await expect(controller.create({ name: "Mira" })).rejects.toThrow();
    pod.fail = undefined;
    errors.mockClear();
    const reopened = fresh();
    vi.spyOn(reopened.model.transport, "commit").mockRejectedValue(
      new PartialWriteError([], new PrivateContainerError("Contacts", "Make the folder private.")),
    );
    await reopened.refresh();
    ready(reopened);
    expect(errors).toHaveBeenCalledWith("Make the folder private.");
    // Kept, and finished once the folder may be saved to.
    expect(storage.length).toBe(1);
    await fresh().refresh();
    expect(storage.length).toBe(0);
  });

  it("starts no change while the pod can't say whether its folder is private", async () => {
    const { pod, storage, errors } = await harness();
    const controller = new ContactsController(
      pod.fetch,
      ROOT,
      WEBID,
      errors,
      () => storage,
      () => {},
      null,
      null,
      async () => new Response(null, { status: 503 }),
    );
    await controller.refresh();
    const writes = pod.writes.length;
    await expect(controller.create({ name: "Mira" })).rejects.toMatchObject({ status: 503 });
    expect(pod.writes).toHaveLength(writes);
    expect(storage.length).toBe(0);
  });

  it("leaves the address book unlisted when a nested write to its index is refused", async () => {
    const { controller, storage } = await harness();
    const journal = new IntentJournal(WEBID, BOOK, vi.fn(), () => storage);
    vi.spyOn(controller.model.transport, "read").mockRejectedValue(
      new PartialWriteError([], new ContactsWriteError(403, INDEX, null)),
    );
    vi.spyOn(controller.model, "loadAddressBook").mockResolvedValue({} as never);
    const runner = new IntentRunner(controller.model, WEBID, vi.fn());
    await runner.run(journal, newIntent("book", BOOK, INDEX));
    expect(storage.length).toBe(0);
  });
});
