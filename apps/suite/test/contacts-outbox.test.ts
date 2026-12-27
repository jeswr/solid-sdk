// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { ContactData } from "../src/apps/contacts/lib/model";
import { ContactsWriteError, PartialWriteError } from "../src/apps/contacts/lib/model/transport";
import { pointTypes } from "../src/apps/contacts/lib/points";
import {
  ContactsController,
  ContactsOfflineError,
  MAX_REPLAY_ATTEMPTS,
  OfflineChangeConflict,
  OUTBOX_MEMORY_MESSAGE,
  type QueuedDeleteToken,
  REPLAYED_DELETE_TTL,
  replayFailure,
  UNDO_STILL_SAVING,
  writeMessage,
} from "../src/apps/contacts/state/controller";
import { IntentConflictError, newIntent } from "../src/apps/contacts/state/intents";
import { journalPrefix } from "../src/apps/contacts/state/journal";
import {
  ContactsReadCache,
  contactsCacheKey,
  countQueuedContactChanges,
  discardQueuedContactChangesFor,
} from "../src/apps/contacts/state/offline-cache";
import {
  CONTACTS_OUTBOX_PREFIX,
  ContactsOutbox,
  changedSince,
  conflictingFields,
  contactOf,
  contactsOutboxKey,
  type OutboxEntry,
  type OutboxStorage,
  type StoredFields,
} from "../src/apps/contacts/state/outbox";
import {
  ALICE,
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
const KEY = contactsCacheKey(WEBID, ROOT);
const OUTBOX = contactsOutboxKey(WEBID, ROOT);
const ALICE_ID = `${ALICE}#this`;
const offlineError = () => new TypeError("Failed to fetch");

async function outboxSetup(
  outboxStorage: OutboxStorage | null = new MemoryIntentStorage(),
  intentStorage: () => MemoryIntentStorage = () => new MemoryIntentStorage(),
) {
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
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. @prefix vcard: <http://www.w3.org/2006/vcard/ns#>. <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>.`,
  );
  const link = { offline: false };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (link.offline) throw offlineError();
    return pod.fetch(input, init);
  };
  const errors = vi.fn();
  const deleted = vi.fn();
  const outbox = new ContactsOutbox(outboxStorage, OUTBOX);
  const controller = new ContactsController(
    fetch,
    ROOT,
    WEBID,
    errors,
    intentStorage,
    deleted,
    new ContactsReadCache(new MemoryIntentStorage(), KEY, { offline: () => link.offline }),
    outbox,
  );
  await controller.refresh();
  expect(controller.getSnapshot().status, String(controller.getSnapshot().error)).toBe("ready");
  const goOffline = async () => {
    link.offline = true;
    await controller.refresh();
    expect(controller.getSnapshot().offline).toBe(true);
  };
  /** Reconnect and wait for the queue to drain (or stop). */
  const reconnect = async () => {
    link.offline = false;
    await controller.refresh();
    await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(false));
  };
  return { controller, pod, link, errors, deleted, outbox, goOffline, reconnect };
}
const person = (controller: ContactsController, url: string) =>
  controller.getSnapshot().data.people.find((p) => p.url === url)?.data;
const podText = (pod: { files: Map<string, { body: string }> }, url: string) =>
  pod.files.get(url)?.body ?? "";

