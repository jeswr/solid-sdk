// AUTHORED-BY Claude Opus 5.6
import { parseBookmark } from "@jeswr/solid-bookmark";
import { parseDocument } from "@jeswr/solid-docs";
import { NS } from "@jeswr/suite-vocab";
import { Parser, Store } from "n3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  connect,
  type EverydayPod,
  everydayPod,
  OWNER,
  register,
  seed,
  url,
} from "./everyday-pod.js";

let pod: EverydayPod;
beforeEach(async () => {
  pod = await everydayPod();
});
const graph = async (path: string) =>
  new Store(new Parser({ baseIRI: url(path) }).parse(await pod.text(path)));

describe("contacts_find", () => {
  beforeEach(() =>
    seed.book(pod, {
      carol: {
        name: "Carol Díaz",
        phones: ["tel:+44-20-7946-0958"],
        emails: ["mailto:carol@acme.example"],
        organization: "Acme",
        birthday: "1980-02-29",
        addresses: [{ street: "1 High St", locality: "Leeds", postalCode: "LS1" }],
        note: "Met at the fair",
      },
      bob: { name: "Bob Stone", emails: ["mailto:bob@acme.example"] },
      me: { name: "Alice Owner", webId: OWNER, phones: ["tel:+440000"] },
    }),
  );

  it("answers what Carol's number is", async () => {
    const { call } = await connect(pod.port);
    const result = await call("contacts_find", { query: "carol" });
    expect(result).toEqual({
      contacts: [
        {
          id: "contacts/people/carol.ttl",
          name: "Carol Díaz",
          phones: ["+44-20-7946-0958"],
          emails: ["carol@acme.example"],
          organization: "Acme",
          birthday: "1980-02-29",
          addresses: ["1 High St, Leeds, LS1"],
          notes: "Met at the fair",
        },
      ],
      truncated: false,
    });
  });

  it.each([
    ["diaz carol", ["Carol Díaz"]],
    ["DÍAZ", ["Carol Díaz"]],
    ["acme", ["Bob Stone", "Carol Díaz"]],
    ["bob@acme.example", ["Bob Stone"]],
    ["020 7946 0958".slice(1), ["Carol Díaz"]],
    ["zed", []],
  ])("finds %s", async (query, names) => {
    const { call } = await connect(pod.port);
    const result = await call("contacts_find", { query });
    expect(result.contacts.map((contact: { name: string }) => contact.name)).toEqual(names);
    if (!names.length) expect(result.hint).toContain("Nobody matches");
  });

  it("opens only the cards whose name matches", async () => {
    const read = vi.fn(pod.port.read);
    const { call } = await connect({ ...pod.port, read });
    await call("contacts_find", { query: "carol" });
    expect(read.mock.calls.filter(([target]) => target.includes("/people/"))).toHaveLength(1);
  });

  it("does not give out the owner's own details, which have their own tool", async () => {
    const { call } = await connect(pod.port);
    expect((await call("contacts_find", { query: "Alice" })).contacts).toEqual([]);
    expect((await call("contacts_find", { query: "440000" })).contacts).toEqual([]);
  });

  it("finds contacts kept outside an address book, whatever they are called inside the file", async () => {
    const card = (path: string, id: string, name: string, extra = "") =>
      pod.put(path, `<${id}> a <${NS.VCARD}Individual>; <${NS.VCARD}fn> "${name}" ${extra}.`);
    await card("contacts/dan.ttl", "#it", "Dan Flat");
    await card("people/eve.ttl", "#eve", "Eve Flat");
    await card("people/me.ttl", "#x", "Owner Flat", `; <${NS.VCARD}url> <${OWNER}>`);
    await register(pod, [{ forClass: `${NS.VCARD}Individual`, container: url("people/") }]);
    const { call } = await connect(pod.port);
    const result = await call("contacts_find", { query: "flat" });
    expect(result.contacts.map((contact: { id: string }) => contact.id)).toContain(
      "contacts/dan.ttl",
    );
    expect(result.contacts.map((contact: { id: string }) => contact.id)).toContain(
      "people/eve.ttl",
    );
  });

  it("uses a registered address book", async () => {
    pod = await everydayPod();
    const { buildAddressBook, buildPeopleIndex, buildPerson } = await import(
      "@jeswr/solid-task-model/contacts"
    );
    const book = url("solidos/book.ttl");
    await pod.put(
      "solidos/book.ttl",
      buildAddressBook(book, { title: "Mine", nameEmailIndex: url("solidos/names.ttl") }),
    );
    await pod.put(
      "solidos/names.ttl",
      buildPeopleIndex(`${book}#this`, [
        { person: url("solidos/p/1.ttl#this"), name: "Frank" },
        { person: "https://evil.example/p.ttl#this", name: "Frank Evil" },
      ]),
    );
    await pod.put(
      "solidos/p/1.ttl",
      buildPerson(url("solidos/p/1.ttl"), {
        name: "Frank",
        inAddressBook: `${book}#this`,
        phones: ["tel:+4412345"],
      }),
    );
    await register(pod, [{ forClass: `${NS.VCARD}AddressBook`, instance: `${book}#this` }]);
    const read = vi.fn(pod.port.read);
    const { call } = await connect({ ...pod.port, read });
    expect((await call("contacts_find", { query: "frank" })).contacts).toMatchObject([
      { name: "Frank", phones: ["+4412345"] },
    ]);
    expect(read.mock.calls.some(([target]) => target.includes("evil"))).toBe(false);
  });
});

