// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { describe, expect, it, vi } from "vitest";
import {
  countLocalUnsentChat,
  countUnsentChat,
  discardUnsentChat,
  liveQueueFactory,
} from "../src/apps/chat/state/discard-unsent";
import { ChatLocalState, pollDraftKey } from "../src/apps/chat/state/local-state";
import {
  chatMigrateLock,
  chatOutboxNamespace,
  formerChatOutboxNamespace,
} from "../src/apps/chat/state/outbox";
import { box, idb, room, storageUrl, stubLocalStorage, webId } from "./chat-outbox-helpers";

const other = "https://bob.example/profile#me";
const otherStorage = "https://alice.example/second/";

async function pending(identity: string, root: string) {
  const sdk = createOutbox({ webId: identity, idb, namespace: chatOutboxNamespace(root) });
  await sdk.ready;
  const items = sdk.pending();
  sdk.close();
  return items;
}

describe("discardUnsentChat (PR 601 F6, F14)", () => {
  const poll = pollDraftKey(room);
  const draftKey = (...parts: string[]) => `solid-suite:chat:v1:draft:${JSON.stringify(parts)}`;
  const lock = draftKey(webId, poll);
  const account = { webId, storageUrl };

  it.each([
    "waiting",
    "direct",
  ])("Discard during a %s write cannot bring back private text", async (mode) => {
    const data = stubLocalStorage();
    if (mode === "direct") vi.stubGlobal("navigator", undefined);
    const editor = new ChatLocalState(webId);
    await editor.savePollDraft(poll, "Initial question");
    let discard: Promise<void> | undefined;
    // Suspend the tab immediately before publishing its marker (or its direct write).
    vi.spyOn(localStorage, "setItem").mockImplementationOnce((key, value) => {
      discard = discardUnsentChat(account, idb);
      data.set(key, value);
    });
    await editor.savePollDraft(poll, "Private question");
    expect(discard).toBeDefined();
    await discard;
    expect([...data.values()].join("")).not.toContain("Private");
    expect(new ChatLocalState(webId).draft(poll)).toBe("");
    expect(editor.draft(poll)).toBe("");
    expect(await countUnsentChat(account, idb)).toBe(0);
  });

  it("rechecks the keys if another tab removes a marker during Discard", async () => {
    const data = stubLocalStorage();
    const marker = draftKey(webId, poll, "closing");
    data.set(marker, "1");
    new ChatLocalState(webId).setDraft(room, "Private message");
    const read = localStorage.key.bind(localStorage);
    vi.spyOn(localStorage, "key").mockImplementation((index) => {
      const key = read(index);
      if (key === marker) data.delete(key);
      return key;
    });
    await discardUnsentChat(account, idb);
    expect([...data.values()].join("")).not.toContain("Private message");
    expect(new ChatLocalState(webId).draft(room)).toBe("");
  });

  it("rejects a synchronous edit based on a message draft from before Discard", async () => {
    const data = stubLocalStorage();
    const editor = new ChatLocalState(webId);
    editor.setDraft(room, "Private");
    await discardUnsentChat(account, idb);
    new ChatLocalState(webId).setDraft(room, "Next visit");
    editor.setDraft(room, "Private!");
    expect([...data.values()].join("")).not.toContain("Private");
    expect(editor.draft(room)).toBe("Next visit");
    expect(new ChatLocalState(webId).draft(room)).toBe("Next visit");
    editor.setDraft(room, "Next visit!");
    expect(new ChatLocalState(webId).draft(room)).toBe("Next visit!");
  });

  it.each([
    "available",
    "immediate",
    "missing",
    "direct",
  ])("a new sign-in's poll survives a save between Discard's comparison and removal (locks %s)", async (mode) => {
    const data = stubLocalStorage();
    if (mode === "missing") vi.stubGlobal("navigator", undefined);
    if (mode === "immediate")
      vi.stubGlobal("navigator", {
        locks: { request: async (_name: string, work: () => void) => work() },
      });
    const marker = draftKey(webId, poll, "finishing");
    data.set(marker, "1");
    let saving: Promise<string> | undefined;
    let visible: string | undefined;
    vi.spyOn(localStorage, "removeItem").mockImplementation((key) => {
      if (key === marker) {
        // An older tab has already checked this marker and is finishing its write.
        new ChatLocalState(webId).write("draft", poll, "Private question", 0, "finishing");
      }
      if (key === lock && !saving) {
        const current = new ChatLocalState(webId);
        if (mode === "direct") {
          current.write("draft", poll, "New poll", 1, "new-revision");
          saving = Promise.resolve("new-revision");
        } else saving = current.savePollDraft(poll, "New poll");
        visible = new ChatLocalState(webId).draft(poll);
      }
      data.delete(key);
    });
    await discardUnsentChat(account, idb);
    if (mode === "available") await navigator.locks.request(lock, () => {});
    expect(saving).toBeDefined();
    if (mode !== "available") expect(visible).toBe("New poll");
    await saving;
    expect(new ChatLocalState(webId).draft(poll)).toBe("New poll");
    expect([...data.values()].join("")).not.toContain("Private question");
  });

  it("removes the retired address if the first read after a concurrent Discard fails", async () => {
    const data = stubLocalStorage();
    let discarded = false;
    let unavailable = false;
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === lock) {
        new ChatLocalState(webId).discardUnsent();
        discarded = true;
      }
      data.set(key, value);
    });
    vi.spyOn(localStorage, "getItem").mockImplementation((key) => {
      if (discarded && !unavailable) {
        unavailable = true;
        throw new DOMException("Not available", "SecurityError");
      }
      return data.get(key) ?? null;
    });
    const revision = await new ChatLocalState(webId).savePollDraft(poll, "Private question");
    expect(unavailable).toBe(true);
    expect(revision).toBeFalsy();
    expect(data.size).toBe(0);
  });

  it("checks a finishing legacy writer again under its lock without holding up Discard", async () => {
    const data = stubLocalStorage();
    const revision = crypto.randomUUID();
    const marker = draftKey(webId, poll, revision);
    data.set(marker, "1");
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const writing = navigator.locks.request(lock, async () => {
      if (!data.has(marker)) throw new Error("The writer never saw its reservation");
      started.resolve();
      await gate.promise;
      // The older release has already passed its last check and knows only the room key.
      data.set(lock, JSON.stringify({ v: 1, webId, room: poll, data: "Private", revision }));
    });
    await started.promise;
    const discarding = discardUnsentChat(account, idb);
    expect(data.has(marker)).toBe(false);
    await discarding;
    const newer = new ChatLocalState(webId).savePollDraft(poll, "Next visit");
    gate.resolve();
    await Promise.all([writing, newer]);
    await navigator.locks.request(lock, () => {});
    expect(data.has(lock)).toBe(false);
    expect([...data.values()].join("")).not.toContain("Private");
    expect(new ChatLocalState(webId).draft(poll)).toBe("Next visit");
  });

  it("retains a separate retry while another tab has the room draft and clears it on success", async () => {
    const data = stubLocalStorage();
    const first = new ChatLocalState(webId);
    await first.savePollDraft(poll, "Lunch?");
    const second = new ChatLocalState(webId);
    const dinner = await second.savePollDraft(poll, "Dinner?");
    const attempt = "Lunch? with retry details";
    await first.savePollDraft(poll, attempt, true);
    const retry = await first.savePollDraft(poll, attempt, true);
    expect(new ChatLocalState(webId).draft(poll)).toBe("Dinner?");
    expect([...data.values()].filter((value) => value.includes(attempt))).toHaveLength(1);
    await second.clearSentPoll(poll, dinner);
    expect(new ChatLocalState(webId).draft(poll)).toBe(attempt);
    await first.clearSentPoll(poll, retry);
    expect(new ChatLocalState(webId).draft(poll)).toBe("");
    expect(await countUnsentChat(account, idb)).toBe(0);
  });

  it("counts without cancelling an earlier release's edit before it requests its lock", async () => {
    const data = stubLocalStorage();
    // The earlier writer uses a bare UUID. It saves only if the marker is still there.
    const revision = crypto.randomUUID();
    const marker = draftKey(webId, poll, revision);
    data.set(marker, "1");
    const count = await countUnsentChat(account, idb);
    await navigator.locks.request(lock, () => {
      if (!data.has(marker)) return;
      data.delete(marker);
      new ChatLocalState(webId).write("draft", poll, "Older tab", 0, revision);
    });
    expect(count).toBe(1);
    expect(new ChatLocalState(webId).draft(poll)).toBe("Older tab");
  });

  it("finishes a live save even if another tab removed its marker without a Discard", async () => {
    const data = stubLocalStorage();
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(lock, () => gate.promise);
    const edit = new ChatLocalState(webId).savePollDraft(poll, "Live question");
    try {
      expect([...data.values()]).toEqual(["1"]);
      for (const marker of data.keys()) localStorage.removeItem(marker);
    } finally {
      gate.resolve();
      await held;
    }
    expect(await edit).toBeTruthy();
    expect(new ChatLocalState(webId).draft(poll)).toBe("Live question");
    expect(await countUnsentChat(account, idb)).toBe(1);
  });

  it.each([
    "delayed",
    "refused",
  ])("counting while a lock request is %s does not cancel the edit", async (mode) => {
    const data = stubLocalStorage();
    const request = navigator.locks.request.bind(navigator.locks);
    const admitted = Promise.withResolvers<void>();
    vi.spyOn(navigator.locks, "request").mockImplementationOnce((...args) =>
      admitted.promise.then(() => request(...args)),
    );
    const edit = new ChatLocalState(webId).savePollDraft(poll, "Live question");
    expect([...data.values()]).toContain("1");
    const count = await countUnsentChat(account, idb);
    if (mode === "delayed") admitted.resolve();
    else admitted.reject(new DOMException("Denied", "SecurityError"));
    await edit;
    expect(count).toBe(1);
    expect(new ChatLocalState(webId).draft(poll)).toBe("Live question");
    expect(await countUnsentChat(account, idb)).toBe(1);
  });

  it("keeps the first draft on reload when it fits without its marker", async () => {
    const data = stubLocalStorage();
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (new Map(data).set(key, value).size > 1)
        throw new DOMException("Full", "QuotaExceededError");
      data.set(key, value);
    });
    await new ChatLocalState(webId).savePollDraft(poll, "First question");
    expect(new ChatLocalState(webId).draft(poll)).toBe("First question");
    expect(await countUnsentChat(account, idb)).toBe(1);
  });

  it("removes only the messages present before waiting for the migration lock", async () => {
    stubLocalStorage();
    const local = new ChatLocalState(webId);
    local.write("outbox", room, [{ localId: "old", draft: "Previous message" }]);
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(chatMigrateLock(webId), () => gate.promise);
    const discard = discardUnsentChat(account, idb);
    const direct = box(
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      () => false,
      webId,
      {
        open: () => {
          throw new Error("No IndexedDB");
        },
      },
    );
    try {
      await direct.queue.ready;
      await direct.queue.send(room, "New message");
      await direct.queue.send(`${room}other/`, "Another new message");
      expect(local.read("outbox", room)).toContainEqual(
        expect.objectContaining({ draft: "New message" }),
      );
    } finally {
      gate.resolve();
      await Promise.all([held, discard]);
      direct.close();
    }
    expect(local.read("outbox", room)).toMatchObject([{ draft: "New message" }]);
    expect(local.read("outbox", `${room}other/`)).toMatchObject([{ draft: "Another new message" }]);
    expect(countLocalUnsentChat(webId)).toBe(2);
  });

  it("never deletes a newer message if the second read of the room fails", async () => {
    const data = stubLocalStorage();
    const local = new ChatLocalState(webId);
    local.write("outbox", room, [{ localId: "old", draft: "Earlier" }]);
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(chatMigrateLock(webId), () => gate.promise);
    const discard = discardUnsentChat(account, idb);
    local.write("outbox", room, [{ localId: "new", draft: "Later" }]);
    const denied = vi.spyOn(localStorage, "getItem").mockImplementation((key) => {
      if (key.includes(":outbox:")) throw new DOMException("Unavailable", "SecurityError");
      return data.get(key) ?? null;
    });
    gate.resolve();
    await Promise.all([held, discard]);
    denied.mockRestore();
    expect(local.read("outbox", room)).toEqual([{ localId: "new", draft: "Later" }]);
  });

  it("removes abandoned poll markers before counting, keeping real drafts and other accounts", async () => {
    const data = stubLocalStorage();
    const orphan = draftKey(webId, poll, "closed");
    const empty = draftKey(webId, poll, "empty");
    const theirs = draftKey(other, poll, "other");
    const saved = pollDraftKey(`${room}second/`);
    const local = new ChatLocalState(webId);
    const revision = await local.savePollDraft(saved, "Still here?");
    const existing = draftKey(webId, saved, revision);
    local.setDraft(room, "Message");
    for (const marker of [orphan, theirs, existing]) data.set(marker, "1");
    data.set(empty, "0");

    expect(await countUnsentChat(account, idb)).toBe(2);
    expect(data.has(orphan)).toBe(false);
    expect(data.has(empty)).toBe(false);
    expect(data.get(theirs)).toBe("1");
    expect(data.get(existing)).toBe("1");
    expect(new ChatLocalState(webId).draft(saved)).toBe("Still here?");
    expect(new ChatLocalState(webId).draft(room)).toBe("Message");
  });

  it("cleans up before sign-out counts local drafts separately, even after a previous send", async () => {
    const data = stubLocalStorage();
    const local = new ChatLocalState(webId);
    await local.clearSentPoll(poll, await local.savePollDraft(poll, "Already sent?"));
    const orphan = draftKey(webId, poll, "crashed");
    data.set(orphan, "1");
    expect(await countUnsentChat(account, idb, false)).toBe(0);
    expect(countLocalUnsentChat(webId)).toBe(0);
    expect(data.has(orphan)).toBe(false);
  });

  it("counts without waiting for a busy lock and leaves a live edit alone when it is released", async () => {
    const data = stubLocalStorage();
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(lock, () => gate.promise);
    const orphan = draftKey(webId, poll, "closed");
    data.set(orphan, "1");
    const edit = new ChatLocalState(webId).savePollDraft(poll, "Live question");
    try {
      expect(await countUnsentChat(account, idb)).toBe(1);
      expect(data.size).toBe(2);
    } finally {
      gate.resolve();
      await Promise.all([held, edit]);
    }
    await navigator.locks.request(lock, () => {});
    expect(data.has(orphan)).toBe(false);
    expect(new ChatLocalState(webId).draft(poll)).toBe("Live question");
  });

  it("does not let a delayed Discard remove a new sign-in's message or poll", async () => {
    stubLocalStorage();
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(chatMigrateLock(webId), () => gate.promise);
    const discard = discardUnsentChat(account, idb);
    try {
      const signedIn = new ChatLocalState(webId);
      signedIn.setDraft(room, "New message");
      await signedIn.savePollDraft(poll, "After signing in again");
    } finally {
      gate.resolve();
      await Promise.all([held, discard]);
    }
    expect(new ChatLocalState(webId).draft(room)).toBe("New message");
    expect(new ChatLocalState(webId).draft(poll)).toBe("After signing in again");
  });

  it.each([
    "missing",
    "immediate",
  ])("a synchronous save never publishes a marker (lock %s)", async (mode) => {
    const data = stubLocalStorage();
    // A free lock can call back immediately, as in Node 24's lock manager.
    const locks = { request: async (_name: string, work: () => void) => work() };
    vi.stubGlobal("navigator", mode === "missing" ? undefined : { locks });
    const writes = vi.spyOn(localStorage, "setItem");
    await new ChatLocalState(webId).savePollDraft(poll, "Offline?");
    expect(writes.mock.calls.map(([key]) => key)).toEqual([lock]);
    expect(await countUnsentChat(account, idb)).toBe(1);
    await discardUnsentChat(account, idb);
    expect(data.size).toBe(0);
  });

  it("keeps a live marker from the first count until the draft is written", async () => {
    const data = stubLocalStorage();
    let counted: Promise<number> | undefined;
    let published = false;
    let markedAtWrite = false;
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === lock) markedAtWrite = [...data.values()].includes("1");
      data.set(key, value);
      if (value === "1") {
        published = true;
        counted = countUnsentChat(account, idb);
      }
    });
    await new ChatLocalState(webId).savePollDraft(poll, "A new question");
    expect(published).toBe(true);
    expect(await counted).toBe(1);
    expect(markedAtWrite).toBe(true);
    expect([...data.keys()]).toEqual([lock]);
    expect(new ChatLocalState(webId).draft(poll)).toBe("A new question");
  });

  it("limits a delayed clean-up to the markers it saw before a new edit", async () => {
    const data = stubLocalStorage();
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(lock, () => gate.promise);
    data.set(draftKey(webId, poll, "abandoned"), "1");
    await countUnsentChat(account, idb);
    await discardUnsentChat(account, idb);
    const edit = new ChatLocalState(webId).savePollDraft(poll, "New session");
    gate.resolve();
    await Promise.all([held, edit]);
    expect(new ChatLocalState(webId).draft(poll)).toBe("New session");
    const restored = new ChatLocalState(webId).draftEntry(poll);
    expect(restored.text).toBe("New session");
    expect(restored.version).toBeTruthy();
    expect(data.has(lock)).toBe(false);
    expect([...data.keys()]).toEqual([
      `solid-suite:chat:v1:draft:${JSON.stringify([webId, poll, null, restored.version])}`,
    ]);
  });

  it("honours a Discard between checking the marker and writing the poll", async () => {
    const data = stubLocalStorage();
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === lock) new ChatLocalState(webId).discardUnsent();
      data.set(key, value);
    });
    await new ChatLocalState(webId).savePollDraft(poll, "Private question");
    expect(data.size).toBe(0);
    expect(new ChatLocalState(webId).draft(poll)).toBe("");
  });

  it("discards an edit that finished while Discard was listing the markers", () => {
    const data = stubLocalStorage();
    const marker = draftKey(webId, poll, "finishing");
    data.set(marker, "1");
    vi.spyOn(localStorage, "removeItem").mockImplementation((key) => {
      // Another tab has turned the marker into a real draft since the scan.
      if (key === marker)
        new ChatLocalState(webId).write("draft", poll, "Private question", 0, "finishing");
      data.delete(key);
    });
    new ChatLocalState(webId).discardUnsent();
    expect(data.size).toBe(0);
  });

  it("a local count alone starts clean-up without waiting for the queue count", async () => {
    const data = stubLocalStorage();
    data.set(draftKey(webId, poll, "closed"), "1");
    countLocalUnsentChat(webId);
    await navigator.locks.request(lock, () => {});
    expect(data.size).toBe(0);
    expect(countLocalUnsentChat(webId)).toBe(0);
  });

  it("leaves a saved poll's marker alone if its draft cannot be read", async () => {
    const data = stubLocalStorage();
    const revision = await new ChatLocalState(webId).savePollDraft(poll, "Saved question");
    const marker = draftKey(webId, poll, revision);
    data.set(marker, "1");
    vi.spyOn(localStorage, "getItem").mockImplementation((key) => {
      if (key === lock) throw new DOMException("Unavailable", "SecurityError");
      return data.get(key) ?? null;
    });
    expect(await countUnsentChat(account, idb)).toBe(1);
    expect(data.get(marker)).toBe("1");
  });

  it.each([
    "missing",
    "denied",
    "inaccessible",
  ])("keeps uncertain markers when locks are %s", async (mode) => {
    const data = stubLocalStorage();
    const marker = draftKey(webId, poll, "unknown");
    data.set(marker, "1");
    vi.stubGlobal("navigator", {
      get locks() {
        if (mode === "inaccessible") throw new DOMException("Blocked", "SecurityError");
        if (mode === "missing") return undefined;
        return { request: () => Promise.reject(new DOMException("Denied", "SecurityError")) };
      },
    });
    expect(await countUnsentChat(account, idb)).toBe(1);
    expect(data.get(marker)).toBe("1");
    await discardUnsentChat(account, idb);
    expect(data.size).toBe(0);
  });

  it.each(["edit", "send"])("a queued poll %s cannot restore a discarded draft", async (kind) => {
    const data = stubLocalStorage();
    const key = pollDraftKey(room);
    const mine = new ChatLocalState(webId);
    await mine.savePollDraft(key, "Earlier question");
    const lock = `solid-suite:chat:v1:draft:${JSON.stringify([webId, key])}`;
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(lock, () => gate.promise);
    const edit = mine.savePollDraft(key, "Private question");
    const send = kind === "send" ? mine.savePollDraft(key, "Private attempt", true) : undefined;
    try {
      expect(new ChatLocalState(webId).draft(key)).toBe("Earlier question");
      expect(countLocalUnsentChat(webId)).toBe(1);
      await discardUnsentChat({ webId, storageUrl }, idb);
      expect(countLocalUnsentChat(webId)).toBe(0);
    } finally {
      gate.resolve();
      await Promise.all([held, edit, send]);
    }
    expect(new ChatLocalState(webId).draft(key)).toBe("");
    expect(countLocalUnsentChat(webId)).toBe(0);
    expect([...data.values()].join("")).not.toContain("Private");
    const signedIn = new ChatLocalState(webId);
    await signedIn.savePollDraft(key, "A new question");
    expect(new ChatLocalState(webId).draft(key)).toBe("A new question");
  });

  it.each([
    true,
    false,
  ])("counts a first edit waiting for the lock and respects includeLocal=%s", async (includeLocal) => {
    stubLocalStorage();
    const key = pollDraftKey(room);
    const mine = new ChatLocalState(webId);
    const lock = `solid-suite:chat:v1:draft:${JSON.stringify([webId, key])}`;
    const gate = Promise.withResolvers<void>();
    const held = navigator.locks.request(lock, () => gate.promise);
    const first = mine.savePollDraft(key, "Who?");
    const second = mine.savePollDraft(key, "Who is coming?");
    try {
      expect(countLocalUnsentChat(webId)).toBe(1);
      await discardUnsentChat({ webId: other, storageUrl }, idb);
      expect(countLocalUnsentChat(webId)).toBe(1);
      await discardUnsentChat({ webId, storageUrl }, idb, includeLocal);
      expect(countLocalUnsentChat(webId)).toBe(includeLocal ? 0 : 1);
    } finally {
      gate.resolve();
      await Promise.all([held, first, second]);
    }
    expect(new ChatLocalState(webId).draft(key)).toBe(includeLocal ? "" : "Who is coming?");
    expect(countLocalUnsentChat(webId)).toBe(includeLocal ? 0 : 1);
  });

  it("deletes this account's queued messages, legacy copies and drafts, and nothing else", async () => {
    const data = stubLocalStorage();
    const mine = new ChatLocalState(webId);
    mine.write("outbox", room, [{ localId: "old", at: "2026-06-01T12:00:00Z", draft: "secret" }]);
    mine.setDraft(room, "half-typed secret");
    mine.setAccessUnchecked(room, true);
    const theirs = new ChatLocalState(other);
    theirs.setDraft(room, "Bob's draft");
    data.set("solid-suite:chat:v1:draft:not json", "kept");
    data.set("unrelated", "kept");
    // Queue one message offline for this account, one for the same WebID on another storage.
    const { queue, close } = box(undefined, () => false);
    await queue.ready;
    await queue.send(room, "queued secret");
    close();
    const second = box(undefined, () => false, webId, { storageUrl: otherStorage });
    await second.queue.ready;
    await second.queue.send(`${otherStorage}chat/rooms/b/`, "other storage");
    second.close();
    expect(await pending(webId, storageUrl)).toHaveLength(1);

    await discardUnsentChat({ webId, storageUrl }, idb);

    expect(await pending(webId, storageUrl)).toEqual([]);
    expect(await pending(webId, otherStorage)).toHaveLength(1);
    expect(new ChatLocalState(webId).read("outbox", room)).toBeUndefined();
    expect(new ChatLocalState(webId).draft(room)).toBe("");
    expect(new ChatLocalState(webId).accessUnchecked(room)).toBe(true);
    expect(new ChatLocalState(other).draft(room)).toBe("Bob's draft");
    expect(data.get("solid-suite:chat:v1:draft:not json")).toBe("kept");
    expect(data.get("unrelated")).toBe("kept");
  });

  it("counts this account's queued messages, legacy copies and non-empty drafts (review M2)", async () => {
    const data = stubLocalStorage();
    const { queue, close } = box(undefined, () => false);
    await queue.ready;
    await queue.send(room, "queued");
    close();
    // Legacy copies written after the queue's one-time import (a tab of an older version).
    const mine = new ChatLocalState(webId);
    mine.write("outbox", room, [
      { localId: "a", at: "2026-06-01T12:00:00Z", draft: "one" },
      { localId: "b", at: "2026-06-01T12:01:00Z", draft: "two" },
    ]);
    mine.write("outbox", `${room}x/`, "not a list");
    mine.setDraft(room, "half-typed");
    mine.setDraft(`${room}empty/`, "   ");
    new ChatLocalState(other).setDraft(room, "Bob's draft");
    data.set(`solid-suite:chat:v1:draft:${JSON.stringify([webId, 7])}`, "odd key");
    data.set(`solid-suite:chat:v1:draft:${JSON.stringify([webId, `${room}y/`])}`, "{corrupt");
    // A record under another tag is not a Chat message.
    const sdk = createOutbox({ webId, idb, namespace: chatOutboxNamespace(storageUrl) });
    await sdk.ready;
    await sdk.enqueue({
      op: "write",
      url: `${storageUrl}notes/a.ttl`,
      body: "{}",
      contentType: "application/json",
      guard: { tag: "other.tag" },
    });
    sdk.close();
    expect(await countUnsentChat({ webId, storageUrl }, idb)).toBe(4);
    // Drafts and legacy copies are the WebID's, whichever storage: they can be left out (F1).
    expect(countLocalUnsentChat(webId)).toBe(3);
    expect(await countUnsentChat({ webId, storageUrl }, idb, false)).toBe(1);
    await discardUnsentChat({ webId, storageUrl }, idb, false);
    expect(await countUnsentChat({ webId, storageUrl }, idb)).toBe(3);
    await discardUnsentChat({ webId, storageUrl }, idb);
    expect(await countUnsentChat({ webId, storageUrl }, idb)).toBe(0);
  });

  it("counts nothing without IndexedDB or localStorage", async () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("indexedDB", undefined);
    await expect(countUnsentChat({ webId, storageUrl })).resolves.toBe(0);
  });

  it("also empties the queue under the root's former namespace (D8)", async () => {
    stubLocalStorage();
    const spelled = "https://ALICE.example:443";
    const namespace = formerChatOutboxNamespace(spelled) as string;
    const former = createOutbox({ webId, idb, namespace });
    await former.ready;
    await former.enqueue({
      op: "write",
      url: `${storageUrl}chat/rooms/a/2026/06/01/chat.ttl`,
      body: "{}",
      contentType: "application/json",
    });
    former.close();
    await discardUnsentChat({ webId, storageUrl: spelled }, idb);
    const after = createOutbox({ webId, idb, namespace });
    await after.ready;
    expect(after.pending()).toEqual([]);
    after.close();
  });

  it("never rejects without IndexedDB or localStorage", async () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("indexedDB", undefined);
    await expect(discardUnsentChat({ webId, storageUrl })).resolves.toBeUndefined();
  });

  it("never creates a queue's database to count or discard it (sign-out purge)", async () => {
    stubLocalStorage();
    const fresh = idb;
    const account = { webId: other, storageUrl: "https://ALICE.example:443" };
    expect(await countUnsentChat(account, fresh)).toBe(0);
    await discardUnsentChat(account, fresh);
    expect(await fresh.databases()).toEqual([]);
  });

  it("opens the queues when the browser cannot list its databases", async () => {
    stubLocalStorage();
    const fresh = idb;
    const unlisted = Object.assign(Object.create(fresh), {
      open: fresh.open.bind(fresh),
      databases: () => Promise.reject(new DOMException("unsupported", "NotSupportedError")),
    }) as IDBFactory;
    // Opening a queue it cannot see may create its database: an empty one is deleted again.
    expect(await countUnsentChat({ webId: other, storageUrl }, unlisted)).toBe(0);
    expect(await fresh.databases()).toEqual([]);
    await discardUnsentChat({ webId: other, storageUrl }, unlisted);
    expect(await fresh.databases()).toEqual([]);
  });

  it("never rejects when the queue cannot open, and closes it", async () => {
    stubLocalStorage();
    const broken = {
      open: () => {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => {
          Object.assign(request, { error: new DOMException("blocked", "UnknownError") });
          request.onerror?.(new Event("error"));
        });
        return request;
      },
    } as unknown as IDBFactory;
    await expect(discardUnsentChat({ webId, storageUrl }, broken)).resolves.toBeUndefined();
  });

  describe("leaves no database named after the WebID, and reaches older spellings (r8 L2)", () => {
    const database = (namespace: string, identity = webId) =>
      `solid-offline-outbox:${namespace}:${encodeURIComponent(identity)}`;
    const names = async () => (await idb.databases()).map(({ name }) => name).sort();
    /** Queue a record under a namespace, as some version of Chat (or another app) did. */
    async function queue(
      namespace: string | undefined,
      body: string | undefined,
      tag = "chat.message.v1",
    ) {
      const outbox = createOutbox({ webId, idb, ...(namespace ? { namespace } : {}) });
      await outbox.ready;
      await outbox.enqueue({
        url: `${storageUrl}chat/rooms/a/2026/06/01/chat.ttl`,
        guard: { tag },
        ...(body === undefined
          ? { op: "delete" as const }
          : { op: "write" as const, body, contentType: "application/json" }),
      });
      outbox.close();
    }
    const intent = (value: Record<string, unknown>) => JSON.stringify({ webId, ...value });

    it("deletes the emptied queues and only this root's rows under older spellings", async () => {
      stubLocalStorage();
      const current = chatOutboxNamespace(storageUrl);
      const older = formerChatOutboxNamespace("https://Alice.example") as string;
      const oldest = formerChatOutboxNamespace("https://alice.example:443/") as string;
      const second = chatOutboxNamespace(otherStorage);
      const unused = chatOutboxNamespace("https://carol.example/");
      await queue(current, intent({ storageUrl }));
      // An older spelling's queue also holds rows it cannot tell are this root's: they stay.
      await queue(older, intent({ storageUrl: "https://Alice.example" }));
      await queue(older, intent({ storageUrl: otherStorage }));
      await queue(older, JSON.stringify({ webId: other, storageUrl }));
      await queue(older, intent({ storageUrl: 7 }));
      await queue(older, "null");
      await queue(older, "{corrupt");
      await queue(older, undefined);
      await queue(older, intent({ storageUrl }), "other.tag");
      await queue(oldest, intent({ storageUrl: "https://alice.example:443/" }));
      // Another storage of the same WebID, an unused queue, the shell's and another app's.
      await queue(second, intent({ storageUrl: otherStorage }));
      createOutbox({ webId, idb, namespace: unused }).close();
      await queue(undefined, intent({ storageUrl }));
      await queue("notes", intent({ storageUrl }));
      const bob = createOutbox({ webId: other, idb, namespace: current });
      await bob.ready;
      bob.close();
      await new Promise((resolve) => {
        const opening = idb.open("unrelated");
        opening.onsuccess = () => {
          opening.result.close();
          resolve(undefined);
        };
      });
      const before = await names();

      expect(await countUnsentChat({ webId, storageUrl }, idb, false)).toBe(3);
      expect(await names()).toEqual(before);
      await discardUnsentChat({ webId, storageUrl }, idb);

      expect(await countUnsentChat({ webId, storageUrl }, idb, false)).toBe(0);
      expect(await names()).toEqual(
        [
          database(older),
          database(second),
          database(unused),
          `solid-offline-outbox:${encodeURIComponent(webId)}`,
          database("notes"),
          database(current, other),
          "unrelated",
        ].sort(),
      );
      const kept = createOutbox({ webId, idb, namespace: older });
      await kept.ready;
      expect(kept.pending()).toHaveLength(7);
      kept.close();
      expect(await pending(webId, otherStorage)).toHaveLength(1);
    });

    it("keeps an emptied queue's database without Web Locks, as a write may be on its way", async () => {
      stubLocalStorage();
      vi.stubGlobal("navigator", undefined);
      await queue(chatOutboxNamespace(storageUrl), intent({ storageUrl }));
      await discardUnsentChat({ webId, storageUrl }, idb);
      expect(await pending(webId, storageUrl)).toEqual([]);
      expect(await names()).toEqual([database(chatOutboxNamespace(storageUrl))]);
    });

    it("never recreates a queue another tab deleted meanwhile", async () => {
      stubLocalStorage();
      await queue(chatOutboxNamespace(storageUrl), intent({ storageUrl }));
      const racing = Object.assign(Object.create(idb), {
        databases: idb.databases.bind(idb),
        deleteDatabase: idb.deleteDatabase.bind(idb),
        open(name: string, version?: number) {
          if (version !== undefined) return idb.open(name, version);
          // The emptiness check runs after another discard deleted the database.
          const request = idb.deleteDatabase(name);
          const opening = {} as IDBOpenDBRequest;
          request.onsuccess = () => {
            const real = idb.open(name);
            real.onupgradeneeded = (event) => {
              Object.defineProperty(opening, "transaction", { value: real.transaction });
              opening.onupgradeneeded?.call(real, event as IDBVersionChangeEvent);
            };
            real.onsuccess = (event) => {
              Object.defineProperty(opening, "result", { value: real.result });
              opening.onsuccess?.call(real, event);
            };
            real.onerror = (event) => {
              Object.defineProperty(opening, "error", { value: real.error });
              opening.onerror?.call(real, event);
            };
          };
          return opening;
        },
      }) as IDBFactory;
      await discardUnsentChat({ webId, storageUrl }, racing);
      expect(await names()).toEqual([]);
    });

    it("never rejects when the lock manager refuses", async () => {
      stubLocalStorage();
      vi.stubGlobal("navigator", {
        locks: { request: () => Promise.reject(new DOMException("no", "SecurityError")) },
      });
      await expect(discardUnsentChat({ webId, storageUrl }, idb)).resolves.toBeUndefined();
    });
  });
  describe("a live queue in another tab never recreates a discarded database (r9 L7)", () => {
    const namespace = () => chatOutboxNamespace(storageUrl);
    const database = () => `solid-offline-outbox:${namespace()}:${encodeURIComponent(webId)}`;
    const names = async () => (await idb.databases()).map(({ name }) => name);
    /** Wait until no queue cleanup is left to run. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    const live = () =>
      createOutbox({ webId, namespace: namespace(), idb: liveQueueFactory(idb) as IDBFactory });

    it("deletes the empty database a refresh after another tab's change creates", async () => {
      stubLocalStorage();
      const outbox = live();
      await outbox.ready;
      await settle();
      // Opening Chat leaves no empty queue behind either.
      expect(await names()).toEqual([]);
      const changed = new Promise<void>((resolve) => {
        const stop = outbox.on("change", () => {
          stop();
          resolve();
        });
      });
      // Another tab's purge announces its change after the discard deleted the database.
      const channel = new BroadcastChannel(database());
      channel.postMessage({ event: "change" });
      channel.close();
      await changed;
      await settle();
      expect(await names()).toEqual([]);
      outbox.close();
    });

    it("keeps nothing after a Discard in another tab, and keeps a queue it writes to", async () => {
      stubLocalStorage();
      const outbox = live();
      await outbox.ready;
      await outbox.enqueue({
        op: "write",
        url: `${storageUrl}chat/rooms/a/2026/06/01/chat.ttl`,
        body: JSON.stringify({ webId, storageUrl }),
        contentType: "application/json",
        guard: { tag: "chat.message.v1" },
      });
      await settle();
      expect(await names()).toEqual([database()]);
      await discardUnsentChat({ webId, storageUrl }, idb);
      await vi.waitFor(() => expect(outbox.pending()).toEqual([]));
      await settle();
      expect(await names()).toEqual([]);
      outbox.close();
    });

    it("gives one proxy per factory, so live queues share solid-offline's in-tab order (r11 L5)", () => {
      const factory = liveQueueFactory(idb);
      expect(factory).toBeDefined();
      expect(liveQueueFactory(idb)).toBe(factory);
      vi.stubGlobal("indexedDB", idb);
      expect(liveQueueFactory()).toBe(factory);
    });

    it("passes the factory's other members through, and needs a factory", async () => {
      const factory = liveQueueFactory(idb) as IDBFactory;
      expect(factory.cmp(1, 2)).toBe(-1);
      expect(liveQueueFactory(undefined)).toBeUndefined();
      vi.stubGlobal("indexedDB", idb);
      expect(liveQueueFactory()).toBeDefined();
      // An open of an existing database with a version is passed on as it is.
      const opening = factory.open("unrelated", 2);
      const db = await new Promise<IDBDatabase>((resolve) => {
        opening.onsuccess = () => resolve(opening.result);
      });
      expect(db.version).toBe(2);
      db.close();
      await settle();
      // Not a queue's: it is created by the caller and never deleted here.
      expect(await names()).toEqual(["unrelated"]);
    });
  });
});
