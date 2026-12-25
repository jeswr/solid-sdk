// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { leavesFolder, MailClient } from "../../src/apps/mail/lib/client";
import {
  changeList,
  documentOf,
  type KeptDocument,
  KeptDocuments,
  type Listed,
  systemFolder,
} from "../../src/apps/mail/lib/model";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { mailboxChunks } from "../fixtures/mail-mbox";

const url = "https://kept.example/mail/a/messages/one.ttl";
const document = (etag: string, text = "x"): KeptDocument => ({
  etag,
  quads: [
    DataFactory.quad(
      DataFactory.namedNode(url),
      DataFactory.namedNode("http://schema.org/text"),
      DataFactory.literal(text),
    ),
  ],
});
const LONG_AGO = new Date("2026-01-01T00:00:00Z");
function setup(listed: () => Listed[] | Promise<Listed[]> = () => [{ url, modified: LONG_AGO }]) {
  const list = vi.fn(async () => listed());
  const kept = new KeptDocuments(list);
  let version = 0;
  const read = vi.fn(async (): Promise<KeptDocument | undefined> => document(`"${++version}"`));
  return { kept, list, read, get: () => kept.get(url, read) };
}
afterEach(() => vi.restoreAllMocks());

describe("kept documents", () => {
  it("reads once, also for readers that ask together, until it is changed", async () => {
    const { kept, read, get } = setup();
    const [one, two] = await Promise.all([get(), get()]);
    expect(one).toBe(two);
    expect(await get()).toBe(one);
    expect(read).toHaveBeenCalledTimes(1);
    kept.drop(url);
    kept.drop(url);
    expect((await get())?.etag).toBe('"2"');
    kept.saved(url, document('"saved"'));
    expect((await get())?.etag).toBe('"saved"');
    // The pod didn't say which version it saved, so it is read back.
    kept.saved(url, { ...document(""), etag: null });
    expect((await get())?.etag).toBe('"3"');
  });
  it("trusts a doubtful document again when its listing is as it was", async () => {
    let modified = LONG_AGO;
    const { kept, list, read, get } = setup(() => [{ url, modified, size: 10 }]);
    await get();
    kept.doubt();
    await get();
    await get();
    expect([read.mock.calls.length, list.mock.calls.length]).toEqual([1, 2]);
    modified = new Date("2026-01-01T00:00:01Z");
    kept.doubt();
    await get();
    expect(read).toHaveBeenCalledTimes(2);
  });
  it.each<[string, () => Listed[] | Promise<Listed[]>]>([
    // Another change in the same second would not show.
    ["changed only just now", () => [{ url, modified: new Date() }]],
    ["listed without a date", () => [{ url }]],
    ["not listed", () => []],
    ["in a folder that can't be listed", () => Promise.reject(new Error("403"))],
  ])("reads a doubtful document again when it is %s", async (_name, listed) => {
    const { kept, read, get } = setup(listed);
    await get();
    kept.doubt();
    await get();
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("never keeps a read that began before a change", async () => {
    const { kept, get, read } = setup();
    let finish = (_document: KeptDocument | undefined) => {};
    read.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const early = get();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    kept.saved(url, document('"saved"'));
    finish(document('"old"'));
    expect((await early)?.etag).toBe('"old"');
    expect((await get())?.etag).toBe('"saved"');
    // The same for one that fails, or finds nothing.
    kept.drop(url);
    let fail = (_reason: Error) => {};
    read.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const failing = get();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    kept.saved(url, document('"saved again"'));
    fail(new Error("gone"));
    await expect(failing).rejects.toThrow("gone");
    expect((await get())?.etag).toBe('"saved again"');
  });
  it("uses what replaced a document while the listing was read", async () => {
    let list = (_listed: Listed[]) => {};
    let slow = false;
    const { kept, get } = setup(() =>
      slow ? new Promise((resolve) => (list = resolve)) : [{ url, modified: LONG_AGO }],
    );
    await get();
    slow = true;
    kept.doubt();
    const reading = get();
    await Promise.resolve();
    kept.saved(url, document('"saved"'));
    list([{ url, modified: LONG_AGO }]);
    expect((await reading)?.etag).toBe('"saved"');
  });
  it("keeps nothing of a read that fails or finds nothing", async () => {
    const { read, get } = setup();
    read.mockRejectedValueOnce(new Error("offline"));
    await expect(get()).rejects.toThrow("offline");
    read.mockResolvedValueOnce(undefined);
    expect(await get()).toBeUndefined();
    expect((await get())?.etag).toBe('"1"');
    expect(read).toHaveBeenCalledTimes(3);
  });
  it("lets go of what was used longest ago when it holds too much", async () => {
    const { kept } = setup(() => []);
    const big = "x".repeat(30 * 1024 * 1024);
    const reads: string[] = [];
    const read = (name: string) =>
      kept.get(url + name, async () => {
        reads.push(name);
        return document(name, big);
      });
    await read("a");
    await read("b");
    await read("a");
    await read("c");
    await read("a");
    await read("b");
    expect(reads).toEqual(["a", "b", "c", "b"]);
    // One document too large by itself is still kept, and so is one that is being read.
    let finish = (_document: KeptDocument) => {};
    const slow = kept.get(`${url}slow`, () => new Promise((resolve) => (finish = resolve)));
    const huge = async () => document("huge", big + big + big);
    await kept.get(`${url}huge`, huge);
    await kept.get(`${url}huge`, () => Promise.reject(new Error("read again")));
    finish(document("slow"));
    expect((await slow)?.etag).toBe("slow");
  });
});

describe("changes that can't be made in full", () => {
  const setup = async () => {
    const pod = createDemoPod({ root: "https://kept.example/" });
    const fetch = vi.fn(pod.fetch);
    const client = new MailClient(fetch, pod.root);
    await client.importMailbox("imported", mailboxChunks(3));
    const [message] = (await client.messagesIn("imported", "inbox" as "trash")) as [string];
    return { pod, client, fetch, message };
  };
  it("names a message once when several of its folders fail, with the first reason", async () => {
    const { client, message } = await setup();
    const gone = ["one", "two"].map((name) => `${client.root("imported")}folders/${name}.ttl#it`);
    const change = { folders: Object.fromEntries(gone.map((iri) => [iri, true])) };
    const elsewhere = "https://other.example/mail/a/messages/x.ttl#it";
    const { done, failed } = await client.change(
      new Map([message, elsewhere].map((iri) => [iri, change])),
    );
    expect(done).toEqual([]);
    expect(failed.map(({ iri }) => iri)).toEqual([elsewhere, message]);
    expect(failed[1]?.error).toMatchObject({ code: "not-found" });
  });
  it("doesn't bring back a label whose document no longer names it", async () => {
    const { pod, client, message } = await setup();
    const label = await client.createLabel("imported", "Trips");
    await pod.fetch(documentOf(label), {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "",
    });
    await expect(client.label(message, label, true)).rejects.toMatchObject({ code: "not-found" });
    await expect(client.label(message, label, false)).resolves.toBeUndefined();
  });
  it("says that the folders can't be read when the pod fails", async () => {
    const { client, fetch } = await setup();
    fetch.mockResolvedValue(new Response(null, { status: 500 }));
    await expect(client.search("imported", "x")).rejects.toMatchObject({ status: 500 });
  });
  it("shows a message that is also filed under an address that is no folder", async () => {
    const { client, message } = await setup();
    const loaded = await client.store.load(documentOf(message));
    loaded.mailbox.message(message).folderIris.add("https://other.example/somewhere");
    await client.store.save(loaded);
    expect(await client.search("imported", "in:inbox")).toMatchObject([{ count: 3 }]);
  });
  it("finds a conversation with the messages of it that are in no folder", async () => {
    const { pod, client, message } = await setup();
    const { mailbox } = await client.store.load(documentOf(message));
    for (const folder of mailbox.message(message).folderIris)
      await changeList(client.store, client.root("imported"), folder, [message], false);
    const [found] = await new MailClient(pod.fetch, pod.root).search("imported", "in:inbox");
    expect(found).toMatchObject({ count: 3 });
  });
  it("leaves an unsent draft's folders alone, except to take it out of Drafts", async () => {
    const { client } = await setup();
    const label = await client.createLabel("imported", "Trips");
    const draft = await client.saveDraft("imported", {
      to: [],
      cc: [],
      subject: "Plans",
      text: "",
    });
    expect(await client.filed(draft.iri)).toMatchObject([{ iri: draft.iri, draft: true }]);
    await client.label(draft.iri, label, true);
    expect(await client.search("imported", "label:trips")).toEqual([]);
    await client.label(draft.iri, systemFolder(client.root("imported"), "drafts"), false);
    expect(await client.search("imported", "in:drafts")).toEqual([]);
  });
  it("knows which moves take mail out of the folder that is open", () => {
    expect(leavesFolder("trash", "trash")).toBe(false);
    expect(leavesFolder("trash")).toBe(true);
    expect(leavesFolder("archive", "inbox")).toBe(true);
    expect(leavesFolder("archive", "starred")).toBe(false);
  });
});

describe("the mail store with kept documents", () => {
  const setup = async () => {
    const pod = createDemoPod({ root: "https://kept.example/" });
    const fetch = vi.fn(pod.fetch);
    const client = new MailClient(fetch, pod.root);
    await client.importMailbox("imported", mailboxChunks(5));
    client.store.keep();
    client.store.keep();
    return { pod, client, fetch, root: client.root("imported") };
  };
  it("saves from a kept copy, and on the newer version when that copy is outdated", async () => {
    const { client, root, pod } = await setup();
    const inbox = systemFolder(root, "inbox");
    const [first, second] = await client.messagesIn("imported", "inbox" as "trash");
    const elsewhere = new MailClient(pod.fetch, pod.root);
    await client.store.recall(documentOf(inbox));
    await changeList(elsewhere.store, root, inbox, [first as string], false);
    // The kept list still has both. Taking off the second must not bring back the first.
    await changeList(client.store, root, inbox, [second as string], false);
    expect(await elsewhere.messagesIn("imported", "inbox" as "trash")).toHaveLength(3);
    // Already changed according to a copy that is wrong: it is looked at again before believing it.
    await changeList(elsewhere.store, root, inbox, [second as string], true);
    await changeList(client.store, root, inbox, [second as string], false);
    expect(await elsewhere.messagesIn("imported", "inbox" as "trash")).toHaveLength(3);
  });
  it("shares no copy of a missing document, or of one stored under its older name", async () => {
    const { pod, client, root } = await setup();
    const missing = `${root}folders/system%3Aspam.ttl`;
    expect(await client.store.recall(missing, true)).toMatchObject({ exists: false });
    await expect(client.store.recall(missing)).rejects.toMatchObject({ code: "not-found" });
    await expect(
      Promise.all([client.store.quads(missing), client.store.quads(missing)]),
    ).rejects.toMatchObject({ code: "not-found" });
    const both = await Promise.all([
      client.store.recall(missing, true),
      client.store.recall(missing, true),
    ]);
    expect(both.map(({ exists }) => exists)).toEqual([false, false]);
    const inbox = `${root}folders/system%3Ainbox.ttl`;
    const body = (await (await pod.fetch(inbox)).text()).replaceAll("system%3A", "system:");
    await pod.fetch(inbox, { method: "DELETE" });
    const older = inbox.replace("%3A", ":");
    await pod.fetch(older, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    client.store.changed(inbox);
    await client.store.list(new URL(".", inbox).href);
    expect((await client.store.recall(inbox)).url).toBe(older);
    expect([...(await client.store.quads(inbox))].length).toBeGreaterThan(5);
  });
  it("reads again what a folder's listing says nothing about", async () => {
    const { client, root, fetch, pod } = await setup();
    const inbox = documentOf(systemFolder(root, "inbox"));
    fetch.mockImplementation(async (input, init) =>
      String(input).endsWith("/folders/")
        ? new Response("", { headers: { "content-type": "text/turtle" } })
        : pod.fetch(input, init),
    );
    await client.store.recall(inbox);
    client.store.doubt();
    fetch.mockClear();
    await client.store.recall(inbox);
    expect(fetch.mock.calls.map(([input]) => String(input))).toContain(inbox);
  });
  it("doesn't trust its copy after a save whose answer was lost", async () => {
    const { client, root, fetch, pod } = await setup();
    const inbox = systemFolder(root, "inbox");
    const loaded = await client.store.recall(documentOf(inbox));
    loaded.mailbox.folder(inbox).title = "Post";
    fetch.mockImplementation(async (input, init) => {
      const response = await pod.fetch(input, init);
      if (init?.method === "PUT") throw new TypeError("Failed to fetch");
      return response;
    });
    await expect(client.store.save(loaded)).rejects.toMatchObject({ code: "http" });
    expect((await client.store.recall(documentOf(inbox))).mailbox.folder(inbox).title).toBe("Post");
  });
});