describe("notes", () => {
  it("finds notes about the launch, with the best match first", async () => {
    await seed.note(
      pod,
      "notes/a.ttl",
      "Monday",
      "<p>We talked about the <b>launch</b> plan &amp; dates</p>",
      "2026-12-20T10:00:00Z",
    );
    await seed.note(pod, "notes/b.ttl", "Launch", "<p>Checklist</p>", "2026-11-01T10:00:00Z");
    await seed.note(pod, "docs/c.ttl", "Launch report", "<p>Draft</p>", "2026-12-01T10:00:00Z");
    await seed.note(pod, "notes/archive/d.ttl", "Old launch", "<p>x</p>", "2020-12-01T10:00:00Z");
    await seed.note(pod, "notes/.trash/e.ttl", "Binned launch", "<p>x</p>");
    await seed.note(pod, "journal/f.ttl", "Launch feelings", "<p>private</p>");
    const { call } = await connect(pod.port);
    const { results } = await call("notes_search", { query: "launch" });
    expect(results.map((note: { id: string }) => note.id)).toEqual([
      "docs/c.ttl",
      "notes/b.ttl",
      "notes/archive/d.ttl",
      "notes/a.ttl",
    ]);
    expect(results[3]).toEqual({
      id: "notes/a.ttl",
      title: "Monday",
      kind: "note",
      modified: "2026-12-20T10:00:00.000Z",
      excerpt: "We talked about the launch plan & dates",
    });
    expect(results[2].archived).toBe(true);
    expect(
      (await call("notes_search", { query: "launch", kind: "document" })).results,
    ).toHaveLength(1);
    expect((await call("notes_search", { query: "plan launch dates" })).results).toHaveLength(1);
    expect((await call("notes_search", { limit: 1 })).results[0].title).toBe("Monday");
    expect((await call("notes_search", { query: "launch zebra" })).hint).toContain(
      "all of those words",
    );
  });

  it("reads a note as plain text, and a long one in parts that join up", async () => {
    await seed.note(
      pod,
      "notes/list.ttl",
      "Packing",
      '<h2>Bag</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Socks</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Map</p></div></li></ul><ul><li><p>Loose</p></li></ul><p>a &lt;b&gt; c</p>',
    );
    const long = `<p>${"word 😀 ".repeat(9000)}end</p>`;
    await seed.note(pod, "notes/long.ttl", "Long", long);
    const { call, refuse } = await connect(pod.port);
    const list = await call("notes_read", { id: "notes/list.ttl" });
    expect(list.text).toBe("Bag\n- [x] Socks\n- [ ] Map\n- Loose\na <b> c");
    expect(list.truncated).toBe(false);
    let text = "";
    let offset: number | undefined = 0;
    let parts = 0;
    while (offset !== undefined) {
      const part: { text: string; nextOffset?: number } = await call("notes_read", {
        id: "notes/long.ttl",
        offset,
      });
      expect(part.text.isWellFormed()).toBe(true);
      text += part.text;
      offset = part.nextOffset;
      parts += 1;
    }
    expect(parts).toBe(2);
    expect(text).toBe(`${"word 😀 ".repeat(9000)}end`);
    expect(await refuse("notes_read", { id: "notes/long.ttl", offset: 1e6 })).toMatch(
      /smaller offset/,
    );
  });

  it.each([
    "journal/f.ttl",
    "notes/.trash/e.ttl",
    "agent/memory/health/x.ttl",
    "private/pkg/x.ttl",
    "profile/card",
    "notes/../journal/f.ttl",
    "notes/%2e%2e/journal/f.ttl",
    "notes%2f..%2fjournal/f.ttl",
    "https://evil.example/notes/a.ttl",
  ])("will not read %s as a note", async (id) => {
    await seed.note(pod, "journal/f.ttl", "Feelings", "<p>private words</p>");
    await seed.note(pod, "notes/.trash/e.ttl", "Binned", "<p>private words</p>");
    const { refuse } = await connect(pod.port);
    expect(await refuse("notes_read", { id })).toMatch(/not a note|not an item/);
  });

  it("writes a note the Notes app can show, escaping what looks like markup", async () => {
    const { call } = await connect(pod.port);
    const { added } = await call("notes_add", {
      title: "Trip ideas",
      text: "Go <script>alert(1)</script> & see\n\n- [ ] Tickets\n- [x] Passport\nBye",
      labels: ["travel", "travel", "2027"],
    });
    expect(added).toMatchObject({ title: "Trip ideas", kind: "note", labels: ["travel", "2027"] });
    expect(added.id).toMatch(/^notes\/trip-ideas-[\da-f]{12}\.ttl$/);
    const data = parseDocument(url(added.id), await graph(added.id));
    expect(data?.body).toBe(
      '<p>Go &lt;script&gt;alert(1)&lt;/script&gt; &amp; see</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Tickets</p></div></li><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Passport</p></div></li></ul><p>Bye</p>',
    );
    expect((await call("notes_read", { id: added.id })).text).toBe(
      "Go <script>alert(1)</script> & see\n- [ ] Tickets\n- [x] Passport\nBye",
    );
  });
});

