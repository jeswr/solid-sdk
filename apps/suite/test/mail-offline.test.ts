// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all lint/style/noNonNullAssertion: The fixture establishes these entries.
import { afterEach, expect, it, vi } from "vitest";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { documentOf, recordOwnerAddresses } from "../src/apps/mail/lib/model";
import { MailProvider, useMail, useThreads } from "../src/apps/mail/state/mail-context";
import { MAIL_CACHE_PREFIX, OfflineMail } from "../src/apps/mail/state/offline-mail";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const since = new Date(NOW - 30 * DAY);
const root = "https://offline.example/";
const owner = { webId: `${root}profile/card#me`, storageUrl: root };
const mail = (id: string, age: number | undefined, text = `Text of ${id}`, reply?: string) =>
  [
    "From a@example.org Thu Jan 01 00:00:00 2026",
    `Message-ID: <${id}@example.org>`,
    ...(reply ? [`In-Reply-To: <${reply}@example.org>`, `References: <${reply}@example.org>`] : []),
    "From: Noel Hart <noel@example.org>",
    ...(age === undefined ? [] : [`Date: ${new Date(NOW - age * DAY).toUTCString()}`]),
    `Subject: ${reply ? `Re: ${reply}` : id}`,
    "X-Gmail-Labels: Inbox,Unread",
    "",
    text,
    "",
  ].join("\n");
/** An old message with a recent answer, a recent one, an old one and one without a date. */
const MESSAGES = [
  mail("Rota", 60),
  mail("answer", 2, "I can do Thursday", "Rota"),
  mail("Seeds", 5),
  mail("Winter", 90),
  mail("Undated", undefined),
];
async function setup(messages = MESSAGES) {
  const pod = createDemoPod({ root });
  const client = new MailClient(pod.fetch, root);
  client.store.keep();
  await client.importMailbox(
    "imported",
    (async function* () {
      yield new TextEncoder().encode(messages.join("\n"));
    })(),
  );
  return { pod, client };
}
const inbox = (client: MailClient) =>
  client.threads("imported", folderIriFromKey(client.root("imported"), "inbox"));
const lost: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));
/** Another visit without a connection, with what the first one left on the device. */
function away(offline = () => true) {
  const used = vi.fn();
  const copy = new OfflineMail(localStorage, owner, offline, used);
  const client = new MailClient(lost, root);
  client.store.keep();
  client.store.standIn(copy);
  return { client, copy, used };
}
function save(mail: Awaited<ReturnType<MailClient["recent"]>>, accounts = ["imported"]) {
  const copy = new OfflineMail(localStorage, owner, () => false);
  copy.setEnabled(true);
  copy.save("imported", mail, accounts);
  return copy;
}
afterEach(() => vi.restoreAllMocks());

it("shows the last 30 days of mail without a connection, and saves nothing from it", async () => {
  const { client } = await setup();
  await recordOwnerAddresses(client.store, client.root("imported"), ["mira@example.org"]);
  save(await client.recent("imported", since, 100_000));
  const visit = away();
  expect(await visit.client.accounts()).toEqual(["imported"]);
  const page = await inbox(visit.client);
  expect(page.items.map((row) => [row.subject, row.count])).toEqual([
    ["Re: Rota", 1],
    ["Seeds", 1],
  ]);
  expect(page.total).toBe(2);
  const conversation = await visit.client.thread(page.items[0]!.iri);
  expect(conversation.messages.map(({ text }) => text.trim())).toEqual(["I can do Thursday"]);
  expect(await visit.client.search("imported", "seeds")).toHaveLength(1);
  expect(await visit.client.ownerAddresses("imported")).toEqual(["mira@example.org"]);
  const folders = await visit.client.folders("imported");
  expect(folders.find(({ key }) => key === "inbox")).toMatchObject({ unread: 2 });
  expect(visit.used).toHaveBeenCalled();
  // A folder here lists only some of its mail: saved back, the rest would be lost.
  const iri = conversation.messages[0]!.iri;
  const { failed } = await visit.client.markRead([iri], true);
  expect(failed).toHaveLength(1);
  expect(failed[0]!.error).toMatchObject({ code: "http" });
  // What isn't here is out of reach, not gone.
  const winter = (await inbox(client)).items.find(({ subject }) => subject === "Winter")!;
  await expect(visit.client.thread(winter.iri)).rejects.toThrow("Failed to fetch");
});

