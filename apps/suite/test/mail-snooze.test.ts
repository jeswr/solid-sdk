// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { podItems } from "../src/apps/ask/lib/items";
import { readPodItems } from "../src/apps/ask/lib/pod-items";
import { folderIriFromKey, leavesFolder, MailClient } from "../src/apps/mail/lib/client";
import { documentOf, MailError, type MessageChange, returnTime } from "../src/apps/mail/lib/model";
import { changeOf, patchRows, undone } from "../src/apps/mail/state/patches";
import { searchItems } from "../src/apps/mail/state/search-items";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const account = "personal";
const root = "https://snooze.demo.pod/";
const now = Date.UTC(2027, 5, 24, 12);
const later = new Date(now + 3600000);
const source = (id: string, reply?: string) =>
  [
    "From a@example.org Tue Dec 01 09:00:00 2026",
    "From: a@example.org",
    "To: b@example.org",
    "X-Gmail-Labels: Inbox,Unread",
    "Date: Tue, 1 Dec 2026 09:00:00 +0000",
    `Subject: ${id}`,
    `Message-ID: <${id}@example.org>`,
    ...(reply ? [`In-Reply-To: <${reply}@example.org>`] : []),
    "",
    "Hello",
    "",
  ].join("\n");
async function* chunks(...items: string[]) {
  yield new TextEncoder().encode(items.join(""));
}
async function setup() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const pod = createDemoPod({ root });
  const client = new MailClient(pod.fetch, root);
  await client.importMailbox(account, chunks(source("alpha"), source("beta")));
  const page = (key = "inbox") =>
    client.threads(account, folderIriFromKey(client.root(account), key));
  const rows = (await page()).items;
  const messages = await Promise.all(
    rows.map(async (row) => (await client.filed(row.iri))[0]?.iri as string),
  );
  return { client, page, rows, messages, pod };
}
afterEach(() => vi.useRealTimers());
it("snoozes in place, orders returns and keeps read state, counts and search in step", async () => {
  const { client, page, rows, messages } = await setup();
  const until = new Date(now + 7200000);
  expect(
    await client.change(
      new Map(messages.map((iri, i) => [iri, { snoozedUntil: i ? later : until }])),
    ),
  ).toEqual({ done: messages, failed: [] });
  expect((await page()).items).toEqual([]);
  expect((await page("snoozed")).items.map((item) => item.subject)).toEqual(
    rows.map((r) => r.subject).reverse(),
  );
  expect((await client.folders(account))[0]).toMatchObject({
    unread: 0,
    total: 0,
    nextReturn: later,
    sleeping: { total: 2, unread: 2 },
  });
  expect(await client.search(account, "in:inbox")).toEqual([]);
  expect(await client.search(account, "in:snoozed")).toHaveLength(2);
  expect((await client.search(account, "Hello"))[0]?.snoozedUntil).toBeDefined();
  const items = searchItems(await client.search(account, "Hello"), {
    origin: root,
    owner: client.webId,
  });
  const suggestions = items.filter((item) => item.href.includes("/mail/t/"));
  expect(suggestions).toHaveLength(2);
  for (const item of suggestions) expect(item.detail).toContain("Snoozed until");
  expect(await client.folderSample(account, ["inbox"], 10)).toHaveLength(0);
  vi.setSystemTime(later);
  expect((await page()).items[0]).toMatchObject({ unread: true, snoozedUntil: later });
  expect((await client.folders(account))[0]?.unread).toBe(1);
  vi.setSystemTime(until);
  expect((await page()).items.map((item) => item.subject)).toEqual(rows.map((r) => r.subject));
  expect((await page("snoozed")).total).toBe(0);
});
it("wakes on new incoming mail, leaves a label alone and clears on archive", async () => {
  const { client, page, rows, messages } = await setup();
  const first = messages[0] as string;
  await client.change(new Map([[first, { snoozedUntil: later }]]));
  await client.star(first, true);
  expect((await page("starred")).items[0]?.snoozedUntil).toEqual(later);
  await client.importMailbox(account, chunks(source("answer", rows[0]?.subject)));
  expect((await page()).total).toBe(2);
  expect((await page("snoozed")).total).toBe(0);
  expect((await client.search(account, "in:inbox")).length).toBe(2);
  await client.file([{ iri: first, places: ["archive"] }]);
  expect(
    (await client.store.load(documentOf(first))).mailbox.message(first).snoozedUntil,
  ).toBeUndefined();
});
it("refuses a stale undo or a non-finite time and can unsnooze", async () => {
  const { client, page, messages } = await setup();
  const first = messages[0] as string;
  const change = (snoozedUntil: Date | null, ifSnoozedUntil: Date | null) =>
    client.change(new Map([[first, { snoozedUntil, ifSnoozedUntil }]]));
  expect((await change(new Date(Number.NaN), null)).failed).toHaveLength(1);
  await change(later, null);
  expect((await change(null, new Date(now))).failed[0]?.error).toEqual(
    new MailError("conflict", 412),
  );
  expect((await page("snoozed")).total).toBe(1);
  await change(null, later);
  expect((await page()).total).toBe(2);
});
it("keeps the local morning either side of the clock change", async () => {
  const { presets } = await import("../src/apps/mail/components/snooze");
  const spring = new Date(2027, 2, 27, 9);
  const morning = presets(spring).find((p) => p.name === "Tomorrow")?.date;
  expect(morning?.getHours()).toBe(9);
  const weekend = (day: Date) => presets(day).find((p) => p.name === "This weekend")?.date;
  expect(weekend(new Date(2027, 2, 26, 19))).toEqual(spring);
  expect(weekend(spring)).toEqual(morning);
  expect(weekend(new Date(2027, 2, 28, 8))).toEqual(morning);
  expect(weekend(new Date(2027, 2, 28, 18))).toEqual(new Date(2027, 3, 3, 9));
  expect(
    Number(presets(new Date(2027, 9, 30, 9)).find((p) => p.name === "Tomorrow")?.date) -
      Number(new Date(2027, 9, 30, 9)),
  ).toBe(25 * 3600000);
  expect(Number(morning) - Number(spring)).toBe(23 * 3600000);
  expect(presets(new Date(2027, 9, 30, 23)).map((p) => p.name)).not.toContain("Later today");
  expect(presets(new Date(2027, 9, 30, 23))[0]?.date.getHours()).toBe(9);
});