describe("bookmarks", () => {
  it("saves a link once and finds it again", async () => {
    const { call } = await connect(pod.port);
    const first = await call("bookmarks_add", {
      url: "https://Example.org",
      title: "Example",
      tags: ["Read later"],
      notes: "For the talk",
    });
    expect(first).toMatchObject({
      alreadySaved: false,
      bookmark: { url: "https://example.org/", title: "Example" },
    });
    expect(parseBookmark(url(first.bookmark.id), await graph(first.bookmark.id))).toMatchObject({
      url: "https://example.org/",
      title: "Example",
      tags: ["Read later"],
      notes: "For the talk",
    });
    const before = pod.paths();
    const again = await call("bookmarks_add", { url: "https://example.org/", title: "Other" });
    expect(again).toMatchObject({ alreadySaved: true, bookmark: { title: "Example" } });
    expect(pod.paths()).toEqual(before);
    for (const input of [{}, { query: "talk" }, { query: "example" }, { tag: "read LATER" }])
      expect((await call("bookmarks_list", input)).bookmarks).toHaveLength(1);
    expect((await call("bookmarks_list", { query: "nothing" })).bookmarks).toEqual([]);
  });

  it.each([
    "example.org",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:secret@example.org/",
  ])("refuses %s without repeating it", async (address) => {
    const { refuse } = await connect(pod.port);
    const message = await refuse("bookmarks_add", { url: address });
    expect(message).toMatch(/whole web address|user name or password/);
    expect(message).not.toContain("secret");
    expect(pod.paths().filter((path) => path.startsWith("bookmarks/"))).toEqual([]);
  });
});

describe("day_overview", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T18:00:00Z") });
    return () => vi.useRealTimers();
  });
  it("puts a day's events, due tasks and overdue tasks in one answer", async () => {
    await seed.calendar(pod, "personal", "Personal");
    await seed.event(pod, "personal", "a", {
      name: "Lunch",
      start: new Date("2026-12-24T12:00:00Z"),
    });
    await seed.list(pod, "inbox", "Inbox");
    const { call } = await connect(pod.port, { timeZone: "Europe/London" });
    await call("tasks_add", { title: "Wrap presents", due: "tomorrow" });
    await call("tasks_add", { title: "Post cards", due: "yesterday" });
    await call("tasks_add", { title: "Later", due: "2026-12-30" });
    const day = await call("day_overview", { date: "tomorrow" });
    expect(day).toMatchObject({
      date: "2026-12-24",
      day: "Thu 24 Dec 2026",
      timeZone: "Europe/London",
      events: [{ title: "Lunch", when: "Thu 24 Dec 2026, 12:00" }],
      tasksDue: [{ title: "Wrap presents" }],
      overdue: [{ title: "Post cards" }],
      truncated: false,
    });
    expect((await call("day_overview")).overdue).toHaveLength(1);
  });

  it("is empty, not an error, on a new pod", async () => {
    const { call } = await connect(pod.port);
    expect(await call("day_overview")).toMatchObject({ events: [], tasksDue: [], overdue: [] });
  });
});
