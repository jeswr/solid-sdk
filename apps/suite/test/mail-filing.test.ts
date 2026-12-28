// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, assert, expect, it, vi } from "vitest";
import {
  composeHref,
  emailAppLink,
  folderIriFromKey,
  MAILTO_LIMIT,
  MailClient,
  mailErrorMessage,
  type Placement,
  placesOf,
} from "../src/apps/mail/lib/client";
import { deleteMessages, documentOf, MailError, type Place } from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://filing.example/";
const account = "personal";
const source = (id: string, subject: string, extra = "") =>
  [
    "From sender@example.org Thu Jan 01 00:00:00 2026",
    `Message-ID: <${id}@example.org>`,
    "Delivered-To: sam@example.net",
    "From: Mira Vale <mira@example.org>",
    "To: Sam Owner <sam@example.net>",
    "Date: Sun, 01 Mar 2026 10:00:00 GMT",
    `Subject: ${subject}`,
    extra,
    "",
    "Who waters on Thursday?",
    "",
  ]
    .filter((line, index) => line || index > 7)
    .join("\n");
const ATTACHED = [
  "From sender@example.org Thu Jan 01 00:00:00 2026",
  "Message-ID: <file@example.org>",
  "From: Mira Vale <mira@example.org>",
  "To: Sam Owner <sam@example.net>",
  "Date: Sun, 01 Mar 2026 10:00:00 GMT",
  "Subject: Plan",
  "X-Gmail-Labels: Inbox,Garden",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="b"',
  "",
  "--b",
  "Content-Type: text/plain",
  "",
  "See the plan",
  "--b",
  "Content-Type: text/plain",
  'Content-Disposition: attachment; filename="plan.txt"',
  "",
  "beans",
  "--b--",
  "",
].join("\n");

afterEach(() => vi.restoreAllMocks());
async function setup(...messages: string[]) {
  const pod = createDemoPod({ root });
  const client = new MailClient(pod.fetch, root, `${root}profile/card#me`, "solid");
  async function* chunks() {
    yield new TextEncoder().encode(messages.join("\n"));
  }
  expect((await client.importMailbox(account, chunks())).failed).toBe(0);
  const folder = (key: string) => folderIriFromKey(client.root(account), key);
  const list = async (key: string) => (await client.threads(account, folder(key))).items;
  const labels = async (iri: string) =>
    (await client.thread(iri)).messages.flatMap((message) => message.labels);
  const count = async (key: string) =>
    (await client.folders(account)).find((entry) => entry.key === key)?.total;
  return { pod, client, folder, list, labels, count };
}
const all = (iris: string[], ...places: Place[]): Placement => iris.map((iri) => ({ iri, places }));
function firstOf<T>(items: readonly T[]): T {
  const [first] = items;
  assert.isDefined(first);
  return first;
}

it("shows mail in Trash or Spam only there, keeps its labels, and puts it back", async () => {
  const { client, folder, list, count } = await setup(
    source("a", "Rota", "X-Gmail-Labels: Inbox,Garden"),
    source("b", "Prize", "X-Gmail-Labels: Inbox"),
  );
  const rows = await list("inbox");
  const iriOf = async (subject: string) => {
    const row = rows.find((row) => row.subject === subject);
    assert.isDefined(row);
    return firstOf((await client.thread(row.iri)).messages).iri;
  };
  const [rota, prize] = [await iriOf("Rota"), await iriOf("Prize")];
  const garden = "label:Garden";
  expect(await client.file([...all([rota], "trash"), ...all([prize], "spam")])).toEqual({
    done: [rota, prize],
    failed: [],
  });
  expect(await list("inbox")).toEqual([]);
  expect(await list(garden)).toEqual([]);
  expect([await count("inbox"), await count(garden), await count("trash")]).toEqual([0, 0, 1]);
  expect((await list("trash")).map((row) => row.subject)).toEqual(["Rota"]);
  expect((await list("spam")).map((row) => row.subject)).toEqual(["Prize"]);
  expect(await client.search(account, "Thursday")).toEqual([]);
  expect(await client.folderSample(account, [garden, "trash"], 10)).toEqual([]);
  expect(firstOf((await client.thread(firstOf(rows).iri)).messages).labels).not.toContain(
    folder("inbox"),
  );
  await client.file(all([rota], "inbox"));
  expect((await list("inbox")).map((row) => row.subject)).toEqual(["Rota"]);
  expect((await list(garden)).map((row) => row.subject)).toEqual(["Rota"]);
  expect(await list("trash")).toEqual([]);
});