it("leaves Snoozed on filing, and counts two snoozes in either chronological order", async () => {
  const { client, messages } = await setup();
  expect(leavesFolder("archive", "snoozed")).toBe(true);
  expect(leavesFolder("inbox", "snoozed")).toBe(true);
  const times = [later, new Date(+later + 60000)];
  for (const order of [times, times.slice().reverse()]) {
    await client.change(
      new Map(messages.map((iri, index) => [iri, { snoozedUntil: order[index] as Date }])),
    );
    const [inbox] = await client.folders(account);
    expect(inbox).toMatchObject({ nextReturn: later, sleeping: { total: 2, unread: 2 } });
  }
});
it("uses the same conversation and clock in Ask, Inbox search and the Inbox sample", async () => {
  const { client, rows, messages } = await setup();
  const iri = messages[0] as string;
  const [conversation] = rows;
  if (!conversation) throw new Error("Missing conversation");
  const subject = conversation.subject;
  await client.change(new Map([[iri, { snoozedUntil: later }]]));
  const titles = async (at: number) => {
    // The healthy conversation includes its thread. The same message files
    // on their own describe independent rows, checked separately below.
    const thread = await client.store.load(documentOf(conversation.iri));
    const docs = await Promise.all(
      (await client.folderSample(account, ["inbox"], 10))
        .map((m) => m.value)
        .filter((value) => value !== iri)
        .concat(iri)
        .map(async (value) => {
          const { url, mailbox } = await client.store.load(documentOf(value));
          return { url, dataset: mailbox };
        }),
    );
    const results = await podItems(
      [
        ...docs,
        { url: thread.url, dataset: thread.mailbox },
        { url: `${root}mail/personal/messages/one.eml` },
      ],
      {
        storageUrl: root,
        webId: `${root}me`,
        name: "Pat",
      },
      { now: new Date(at), timeZone: "Europe/London" },
    );
    return results.filter((item) => item.app === "mail").map((item) => item.title);
  };
  expect(await titles(now)).not.toContain(subject);
  expect(await titles(+later)).toContain(subject);
  await client.importMailbox(account, chunks(source("new reply", subject)));
  expect((await client.folderSample(account, ["inbox"], 10)).map((m) => m.subjectLine)).toContain(
    subject,
  );
  expect(await titles(now)).toContain(subject);
  expect((await client.search(account, "in:inbox")).length).toBe(2);
});
async function awakeSibling() {
  const fixture = await setup();
  const { client, rows, messages } = fixture;
  const [row] = rows;
  const [first] = messages;
  if (!row || !first) throw new Error("Missing conversation");
  await client.importMailbox(account, chunks(source("new arrival", row.subject)));
  const members = await client.filed(row.iri);
  const reply = members.find((member) => member.iri !== first)?.iri;
  if (!reply) throw new Error("Missing reply");
  await client.change(new Map([[first, { snoozedUntil: later }]]));
  const removeIndex = async () => {
    const url = documentOf(row.iri);
    const { etag } = await client.store.load(url);
    if (!etag) throw new Error("Missing thread version");
    const removed = await client.store.fetch(url, {
      method: "DELETE",
      headers: { "if-match": etag },
    });
    expect(removed.ok).toBe(true);
  };
  return { ...fixture, first, row, reply, removeIndex };
}

