// AUTHORED-BY Claude Fable 5.2
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { documentOf } from "../src/apps/mail/lib/model";
import { DCT, Predicates, XSD } from "../src/apps/mail/lib/model/vocab";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { mailboxFixture } from "./fixtures/mail-mbox";
import { inArchive } from "./mail/helpers";

const { namedNode, literal, quad } = DataFactory;
const storage = "https://alice.demo.pod/";
const me = `${storage}profile/card#me`;
const account = "personal";
/** The fixture's messages, one mbox each. */
const letters = (count: number) =>
  mailboxFixture(count)
    .split(/^(?=From sender@example\.org )/m)
    .filter(Boolean);
async function* bytes(text: string): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(text);
}
function setup(wrap: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch = (f) => f) {
  const pod = createDemoPod({ root: storage });
  const client = new MailClient(vi.fn(wrap(pod.fetch)), storage, me, "demo");
  return { pod, client, root: client.root(account) };
}
type Raw = { add(q: unknown): unknown; delete(q: unknown): unknown };

it("loads each message document once for a folder page, so a save between loads cannot blank a row", async () => {
  const gets = new Map<string, number>();
  let rewrite: ((url: string) => Promise<void>) | undefined;
  const { pod, client, root } = setup((fetch) => async (input, init) => {
    const url = String(input);
    const response = await fetch(input, init);
    if ((init?.method ?? "GET") === "GET" && url.includes("/messages/")) {
      gets.set(url, (gets.get(url) ?? 0) + 1);
      // Another writer saves the document right after it was read (an autosave, say).
      const change = rewrite;
      rewrite = undefined;
      await change?.(url);
    }
    return response;
  });
  await client.importMailbox(account, bytes(letters(1)[0] as string));
  const inbox = folderIriFromKey(root, "inbox");
  const before = (await client.threads(account, inbox)).items[0];
  expect(before?.subject).toBe("Garden plans 1");
  gets.clear();
  const other = new MailClient(pod.fetch, storage, me, "demo");
  rewrite = async (url) => {
    await other.store.mutate(url, (box) => {
      for (const message of box.messages) message.subjectLine = "Edited meanwhile";
    });
  };
  const row = (await client.threads(account, inbox)).items[0];
  // Two copies of the document would hold two subjects, which the model reads as none.
  expect(row?.subject).toBe("Garden plans 1");
  expect(row?.latest).toEqual(before?.latest);
  expect([...gets.values()]).toEqual([1]);
});

it("keeps a thread title the model cannot read when a reply is imported", async () => {
  const { client, root } = setup();
  const [first, reply] = letters(2) as [string, string];
  await client.importMailbox(account, bytes(first));
  const inbox = folderIriFromKey(root, "inbox");
  const thread = (await client.threads(account, inbox)).items[0]?.iri as string;
  const subject = namedNode(thread);
  const title = namedNode(Predicates.title);
  // Another client retitled the thread with a language tag, which the generated getter refuses.
  await client.store.mutate(documentOf(thread), (box) => {
    const raw = box as unknown as Raw;
    raw.delete(quad(subject, title, literal("Garden plans 1")));
    raw.add(quad(subject, title, literal("Projet jardin", "fr")));
  });
  expect(
    (await client.store.load(documentOf(thread))).mailbox.thread(thread).title,
  ).toBeUndefined();
  await client.importMailbox(account, bytes(reply));
  const stored = (await client.store.load(documentOf(thread))).mailbox;
  expect(stored.thread(thread).size).toBe(2);
  expect([...stored.match(subject, title, undefined)].map((q) => q.object)).toEqual([
    literal("Projet jardin", "fr"),
  ]);
});

it("keeps a thread creation time the model cannot read when a draft is sent", async () => {
  const { client } = setup();
  const saved = await client.saveDraft(account, {
    to: ["bob@example.org"],
    cc: [],
    subject: "Plans",
    text: "See you Saturday.",
  });
  const draft = await client.draft(saved.iri);
  const subject = namedNode(draft.thread);
  const created = namedNode(Predicates.created);
  expect(Predicates.created).toBe(`${DCT}created`);
  const day = literal("2026-01-01", namedNode(`${XSD}date`));
  await client.store.mutate(documentOf(draft.thread), (box) => {
    const raw = box as unknown as Raw;
    for (const q of [...box.match(subject, created, undefined)]) raw.delete(q);
    raw.add(quad(subject, created, day));
  });
  const etag = (await client.store.load(documentOf(saved.iri))).etag;
  await client.sendDemo(saved.iri, etag);
  const stored = (await client.store.load(documentOf(draft.thread))).mailbox;
  expect([...stored.match(subject, created, undefined)].map((q) => q.object)).toEqual([day]);
});

it("leaves an unsent draft out of archive, whatever the caller passes (M4)", async () => {
  const { pod, client, root } = setup();
  await client.importMailbox(account, bytes(letters(1)[0] as string));
  const inbox = folderIriFromKey(root, "inbox");
  const thread = (await client.threads(account, inbox)).items[0]?.iri as string;
  const received = (await client.thread(thread)).messages[0]?.iri as string;
  const draft = await client.saveDraft(account, {
    to: ["bob@example.org"],
    cc: [],
    subject: "Re: Garden plans 1",
    text: "Soon.",
    inReplyTo: received,
  });
  const etag = async () => (await pod.fetch(documentOf(draft.iri))).headers.get("etag");
  const before = await etag();
  // The whole conversation, draft included, as a caller without the UI's filter would send it.
  const result = await client.file(inArchive([received, draft.iri]));
  expect(result).toEqual({ done: [received, draft.iri], failed: [] });
  expect(await etag()).toBe(before);
  const view = await client.thread((await client.draft(draft.iri)).thread);
  const labels = (iri: string) => view.messages.find((message) => message.iri === iri)?.labels;
  expect(labels(draft.iri)).toEqual([folderIriFromKey(root, "drafts")]);
  expect(labels(received)).toContain(folderIriFromKey(root, "archive"));
  expect(labels(received)).not.toContain(inbox);
  const archived = await client.threads(account, folderIriFromKey(root, "archive"));
  expect(archived.total).toBe(1);
  // The open compose tab's version is still current.
  await expect(
    client.saveDraft(account, { to: [], cc: [], subject: "x", text: "y" }, draft),
  ).resolves.toBeDefined();
});

it("leaves an unsent draft out of labels and stars, whatever the caller passes", async () => {
  const { pod, client, root } = setup();
  const draft = await client.saveDraft(account, {
    to: ["bob@example.org"],
    cc: [],
    subject: "Plans",
    text: "Soon.",
  });
  const label = await client.createLabel(account, "Garden");
  const etag = async () => (await pod.fetch(documentOf(draft.iri))).headers.get("etag");
  const before = await etag();
  await client.label(draft.iri, label, true);
  await client.star(draft.iri, true);
  expect(await etag()).toBe(before);
  expect((await client.threads(account, label)).total).toBe(0);
  const view = await client.thread((await client.draft(draft.iri)).thread);
  expect(view.messages[0]?.labels).toEqual([folderIriFromKey(root, "drafts")]);
  // Once sent, the same message takes labels again.
  const sent = await client.sendDemo(draft.iri, before);
  await client.label(sent.iri, label, true);
  expect((await client.threads(account, label)).total).toBe(1);
});