it("keeps what the tab has read when it is refreshed without a connection", async () => {
  const { client } = await setup();
  save(await client.recent("imported", since, 100_000));
  const { client: tab, copy } = away();
  expect((await inbox(tab)).items).toHaveLength(2);
  copy.setEnabled(false);
  tab.store.doubt();
  expect((await inbox(tab)).items).toHaveLength(2);
});

it("keeps the newest messages that fit, and skips one that is too long", async () => {
  const { client } = await setup([
    mail("Long", 1, "word ".repeat(4000)),
    mail("Short", 2),
    mail("Next", 3),
  ]);
  const all = await client.recent("imported", since, 100_000);
  const texts = Object.entries(all.documents).filter(([url]) => url.includes("/messages/"));
  expect(texts).toHaveLength(3);
  const short = texts.find(([, text]) => text.includes("Text of Short"))![1].length;
  const kept = async (limit: number) =>
    Object.entries((await client.recent("imported", since, limit)).documents)
      .filter(([url]) => url.includes("/messages/"))
      .map(([, text]) => /Text of (\w+)/.exec(text)?.[1]);
  expect(await kept(short + 10)).toEqual(["Short"]);
  // It fits as text, but not with what a document adds.
  expect(await kept(short - 1)).toEqual(["Next"]);
  // An account without any mail yet.
  expect(await client.recent("new", since, 1000)).toEqual({
    children: { [`${root}mail/new/folders/`]: [], [`${root}mail/`]: [`${root}mail/new/`] },
    documents: {},
  });
});

it("leaves out what is deleted while the copy is made", async () => {
  const { client } = await setup([mail("Seeds", 5)]);
  const recall = client.store.recall.bind(client.store);
  vi.spyOn(client.store, "recall").mockImplementation(async (url, create) => {
    const loaded = await recall(url, create);
    return url.includes("/messages/") ? { ...loaded, exists: false } : loaded;
  });
  const { documents } = await client.recent("imported", since, 100_000);
  expect(Object.keys(documents).filter((url) => /messages|threads/.test(url))).toEqual([]);
});

it("uses the copy only without a connection, and only while it is wanted", async () => {
  const { client } = await setup();
  const recent = await client.recent("imported", since, 100_000);
  const copy = save(recent);
  const key = localStorage.key(0)!;
  expect(key.startsWith(`${MAIL_CACHE_PREFIX}${owner.webId}\u0000`)).toBe(true);
  // A failure while the device is online is an error to show.
  await expect(away(() => false).client.accounts()).rejects.toThrow("Failed to fetch");
  // The copy of an account that is no longer there goes, and a corrupt one is no copy.
  localStorage.setItem(key.replace("imported", "gone"), JSON.stringify(recent));
  copy.save("imported", recent, ["imported"]);
  expect(localStorage.length).toBe(1);
  for (const broken of ["{", "[]", '{"children":{"a":1},"documents":{"b":2}}']) {
    localStorage.setItem(key, broken);
    await expect(away().client.accounts()).rejects.toThrow("Failed to fetch");
  }
  copy.save("imported", recent, ["imported"]);
  // A copy that can't be renewed is out of date.
  vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  copy.save("imported", recent, ["imported"]);
  expect(localStorage.length).toBe(0);
  vi.restoreAllMocks();
  copy.save("imported", recent, ["imported"]);
  copy.setEnabled(false);
  expect(localStorage.length).toBe(0);
  copy.save("imported", recent, ["imported"]);
  expect(localStorage.length).toBe(0);
});

it("renews the copy by itself, shows it on a visit offline, and reads again once back", async () => {
  const { pod } = await setup();
  let connected = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => connected);
  const session = (): PodSession => ({
    ...owner,
    mode: "solid",
    displayName: "Reader",
    fetch: (input, init) => (connected ? pod.fetch(input, init) : lost(input, init)),
    publicFetch: lost,
    subscribe: pod.subscribe,
  });
  let threads: ReturnType<typeof useThreads>;
  let context: ReturnType<typeof useMail>;
  function Probe() {
    context = useMail();
    threads = useThreads("inbox");
    return null;
  }
  const until = (check: () => void) =>
    vi.waitFor(
      async () => {
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        check();
      },
      { timeout: 10_000 },
    );
  const online = await mount(h(MailProvider, { session: session(), children: h(Probe) }));
  const copies = () =>
    Object.keys(localStorage).filter((name) => name.startsWith(MAIL_CACHE_PREFIX));
  await until(() => expect(copies()).toHaveLength(1));
  expect(threads!.data?.items).toHaveLength(4);
  expect(context!.offlineCopy).toBe(false);
  await online.unmount();
  connected = false;
  const offline = await mount(h(MailProvider, { session: session(), children: h(Probe) }));
  await until(() => expect(threads!.data?.items).toHaveLength(2));
  expect(context!.offlineCopy).toBe(true);
  connected = true;
  await act(() => window.dispatchEvent(new Event("online")));
  await until(() => expect(threads!.data?.items).toHaveLength(4));
  expect(context!.offlineCopy).toBe(false);
  await offline.unmount();
});