it("finishes an interrupted move when it is repeated, and says when a list keeps changing", async () => {
  const { client, folder, list, labels } = await setup(
    source("a", "Rota", "X-Gmail-Labels: Inbox"),
  );
  const row = firstOf(await list("inbox"));
  const iri = firstOf((await client.thread(row.iri)).messages).iri;
  const save = client.store.save.bind(client.store);
  const inbox = documentOf(folder("inbox"));
  vi.spyOn(client.store, "save").mockImplementation((doc, dataset) =>
    doc.url === inbox ? Promise.reject(new MailError("conflict", 412)) : save(doc, dataset),
  );
  expect((await client.file(all([iri], "trash"))).failed).toHaveLength(1);
  vi.restoreAllMocks();
  // The message is in Trash, but Inbox still lists it. It is not shown there, and a repeat clears it.
  expect(await list("inbox")).toEqual([]);
  expect((await client.file(all([iri], "trash"))).failed).toEqual([]);
  const stored = await client.store.load(inbox);
  expect([...stored.mailbox.folder(folder("inbox")).messageIris]).toEqual([]);
  expect(await labels(row.iri)).toEqual([folder("trash")]);
  // One other change is absorbed; one after every attempt is reported.
  let conflicts = 1;
  const change = vi.spyOn(client.store, "save").mockImplementation((doc, dataset) => {
    if (doc.url === documentOf(iri) && conflicts-- > 0)
      return Promise.reject(new MailError("conflict", 412));
    return save(doc, dataset);
  });
  expect((await client.file(all([iri], "inbox"))).failed).toEqual([]);
  conflicts = 99;
  expect((await client.file(all([iri], "spam"))).failed).toHaveLength(1);
  change.mockRestore();
  vi.spyOn(client.store, "load").mockRejectedValue(new MailError("forbidden", 403));
  expect((await client.file(all([iri], "spam"))).failed).toMatchObject([
    { error: { code: "forbidden" } },
  ]);
});

it("leaves an unsent draft in Drafts and refuses a message that isn't there", async () => {
  const { client, list } = await setup();
  const fields = { to: [], cc: [], subject: "Later", text: "" };
  const draft = await client.saveDraft(account, fields);
  await client.file(all([draft.iri], "trash"));
  expect(await list("drafts")).toHaveLength(1);
  expect(await list("trash")).toEqual([]);
  const other = draft.iri.replace("#it", "#other");
  expect((await client.file(all([other], "trash"))).failed).toMatchObject([
    { error: { code: "not-found" } },
  ]);
});