describe("Contacts offline outbox", () => {
  it("queues adds and edits offline, shows them, and saves them in order on reconnect", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const writes = pod.writes.length;
    const id = await controller.create({ name: "Offline Olly", emails: ["mailto:o@example.org"] });
    await controller.update(ALICE_ID, { organization: "New Ltd", note: undefined });
    expect(pod.writes).toHaveLength(writes);
    expect(controller.getSnapshot().queued).toBe(2);
    expect(person(controller, id.replace("#this", ""))?.name).toBe("Offline Olly");
    expect(person(controller, ALICE)).toMatchObject({ organization: "New Ltd" });
    expect(person(controller, ALICE)?.note).toBeUndefined();
    expect(outbox.list().map((entry) => entry.kind)).toEqual(["create", "update"]);

    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(controller.getSnapshot().queued).toBeUndefined();
    expect(controller.getSnapshot().offline).toBeUndefined();
    const url = id.replace("#this", "");
    expect(podText(pod, url)).toContain("Offline Olly");
    expect(podText(pod, PEOPLE)).toContain("Offline Olly");
    expect(podText(pod, ALICE)).toContain("New Ltd");
    expect(podText(pod, ALICE)).not.toContain("Met at Solid");
    // Untouched fields and other apps' data survive the edit.
    expect(podText(pod, ALICE)).toContain("Preserve me");
    const order = pod.writes.slice(writes).map((write) => write.url);
    expect(order.indexOf(url)).toBeLessThan(order.indexOf(ALICE));
    expect(errors).not.toHaveBeenCalled();
  });

  it("folds edits: of a contact added offline into its add, and of one contact into one entry", async () => {
    const { controller, pod, outbox, goOffline, reconnect } = await outboxSetup();
    await goOffline();
    const id = await controller.create({ name: "Draft Dee" });
    await controller.update(id, { name: "Final Dee", note: "Hi" });
    await controller.update(ALICE_ID, { name: "Alicia" });
    await controller.update(ALICE_ID, { name: "Alice B", note: "Later" });
    const entries = outbox.list();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ kind: "create", data: { name: "Final Dee", note: "Hi" } });
    // The base stays what the saved copy held before the first edit of each field.
    expect(entries[1]).toMatchObject({
      kind: "update",
      patch: { name: "Alice B", note: "Later" },
      base: { name: "Alice", note: "Met at Solid" },
    });
    await reconnect();
    expect(podText(pod, id.replace("#this", ""))).toContain("Final Dee");
    expect(podText(pod, ALICE)).toContain("Alice B");
    expect(outbox.list()).toEqual([]);
  });

  it("does not save an edit whose field was changed elsewhere, and says so", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Mine" });
    pod.seed(ALICE, podText(pod, ALICE).replace("Met at Solid", "Theirs"), '"99"');
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain("Theirs");
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: it was changed elsewhere meanwhile.",
    );
  });

  it("applies an edit when the other change was to another field, or already the same value", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Mine", organization: "Same Co" });
    pod.seed(
      ALICE,
      podText(pod, ALICE)
        .replace('vcard:fn "Alice"', 'vcard:fn "Alice Elsewhere"')
        .replace("Example Ltd", "Same Co"),
      '"98"',
    );
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain("Mine");
    expect(podText(pod, ALICE)).toContain("Alice Elsewhere");
    expect(errors).not.toHaveBeenCalled();
  });

  it("drops an edit of a contact deleted meanwhile, and says so", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Mine" });
    pod.seed(PEOPLE, "");
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: the contact was deleted.",
    );
  });

  it("keeps the queue when the pod fails, and saves it on a later load", async () => {
    const { controller, pod, outbox, goOffline, reconnect } = await outboxSetup();
    await goOffline();
    await controller.create({ name: "Retry Rita" });
    pod.fail = (_url, method) =>
      method === "GET" ? undefined : new Response(null, { status: 503 });
    await reconnect();
    expect(outbox.list()).toHaveLength(1);
    expect(controller.getSnapshot().queued).toBe(1);
    pod.fail = undefined;
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, PEOPLE)).toContain("Retry Rita");
  });

  it("drops a change the pod refuses for good", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Refused" });
    pod.fail = (url, method) =>
      method !== "GET" && url === ALICE ? new Response(null, { status: 400 }) : undefined;
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalled();
  });

  it("drops an add that is already saved, without writing it again", async () => {
    const { controller, pod, outbox, goOffline, link } = await outboxSetup();
    await goOffline();
    const id = await controller.create({ name: "Twice Tom" });
    // Another tab saved it first.
    const url = id.replace("#this", "");
    pod.seed(url, podText(pod, ALICE).replace("Alice", "Twice Tom"));
    pod.seed(
      PEOPLE,
      `${podText(pod, PEOPLE)} <${url}#this> <http://www.w3.org/2006/vcard/ns#fn> "Twice Tom"; <http://www.w3.org/2006/vcard/ns#inAddressBook> <${BOOK}#this> .`,
    );
    const writes = pod.writes.length;
    link.offline = false;
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(pod.writes).toHaveLength(writes);
  });

  it("never writes a queued add outside this address book, and refuses one offline", async () => {
    const storage = new MemoryIntentStorage();
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup(storage);
    await goOffline();
    for (const url of [
      "https://evil.example/x.ttl",
      `${ROOT}contacts/.trash/x.ttl`,
      `${ROOT}contacts/people/x.ttl#frag`,
    ])
      await expect(controller.create({ name: "Out" }, url)).rejects.toThrow(
        "Invalid contact reference",
      );
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith("Invalid contact reference");
    // Offline adds go only to a new person document, as `create` names it.
    await expect(
      controller.create({ name: "Out" }, `${ROOT}contacts/groups/${crypto.randomUUID()}.ttl`),
    ).rejects.toThrow("Invalid contact reference");
    // An altered queue is dropped without a write.
    const uuid = crypto.randomUUID();
    storage.setItem(
      outbox.key,
      JSON.stringify(
        [
          "https://evil.example/x.ttl",
          `${ROOT}contacts/people/x.ttl`,
          `${ROOT}contacts/groups/${uuid}.ttl`,
          `${ROOT}contacts/people/nested/${uuid}.ttl`,
          `${ROOT}contacts/people/${uuid}.ttl.acl`,
        ].map((url, id) => ({ id: String(id), kind: "create", url, data: { name: "Out" } })),
      ),
    );
    const writes = pod.writes.length;
    await reconnect();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(pod.writes).toHaveLength(writes);
  });

  it("queues while the shell reports offline, and replays when it is back", async () => {
    const { controller, pod, outbox } = await outboxSetup();
    controller.setOnline(false);
    await controller.update(ALICE_ID, { note: "Queued" });
    expect(outbox.list()).toHaveLength(1);
    controller.setOnline(false);
    controller.setOnline(true);
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, ALICE)).toContain("Queued");
    // Nothing queued: coming back online does not reload.
    const reads = pod.requests.length;
    controller.setOnline(false);
    controller.setOnline(true);
    expect(pod.requests).toHaveLength(reads);
  });

  it("queues a change made while earlier ones replay behind them, never into them", async () => {
    const { controller, pod, outbox, goOffline, link } = await outboxSetup();
    await goOffline();
    const id = await controller.create({ name: "Busy Bo" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const url = id.replace("#this", "");
    const fetch = pod.fetch;
    pod.fetch = async (input, init) => {
      if ((init?.method ?? "GET") === "PUT" && String(input) === url) await gate;
      return fetch(input, init);
    };
    link.offline = false;
    await controller.refresh();
    await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(true));
    await controller.update(id, { note: "During" });
    expect(outbox.list().map((entry) => entry.kind)).toEqual(["create", "update"]);
    release();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, url)).toContain("During");
  });

  it("queues label changes offline, after the add they need, and saves them on reconnect", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    const friends = `${FRIENDS}#this`;
    const members = () =>
      controller.getSnapshot().data.groups.find((g) => g.url === FRIENDS)?.data.members ?? [];
    await goOffline();
    const id = await controller.create({ name: "Labelled Lu" });
    await controller.setLabel(id, friends, true);
    await controller.setLabel(ALICE_ID, friends, true);
    await controller.setLabel(ALICE_ID, friends, false);
    expect(controller.queuedItems()[2]?.label).toBe("Change labels of “Alice”");
    // An edit of Alice is its own entry, never folded into her label change.
    await controller.update(ALICE_ID, { note: "Still a note" });
    expect(outbox.list().map((entry) => entry.kind)).toEqual([
      "create",
      "label",
      "label",
      "update",
    ]);
    expect(members()).toEqual([id]);
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, FRIENDS)).toContain(id.replace("#this", ""));
    expect(podText(pod, FRIENDS)).not.toContain("alice.ttl");
    expect(podText(pod, ALICE)).toContain("Still a note");
    expect(errors).not.toHaveBeenCalled();
  });

  it("drops a queued label change whose label or contact was deleted meanwhile", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.setLabel(ALICE_ID, `${FRIENDS}#this`, false);
    pod.files.delete(FRIENDS);
    pod.seed(GROUPS, VCARD_PREFIX);
    pod.seed(
      `${ROOT}contacts/groups.ttl`,
      podText(pod, `${ROOT}contacts/groups.ttl`).replace(/<groups\/friends[^.]*\./g, ""),
    );
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: the label was deleted.",
    );
  });

  it("drops a queued label change whose label and contact were both deleted", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.setLabel(ALICE_ID, `${FRIENDS}#this`, false);
    pod.seed(PEOPLE, "");
    pod.seed(GROUPS, VCARD_PREFIX);
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “a label” wasn't saved: the contact was deleted.",
    );
  });

  it("drops a queued label change of a contact deleted meanwhile", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.setLabel(ALICE_ID, `${FRIENDS}#this`, false);
    pod.seed(PEOPLE, "");
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Friends” wasn't saved: the contact was deleted.",
    );
  });

  it("refuses an invalid change offline, and changes other than adding, editing, labelling and deleting", async () => {
    const { controller, outbox, goOffline, errors } = await outboxSetup();
    await goOffline();
    await expect(controller.create({ name: "Bad", emails: ["nope"] })).rejects.toThrow(
      "Invalid email.",
    );
    await expect(controller.update(`${ROOT}contacts/people/none.ttl#this`, {})).rejects.toThrow(
      "Contact no longer exists.",
    );
    await expect(controller.update(`${ALICE}#other`, {})).rejects.toThrow(
      "Contact no longer exists.",
    );
    await expect(controller.update(ALICE_ID, { name: " " })).rejects.toThrow();
    await expect(controller.setLabel(`${ALICE}#x`, `${FRIENDS}#this`, true)).rejects.toThrow(
      "Contact no longer exists.",
    );
    await expect(
      controller.setLabel(`${ROOT}contacts/people/none.ttl#this`, `${FRIENDS}#this`, true),
    ).rejects.toThrow("Contact no longer exists.");
    await expect(controller.setLabel(ALICE_ID, `${FRIENDS}#none`, true)).rejects.toThrow(
      "Label no longer exists.",
    );
    await expect(controller.delete(`${ALICE}#x`)).rejects.toThrow("Contact no longer exists.");
    await expect(controller.delete(`${ROOT}contacts/people/none.ttl#this`)).rejects.toThrow(
      "Contact no longer exists.",
    );
    await expect(controller.createLabel("New")).rejects.toThrow();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith("Invalid email.");
  });

  // Used to be refused with "Create an address book first."
  it("keeps an add made offline before an address book exists, and makes the book on reconnect", async () => {
    const { controller, pod, link, outbox, errors } = await outboxSetup();
    for (const url of [BOOK, PEOPLE, GROUPS]) pod.files.delete(url);
    await controller.refresh();
    link.offline = true;
    controller.setOnline(false);
    await controller.create({ name: "Nobook" });
    expect(outbox.list()).toHaveLength(1);
    link.offline = false;
    controller.setOnline(true);
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, PEOPLE)).toContain("Nobook");
    expect(podText(pod, BOOK)).toContain("AddressBook");
    expect(errors).not.toHaveBeenCalled();
  });

  it("keeps the queue in this tab when storage refuses it, and warns", async () => {
    const refusing = new MemoryIntentStorage();
    refusing.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    const { controller, outbox, goOffline, reconnect, errors, pod } = await outboxSetup(refusing);
    await goOffline();
    await controller.create({ name: "Memory May" });
    expect(errors).toHaveBeenCalledWith(OUTBOX_MEMORY_MESSAGE);
    expect(outbox.list()).toHaveLength(1);
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, PEOPLE)).toContain("Memory May");
  });

  it("shows another tab's queue when told it changed", async () => {
    const storage = new MemoryIntentStorage();
    const { controller } = await outboxSetup(storage);
    new ContactsOutbox(storage, OUTBOX).queueCreate(`${ROOT}contacts/people/x.ttl`, {
      name: "Other Tab",
    });
    expect(controller.getSnapshot().queued).toBeUndefined();
    controller.outboxChanged();
    expect(controller.getSnapshot().queued).toBe(1);
  });
});