it("applies the Inbox single-message fallback to search and samples when a thread disappears", async () => {
  const { client, page, first, reply, row, removeIndex } = await awakeSibling();
  const inbox = async () => (await client.search(account, "in:inbox")).map((r) => r.iri);
  const sleeping = async () => (await client.search(account, "in:snoozed")).map((r) => r.iri);
  const sample = async () =>
    (await client.folderSample(account, ["inbox"], 10)).map((m) => m.value);
  expect(await inbox()).toContain(row.iri);
  expect(await sleeping()).toEqual([]);
  expect(await sample()).toContain(first);
  await removeIndex();
  expect((await page()).items.map((r) => r.iri)).toContain(reply);
  expect((await page("snoozed")).items.map((r) => r.iri)).toEqual([first]);
  expect(await inbox()).not.toContain(first);
  expect(await inbox()).toContain(reply);
  expect(await sleeping()).toEqual([first]);
  expect(await sample()).not.toContain(first);
  expect(await sample()).toContain(reply);
  vi.setSystemTime(later);
  expect(await inbox()).toContain(first);
  expect(await sleeping()).toEqual([]);
});
it("keeps an orphan out of Ask even with both messages and an awake sibling in the snapshot", async () => {
  const { client, first, row, reply } = await awakeSibling();
  const docs = await Promise.all(
    [first, reply].map(async (iri) => {
      const { url, mailbox } = await client.store.load(documentOf(iri));
      return { url, dataset: mailbox };
    }),
  );
  const ask = async (at: number) =>
    (
      await podItems(
        docs,
        {
          storageUrl: root,
          webId: `${root}me`,
          name: "Pat",
        },
        { now: new Date(at), timeZone: "Europe/London" },
      )
    ).filter((item) => item.app === "mail");
  expect((await ask(now)).map((item) => item.title)).toEqual(["new arrival"]);
  expect((await ask(+later)).map((item) => item.title)).toEqual([row.subject, "new arrival"]);
});
it("checks the relevant thread during the bounded Ask scan and respects its disappearance", async () => {
  const { pod, row, removeIndex } = await awakeSibling();
  const opened: string[] = [];
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile/card#me`,
    storageUrl: root,
    displayName: "Pat",
    subscribe: pod.subscribe,
    reset: async () => {},
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method === "GET" &&
        request.url.includes("/threads/") &&
        !request.url.endsWith("/")
      )
        opened.push(request.url);
      return pod.fetch(request);
    },
  };
  const titles = async () =>
    (
      await readPodItems(session, {
        signal: new AbortController().signal,
        now: new Date(now),
        timeZone: "Europe/London",
      })
    ).items
      .filter((item) => item.app === "mail")
      .map((item) => item.title);
  expect(await titles()).toContain(row.subject);
  expect(opened).toEqual([documentOf(row.iri)]);
  await removeIndex();
  opened.length = 0;
  const remaining = await titles();
  expect(remaining).toContain("new arrival");
  expect(remaining).not.toContain(row.subject);
  expect(opened).toEqual([]);
});
it("shows mail in the Inbox if only part of its conversation carries a new time", async () => {
  const { client, page, messages, rows } = await setup();
  const iri = messages[0] as string;
  const id = rows[0]?.iri as string;
  await client.importMailbox(account, chunks(source("an older answer", rows[0]?.subject)));
  const other = (await client.filed(id)).find((m) => m.iri !== iri)?.iri as string;
  await client.change(
    new Map([
      [iri, { snoozedUntil: later }],
      [other, { snoozedUntil: new Date(+later + 1000) }],
    ]),
  );
  expect((await page("snoozed")).total).toBe(0);
  expect((await page()).total).toBe(2);
  expect((await client.folders(account))[0]?.unread).toBe(2);
  await client.change(new Map([[other, { snoozedUntil: later }]]));
  expect((await page("snoozed")).total).toBe(1);
  expect((await client.folders(account))[0]?.sleeping).toEqual({ total: 2, unread: 1 });
});