it("deletes mail in Trash for good with its own files, and nothing else", async () => {
  const { pod, client, folder, list, count } = await setup(ATTACHED);
  const row = firstOf(await list("inbox"));
  const message = firstOf((await client.thread(row.iri)).messages);
  const file = firstOf(message.attachments).url;
  const eml = message.iri.replace(".ttl#it", ".eml");
  await pod.fetch(eml, { method: "PUT", headers: { "content-type": "message/rfc822" }, body: "x" });
  const elsewhere = `${root}drive/keep.txt`;
  await pod.fetch(elsewhere, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "x",
  });
  await client.store.mutate(documentOf(message.iri), (box) => {
    const stored = box.message(message.iri);
    stored.encoding = eml;
    // A message document can name any address; only files stored for it may go.
    stored.attachments.add(elsewhere);
    stored.attachments.add(`${file}/../../../../profile/card`);
    stored.folderIris.add(`${root}elsewhere/folder.ttl#it`);
  });
  const status = async (url: string) => (await pod.fetch(url)).status;
  // Mail that isn't in the place being emptied is never deleted.
  expect(await client.deleteForever([message.iri], "trash")).toMatchObject({
    failed: [],
    deleted: 0,
  });
  for (const url of [message.iri, file, eml].map(documentOf)) expect(await status(url)).toBe(200);
  await client.file(all([message.iri], "trash"));
  expect(await client.messagesIn(account, "trash")).toEqual([message.iri]);
  expect(await client.messagesIn(account, "spam")).toEqual([]);
  expect(await client.deleteForever([message.iri], "spam")).toMatchObject({ deleted: 0 });
  expect(await status(documentOf(message.iri))).toBe(200);
  expect(await client.deleteForever([message.iri], "trash")).toMatchObject({
    failed: [],
    deleted: 1,
  });
  for (const url of [message.iri, file, eml, row.iri].map(documentOf))
    expect(await status(url)).toBe(404);
  expect(await status(elsewhere)).toBe(200);
  expect(await count("trash")).toBe(0);
  const label = await client.store.load(documentOf(folder("label:Garden")));
  expect([...label.mailbox.folder(folder("label:Garden")).messageIris]).toEqual([]);
  // Deleting again after a failure part way is harmless.
  expect((await client.deleteForever([message.iri], "trash")).failed).toEqual([]);
  const { failed, gone } = await deleteMessages(
    client.store,
    client.root(account),
    [row.iri],
    "trash",
    vi.fn(),
  );
  expect(gone).toEqual([]);
  expect(failed).toMatchObject([{ iri: row.iri, error: { message: "Invalid mail resource" } }]);
});

it("takes one message out of a conversation that has others, through a concurrent change", async () => {
  const { client, list } = await setup(
    source("a", "Rota", "X-Gmail-Labels: Inbox"),
    source("b", "Re: Rota", "In-Reply-To: <a@example.org>\nX-Gmail-Labels: Inbox"),
  );
  const row = firstOf(await list("inbox"));
  const [first, second] = (await client.thread(row.iri)).messages.map((message) => message.iri);
  await client.file(all([first as string], "spam"));
  const save = client.store.save.bind(client.store);
  let conflicts = 1;
  const change = vi
    .spyOn(client.store, "save")
    .mockImplementation((doc, dataset) =>
      doc.url === documentOf(row.iri) && conflicts-- > 0
        ? Promise.reject(new MailError("conflict", 412))
        : save(doc, dataset),
    );
  expect((await client.deleteForever([first as string], "spam")).failed).toEqual([]);
  expect((await client.thread(row.iri)).messages.map((message) => message.iri)).toEqual([second]);
  await client.file(all([second as string], "trash"));
  conflicts = 99;
  change.mockClear();
  vi.spyOn(client, "binaryFetch");
  // A message whose conversation is gone, or that never had one, is still deleted.
  await client.store.mutate(documentOf(second as string), (box) => {
    box.message(second as string).partOfThread = `${client.root(account)}threads/gone.ttl#it`;
  });
  expect((await client.deleteForever([second as string], "trash")).failed).toEqual([]);
});