describe("Contacts outbox replay failures", () => {
  const AlicePhone = "tel:+441234567";
  it("drops an edit whose replay throws a plain error, says so, and later edits go straight to the pod", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Lost" });
    const update = vi
      .spyOn(controller.model, "updateContact")
      .mockRejectedValueOnce(new Error("boom"));
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: your storage refused it.",
    );
    update.mockRestore();
    await controller.update(ALICE_ID, { note: "Online" });
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain("Online");
  });

  it("drops a change the pod forbids (403) and names the contact", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Forbidden" });
    await controller.setLabel(ALICE_ID, `${FRIENDS}#this`, false);
    pod.fail = (url, method) =>
      method !== "GET" && (url === ALICE || url === FRIENDS)
        ? new Response(null, { status: 403 })
        : undefined;
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: you can't change this address book any more.",
    );
    expect(errors).toHaveBeenCalledTimes(2);
    expect(podText(pod, ALICE)).not.toContain("Forbidden");
  });

  it("saves an offline edit beside an unusual phone number another app added meanwhile", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { name: "Alice B" });
    pod.seed(ALICE, podText(pod, ALICE).replace(AlicePhone, "tel:+1555-0100;ext=5"), '"other"');
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(podText(pod, ALICE)).toContain("Alice B");
    expect(podText(pod, ALICE)).toContain("tel:+1555-0100;ext=5");
  });

  it("drops a queued edit whose own value isn't valid", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    // Only an altered queue holds one: the form and the controller refuse it before it is queued.
    outbox.queueUpdate(ALICE, { phones: ["nope"] }, { name: "Alice", phones: [AlicePhone] });
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: with the contact's current details it isn't a valid contact.",
    );
    expect(podText(pod, ALICE)).not.toContain("nope");
    // The next edit, online, is written straight away.
    await controller.update(ALICE_ID, { phones: ["+441234567"] });
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain(AlicePhone);
  });

  it("names an add whose replay fails for good", async () => {
    const { controller, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.create({ name: "Never Nel" });
    vi.spyOn(controller.model, "planContact").mockRejectedValueOnce(new RangeError("too big"));
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Never Nel” wasn't saved: your storage refused it.",
    );
  });

  it("retries a refusal that may pass a few times, quietly, then drops it and says so", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Busy server" });
    pod.fail = (url, method) =>
      method !== "GET" && url === ALICE ? new Response(null, { status: 503 }) : undefined;
    await reconnect();
    for (let attempt = 1; attempt < MAX_REPLAY_ATTEMPTS; attempt++) {
      await vi.waitFor(() => expect(outbox.list()[0]?.attempts).toBe(attempt));
      // Online, the queue is waiting on the pod, not on a connection.
      expect(controller.getSnapshot()).toMatchObject({ queued: 1 });
      expect(controller.getSnapshot().queuedOffline).toBeUndefined();
      await controller.refresh();
    }
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: your storage kept refusing it.",
    );
  });

  it("keeps a change, uncounted, when the pod cannot be reached while the device is online", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    expect(await controller.create({ name: "Patient Pat" })).toContain("#this");
    expect(controller.getSnapshot().queuedOffline).toBe(true);
    const fetch = pod.fetch;
    pod.fetch = async (input, init) => {
      if ((init?.method ?? "GET") !== "GET") throw offlineError();
      return fetch(input, init);
    };
    await reconnect();
    expect(outbox.list()).toHaveLength(1);
    expect(outbox.list()[0]?.attempts).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
    pod.fetch = fetch;
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, PEOPLE)).toContain("Patient Pat");
  });

  it("discards queued changes on request", async () => {
    const { controller, pod, outbox, goOffline, reconnect } = await outboxSetup();
    await goOffline();
    await controller.create({ name: "Gone Gil" });
    await controller.update(ALICE_ID, { note: "Gone too" });
    controller.discardQueued();
    expect(outbox.list()).toEqual([]);
    expect(controller.getSnapshot().queued).toBeUndefined();
    const writes = pod.writes.length;
    await reconnect();
    expect(pod.writes).toHaveLength(writes);
    // Without an outbox there is nothing to discard.
    const plain = new ContactsController(pod.fetch, ROOT, WEBID, vi.fn());
    plain.discardQueued();
    expect(plain.getSnapshot().queued).toBeUndefined();
    expect(plain.queuedItems()).toEqual([]);
  });

  it("repairs the index name a replayed edit left stale when only the contact was saved", async () => {
    // AUTHORED-BY Claude Opus 5.5
    const { controller, pod, outbox, goOffline, reconnect } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { name: "Alicia" });
    let refused = false;
    pod.fail = (url, method) => {
      if (method !== "PUT" || url !== PEOPLE || refused) return undefined;
      refused = true;
      return new Response(null, { status: 400 });
    };
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain("Alicia");
    await vi.waitFor(() => expect(podText(pod, PEOPLE)).toContain("Alicia"));
  });

  it("names a dropped edit's contact even if a refresh during the write no longer lists it", async () => {
    const { controller, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Raced" });
    vi.spyOn(controller.model, "updateContact").mockImplementationOnce(async () => {
      const racing = controller as unknown as { baseline: { people: unknown[] } };
      racing.baseline = { ...racing.baseline, people: [] };
      throw new Error("boom");
    });
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “a contact” wasn't saved: your storage refused it.",
    );
  });

  describe("a dropped or discarded add is never created by its recovery record", () => {
    const storage = new MemoryIntentStorage();
    /** A fresh load of the same pod and recovery records, as after a reload. */
    const reload = async (pod: Awaited<ReturnType<typeof outboxSetup>>["pod"]) => {
      const fresh = new ContactsController(pod.fetch, ROOT, WEBID, vi.fn(), () => storage);
      await fresh.refresh();
      return fresh;
    };
    const names = (controller: ContactsController) =>
      controller.getSnapshot().data.people.map((p) => p.data.name);
    const writesTo = (url: string, status: number) => (target: string, method: string) =>
      method !== "GET" && target.startsWith(url) ? new Response(null, { status }) : undefined;
    const drop = async (setup: Awaited<ReturnType<typeof outboxSetup>>) => {
      await setup.reconnect();
      await vi.waitFor(() => expect(setup.outbox.list()).toEqual([]));
      setup.pod.fail = undefined;
    };

    it("forgets the add when the pod refused it before anything was saved", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      await setup.controller.create({ name: "Ghost Gus" });
      setup.pod.fail = writesTo(`${ROOT}contacts/`, 400);
      await drop(setup);
      expect(setup.errors).toHaveBeenCalledWith(
        "Your offline change to “Ghost Gus” wasn't saved: your storage refused it.",
      );
      expect(storage.length).toBe(0);
      expect(names(await reload(setup.pod))).not.toContain("Ghost Gus");
      expect(podText(setup.pod, PEOPLE)).not.toContain("Ghost Gus");
    });

    it("says an add may still be saved when part of it was, and the next load finishes it", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      await setup.controller.create({ name: "Half Hal" });
      // The person document is saved; the address book's index keeps refusing.
      setup.pod.fail = writesTo(PEOPLE, 400);
      await drop(setup);
      expect(setup.errors).toHaveBeenCalledWith(
        "Your offline change to “Half Hal” may still be saved: part of it was saved before it stopped, because your storage refused it.",
      );
      expect(names(await reload(setup.pod))).toContain("Half Hal");
    });

    it("forgets a discarded add whose write could not reach the pod", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      await setup.controller.create({ name: "Dropped Dot" });
      const fetch = setup.pod.fetch;
      setup.pod.fetch = async (input, init) => {
        if ((init?.method ?? "GET") !== "GET") throw offlineError();
        return fetch(input, init);
      };
      await setup.reconnect();
      expect(setup.outbox.list()).toHaveLength(1);
      expect(storage.length).toBe(1);
      setup.pod.fetch = fetch;
      setup.controller.discardQueued();
      // The failed write's response may have been lost after the pod applied it (PR 866 F2a):
      // the record stays, and the next load finds no document and forgets it.
      expect(setup.errors).toHaveBeenCalledWith(
        "“Dropped Dot” may still be added: part of it was saved before you discarded it.",
      );
      expect(storage.length).toBe(1);
      expect(names(await reload(setup.pod))).not.toContain("Dropped Dot");
      expect(storage.length).toBe(0);
    });

    it("finishes a discarded add whose person write landed before its response was lost (PR 866 F2a)", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      const id = await setup.controller.create({ name: "Landed Lou" });
      const person = id.replace(/#this$/, "");
      const fetch = setup.pod.fetch;
      setup.pod.fetch = async (input, init) => {
        const method = init?.method ?? "GET";
        if (method === "GET") return fetch(input, init);
        // The person document is written, then the connection drops before the answer.
        if (String(input) === person) await fetch(input, init);
        throw offlineError();
      };
      await setup.reconnect();
      expect(setup.outbox.list()).toHaveLength(1);
      expect(podText(setup.pod, person)).toContain("Landed Lou");
      setup.pod.fetch = fetch;
      setup.controller.discardQueued();
      expect(setup.errors).toHaveBeenCalledWith(
        "“Landed Lou” may still be added: part of it was saved before you discarded it.",
      );
      expect(names(await reload(setup.pod))).toContain("Landed Lou");
      expect(storage.length).toBe(0);
    });

    it("says a dropped add may still be saved when its person write landed but kept failing (PR 866 F2a)", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      const id = await setup.controller.create({ name: "Lost Len" });
      const person = id.replace(/#this$/, "");
      const fetch = setup.pod.fetch;
      // Four earlier tries already failed; this one is the last before the add is dropped.
      const [entry] = setup.outbox.list();
      for (let attempt = 1; attempt < MAX_REPLAY_ATTEMPTS; attempt++)
        setup.outbox.attempt(entry?.id as string);
      setup.pod.fetch = async (input, init) => {
        if (String(input) !== person || (init?.method ?? "GET") !== "PUT")
          return fetch(input, init);
        // The write lands, but the answer is a gateway's 503.
        await fetch(input, init);
        return new Response(null, { status: 503 });
      };
      await setup.reconnect();
      await vi.waitFor(() => expect(setup.outbox.list()).toEqual([]));
      expect(setup.errors).toHaveBeenCalledWith(
        "Your offline change to “Lost Len” may still be saved: part of it was saved before it stopped, because your storage kept refusing it.",
      );
      setup.pod.fetch = fetch;
      expect(names(await reload(setup.pod))).toContain("Lost Len");
      expect(storage.length).toBe(0);
    });

    it("says a dropped add may still be saved when its person write landed but timed out (L9)", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      const id = await setup.controller.create({ name: "Timed Tim" });
      const person = id.replace(/#this$/, "");
      const fetch = setup.pod.fetch;
      const [entry] = setup.outbox.list();
      for (let attempt = 1; attempt < MAX_REPLAY_ATTEMPTS; attempt++)
        setup.outbox.attempt(entry?.id as string);
      setup.pod.fetch = async (input, init) => {
        if (String(input) !== person || (init?.method ?? "GET") !== "PUT")
          return fetch(input, init);
        // The write lands, but the request then times out.
        await fetch(input, init);
        throw new DOMException("The operation timed out.", "TimeoutError");
      };
      await setup.reconnect();
      await vi.waitFor(() => expect(setup.outbox.list()).toEqual([]));
      expect(setup.errors).toHaveBeenCalledWith(
        "Your offline change to “Timed Tim” may still be saved: part of it was saved before it stopped, because your storage kept refusing it.",
      );
      setup.pod.fetch = fetch;
      expect(names(await reload(setup.pod))).toContain("Timed Tim");
    });

    it("warns when a discarded add was partly saved already", async () => {
      storage.values.clear();
      const setup = await outboxSetup(new MemoryIntentStorage(), () => storage);
      await setup.goOffline();
      await setup.controller.create({ name: "Partial Pam" });
      // Queued behind it, never attempted: nothing to forget, nothing to warn about.
      await setup.controller.create({ name: "Waiting Will" });
      setup.pod.fail = writesTo(PEOPLE, 503);
      await setup.reconnect();
      await vi.waitFor(() => expect(setup.outbox.list()[0]?.attempts).toBe(1));
      setup.pod.fail = undefined;
      setup.controller.discardQueued();
      expect(setup.errors).toHaveBeenCalledWith(
        "“Partial Pam” may still be added: part of it was saved before you discarded it.",
      );
      expect(setup.errors).toHaveBeenCalledTimes(1);
      const fresh = names(await reload(setup.pod));
      expect(fresh).toContain("Partial Pam");
      expect(fresh).not.toContain("Waiting Will");
    });
  });

  it("reads the address book once after replaying changes to different contacts", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.create({ name: "One" });
    await controller.create({ name: "Two" });
    await controller.update(ALICE_ID, { note: "Three" });
    const reads = pod.requests.length;
    await reconnect();
    expect(outbox.list()).toEqual([]);
    // Every full load of the address book lists its trash; the create intents read only the book.
    const loads = pod.requests
      .slice(reads)
      .filter((request) => request.url === `${ROOT}contacts/.trash/`);
    // Only the reconnecting load; after the writes, one read of what they changed.
    expect(loads).toHaveLength(1);
    const after = pod.requests.slice(
      pod.requests.findLastIndex(({ method }) => method === "PUT") + 1,
    );
    expect(after.filter(({ url }) => url === PEOPLE)).toHaveLength(1);
    expect(after.some(({ url }) => url === FRIENDS)).toBe(false);
    expect(podText(pod, PEOPLE)).toContain("Two");
    expect(errors).not.toHaveBeenCalled();
  });

  it("keeps saved changes queued when the reload a later change needs fails, and finishes later", async () => {
    const { controller, pod, outbox, goOffline, reconnect } = await outboxSetup();
    await goOffline();
    const id = await controller.create({ name: "Reload Rae" });
    await controller.setLabel(id, `${FRIENDS}#this`, true);
    const fetch = pod.fetch;
    pod.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method === "PUT" && String(input) === PEOPLE)
        pod.fail = (url, method) =>
          method === "GET" && url === PEOPLE ? new Response(null, { status: 500 }) : undefined;
      return response;
    };
    await reconnect();
    expect(controller.getSnapshot().refreshError).toBeDefined();
    expect(outbox.list()).toHaveLength(2);
    pod.fetch = fetch;
    pod.fail = undefined;
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, FRIENDS)).toContain(id.replace("#this", ""));
  });

  it("keeps a saved add queued when the final reload fails, and drops it once seen saved", async () => {
    const { controller, pod, outbox, goOffline, reconnect } = await outboxSetup();
    await goOffline();
    await controller.create({ name: "Final Fay" });
    const fetch = pod.fetch;
    pod.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method === "PUT" && String(input) === PEOPLE)
        pod.fail = (url, method) =>
          method === "GET" && url === PEOPLE ? new Response(null, { status: 500 }) : undefined;
      return response;
    };
    await reconnect();
    expect(outbox.list()).toHaveLength(1);
    pod.fetch = fetch;
    pod.fail = undefined;
    const writes = pod.writes.length;
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(pod.writes).toHaveLength(writes);
  });

  it("stops after a dropped change when the address book cannot be reloaded", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Dropped" });
    await controller.create({ name: "After Ann" });
    vi.spyOn(controller.model, "updateContact").mockImplementationOnce(async () => {
      pod.fail = (url, method) =>
        method === "GET" && url === BOOK ? new Response(null, { status: 500 }) : undefined;
      throw new Error("boom");
    });
    await reconnect();
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: your storage refused it.",
    );
    expect(outbox.list().map((entry) => entry.kind)).toEqual(["create"]);
    pod.fail = undefined;
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(podText(pod, PEOPLE)).toContain("After Ann");
  });
});