it("shares the twelve-request limit across conversations, and only writes message documents", async () => {
  const pod = createDemoPod({ root });
  const sourceFiles = Array.from({ length: 15 }, (_, index) => {
    const subject = `chain-${index}`;
    return source(subject) + source(`${subject}-next`, subject);
  });
  const writer = new MailClient(pod.fetch, root);
  await writer.importMailbox(account, chunks(...sourceFiles));
  const rows = (await writer.threads(account, folderIriFromKey(writer.root(account), "inbox")))
    .items;
  expect(rows).toHaveLength(15);
  const puts: string[] = [];
  let active = 0;
  let peak = 0;
  const client = new MailClient(async (input, init) => {
    const request = new Request(input, init);
    peak = Math.max(peak, ++active);
    try {
      if (request.method === "PUT") {
        expect(request.headers.has("if-match")).toBe(true);
        puts.push(request.url);
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
      return await pod.fetch(request);
    } finally {
      active--;
    }
  }, root);
  const all = (await Promise.all(rows.map(({ iri }) => client.filed(iri)))).flat();
  expect(all).toHaveLength(30);
  const target = new Date(Date.now() + 3600000);
  const changes = new Map(all.map((m) => [m.iri, { snoozedUntil: target, ifSnoozedUntil: null }]));
  expect((await client.change(changes)).failed).toEqual([]);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(12);
  expect(puts.sort()).toEqual(all.map((m) => documentOf(m.iri)).sort());
});
it.each([
  "trash",
  "spam",
  "archive",
] as const)("clears the time on a move to %s and refuses a delayed snooze", async (place) => {
  const { client, page, messages } = await setup();
  const iri = messages[0] as string;
  await client.change(new Map([[iri, { snoozedUntil: later }]]));
  expect((await client.file([{ iri, places: [place] }])).failed).toEqual([]);
  expect(
    (await client.store.load(documentOf(iri))).mailbox.message(iri).snoozedUntil,
  ).toBeUndefined();
  const delayed = await client.change(
    new Map([[iri, { snoozedUntil: later, ifSnoozedUntil: null }]]),
  );
  expect(delayed.failed[0]?.error).toEqual(new MailError("conflict", 412));
  expect((await page("snoozed")).items).toHaveLength(0);
});

it("counts the read Inbox part of a mixed conversation once and leaves Archive alone", async () => {
  const { client, page, rows, messages } = await setup();
  const first = messages[0] as string;
  const thread = rows[0] as (typeof rows)[number];
  await client.importMailbox(account, chunks(source("new mail", thread.subject)));
  const second = (await client.filed(thread.iri)).find((m) => m.iri !== first)?.iri as string;
  expect(
    await client.change(
      new Map<string, MessageChange>([
        [first, { places: ["archive"], read: true }],
        [second, { snoozedUntil: later, read: true }],
      ]),
    ),
  ).toMatchObject({ failed: [] });
  expect((await client.folders(account))[0]).toMatchObject({
    total: 1,
    unread: 1,
    sleeping: { total: 1, unread: 0 },
  });
  expect((await page("archive")).items[0]?.iri).toBe(thread.iri);
  expect((await page("snoozed")).items[0]).toMatchObject({ iri: thread.iri, unread: false });
  expect((await page()).items.map((m) => m.iri)).not.toContain(thread.iri);
});
it("does not use malformed dates for display or ordering", () => {
  const folderIris = [folderIriFromKey(root, "inbox")];
  expect(returnTime([{ folderIris, snoozedUntil: new Date("not a date") }])).toBeUndefined();
});

it.each([
  "lost",
  "unavailable",
  "interrupted read",
  "changed",
  "moved",
  "spare",
  "refused",
])("checks a snooze after an uncertain PUT using only the current pod message (%s)", async (outcome) => {
  const { client, messages } = await setup();
  const iri = messages[0] as string;
  const url = documentOf(iri);
  const requests: string[] = [];
  let copy: string | undefined;
  let lost = false;
  const device = new MailClient(async (input, init) => {
    const request = new Request(input, init);
    if (request.url !== url) return client.store.fetch(request);
    requests.push(request.method);
    if (request.method === "PUT") {
      const stored = await client.store.fetch(request);
      expect(stored.ok).toBe(true);
      lost = true;
      if (outcome === "unavailable") return new Response(null, { status: 503 });
      if (outcome === "changed")
        await client.change(new Map([[iri, { snoozedUntil: new Date(+later + 60000) }]]));
      if (outcome === "moved") await client.file([{ iri, places: ["archive"] }]);
      if (outcome === "spare") copy = await (await client.store.fetch(url)).text();
      throw new TypeError("Lost reply");
    }
    if (lost && outcome === "interrupted read" && requests.length === 3)
      throw new TypeError("Still reconnecting");
    if (lost && outcome === "spare") throw new TypeError("Offline");
    if (lost && outcome === "refused") return new Response(null, { status: 403 });
    return client.store.fetch(request);
  }, root);
  device.store.keep();
  device.store.standIn({
    offline: () => !!copy,
    document: (at) => (at === url ? copy : undefined),
    children: () => undefined,
  });
  const result = await device.change(
    new Map([[iri, { snoozedUntil: later, ifSnoozedUntil: null }]]),
  );
  expect(requests).toEqual(
    outcome === "interrupted read" ? ["GET", "PUT", "GET", "GET"] : ["GET", "PUT", "GET"],
  );
  if (outcome === "lost" || outcome === "unavailable" || outcome === "interrupted read") {
    expect(result).toEqual({ done: [iri], failed: [] });
    expect((await client.filed(iri))[0]?.snoozedUntil).toEqual(later);
  } else {
    expect(result.done).toEqual([]);
    expect(result.failed).toMatchObject([
      { iri, error: { code: outcome === "refused" ? "forbidden" : "http" } },
    ]);
  }
});

it("reads a fresh version after a server omits the PUT ETag, including for an immediate Undo", async () => {
  const { client, messages, page } = await setup();
  const iri = messages[0] as string;
  const url = documentOf(iri);
  const versions: (string | null)[] = [];
  const saves: (string | null)[] = [];
  const device = new MailClient(async (input, init) => {
    const request = new Request(input, init);
    const response = await client.store.fetch(request);
    if (request.url === url) {
      if (request.method === "GET") versions.push(response.headers.get("etag"));
      if (request.method === "PUT") {
        saves.push(request.headers.get("if-match"));
        response.headers.delete("etag");
      }
    }
    return response;
  }, root);
  device.store.keep();
  const change = (snoozedUntil: Date | null, ifSnoozedUntil: Date | null) =>
    device.change(new Map([[iri, { snoozedUntil, ifSnoozedUntil }]]));
  const next = new Date(+later + 60000);
  expect((await change(later, null)).failed).toEqual([]);
  expect((await change(next, later)).failed).toEqual([]);
  expect((await change(later, next)).failed).toEqual([]);
  expect((await page("snoozed")).items[0]?.snoozedUntil).toEqual(later);
  expect((await change(null, later)).failed).toEqual([]);
  expect((await page()).total).toBe(2);
  expect(versions).toHaveLength(4);
  expect(versions.every(Boolean)).toBe(true);
  expect(saves).toEqual(versions);
});

it("reorders a changed time immediately and only puts an undone row back in its original views", async () => {
  const { rows } = await setup();
  const [first, second] = rows.map((row, index) => ({
    ...row,
    snoozedUntil: new Date(+later + index * 60000),
    folders: ["snoozed"],
  }));
  if (!first || !second) throw new Error("Expected both conversations");
  const move = changeOf(first.iri, first, { snoozedUntil: new Date(+later + 120000) });
  const star = changeOf(first.iri, first, { starred: true });
  expect(
    patchRows(
      [first, second],
      [
        { ...move, id: 1 },
        { ...star, id: 2 },
      ],
      "snoozed",
    ).map(({ iri, starred }) => [iri, starred]),
  ).toEqual([
    [second.iri, false],
    [first.iri, true],
  ]);
  const unsnooze = changeOf(first.iri, first, { snoozedUntil: undefined, folders: ["inbox"] });
  const undo = { ...undone(unsnooze, first), id: 3 };
  expect(patchRows([second], [undo], "snoozed").map((row) => row.iri)).toEqual([
    first.iri,
    second.iri,
  ]);
  expect(patchRows([], [undo], "inbox")).toEqual([]);
  expect(patchRows([], [undo], "archive")).toEqual([]);
  const returned = { ...first, folders: ["inbox"], snoozedUntil: new Date(now - 1) };
  const back = { ...undone(move, returned), id: 4 };
  const other = {
    ...second,
    folders: ["inbox"],
    snoozedUntil: undefined,
    latest: new Date(now - 2),
  };
  expect(patchRows([other], [back], "inbox")[0]?.iri).toBe(first.iri);
});
