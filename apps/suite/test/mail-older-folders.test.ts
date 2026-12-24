// AUTHORED-BY Claude Opus 5.6
/**
 * Mail imported before system folders were named `system%3A…` lists them with a literal colon. It
 * must open as before, and new changes must land in the same folders.
 */
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { MailboxDataset, MailStore, serialiseToTurtle } from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT } from "../src/lib/demo-pod/seed";
import { mailboxChunks } from "./fixtures/mail-mbox";
import { inArchive } from "./mail/helpers";

const account = "imported";

/** Imports with today's names, then moves every system folder back to the older spelling. */
async function olderMailbox() {
  const written = createDemoPod({ root: DEMO_ROOT });
  await new MailClient(written.fetch, DEMO_ROOT).importMailbox(account, mailboxChunks(12), {
    mintId: () => "fallback",
  });
  const pod = createDemoPod({ root: DEMO_ROOT });
  const older = (text: string) => text.replaceAll("system%3A", "system:");
  const copy = async (url: string): Promise<void> => {
    const response = await written.fetch(url);
    const body = await response.text();
    if (!url.endsWith("/")) {
      const put = await pod.fetch(older(url), {
        method: "PUT",
        headers: { "content-type": response.headers.get("content-type") ?? "text/turtle" },
        body: older(body),
      });
      expect(put.ok).toBe(true);
      return;
    }
    for (const child of await new MailStore(written.fetch, DEMO_ROOT).list(url)) await copy(child);
  };
  await copy(`${DEMO_ROOT}mail/`);
  const requests: string[] = [];
  const client = new MailClient(async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    requests.push(`${method} ${input instanceof Request ? input.url : String(input)}`);
    return pod.fetch(input, init);
  }, DEMO_ROOT);
  const folder = (key: string) => folderIriFromKey(client.root(account), key);
  return { pod, client, folder, requests };
}

it("opens the Inbox before and after the folders are listed", async () => {
  const { client, folder } = await olderMailbox();
  const before = await client.threads(account, folder("inbox"));
  expect(before.total).toBeGreaterThan(0);
  const folders = await client.folders(account);
  expect(folders.filter((row) => row.key === "inbox")).toHaveLength(1);
  expect(folders.find((row) => row.key === "inbox")).toMatchObject({
    iri: folder("inbox"),
    total: 12,
  });
  expect((await client.threads(account, folder("inbox"))).total).toBe(before.total);
});

it("archives into one set of folders and writes the Inbox where it already is", async () => {
  const { client, folder, requests } = await olderMailbox();
  const [row] = (await client.threads(account, folder("inbox"))).items;
  const thread = await client.thread(row?.iri as string);
  const iris = thread.messages.map((message) => message.iri);
  expect((await client.file(inArchive(iris))).failed).toEqual([]);
  const folders = await client.folders(account);
  expect(folders.filter((entry) => entry.key === "inbox")).toHaveLength(1);
  expect(folders.find((entry) => entry.key === "inbox")?.total).toBe(12 - iris.length);
  expect(folders.find((entry) => entry.key === "archive")?.total).toBe(iris.length);
  expect(requests.filter((line) => /^PUT .*inbox\.ttl$/.test(line))).not.toContainEqual(
    expect.stringContaining("%3A"),
  );
});

it("never asks for the older address when no folder uses it", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const asked: string[] = [];
  const client = new MailClient(async (input, init) => {
    asked.push(input instanceof Request ? input.url : String(input));
    return pod.fetch(input, init);
  }, DEMO_ROOT);
  await client.threads(account, folderIriFromKey(client.root(account), "inbox"));
  await client.importMailbox(account, mailboxChunks(2), { mintId: () => "fallback" });
  // Community Solid Server answers it with 401, which would look like a lost sign-in.
  expect(asked.filter((url) => url.includes("system:"))).toEqual([]);
});

it("does not start a second Inbox when the folders cannot be listed", async () => {
  const { pod, folder } = await olderMailbox();
  const failing = new MailClient(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.endsWith("/folders/") ? new Response(null, { status: 503 }) : pod.fetch(input, init);
  }, DEMO_ROOT);
  const healthy = new MailClient(pod.fetch, DEMO_ROOT);
  const [row] = (await healthy.threads(account, folder("inbox"))).items;
  const iris = (await healthy.thread(row?.iri as string)).messages.map((message) => message.iri);
  expect((await failing.file(inArchive(iris))).done).toEqual([]);
  const after = await new MailClient(pod.fetch, DEMO_ROOT).folders(account);
  expect(after.find((entry) => entry.key === "inbox")?.total).toBe(12);
});