describe("Contacts outbox storage", () => {
  const update = (patch: StoredFields, base: StoredFields) => ({
    id: "u",
    kind: "update" as const,
    url: ALICE,
    patch,
    base,
  });

  it("reads only well-formed entries, and nothing from unreadable storage", () => {
    const storage = new MemoryIntentStorage();
    const outbox = new ContactsOutbox(storage, OUTBOX);
    expect(OUTBOX.startsWith(CONTACTS_OUTBOX_PREFIX)).toBe(true);
    const good = [
      {
        id: "1",
        kind: "create",
        url: "a",
        data: { name: "A", addresses: [{ kind: "home" }, { kind: "work", street: "S" }] },
      },
      { id: "2", kind: "update", url: "b", patch: { note: null, emails: ["x"] }, base: {} },
      { id: "4", kind: "label", url: "b", label: "g", add: false, attempts: 2 },
      { id: "5", kind: "delete", url: "c", snapshot: { name: "C", emails: [] }, saved: true },
    ];
    const bad = [
      null,
      "x",
      { id: 3, kind: "create", url: "a", data: { name: "A" } },
      { id: "3", kind: "create", url: 1, data: { name: "A" } },
      { id: "3", kind: "create", url: "a", data: { note: "no name" } },
      { id: "3", kind: "create", url: "a", data: { name: "A" }, submitted: { name: 4 } },
      { id: "3", kind: "create", url: "a", data: { name: "A" }, submitted: { note: "no name" } },
      { id: "3", kind: "create", url: "a", data: [] },
      { id: "3", kind: "create", url: "a", data: null },
      { id: "3", kind: "create", url: "a", data: { name: null } },
      { id: "3", kind: "create", url: "a", data: { name: "A", extra: "x" } },
      { id: "3", kind: "create", url: "a", data: { name: "A", emails: [1] } },
      { id: "3", kind: "create", url: "a", data: { name: "A", addresses: [null] } },
      { id: "3", kind: "create", url: "a", data: { name: "A", addresses: [[]] } },
      { id: "3", kind: "create", url: "a", data: { name: "A", addresses: [{ kind: "x" }] } },
      { id: "3", kind: "create", url: "a", data: { name: "A", addresses: [{ city: "x" }] } },
      { id: "3", kind: "create", url: "a", data: { name: "A", addresses: "x" } },
      { id: "3", kind: "create", url: "a", data: { name: "A", addresses: ["x"] } },
      { id: "3", kind: "create", url: "a", data: { name: 1 } },
      { id: "3", kind: "update", url: "a", patch: {} },
      { id: "3", kind: "delete", url: "a" },
      { id: "3", kind: "delete", url: "a", snapshot: { note: "no name" } },
      { id: "3", kind: "delete", url: "a", snapshot: { name: "A", extra: 1 } },
      { id: "3", kind: "label", url: "a", label: 1, add: true },
      { id: "3", kind: "label", url: "a", label: "g", add: "yes" },
      { id: "3", kind: "label", url: "a", label: "g", add: true, attempts: "1" },
      { id: "3", kind: "label", url: "a", label: "g", add: true, attempts: 1.5 },
      { id: "3", kind: "label", url: "a", label: "g", add: true, saved: false },
    ];
    storage.setItem(OUTBOX, JSON.stringify([...good, ...bad]));
    expect(outbox.list()).toEqual(good);
    // Refused attempts are counted per entry.
    expect(outbox.attempt("4")).toBe(3);
    expect(outbox.attempt("2")).toBe(1);
    expect(outbox.list().map((entry) => entry.attempts)).toEqual([undefined, 1, 3, undefined]);
    // A change another tab saved is never folded into or replaced.
    const entry = (id: string) => outbox.list().find((item) => item.id === id) as OutboxEntry;
    expect(outbox.markSaved(entry("4"))).toBe(true);
    outbox.queueLabel("b", "g", true);
    expect(outbox.markSaved(entry("2"))).toBe(true);
    outbox.queueUpdate("b", { note: "later" }, { name: "B" });
    expect(
      outbox.list().map((entry) => [entry.id.length > 1 ? "new" : entry.id, entry.saved]),
    ).toEqual([
      ["1", undefined],
      ["2", true],
      ["4", true],
      ["5", true],
      ["new", undefined],
      ["new", undefined],
    ]);
    storage.setItem(OUTBOX, "{}");
    expect(outbox.list()).toEqual([]);
    storage.setItem(OUTBOX, "not json");
    expect(outbox.list()).toEqual([]);
    expect(new ContactsOutbox(null, OUTBOX).list()).toEqual([]);
    // Without storage the queue lives in memory only.
    const memory = new ContactsOutbox(null, OUTBOX);
    expect(memory.queueCreate("a", { name: "A" })).toBe(false);
    expect(memory.list()).toHaveLength(1);
    expect(memory.remove(memory.list()[0]?.id ?? "")).toBe(false);
    expect(memory.list()).toEqual([]);
  });

  it("hides a contact waiting to be trashed from every label, leaving other labels as they are", () => {
    const outbox = new ContactsOutbox(new MemoryIntentStorage(), OUTBOX);
    const snap = <T>(url: string, data: T) => ({ url, etag: null, dataset: new Store(), data });
    const data = {
      people: [snap(ALICE, { name: "Alice" }), snap(`${ROOT}b.ttl`, { name: "B" })],
      groups: [
        snap(FRIENDS, { name: "Friends", members: [ALICE_ID, `${ROOT}b.ttl#this`] }),
        snap(`${ROOT}g.ttl`, { name: "Empty" } as { name: string; members?: string[] }),
        snap(`${ROOT}h.ttl`, { name: "Others", members: [`${ROOT}b.ttl#this`] }),
      ],
    };
    expect(outbox.queueDelete(ALICE, { name: "Alice" }).kept).toBe(true);
    const shown = outbox.apply(data);
    expect(shown.people.map((p) => p.url)).toEqual([`${ROOT}b.ttl`]);
    expect(shown.groups[0]?.data.members).toEqual([`${ROOT}b.ttl#this`]);
    expect(shown.groups[1]).toBe(data.groups[1]);
    expect(shown.groups[2]).toBe(data.groups[2]);
    expect(changedSince({ name: "Alice", emails: [] }, { name: "Alice" })).toEqual([]);
    expect(changedSince({ name: "Alice" }, { name: "Alice", note: "x" })).toEqual(["note"]);
  });

  it("describes the queue for the shell's sync status", () => {
    const storage = new MemoryIntentStorage();
    const outbox = new ContactsOutbox(storage, OUTBOX);
    const before = Date.now();
    outbox.queueCreate(`${ROOT}a.ttl`, { name: "Ann" });
    outbox.queueUpdate(ALICE, { note: "x" }, { name: "Alice" });
    outbox.queueUpdate(`${ROOT}b.ttl`, { name: "Bea" }, { name: "B" });
    outbox.queueLabel(`${ROOT}c.ttl`, `${FRIENDS}#this`, true);
    outbox.queueLabel(`${ROOT}d.ttl`, `${FRIENDS}#this`, true);
    outbox.queueDelete(`${ROOT}e.ttl`, { name: "Eve" });
    const items = outbox.describe((url) => (url === `${ROOT}c.ttl` ? "Cy" : undefined));
    expect(items.map((item) => item.label)).toEqual([
      "Add “Ann”",
      "Edit “Alice”",
      "Edit “Bea”",
      "Change labels of “Cy”",
      "Change labels of “a contact”",
      "Delete “Eve”",
    ]);
    for (const item of items) {
      expect(item).toMatchObject({ where: "Contacts", state: "pending" });
      expect(item.queuedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    }
    // An entry stored before queue times were kept shows when this queue was opened.
    storage.setItem(
      OUTBOX,
      JSON.stringify([{ id: "1", kind: "label", url: "a", label: "g", add: true }]),
    );
    const older = new ContactsOutbox(storage, OUTBOX);
    const [first] = older.describe(() => "A");
    expect(older.describe(() => "A")[0]?.queuedAt).toBe(first?.queuedAt);
    storage.setItem(
      OUTBOX,
      JSON.stringify([{ id: "1", kind: "label", url: "a", label: "g", add: true, at: 5 }]),
    );
    expect(older.list()).toEqual([]);
  });

  it("an add replaces an earlier add of the same document, and emptying removes the key", () => {
    const storage = new MemoryIntentStorage();
    const outbox = new ContactsOutbox(storage, OUTBOX);
    outbox.queueCreate("a", { name: "One", created: new Date() });
    outbox.queueCreate("a", { name: "Two" });
    expect(outbox.list()).toMatchObject([{ data: { name: "Two" } }]);
    expect(outbox.list()[0]).not.toHaveProperty("data.created");
    outbox.remove(outbox.list()[0]?.id ?? "");
    expect(storage.getItem(OUTBOX)).toBeNull();
    // The view is unchanged by an empty queue, and an add already listed is not shown twice.
    const data = { people: [], groups: [] };
    expect(outbox.apply(data)).toBe(data);
    // A label change touches only its own label.
    outbox.queueLabel("a", "g2#this", true);
    const group = (url: string) => ({ url, etag: null, dataset: new Store(), data: { name: url } });
    expect(
      outbox.apply({ people: [], groups: [group("g1"), group("g2")] }).groups.map((g) => g.data),
    ).toEqual([{ name: "g1" }, { name: "g2", members: ["a#this"] }]);
  });

  it("compares sets however the pod ordered them, and treats empty as absent", () => {
    const entry = update(
      {
        emails: ["mailto:b@x", "mailto:a@x"],
        note: "new",
        addresses: [{ locality: "L", street: "S" }],
      },
      { emails: [], note: "old", addresses: null },
    );
    expect(
      conflictingFields(entry, {
        name: "A",
        emails: ["mailto:a@x", "mailto:b@x"],
        note: "old",
        addresses: [{ street: "S", locality: "L" }],
      }),
    ).toEqual([]);
    expect(conflictingFields(entry, { name: "A", note: "third", phones: [] })).toEqual(["note"]);
    expect(contactOf({ name: "N", note: null, emails: ["mailto:a@x"] })).toEqual({
      name: "N",
      emails: ["mailto:a@x"],
    });
  });

  it("keeps a change for later only when it may still be saved", () => {
    const write = (status: number) => new ContactsWriteError(status, ALICE, null);
    for (const status of [401, 408, 429, 500, 503])
      expect(replayFailure(write(status))).toBe("retry");
    expect(replayFailure(new RdfFetchError("x", { status: 502 }))).toBe("retry");
    expect(replayFailure(write(403))).toBe("access");
    expect(replayFailure(write(412))).toBe("changed");
    for (const status of [400, 404, 409]) expect(replayFailure(write(status))).toBe("refused");
    expect(replayFailure(new RdfFetchError("x", { status: 404 }))).toBe("refused");
    expect(replayFailure(new RdfFetchError("parse"))).toBe("refused");
    expect(replayFailure(new PartialWriteError([ALICE], write(503)))).toBe("retry");
    expect(replayFailure(new PartialWriteError([ALICE], write(400)))).toBe("refused");
    // A timed-out or aborted write may have landed: retried, never certainly refused (L9).
    expect(replayFailure(new DOMException("t", "TimeoutError"))).toBe("retry");
    expect(replayFailure(new DOMException("a", "AbortError"))).toBe("retry");
    expect(replayFailure(new PartialWriteError([ALICE], new DOMException("a", "AbortError")))).toBe(
      "retry",
    );
    expect(replayFailure(new DOMException("x", "NotFoundError"))).toBe("refused");
    expect(replayFailure("not an error")).toBe("refused");
    expect(replayFailure(new IntentConflictError(write(412)))).toBe("conflict");
    expect(replayFailure(new OfflineChangeConflict("A", "deleted"))).toBe("conflict");
    // Only a request that could not reach the pod waits; any other error drops the change.
    expect(replayFailure(offlineError(), true)).toBe("wait");
    expect(replayFailure(new Error("boom"), true)).toBe("wait");
    expect(replayFailure(new ContactsOfflineError())).toBe("wait");
    expect(replayFailure(new TypeError("Invalid phone."))).toBe("invalid");
    expect(replayFailure(new Error("Create an address book first."))).toBe("refused");
  });

  it("counts an account's queued changes across its storages without loading the outbox", () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(contactsOutboxKey(WEBID, ROOT), "[1,2]");
    storage.setItem(contactsOutboxKey(WEBID, "https://other.example/"), "[3]");
    storage.setItem(contactsOutboxKey(`${WEBID}x`, ROOT), "[4]");
    storage.setItem(`${CONTACTS_OUTBOX_PREFIX}${WEBID}\u0000bad`, "{}");
    storage.setItem("unrelated", "[5]");
    expect(countQueuedContactChanges(WEBID, storage)).toBe(3);
    storage.setItem(`${CONTACTS_OUTBOX_PREFIX}${WEBID}\u0000broken`, "not json");
    expect(countQueuedContactChanges(WEBID, storage)).toBe(0);
    // Without a storage argument it uses the browser's, which this environment lacks.
    expect(countQueuedContactChanges(WEBID)).toBe(0);
  });

  it("discards an account's queued changes across its storages, and never throws", () => {
    const storage = new MemoryIntentStorage();
    storage.setItem(contactsOutboxKey(WEBID, ROOT), "[1]");
    storage.setItem(contactsOutboxKey(WEBID, "https://other.example/"), "[2]");
    storage.setItem(contactsOutboxKey(`${WEBID}x`, ROOT), "[3]");
    discardQueuedContactChangesFor(WEBID, storage);
    expect([...storage.values.keys()]).toEqual([contactsOutboxKey(`${WEBID}x`, ROOT)]);
    // Without a storage argument it uses the browser's, which this environment lacks.
    expect(() => discardQueuedContactChangesFor(WEBID)).not.toThrow();
  });

  it("names its conflicts for the user", () => {
    expect(writeMessage(new OfflineChangeConflict("Zed", "changed"))).toContain("“Zed”");
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("a label chosen for a contact added offline", () => {
  const Mira = { name: "Mira", phones: ["tel:+12025550123"] };
  const mobile = { ...Mira, phoneTypes: { "tel:+12025550123": ["mobile" as const] } };
  it("doesn't make the contact look changed elsewhere, and is there afterwards", async () => {
    const { controller, pod, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const kept = await controller.create(mobile);
    const dropped = await controller.create({ ...mobile, name: "Nia" });
    await controller.delete(dropped);
    await reconnect();
    expect(errors).not.toHaveBeenCalled();
    expect(controller.queuedItems()).toEqual([]);
    expect(pod.files.has(dropped.replace(/#this$/, ""))).toBe(false);
    const data = person(controller, kept.replace(/#this$/, "")) as ContactData;
    expect(pointTypes(data, "phones", "tel:+12025550123")).toContain("mobile");
  });
});

describe("Contacts offline delete", () => {
  const trash = `${ROOT}contacts/.trash/`;
  const trashed = (pod: { files: Map<string, { body: string }> }) =>
    [...pod.files].filter(([url]) => url.startsWith(trash) && !url.endsWith("/"));
  const friends = `${FRIENDS}#this`;
  const members = (controller: ContactsController) =>
    controller.getSnapshot().data.groups.find((g) => g.url === FRIENDS)?.data.members ?? [];

  it("queues a delete offline, hides the contact from lists and labels, and trashes it on reconnect", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors, deleted } = await outboxSetup();
    await goOffline();
    const writes = pod.writes.length;
    const token = await controller.delete(ALICE_ID);
    expect(token).toEqual({ queued: outbox.list()[0]?.id, url: ALICE });
    expect(deleted).toHaveBeenCalledWith(token);
    expect(outbox.list()[0]).toMatchObject({
      kind: "delete",
      url: ALICE,
      snapshot: { name: "Alice", note: "Met at Solid" },
    });
    expect(person(controller, ALICE)).toBeUndefined();
    expect(members(controller)).toEqual([]);
    expect(controller.getSnapshot().queued).toBe(1);
    expect(controller.queuedItems().map((item) => item.label)).toEqual(["Delete “Alice”"]);
    expect(pod.writes).toHaveLength(writes);

    await reconnect();
    expect(controller.queuedItems()).toEqual([]);
    expect(outbox.list()).toEqual([]);
    expect(pod.files.has(ALICE)).toBe(false);
    expect(podText(pod, PEOPLE)).not.toContain("alice.ttl");
    expect(podText(pod, FRIENDS)).not.toContain("alice.ttl");
    expect(trashed(pod)).toHaveLength(1);
    expect(trashed(pod)[0]?.[1].body).toContain("Met at Solid");
    // The saved delete offers the trash's own undo.
    expect(deleted).toHaveBeenLastCalledWith(
      expect.objectContaining({ trash: trashed(pod)[0]?.[0] }),
    );
    expect(errors).not.toHaveBeenCalled();
  });

  it("saves earlier queued edits first, so the trash keeps them, and later label changes after it", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Last words" });
    const id = await controller.create({ name: "Newcomer Nia" });
    await controller.delete(ALICE_ID);
    // The label's document was changed by the delete: the label change reloads it first.
    await controller.setLabel(id, friends, true);
    expect(outbox.list().map((entry) => entry.kind)).toEqual([
      "update",
      "create",
      "delete",
      "label",
    ]);
    expect(members(controller)).toEqual([id]);
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(trashed(pod)[0]?.[1].body).toContain("Last words");
    expect(podText(pod, FRIENDS)).toContain(id.replace("#this", ""));
    expect(podText(pod, FRIENDS)).not.toContain("alice.ttl");
    expect(errors).not.toHaveBeenCalled();
  });

  it("trashes a contact that was added offline after saving it", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const id = await controller.create({ name: "Brief Bea" });
    await controller.delete(id);
    expect(person(controller, id.replace("#this", ""))).toBeUndefined();
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(pod.files.has(id.replace("#this", ""))).toBe(false);
    expect(trashed(pod)[0]?.[1].body).toContain("Brief Bea");
    expect(errors).not.toHaveBeenCalled();
  });

  it("does not trash a contact changed elsewhere meanwhile, and says so", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.delete(ALICE_ID);
    pod.seed(ALICE, podText(pod, ALICE).replace("Met at Solid", "Changed elsewhere"), '"9"');
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(pod.files.has(ALICE)).toBe(true);
    expect(trashed(pod)).toEqual([]);
    expect(person(controller, ALICE)?.note).toBe("Changed elsewhere");
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: it was changed elsewhere meanwhile.",
    );
  });

  it("skips a delete of a contact already deleted elsewhere, quietly", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.delete(ALICE_ID);
    pod.seed(PEOPLE, "");
    const writes = pod.writes.length;
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(pod.writes).toHaveLength(writes);
    expect(errors).not.toHaveBeenCalled();
  });

  it("retries a refusal that may pass, then drops the delete and names the contact", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.delete(ALICE_ID);
    pod.fail = (_url, method) =>
      method === "GET" ? undefined : new Response(null, { status: 503 });
    await reconnect();
    for (let attempt = 1; attempt < MAX_REPLAY_ATTEMPTS; attempt++) {
      await vi.waitFor(() => expect(outbox.list()[0]?.attempts).toBe(attempt));
      expect(person(controller, ALICE)).toBeUndefined();
      await controller.refresh();
    }
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: your storage kept refusing it.",
    );
    expect(person(controller, ALICE)?.name).toBe("Alice");
  });

  it("drops a delete the pod forbids, and keeps one that cannot reach the pod", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.delete(ALICE_ID);
    const fetch = pod.fetch;
    pod.fetch = async (input, init) => {
      if ((init?.method ?? "GET") !== "GET") throw offlineError();
      return fetch(input, init);
    };
    await reconnect();
    expect(outbox.list()).toHaveLength(1);
    expect(outbox.list()[0]?.attempts).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
    pod.fetch = fetch;
    pod.fail = (_url, method) =>
      method === "GET" ? undefined : new Response(null, { status: 403 });
    await controller.refresh();
    await vi.waitFor(() => expect(outbox.list()).toEqual([]));
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: you can't change this address book any more.",
    );
    expect(pod.files.has(ALICE)).toBe(true);
  });

  it("undoes a queued delete before it is saved, and says when it no longer can", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const token = await controller.delete(ALICE_ID);
    await controller.undo(token);
    expect(outbox.list()).toEqual([]);
    expect(person(controller, ALICE)?.name).toBe("Alice");
    expect(members(controller)).toEqual([ALICE_ID]);
    const writes = pod.writes.length;
    await reconnect();
    expect(pod.writes).toHaveLength(writes);
    // Undone already: the contact is there, so there is nothing more to undo.
    await controller.undo(token);
    expect(pod.writes).toHaveLength(writes);
    expect(errors).not.toHaveBeenCalled();
    // Gone meanwhile, but not to Trash: say so.
    pod.seed(PEOPLE, "");
    pod.files.delete(ALICE);
    await expect(controller.undo(token)).rejects.toThrow("can't be undone");
    expect(errors).toHaveBeenCalledWith(
      "This delete can't be undone: the contact is no longer in your contacts or in Trash.",
    );
  });
  it("says nothing more when Undo finds a queued delete that was not saved (changed elsewhere)", async () => {
    const { controller, pod, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const token = await controller.delete(ALICE_ID);
    pod.seed(ALICE, podText(pod, ALICE).replace("Met at Solid", "Changed elsewhere"), '"9"');
    await reconnect();
    await controller.undo(token);
    expect(person(controller, ALICE)?.note).toBe("Changed elsewhere");
    // Only the conflict is reported: nothing was trashed, so there is no Trash to point to.
    expect(errors).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledWith(
      "Your offline change to “Alice” wasn't saved: it was changed elsewhere meanwhile.",
    );
  });

  it("undoes a queued delete from Trash once it is saved, or waits for one being saved", async () => {
    const { controller, pod, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const token = await controller.delete(ALICE_ID);
    await reconnect();
    expect(pod.files.has(ALICE)).toBe(false);
    await controller.undo(token);
    expect(pod.files.has(ALICE)).toBe(true);
    expect(trashed(pod)).toEqual([]);
    expect(person(controller, ALICE)?.name).toBe("Alice");
    // The trash token is used once: a second undo finds the contact back, and does nothing.
    const writes = pod.writes.length;
    await controller.undo(token);
    expect(pod.writes).toHaveLength(writes);

    await goOffline();
    const again = await controller.delete(ALICE_ID);
    const fetch = pod.fetch;
    let release = () => {};
    let held = false;
    pod.fetch = async (input, init) => {
      if ((init?.method ?? "GET") !== "GET" && !held) {
        held = true;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return fetch(input, init);
    };
    const back = reconnect();
    await vi.waitFor(() => expect(held).toBe(true));
    const undone = controller.undo(again);
    release();
    await back;
    await undone;
    expect(pod.files.has(ALICE)).toBe(true);
    expect(trashed(pod)).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("counts a queued delete, and discards it on request", async () => {
    const storage = new MemoryIntentStorage();
    const { controller, outbox, goOffline } = await outboxSetup(storage);
    await goOffline();
    await controller.delete(ALICE_ID);
    expect(countQueuedContactChanges(WEBID, storage)).toBe(1);
    controller.discardQueued();
    expect(outbox.list()).toEqual([]);
    expect(person(controller, ALICE)?.name).toBe("Alice");
  });

  it("discards an add that was recorded but not yet written, so it can't come back", async () => {
    const storage = new MemoryIntentStorage();
    const { controller, pod, errors, goOffline, reconnect } = await outboxSetup(
      undefined,
      () => storage,
    );
    await goOffline();
    const url = (await controller.create({ name: "Brief Bo" })).replace("#this", "");
    // The tab closed between recording the add and its first write.
    const intent = newIntent("create", BOOK, url);
    storage.setItem(`${journalPrefix(WEBID, BOOK)}${intent.id}`, JSON.stringify(intent));
    controller.discardQueued();
    expect(storage.length).toBe(0);
    await reconnect();
    expect(pod.files.has(url)).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it("shows the whole saved copy when the connection goes just after a save", async () => {
    const { controller, pod, link } = await outboxSetup();
    const fetch = pod.fetch;
    pod.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method === "PUT" && String(input) === PEOPLE) link.offline = true;
      return response;
    };
    await controller.update(ALICE_ID, { name: "Alice Saved" });
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", offline: true });
    expect(controller.getSnapshot().data.people).toHaveLength(1);
    expect(podText(pod, ALICE)).toContain("Alice Saved");
  });
});

describe("Contacts queued delete across tabs", () => {
  const trash = `${ROOT}contacts/.trash/`;
  const trashed = (pod: { files: Map<string, { body: string }> }) =>
    [...pod.files].filter(([url]) => url.startsWith(trash) && !url.endsWith("/"));

  /** Tab A (idle, online) and tab B, which queues a delete offline and then saves it held. */
  async function twoTabs() {
    const storage = new MemoryIntentStorage();
    const a = await outboxSetup(storage);
    listContainers(a.pod);
    const link = { offline: false };
    const gate: { held: boolean; release: () => void; answer?: () => never } = {
      held: false,
      release: () => {},
    };
    let holding = false;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (link.offline) throw offlineError();
      if ((init?.method ?? "GET") !== "GET" && holding) {
        holding = false;
        await new Promise<void>((resolve) => {
          gate.release = resolve;
          gate.held = true;
        });
        gate.answer?.();
      }
      return a.pod.fetch(input, init);
    };
    const errors = vi.fn();
    const outbox = new ContactsOutbox(storage, OUTBOX);
    const b = new ContactsController(
      fetch,
      ROOT,
      WEBID,
      errors,
      () => new MemoryIntentStorage(),
      () => {},
      new ContactsReadCache(new MemoryIntentStorage(), KEY, { offline: () => link.offline }),
      outbox,
    );
    await b.refresh();
    link.offline = true;
    await b.refresh();
    const token = await b.delete(ALICE_ID);
    /** B reconnects and starts saving the delete; its first write waits for `gate.release`. */
    const save = async () => {
      holding = true;
      link.offline = false;
      await b.refresh();
      await vi.waitFor(() => expect(gate.held).toBe(true));
    };
    const settled = () => vi.waitFor(() => expect(b.getSnapshot().saving).toBe(false));
    return { a, b, errors, gate, outbox, token, save, settled };
  }

  it("restores from Trash a delete another tab was saving when Undo was pressed", async () => {
    const { a, errors, gate, outbox, token, save, settled } = await twoTabs();
    await save();
    const undone = a.controller.undo(token);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Undo waits for the other tab instead of reporting a success that isn't one.
    expect(outbox.list()).toHaveLength(1);
    gate.release();
    await undone;
    await settled();
    expect(a.pod.files.has(ALICE)).toBe(true);
    expect(trashed(a.pod)).toEqual([]);
    expect(person(a.controller, ALICE)?.name).toBe("Alice");
    expect(outbox.list()).toEqual([]);
    expect(a.errors).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it("tells Undo to restore from Trash when another tab's save takes too long (r11 L3)", async () => {
    const { a, errors, gate, outbox, token, save, settled } = await twoTabs();
    (a.controller as unknown as { entryLockWait: number }).entryLockWait = 20;
    await save();
    await expect(a.controller.undo(token)).rejects.toThrow(UNDO_STILL_SAVING);
    expect(a.errors).toHaveBeenCalledExactlyOnceWith(UNDO_STILL_SAVING);
    expect(outbox.list()).toHaveLength(1);
    gate.release();
    await settled();
    expect(trashed(a.pod)).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("takes the delete out of the queue when the other tab kept it for later", async () => {
    const { a, errors, gate, outbox, token, save } = await twoTabs();
    await save();
    gate.answer = () => {
      throw offlineError();
    };
    const undone = a.controller.undo(token);
    gate.release();
    await undone;
    expect(outbox.list()).toEqual([]);
    expect(a.pod.files.has(ALICE)).toBe(true);
    expect(trashed(a.pod)).toEqual([]);
    expect(a.errors).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it("skips a change another tab takes out of the queue while this tab waits to save it", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    const token = (await controller.delete(ALICE_ID)) as QueuedDeleteToken;
    // Another tab holds the change (its Undo), and takes it out of the queue.
    let release = () => {};
    let locked = () => {};
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const other = navigator.locks.request(`${OUTBOX}\u0000${token.queued}`, async () => {
      locked();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      outbox.remove(token.queued);
      // The storage event tells this tab.
      controller.outboxChanged();
    });
    await holding;
    const writes = pod.writes.length;
    const back = reconnect();
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await other;
    await back;
    await vi.waitFor(() => expect(controller.getSnapshot().saving).toBe(false));
    expect(outbox.list()).toEqual([]);
    expect(pod.writes).toHaveLength(writes);
    expect(person(controller, ALICE)?.name).toBe("Alice");
    expect(errors).not.toHaveBeenCalled();
  });

  it("leaves a change saved by another tab to its reload, and queues edits behind it", async () => {
    const storage = new MemoryIntentStorage();
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup(storage);
    await goOffline();
    await controller.update(ALICE_ID, { note: "First" });
    // Another tab saved it and closed before reloading.
    pod.seed(ALICE, podText(pod, ALICE).replace("Met at Solid", "First"), '"8"');
    outbox.markSaved(outbox.list()[0] as OutboxEntry);
    await controller.update(ALICE_ID, { note: "Second" });
    expect(outbox.list()).toHaveLength(2);
    expect(outbox.list()[0]).toMatchObject({ saved: true, patch: { note: "First" } });
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(person(controller, ALICE)?.note).toBe("Second");
    expect(errors).not.toHaveBeenCalled();
  });

  it("saves an edit another tab folds into a change while it is written (r11 L1)", async () => {
    const storage = new MemoryIntentStorage();
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup(storage);
    await goOffline();
    await controller.update(ALICE_ID, { note: "First" });
    const other = new ContactsOutbox(storage, OUTBOX);
    const update = controller.model.updateContact.bind(controller.model);
    vi.spyOn(controller.model, "updateContact").mockImplementationOnce(async (...args) => {
      // Another tab's edit folds into the change this tab is writing.
      const shown = person(controller, ALICE) as ContactData;
      other.queueUpdate(ALICE, { organization: "Acme", note: "Second" }, shown);
      return update(...args);
    });
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain("Acme");
    expect(podText(pod, ALICE)).toContain("Second");
    expect(person(controller, ALICE)).toMatchObject({ organization: "Acme", note: "Second" });
    expect(errors).not.toHaveBeenCalled();
  });

  it("saves an edit another tab folds into an add while it is written (r11 L1)", async () => {
    const storage = new MemoryIntentStorage();
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup(storage);
    await goOffline();
    const url = (await controller.create({ name: "Offline Olly" })).replace(/#this$/, "");
    const other = new ContactsOutbox(storage, OUTBOX);
    const plan = controller.model.planContact.bind(controller.model);
    vi.spyOn(controller.model, "planContact").mockImplementationOnce(async (...args) => {
      other.queueUpdate(url, { note: "Folded" }, { name: "Offline Olly" });
      return plan(...args);
    });
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, url)).toContain("Folded");
    expect(person(controller, url)).toMatchObject({ name: "Offline Olly", note: "Folded" });
    expect(errors).not.toHaveBeenCalled();
  });

  it("keeps a folded change queued as an edit of what is still unsaved (r11 L1)", () => {
    const outbox = new ContactsOutbox(new MemoryIntentStorage(), OUTBOX);
    // A change no longer queued (a sign-out discard) has nothing left to save.
    const gone: OutboxEntry = { id: "x", kind: "label", url: "a", label: "g", add: true };
    expect(outbox.markSaved(gone)).toBe(true);
    expect(outbox.list()).toEqual([]);
    outbox.queueCreate("a", { name: "A", note: "n" });
    const add = outbox.list()[0] as OutboxEntry;
    // Other queued changes are left as they are.
    outbox.queueLabel("b", "g", true);
    const label = outbox.list()[1] as OutboxEntry;
    outbox.queueUpdate("a", { name: "B", emails: ["mailto:b@example.org"] }, { name: "A" });
    expect(outbox.markSaved(add)).toBe(false);
    expect(outbox.list()).toEqual([
      {
        id: add.id,
        kind: "update",
        url: "a",
        at: add.at,
        patch: { name: "B", emails: ["mailto:b@example.org"] },
        base: { name: "A", emails: null },
      },
      label,
    ]);
    // An edit's later fold keeps its fields, now based on what was written.
    const edit = outbox.list()[0] as OutboxEntry;
    outbox.attempt(edit.id);
    const counted = outbox.list()[0] as OutboxEntry;
    outbox.queueUpdate("a", { note: "m" }, { name: "B", note: "n" });
    expect(outbox.markSaved(counted)).toBe(false);
    expect(outbox.list()).toEqual([
      {
        id: add.id,
        kind: "update",
        url: "a",
        at: add.at,
        patch: { name: "B", emails: ["mailto:b@example.org"], note: "m" },
        base: { name: "B", emails: ["mailto:b@example.org"], note: "n" },
      },
      label,
    ]);
    // Unchanged since it was written: marked saved.
    expect(outbox.markSaved(outbox.list()[0] as OutboxEntry)).toBe(true);
    expect(outbox.list()[0]?.saved).toBe(true);
  });

  it("stops a pass while another tab holds a change too long, and saves it later (r11 L3)", async () => {
    const { controller, pod, outbox, goOffline, reconnect, errors } = await outboxSetup();
    await goOffline();
    await controller.update(ALICE_ID, { note: "Held" });
    (controller as unknown as { entryLockWait: number }).entryLockWait = 20;
    const id = (outbox.list()[0] as OutboxEntry).id;
    let release = () => {};
    let locked = () => {};
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const other = navigator.locks.request(`${OUTBOX}\u0000${id}`, async () => {
      locked();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    await holding;
    await reconnect();
    // Past the wait, the pass gives up on it and keeps it queued.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(controller.getSnapshot().saving).toBe(false);
    expect(outbox.list()).toHaveLength(1);
    expect(podText(pod, ALICE)).not.toContain("Held");
    release();
    await other;
    await reconnect();
    expect(outbox.list()).toEqual([]);
    expect(podText(pod, ALICE)).toContain("Held");
    expect(errors).not.toHaveBeenCalled();
  });

  it("works without Web Locks", async () => {
    vi.stubGlobal("navigator", {});
    try {
      const { controller, outbox, goOffline, reconnect, errors } = await outboxSetup();
      await goOffline();
      const token = await controller.delete(ALICE_ID);
      await controller.undo(token);
      expect(outbox.list()).toEqual([]);
      await controller.delete(ALICE_ID);
      await reconnect();
      expect(outbox.list()).toEqual([]);
      expect(person(controller, ALICE)).toBeUndefined();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("forgets saved deletes' trash tokens once no Undo can ask for them", async () => {
    const { controller, pod, goOffline, reconnect, errors } = await outboxSetup();
    listContainers(pod);
    await goOffline();
    const id = await controller.create({ name: "Brief Bea" });
    await reconnect();
    await goOffline();
    const first = await controller.delete(ALICE_ID);
    await controller.delete(id);
    let offset = 0;
    const real = Date.now.bind(Date);
    const now = vi.spyOn(Date, "now").mockImplementation(() => real() + offset);
    let trashWrites = 0;
    pod.fail = (url, method) => {
      if (method === "PUT" && url.startsWith(trash) && ++trashWrites === 2)
        offset = REPLAYED_DELETE_TTL + 1;
      return undefined;
    };
    await reconnect();
    now.mockRestore();
    const kept = (controller as unknown as { replayedDeletes: Map<string, unknown> })
      .replayedDeletes;
    expect(kept.size).toBe(1);
    expect(kept.has((first as QueuedDeleteToken).queued)).toBe(false);
    // Undo still finds the contact in Trash.
    await controller.undo(first);
    expect(person(controller, ALICE)?.name).toBe("Alice");
    expect(errors).not.toHaveBeenCalled();
    // A recent token is kept next to a new one.
    await goOffline();
    await controller.delete(ALICE_ID);
    await reconnect();
    expect(kept.size).toBe(2);
  });
});