it("keeps a bare message on its own, and none without a date", async () => {
  // As another app may write them: no text, no conversation, no date.
  const { client } = await setup([mail("Bare", 1), mail("Timeless", 1)]);
  const rows = (await inbox(client)).items;
  const iriOf = async (subject: string) =>
    (await client.filed(rows.find((row) => row.subject === subject)!.iri))[0]!.iri;
  const [bare, timeless] = [await iriOf("Bare"), await iriOf("Timeless")];
  await client.store.mutate(documentOf(bare), (mailbox) => {
    const message = mailbox.message(bare);
    message.body = undefined;
    message.partOfThread = undefined;
  });
  await client.store.mutate(documentOf(timeless), (mailbox) => {
    mailbox.message(timeless).dateSent = undefined;
  });
  const { documents } = await client.recent("imported", since, 100_000);
  expect(Object.keys(documents).filter((url) => /messages|threads/.test(url))).toEqual([
    documentOf(bare),
  ]);
});

it("keeps a saved draft usable when the connection drops during an autosave", async () => {
  // The copy on the device has no version, which used to read as a draft that can't be saved again.
  const pod = createDemoPod({ root });
  let down = false;
  const client = new MailClient((input, init) => (down ? lost : pod.fetch)(input, init), root);
  const draft = { to: ["noel@example.org"], cc: [], bcc: [], subject: "Plans", text: "One" };
  const saved = await client.saveDraft("personal", draft);
  const url = documentOf(saved.iri);
  const text = await (await pod.fetch(url)).text();
  client.store.standIn({
    offline: () => down,
    document: (at) => (down && at === url ? text : undefined),
    children: () => undefined,
  });
  down = true;
  const change = { ...draft, text: "One and two" };
  await expect(client.saveDraft("personal", change, saved)).rejects.toMatchObject({ code: "http" });
  down = false;
  await client.saveDraft("personal", change, saved);
  expect(await (await pod.fetch(url)).text()).toContain("One and two");
});

it("shows due mail offline by the clock and never saves an edited time from the partial copy", async () => {
  const { client } = await setup();
  const seeds = (await inbox(client)).items.find((row) => row.subject === "Seeds");
  if (!seeds) throw new Error("Missing Seeds");
  const [message] = await client.filed(seeds.iri);
  if (!message) throw new Error("Missing Seeds message");
  const until = new Date(NOW + DAY);
  expect((await client.change(new Map([[message.iri, { snoozedUntil: until }]]))).failed).toEqual(
    [],
  );
  save(await client.recent("imported", since, 100_000));
  const { client: offline } = away();
  const sleeping = () =>
    offline.threads("imported", folderIriFromKey(offline.root("imported"), "snoozed"));
  expect((await sleeping()).items).toMatchObject([
    { subject: "Seeds", unread: true, snoozedUntil: until },
  ]);
  expect((await inbox(offline)).items).toMatchObject([{ subject: "Re: Rota" }]);
  expect(await offline.search("imported", "in:inbox Seeds")).toEqual([]);
  const attempt = await offline.change(
    new Map([[message.iri, { snoozedUntil: null, ifSnoozedUntil: until }]]),
  );
  expect(attempt.failed).toMatchObject([{ iri: message.iri, error: { code: "http" } }]);
  expect((await sleeping()).total).toBe(1);
  expect((await client.filed(seeds.iri))[0]?.snoozedUntil).toEqual(until);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(until);
    expect((await sleeping()).total).toBe(0);
    expect((await inbox(offline)).items[0]).toMatchObject({ subject: "Seeds", unread: true });
    expect((await offline.folders("imported"))[0]?.unread).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});
