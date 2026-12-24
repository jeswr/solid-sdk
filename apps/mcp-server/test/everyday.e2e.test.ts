// AUTHORED-BY Claude Opus 5.6
/**
 * The everyday tools and the suite's apps must agree about the same pod. Everything here goes
 * through a real MCP client on one side and the apps' own libraries, imported from their
 * sources, on the other, over a real Community Solid Server.
 */
import { randomBytes } from "node:crypto";
import { createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { createPodClient } from "@jeswr/storage-client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calendarIO } from "../../suite/src/apps/calendar/lib/model/io.js";
import {
  createCalendar,
  discoverCalendars,
  eventContainer,
  loadRange,
} from "../../suite/src/apps/calendar/state/repository.js";
import { ContactsModel } from "../../suite/src/apps/contacts/lib/model/book.js";
import { createNotesStore } from "../../suite/src/apps/notes/lib/model/store.js";
import { TaskStore } from "../../suite/src/apps/tasks/lib/model/store.js";
import { appFromEnvironment } from "../src/config.js";
import { cssAccount, MCP, startCss } from "./css.js";

let stopCss: (() => Promise<void>) | undefined;
const clients: Client[] = [];
beforeAll(async () => {
  stopCss = (await startCss()).stop;
});
afterAll(async () => {
  await Promise.allSettled(clients.map((client) => client.close()));
  await stopCss?.();
});

type Account = Awaited<ReturnType<typeof cssAccount>>;
type Row = Record<string, unknown>;

async function assistant(account: Account, writes = true) {
  const bearer = randomBytes(32).toString("base64url");
  const app = await appFromEnvironment({
    MCP_MODE: "single-user",
    MCP_PUBLIC_ORIGIN: MCP,
    MCP_ACCESS_TOKEN: bearer,
    MCP_ALLOW_LOOPBACK: "true",
    MCP_READ_ONLY: String(!writes),
    SOLID_MCP_ISSUER: account.credentials.issuer,
    SOLID_MCP_CLIENT_ID: account.credentials.id,
    SOLID_MCP_CLIENT_SECRET: account.credentials.secret,
    SOLID_MCP_POD_ROOT: account.podRoot,
    SOLID_MCP_WEBID: account.webId,
  });
  const client = new Client({ name: "everyday-e2e", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${bearer}` } },
      fetch: async (input, init) => app(new Request(input, init)),
    }),
  );
  // The SDK checks structuredContent against each tool's published output schema.
  await client.listTools();
  const send = async (name: string, args: Row) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? "";
    return { text, isError: result.isError === true, data: result.structuredContent };
  };
  return {
    client,
    // biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape it expects.
    async call(name: string, args: Row = {}): Promise<any> {
      const result = await send(name, args);
      expect(result.isError, `${name}: ${result.text}`).toBe(false);
      expect(JSON.parse(result.text)).toEqual(result.data);
      return result.data;
    },
    async refuse(name: string, args: Row = {}): Promise<string> {
      const result = await send(name, args);
      expect(result.isError, `${name}: ${result.text}`).toBe(true);
      return result.text;
    },
  };
}
const calendarAccount = (account: Account) => ({
  webId: account.webId,
  storageUrl: account.podRoot,
  fetch: account.fetcher,
  mode: "solid" as const,
});
const tasksApp = (account: Account) =>
  new TaskStore({
    storage: account.podRoot,
    webId: account.webId,
    fetch: account.fetcher,
    // The fixture pod is owner-only; anonymous() below checks what was written.
    ensurePrivateTasksAccess: async () => true,
    ensurePrivateIndexAccess: async () => true,
  });
const notesApp = (account: Account) =>
  createNotesStore({ fetch: account.fetcher, podRoot: account.podRoot, webId: account.webId });
const bookmarksApp = async (account: Account) => {
  const { storage } = await createPodClient({ fetch: account.fetcher, storage: account.podRoot });
  return createBookmarkRepository({ storage, profile: account.webId, fetch: account.fetcher });
};
/**
 * The Calendar app refuses to make its first folder in a pod whose front page is public, as this
 * server's default pods are, so the folder is made here first. It inherits owner-only access.
 */
async function calendarFolder(account: Account) {
  const response = await account.fetcher(`${account.podRoot}calendar/`, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
  });
  expect(response.status).toBe(201);
}
/** Nobody else may read what was just written. */
const anonymous = async (account: Account, id: string) =>
  expect([401, 403]).toContain((await fetch(new URL(id, account.podRoot))).status);
const zone = "Europe/London";

describe("what the suite saved, the assistant can answer about", () => {
  it("calendar: repeats across a clock change, all-day and overnight events", async () => {
    const account = await cssAccount();
    const owner = calendarAccount(account);
    const io = calendarIO(account.fetcher, account.podRoot);
    await calendarFolder(account);
    const calendar = await createCalendar(owner, "Work", "violet");
    const add = (slug: string, data: Row) =>
      io.saveEvent(`${eventContainer(calendar)}${slug}.ttl`, data as never, { create: true });
    await add("standup", {
      name: "Standup",
      start: new Date("2027-03-26T09:30:00Z"),
      end: new Date("2027-03-26T09:45:00Z"),
      timeZone: zone,
      recurrence: { frequency: "DAILY", interval: 1, count: 4 },
    });
    await add("trip", { name: "Leeds", start: "2027-03-28", end: "2027-03-30" });
    await add("flight", {
      name: "Night flight",
      start: new Date("2027-03-27T22:00:00Z"),
      end: new Date("2027-03-28T05:00:00Z"),
    });
    const { call } = await assistant(account);
    const { events } = await call("calendar_list", {
      from: "2027-03-26",
      to: "2027-03-29",
      timeZone: zone,
    });
    const seen = events.map((event: Row) => [event.title, event.start]);
    expect(seen).toEqual(
      expect.arrayContaining([
        ["Standup", "2027-03-26T09:30:00+00:00"],
        ["Standup", "2027-03-28T09:30:00+01:00"],
        ["Standup", "2027-03-29T09:30:00+01:00"],
        ["Leeds", "2027-03-28"],
        ["Night flight", "2027-03-27T22:00:00+00:00"],
      ]),
    );
    // The Calendar app, asked for the same days, shows the same number of events.
    const { calendars } = await discoverCalendars(owner);
    const shown = await loadRange(
      owner,
      calendars,
      new Date("2027-03-26T00:00:00Z"),
      new Date("2027-03-29T23:00:00Z"),
      zone,
    );
    expect(shown.warnings).toEqual([]);
    expect(events).toHaveLength(shown.events.length);
    const sunday = await call("day_overview", { date: "2027-03-28", timeZone: zone });
    expect(sunday.events.map((event: Row) => event.title).sort()).toEqual([
      "Leeds",
      "Night flight",
      "Standup",
    ]);
  });

  it("tasks, contacts, notes and links", async () => {
    const account = await cssAccount();
    const tasks = tasksApp(account);
    await tasks.bootstrapInbox();
    const shopping = await tasks.createProject("Shopping");
    await tasks.createTask(shopping, {
      title: "Bread",
      state: "open",
      dueDate: new Date("2027-01-05T00:00:00Z"),
      allDay: "2027-01-05",
    });
    const contacts = new ContactsModel(account.fetcher, account.podRoot);
    await contacts.createAddressBook({
      title: "Contacts",
      nameEmailIndex: `${account.podRoot}contacts/people.ttl`,
      groupIndex: `${account.podRoot}contacts/groups.ttl`,
    });
    await contacts.createContact(await contacts.loadAddressBook(), {
      name: "Carol Example",
      phones: ["tel:+442079460958"],
    });
    const note = await notesApp(account).create({
      title: "Launch plan",
      body: "<p>Invite <b>everyone</b></p>",
    });
    const bookmarks = await bookmarksApp(account);
    await bookmarks.initialize();
    await bookmarks.create({ url: "https://example.org/pasta", title: "Pasta" });

    const { call } = await assistant(account, false);
    expect((await call("tasks_list", { list: "shopping" })).tasks).toMatchObject([
      { title: "Bread", list: "Shopping", due: "2027-01-05" },
    ]);
    expect((await call("contacts_find", { query: "carol" })).contacts).toMatchObject([
      { name: "Carol Example", phones: ["+442079460958"] },
    ]);
    const [found] = (await call("notes_search", { query: "launch everyone" })).results;
    expect(new URL(found.id, account.podRoot).href).toBe(note.url);
    expect((await call("notes_read", { id: found.id })).text).toBe("Invite everyone");
    expect((await call("bookmarks_list", { query: "pasta" })).bookmarks).toMatchObject([
      { url: "https://example.org/pasta" },
    ]);
  });
});

describe("what the assistant saved, the suite shows", () => {
  it("events, in a calendar it made or one the person has", async () => {
    const account = await cssAccount();
    const owner = calendarAccount(account);
    const { call } = await assistant(account);
    const input = { date: "2027-07-01", timeZone: zone };
    const lunch = await call("calendar_add", { title: "Lunch", startTime: "12:30", ...input });
    const holiday = await call("calendar_add", {
      title: "Holiday",
      ...input,
      endDate: "2027-07-03",
    });
    for (const { added } of [lunch, holiday]) await anonymous(account, added.id);
    const { calendars, warnings } = await discoverCalendars(owner);
    expect(warnings).toEqual([]);
    expect(calendars).toHaveLength(1);
    const { events } = await loadRange(
      owner,
      calendars,
      new Date("2027-07-01T00:00:00Z"),
      new Date("2027-07-05T00:00:00Z"),
      zone,
    );
    const byName = Object.fromEntries(events.map((event) => [event.data.name, event.data]));
    expect(byName.Lunch?.start).toEqual(new Date("2027-07-01T11:30:00Z"));
    expect(byName.Holiday?.start).toBe("2027-07-01");
    await createCalendar(owner, "Family", "green");
    const party = await call("calendar_add", { title: "Party", calendar: "family", ...input });
    expect(party.added.calendar).toBe("Family");
  });

  it("tasks, keeping the Inbox it made as the app's own", async () => {
    const account = await cssAccount();
    const { call } = await assistant(account);
    const { added } = await call("tasks_add", { title: "Call Sam", due: "2027-02-01" });
    await anonymous(account, added.id);
    const app = tasksApp(account);
    const inbox = await app.bootstrapInbox();
    expect(inbox.url).toBe(`${account.podRoot}tasks/projects/inbox.ttl`);
    expect(await app.listProjects()).toHaveLength(1);
    const [task] = await app.listTasks(inbox.tracker.stateStore as string);
    expect(task?.task.title).toBe("Call Sam");
    expect(task?.task.allDay).toBe("2027-02-01");
    // The app edits it; the assistant ticks off the newer version without losing the edit.
    await app.updateTask(task as never, (item) => {
      item.description = "About the trip";
    });
    const { updated } = await call("tasks_update", { id: added.id, done: true });
    expect(updated).toMatchObject({ done: true, notes: "About the trip", list: "Inbox" });
    expect((await app.readTask(task?.url as string)).task.state).toBe("closed");
  });

  it("notes and links", async () => {
    const account = await cssAccount();
    const { call } = await assistant(account);
    const note = await call("notes_add", { title: "Packing", text: "- [ ] Map\n- [x] <Socks>" });
    const link = await call("bookmarks_add", { url: "https://example.org/a", tags: ["later"] });
    for (const id of [note.added.id, link.bookmark.id]) await anonymous(account, id);
    const [stored] = await notesApp(account).list("active");
    expect(stored).toMatchObject({ title: "Packing", creator: account.webId });
    expect(stored?.body).toContain("&lt;Socks&gt;");
    const bookmarks = await bookmarksApp(account);
    await bookmarks.initialize();
    const listing = await bookmarks.list();
    expect(JSON.stringify(listing)).toContain("https://example.org/a");
    expect(JSON.stringify(listing)).toContain("later");
    // Saving it again finds the first one.
    expect((await call("bookmarks_add", { url: "https://example.org/a" })).alreadySaved).toBe(true);
  });
});

it("refuses every change on a read-only server, and leaves the pod as it was", async () => {
  const account = await cssAccount();
  const { client, refuse } = await assistant(account, false);
  expect(client.getInstructions()).toContain("can only read");
  for (const [name, args] of [
    ["calendar_add", { title: "X", date: "2027-01-05" }],
    ["tasks_add", { title: "X" }],
    ["tasks_update", { id: "tasks/projects/inbox/a.ttl", done: true }],
    ["notes_add", { title: "X" }],
    ["bookmarks_add", { url: "https://example.org/" }],
  ] as const)
    expect(await refuse(name, args)).toMatch(/read-only/);
  for (const path of ["calendar/", "tasks/", "notes/", "bookmarks/"])
    expect((await account.fetcher(`${account.podRoot}${path}`)).status).toBe(404);
});