it("joins an Inbox kept under both names, and stays joined", async () => {
  const { pod, folder } = await olderMailbox();
  const inbox = folder("inbox");
  const older = inbox.replace("%3A", ":").replace("#it", "");
  const [row] = (await new MailClient(pod.fetch, DEMO_ROOT).threads(account, inbox)).items;
  const thread = await new MailClient(pod.fetch, DEMO_ROOT).thread(row?.iri as string);
  const iris = thread.messages.map((message) => message.iri);
  // A mail connector that already uses the current name has filed one message there.
  const mailbox = new MailboxDataset(new Store(), DataFactory);
  const current = mailbox.createFolder(inbox);
  current.title = "Inbox";
  current.addMessage(iris[0] as string);
  const put = await pod.fetch(inbox.replace("#it", ""), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: serialiseToTurtle(mailbox),
  });
  expect(put.ok).toBe(true);
  const client = new MailClient(pod.fetch, DEMO_ROOT);
  const inboxOf = async (reader: MailClient) =>
    (await reader.folders(account)).filter((entry) => entry.key === "inbox");
  expect(await inboxOf(client)).toMatchObject([{ total: 12, title: "Inbox" }]);
  expect((await client.file(inArchive(iris))).failed).toEqual([]);
  expect((await pod.fetch(older)).status).toBe(404);
  expect(await inboxOf(new MailClient(pod.fetch, DEMO_ROOT))).toMatchObject([
    { total: 12 - iris.length },
  ]);
});

/** One system folder kept as raw documents, with a way to answer some requests differently. */
async function folderPair() {
  const folders = `${DEMO_ROOT}mail/${account}/folders/`;
  const current = `${folders}system%3Ainbox.ttl`;
  const older = `${folders}system:inbox.ttl`;
  const pod = createDemoPod({ root: DEMO_ROOT });
  const put = async (url: string, messages: string[] | undefined) => {
    const mailbox = new MailboxDataset(new Store(), DataFactory);
    if (messages) {
      const folder = mailbox.createFolder(`${url}#it`);
      folder.title = "Inbox";
      for (const message of messages) folder.addMessage(message);
    }
    const response = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: serialiseToTurtle(mailbox),
    });
    expect(response.ok).toBe(true);
  };
  let answer: (method: string, url: string) => Response | Promise<Response> | undefined = () =>
    undefined;
  const store = new MailStore(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    return (await answer(method, url)) ?? pod.fetch(input, init);
  }, DEMO_ROOT);
  const messages = (loaded: { mailbox: MailboxDataset }) =>
    [...(loaded.mailbox.findFolder(`${current}#it`)?.messageIris ?? [])].sort();
  return {
    pod,
    store,
    folders,
    current,
    older,
    put,
    messages,
    answerWith: (next: typeof answer) => {
      answer = next;
    },
  };
}
const one = `${DEMO_ROOT}mail/${account}/messages/one.ttl#it`;
const two = `${DEMO_ROOT}mail/${account}/messages/two.ttl#it`;

it("keeps the older folder's mail when the current document does not describe the folder", async () => {
  const { pod, store, folders, current, older, put, messages } = await folderPair();
  await put(older, [one]);
  await put(current, undefined);
  await store.list(folders);
  const loaded = await store.load(current);
  expect(messages(loaded)).toEqual([one]);
  await store.save(loaded);
  expect((await pod.fetch(older)).status).toBe(404);
  expect(messages(await new MailStore(pod.fetch, DEMO_ROOT).load(current))).toEqual([one]);
});

it("follows a folder that another app renames or removes after it was listed", async () => {
  const { pod, store, folders, current, older, put, messages } = await folderPair();
  await put(older, [one]);
  await put(current, [two]);
  await store.list(folders);
  await pod.fetch(older, { method: "DELETE" });
  expect(messages(await store.load(current))).toEqual([two]);

  await put(older, [one]);
  await pod.fetch(current, { method: "DELETE" });
  await store.list(folders);
  await pod.fetch(older, { method: "DELETE" });
  await put(current, [two]);
  expect(messages(await store.load(current))).toEqual([two]);

  await pod.fetch(current, { method: "DELETE" });
  await expect(store.load(current)).rejects.toMatchObject({ code: "not-found" });
});

it("leaves an older folder in place when the server gives it no validator", async () => {
  const { pod, store, folders, current, older, put, messages, answerWith } = await folderPair();
  await put(older, [one]);
  await put(current, [two]);
  await store.list(folders);
  answerWith(async (method, url) => {
    if (method !== "GET" || url !== older) return undefined as never;
    const response = await pod.fetch(url);
    const headers = new Headers(response.headers);
    headers.delete("etag");
    return new Response(await response.text(), { headers });
  });
  const loaded = await store.load(current);
  expect(messages(loaded)).toEqual([one, two]);
  await store.save(loaded);
  expect((await pod.fetch(older)).ok).toBe(true);
});

it("says so when the older folder cannot be removed, and allows for one changed meanwhile", async () => {
  const { store, folders, current, older, put, answerWith } = await folderPair();
  await put(older, [one]);
  await put(current, [two]);
  await store.list(folders);
  answerWith((method) => (method === "DELETE" ? new Response(null, { status: 500 }) : undefined));
  await expect(store.save(await store.load(current))).rejects.toMatchObject({ status: 500 });
  answerWith((method) => (method === "DELETE" ? new Response(null, { status: 412 }) : undefined));
  const loaded = await store.load(current);
  await store.save(loaded);
  expect(loaded.older).toBeUndefined();
});

it("does not take a lost connection for a missing folder", async () => {
  const { store, folders, current, answerWith } = await folderPair();
  answerWith((_method, url) =>
    url === folders ? Promise.reject(new TypeError("Failed to fetch")) : undefined,
  );
  await expect(store.load(current, true)).rejects.toThrow();
});