it("says when a conversation keeps changing, and clears everything else of the message", async () => {
  const { client, list } = await setup(
    source("a", "Rota", "X-Gmail-Labels: Inbox"),
    source("b", "Re: Rota", "In-Reply-To: <a@example.org>\nX-Gmail-Labels: Inbox"),
  );
  const row = firstOf(await list("inbox"));
  const [iri, other] = (await client.thread(row.iri)).messages.map((message) => message.iri) as [
    string,
    string,
  ];
  await client.file(all([iri, other], "trash"));
  const save = client.store.save.bind(client.store);
  const change = vi
    .spyOn(client.store, "save")
    .mockImplementation((doc, dataset) =>
      doc.url === documentOf(row.iri)
        ? Promise.reject(new MailError("conflict", 412))
        : save(doc, dataset),
    );
  expect((await client.deleteForever([iri], "trash")).failed).toHaveLength(1);
  expect(await client.messagesIn(account, "trash")).toEqual([other]);
  change.mockRestore();
  await client.store.mutate(documentOf(other), (box) => {
    box.message(other).partOfThread = undefined;
    // Another app's message may have no original stored beside it either.
    box.message(other).encoding = undefined;
  });
  expect((await client.deleteForever([other], "trash")).failed).toEqual([]);
  expect(await client.messagesIn(account, "trash")).toEqual([]);
});

it("keeps the files of a message that is put back while it is being deleted", async () => {
  const { pod, client, folder, list } = await setup(ATTACHED);
  const row = firstOf(await list("inbox"));
  const message = firstOf((await client.thread(row.iri)).messages);
  await client.file(all([message.iri], "trash"));
  const elsewhere = new MailClient(pod.fetch, root);
  const load = client.store.load.bind(client.store);
  let restored = false;
  vi.spyOn(client.store, "load").mockImplementation(async (url, create) => {
    const loaded = await load(url, create);
    if (url === documentOf(message.iri) && !restored) {
      restored = true;
      await elsewhere.file(all([message.iri], "inbox"));
    }
    return loaded;
  });
  expect((await client.deleteForever([message.iri], "trash")).failed).toMatchObject([
    { error: { code: "conflict" } },
  ]);
  expect((await elsewhere.threads(account, folder("inbox"))).total).toBe(1);
  // These used to go before the message's own document was even tried.
  assert.isDefined(message.originalUrl);
  for (const url of [firstOf(message.attachments).url, message.originalUrl])
    expect((await pod.fetch(url)).status).toBe(200);
  expect((await elsewhere.thread(row.iri)).messages).toHaveLength(1);
});

it("files a Gmail export's spam in Spam, and shows a Spam label of older imports there too", async () => {
  const { pod, client, folder, count, list } = await setup(
    source("a", "Prize", "X-Gmail-Labels: Spam"),
  );
  const spamFolders = async (reader: MailClient) =>
    (await reader.folders(account)).filter((entry) => entry.title === "Spam");
  expect(await spamFolders(client)).toMatchObject([{ key: "spam", total: 1 }]);
  expect(await client.search(account, "Thursday")).toEqual([]);
  // The same mailbox as an older import wrote it: spam under a label of that name.
  const spam = documentOf(folder("spam"));
  const label = spam.replace("system%3Aspam", "Spam");
  const iri = firstOf(await client.messagesIn(account, "spam"));
  for (const [from, to] of [
    [documentOf(iri), documentOf(iri)],
    [spam, label],
  ] as const) {
    const body = (await (await pod.fetch(from)).text()).replaceAll("system%3Aspam", "Spam");
    const headers = { "content-type": "text/turtle" };
    expect((await pod.fetch(to, { method: "PUT", headers, body })).ok).toBe(true);
  }
  await pod.fetch(spam, { method: "DELETE" });
  const later = new MailClient(pod.fetch, root);
  expect(await spamFolders(later)).toMatchObject([{ key: "spam", total: 1 }]);
  expect((await later.threads(account, folder("spam"))).total).toBe(1);
  expect(await later.search(account, "Thursday")).toEqual([]);
  expect((await later.file(all([iri], "inbox"))).failed).toEqual([]);
  expect(await later.messagesIn(account, "spam")).toEqual([]);
  expect((await list("inbox")).map((row) => row.subject)).toEqual(["Prize"]);
  expect(await count("spam")).toBe(0);
});

