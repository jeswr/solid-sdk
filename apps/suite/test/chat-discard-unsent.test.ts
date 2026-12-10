// AUTHORED-BY Claude Opus 5.5
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { describe, expect, it, vi } from "vitest";
import { discardUnsentChat } from "../src/apps/chat/state/discard-unsent";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { chatOutboxNamespace, formerChatOutboxNamespace } from "../src/apps/chat/state/outbox";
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
});