it("says the storage can't be reached when the connection drops during a change", async () => {
  const pod = createDemoPod({ root });
  const client = new MailClient(async (input, init) => {
    if (init?.method && init.method !== "GET") throw new TypeError("Failed to fetch");
    return pod.fetch(input, init);
  }, root);
  const fields = { to: [], cc: [], subject: "Later", text: "" };
  const failure = await client.saveDraft(account, fields).catch((error: unknown) => error);
  expect(mailErrorMessage(failure)).toBe("Can't reach your storage. Try again.");
  const abort = new DOMException("Stopped", "AbortError");
  const stopped = new MailClient(() => Promise.reject(abort), root);
  await expect(stopped.binaryFetch(`${root}mail/x`)).rejects.toBe(abort);
});

it("reads places from folder addresses", () => {
  const base = `${root}mail/personal/`;
  expect(
    placesOf(["starred", "trash", "inbox", "sent"].map((key) => folderIriFromKey(base, key))),
  ).toEqual(["inbox", "trash"]);
});

it("builds a link for the email app, and one without the text when it is too long", () => {
  const message = {
    to: ["bob@example.org", "o&k@example.org"],
    cc: ["cara@example.org"],
    subject: "Rota & keys",
    text: "Line one\nLine two",
  };
  expect(emailAppLink(message)).toEqual({
    href: "mailto:bob%40example.org,o%26k%40example.org?cc=cara%40example.org&subject=Rota%20%26%20keys&body=Line%20one%0D%0ALine%20two",
    paste: [],
  });
  expect(emailAppLink({ to: ["bob@example.org"], cc: [], subject: "", text: "" }).href).toBe(
    "mailto:bob%40example.org",
  );
  expect(
    emailAppLink({ to: [], cc: [], bcc: ["dee@example.org"], subject: "", text: "" }).href,
  ).toBe("mailto:?bcc=dee%40example.org");
  const long = emailAppLink({ ...message, text: "é".repeat(MAILTO_LIMIT) });
  expect(long.paste).toEqual(["text"]);
  expect(long.href).not.toContain("body=");
  expect(long.href).toContain("bob%40example.org");
});

it("names what else doesn't fit in the email app's link", () => {
  const to = Array.from({ length: 100 }, (_, index) => `person-${index}@example.org`);
  const crowd = emailAppLink({ to, cc: [], subject: "Rota", text: "" });
  expect(crowd).toEqual({ href: "mailto:?subject=Rota", paste: ["addresses"] });
  expect(emailAppLink({ to, cc: to, subject: "Rota", text: "Hi" }).paste).toEqual([
    "text",
    "addresses",
  ]);
  const wide = emailAppLink({ to: [], cc: ["a@example.org"], subject: "é".repeat(900), text: "" });
  expect(wide).toEqual({ href: "mailto:", paste: ["addresses", "subject"] });
});

it("never lets a mail link add a header to the message", () => {
  const link =
    "mailto:friend@example.org%0Aeve@example.net?subject=Hello%0D%0ABcc:%20eve@example.net";
  const params = new URLSearchParams(composeHref(link)?.split("?")[1]);
  expect(params.get("subject")).toBe("Hello Bcc: eve@example.net");
  expect(params.get("to")).toBe("friend@example.org eve@example.net");
  const message = { to: [], cc: [], subject: "Hello\r\nBcc: eve@example.net", text: "" };
  expect(emailAppLink(message).href).toBe("mailto:?subject=Hello%20Bcc%3A%20eve%40example.net");
});

it("opens a mail link in Compose and leaves other links alone", () => {
  expect(composeHref("https://example.org/")).toBeUndefined();
  expect(composeHref("mailto:bob%40example.org")).toBe("/mail/compose?to=bob%40example.org");
  expect(composeHref("MAILTO:bob@example.org?body=x&Subject=Hello%20there")).toBe(
    "/mail/compose?to=bob%40example.org&subject=Hello+there",
  );
  expect(composeHref("mailto:%E0%A4%A")).toBe("/mail/compose?to=");
});
