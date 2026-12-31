// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { RedirectRefusedError } from "@jeswr/guarded-fetch";
import { DataFactory, Store } from "n3";
import { assert, describe, expect, it, vi } from "vitest";
import {
  ConcurrencyValidatorError,
  OutOfScopeError,
  ResourceDeleteError,
  ResourceWriteError,
} from "../src/apps/docs/lib/model/errors";
import { readRdf, serializeTurtle, writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import {
  ProfileTypeIndexAnchor,
  TypeIndexDataset,
  TypeRegistration,
} from "../src/apps/docs/lib/model/type-index";
import { DOCUMENT_CLASS } from "../src/apps/docs/lib/model/vocab";
import {
  buildNote,
  createNotesStore,
  NoteConflictError,
  NoteMoveCleanupError,
  NoteMoveUncertainError,
  NotesStore,
  parseNote,
  type StoredNote,
} from "../src/apps/notes/lib/model";
import type { NoteCopy } from "../src/apps/notes/lib/offline/copies";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { mockFetch, privateIndexPolicy } from "./docs/helpers";

const POD = "https://notes.demo/";
const WEBID = `${POD}profile/card#me`;
const INDEX = `${POD}settings/privateTypeIndex.ttl`;
const PREFS = `${POD}settings/prefs.ttl`;
const ROOT = `${POD}notes/`;
const NOW = new Date("2026-11-01T12:00:00Z");
type Intercept = (url: string, init: RequestInit | undefined) => Promise<Response | undefined>;

async function fixture(
  registration: "none" | "profile" | "preferences" | "extended" | "extended-preferences" = "none",
) {
  let time = NOW;
  const pod = createDemoPod({ root: POD });
  const profile = new Store();
  const anchor = new ProfileTypeIndexAnchor(WEBID, profile, DataFactory);
  if (registration === "profile") anchor.privateIndex = INDEX;
  if (registration === "preferences") {
    anchor.preferencesFiles.add(PREFS);
    const preferences = new Store();
    new ProfileTypeIndexAnchor(WEBID, preferences, DataFactory).privateIndex = INDEX;
    await writeRdf(PREFS, preferences, { createOnly: true, fetchImpl: pod.fetch });
  }
  if (registration.startsWith("extended")) {
    const extended = `${POD}profile/extended`;
    const { NamedNodeAs, NamedNodeFrom, SetFrom } = await import("@rdfjs/wrapper");
    SetFrom.subjectPredicate(
      anchor,
      "http://www.w3.org/2000/01/rdf-schema#seeAlso",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    ).add(extended);
    const dataset = new Store();
    const linked = new ProfileTypeIndexAnchor(WEBID, dataset, DataFactory);
    if (registration === "extended") linked.privateIndex = INDEX;
    else {
      linked.preferencesFiles.add(PREFS);
      const preferences = new Store();
      new ProfileTypeIndexAnchor(WEBID, preferences, DataFactory).privateIndex = INDEX;
      await writeRdf(PREFS, preferences, { createOnly: true, fetchImpl: pod.fetch });
    }
    await writeRdf(extended, dataset, { createOnly: true, fetchImpl: pod.fetch });
  }
  await writeRdf(WEBID.split("#")[0] as string, profile, {
    createOnly: true,
    fetchImpl: pod.fetch,
  });
  const index = new Store();
  const docs = new TypeRegistration(`${INDEX}#docs`, index, DataFactory);
  docs.markRegistration();
  docs.forClass = DOCUMENT_CLASS;
  docs.instanceContainer = `${POD}docs/`;
  if (registration !== "none")
    await writeRdf(INDEX, index, { createOnly: true, fetchImpl: pod.fetch });
  const policy = mockFetch(privateIndexPolicy(INDEX, WEBID));
  let intercept: Intercept | undefined;
  const calls: { url: string; method: string; headers: Headers }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, headers: new Headers(init?.headers) });
    const response = await intercept?.(url, init);
    if (response) return response;
    if ((url === INDEX && method === "HEAD") || url === `${INDEX}.acl`)
      return policy.fetch(input, init);
    return pod.fetch(input, init);
  };
  const options = { fetch: fetchImpl, podRoot: POD, webId: WEBID, now: () => time };
  const store = createNotesStore(options);
  return {
    pod,
    store,
    fetchImpl,
    calls,
    options,
    intercept: (next: Intercept) => {
      intercept = next;
    },
    clock: (next: Date) => {
      time = next;
    },
  };
}

describe("notes store", () => {
  it("retains an access refusal on an image or drawing upload", async () => {
    const s = await fixture();
    const file = new Blob(["drawing"], { type: "image/png" });
    expect(await s.store.uploadImage(file)).toMatch(/notes\/media\/.*\.png$/);
    s.intercept(async (url) =>
      url.endsWith(".png") ? new Response("Forbidden", { status: 403 }) : undefined,
    );
    await expect(s.store.uploadImage(file)).rejects.toMatchObject({ status: 403 });
    const refused = new Response("Forbidden", { status: 403 });
    await refused.text();
    s.intercept(async (url) => (url.endsWith(".png") ? refused : undefined));
    await expect(s.store.uploadImage(file)).rejects.toMatchObject({ status: 403 });
  });
  it("tells its owner which version each save replaced", async () => {
    const s = await fixture();
    const saved = vi.fn();
    const store = createNotesStore({ ...s.options, saved });
    const note = await store.create({ body: "first" });
    const next = await store.save(note, { body: "second" }, note.etag);
    expect(saved).toHaveBeenCalledExactlyOnceWith(note.url, note.etag, next.etag);
  });

  it("creates containers and create-only slugs, defaults to note, and scopes stored reads", async () => {
    const s = await fixture();
    expect(s.store.containers).toEqual({
      active: ROOT,
      archived: `${ROOT}archive/`,
      trashed: `${ROOT}.trash/`,
    });
    const a = await s.store.create({ title: "Hello World", body: "<p>text</p>", labels: ["home"] });
    expect(a.url).toBe(`${ROOT}hello-world.ttl`);
    expect((await s.store.create({ title: "Hello World" })).url).toBe(`${ROOT}hello-world-2.ttl`);
    expect((await s.store.create({ title: "Hello World" })).url).toBe(`${ROOT}hello-world-3.ttl`);
    expect((await s.store.create()).url).toBe(`${ROOT}note.ttl`);
    expect((await s.store.create({ title: "!!!" })).url).toBe(`${ROOT}note-2.ttl`);
    expect(await s.store.read(a.url)).toEqual({
      ...a,
      readOnly: false,
      localGeneration: expect.any(Number),
    });
    for (const url of Object.values(s.store.containers)) expect(s.pod.has(url)).toBe(true);
    expect(
      s.calls
        .filter((call) => call.method === "PUT")
        .every((call) => call.headers.get("if-none-match") === "*"),
    ).toBe(true);
    expect(s.calls.some((call) => call.url === INDEX)).toBe(false);
    expect(s.calls.filter((call) => call.url === WEBID)).toHaveLength(1);
    const automaticClock = new NotesStore({ fetch: s.fetchImpl, podRoot: POD, webId: WEBID });
    expect((await automaticClock.create({ title: "Clock" })).created).toBeDefined();
  });

  it.each([
    "profile",
    "preferences",
    "extended",
    "extended-preferences",
  ] as const)("registers once alongside Docs via %s, without bootstrapping an absent index", async (location) => {
    const s = await fixture(location);
    await Promise.all([s.store.create({ title: "First" }), s.store.create({ title: "Second" })]);
    const { dataset } = await readRdf(INDEX, s.pod.fetch);
    expect(
      new TypeIndexDataset(dataset, DataFactory)
        .locate(DOCUMENT_CLASS)
        .map((entry) => entry.container),
    ).toEqual([`${POD}docs/`, ROOT]);
    expect(s.calls.filter((call) => call.url === INDEX && call.method === "PUT")).toHaveLength(1);
    const another = new NotesStore(s.options);
    await another.create({ title: "Third" });
    expect(s.calls.filter((call) => call.url === INDEX && call.method === "PUT")).toHaveLength(1);
  });

  it("never fails capture for index or explicit-container failures, but propagates note writes", async () => {
    const s = await fixture("profile");
    s.intercept(async (url, init) =>
      url === INDEX || (url.endsWith("/") && init?.method === "PUT")
        ? new Response(null, { status: 403 })
        : undefined,
    );
    expect((await s.store.create()).url).toBe(`${ROOT}note.ttl`);
    s.intercept(async (url, init) =>
      url.endsWith(".ttl") && init?.method === "PUT"
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await expect(s.store.create()).rejects.toBeInstanceOf(ResourceWriteError);
  });

  it("reads only the notes that changed when it lists a folder again", async () => {
    const s = await fixture();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      const kept: NoteCopy[] = [];
      const copies = {
        load: vi.fn(async () => kept),
        save: vi.fn((changed: readonly NoteCopy[], removed: readonly string[]) => {
          for (const copy of changed) kept.push(structuredClone(copy));
          for (const url of removed)
            kept.splice(
              kept.findIndex((copy) => copy.url === url),
              1,
            );
        }),
        flush: vi.fn(),
        drop: vi.fn(),
      };
      const reads = () => {
        const urls = s.calls.flatMap(({ url, method }) =>
          method === "GET" && url.endsWith(".ttl") ? [url.slice(ROOT.length)] : [],
        );
        s.calls.length = 0;
        return urls.sort();
      };
      const options = { ...s.options, copies };
      const store = createNotesStore(options);
      const one = await store.create({ title: "One" });
      await store.create({ title: "Two" });
      await store.create({ title: "Three" });
      reads();
      // Just changed: the folder's coarse time can't tell the next change from this one.
      await store.list("active");
      await store.list("active");
      expect(reads()).toEqual([
        "one.ttl",
        "one.ttl",
        "three.ttl",
        "three.ttl",
        "two.ttl",
        "two.ttl",
      ]);
      vi.advanceTimersByTime(120_000);
      const first = await store.list("active");
      expect(reads()).toHaveLength(3);
      const again = await store.list("active");
      expect(reads()).toEqual([]);
      expect(again).toEqual(first);
      expect(again[0]).toBe(first[0]);
      // Another opening, on this device's copies.
      const reopened = createNotesStore(options);
      expect((await reopened.list("active")).map((note) => note.title)).toEqual(
        first.map((note) => note.title),
      );
      expect(reads()).toEqual([]);
      const other = createNotesStore({ ...s.options, fetch: s.pod.fetch });
      const latest = (await other.read(one.url)) as StoredNote;
      const moved = await other.save(latest, { body: "Changed" }, latest.etag);
      await other.trash((await other.list("active")).find((n) => n.title === "Two") as StoredNote);
      const changed = await reopened.list("active");
      expect(reads()).toEqual(["one.ttl"]);
      expect(changed.map(({ title, body, etag }) => [title, body, etag])).toEqual([
        ["One", "Changed", moved.etag],
        ["Three", "", expect.any(String)],
      ]);
      expect(kept.map((copy) => copy.note.title).sort()).toEqual(["One", "Three"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists with eight concurrent reads, skipping unreadable and non-document children", async () => {
    const s = await fixture();
    expect(await s.store.list("active")).toEqual([]);
    const notes = await Promise.all(
      Array.from({ length: 9 }, (_, index) => s.store.create({ title: `Note ${index}` })),
    );
    await writeRdf(`${ROOT}foreign.ttl`, new Store(), { createOnly: true, fetchImpl: s.pod.fetch });
    let active = 0;
    let max = 0;
    s.intercept(async (url, init) => {
      if ((init?.method ?? "GET") !== "GET" || !url.endsWith(".ttl")) return undefined;
      active++;
      max = Math.max(active, max);
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      active--;
      if (url === notes[0]?.url) return new Response(null, { status: 403 });
      if (url === notes[1]?.url)
        return new Response("malformed {{{", { headers: { "content-type": "text/turtle" } });
      return undefined;
    });
    const listed = await s.store.list("active");
    expect(listed).toHaveLength(7);
    expect(max).toBe(8);
    expect(await s.store.read(`${ROOT}foreign.ttl`)).toBeUndefined();
    s.intercept(async (url) => (url === ROOT ? new Response(null, { status: 403 }) : undefined));
    await expect(s.store.list("active")).rejects.toMatchObject({ status: 403 });
    s.intercept(async (url) =>
      url === ROOT ? new Response("", { headers: { "content-type": "text/turtle" } }) : undefined,
    );
    expect(await s.store.list("active")).toEqual([]);
  });

  it("skips foreign, nested, container and encoded-separator listing links before I/O", async () => {
    const s = await fixture();
    const dataset = new Store();
    const { Container } = await import("@solid/object");
    const { NamedNodeAs, NamedNodeFrom, SetFrom } = await import("@rdfjs/wrapper");
    const container = new Container(ROOT, dataset, DataFactory);
    container.type.add("http://www.w3.org/ns/ldp#BasicContainer");
    const contains = SetFrom.subjectPredicate(
      container,
      "http://www.w3.org/ns/ldp#contains",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    for (const url of [
      "https://evil.example/a",
      `${ROOT}nested/a`,
      `${ROOT}a%2Fb`,
      `${ROOT}folder/`,
    ])
      contains.add(url);
    const body = await serializeTurtle(dataset);
    s.intercept(async (url) =>
      url === ROOT ? new Response(body, { headers: { "content-type": "text/turtle" } }) : undefined,
    );
    expect(await s.store.list("active")).toEqual([]);
    expect(s.calls).toHaveLength(1);
  });

  it("lists notes from a server that writes their size as text, and reads each once", async () => {
    // Community Solid Server does. The size counts only once a note is over a minute old.
    const s = await fixture();
    const note = await s.store.create({ title: "Shop", body: "<p>Milk</p>" });
    const listing = `<${ROOT}> <http://www.w3.org/ns/ldp#contains> <${note.url}>.
<${note.url}> <http://purl.org/dc/terms/modified>
    "2020-01-01T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>;
  <http://www.w3.org/ns/posix/stat#size> "1046".`;
    let reads = 0;
    s.intercept(async (url) => {
      if (url === note.url) reads++;
      return url === ROOT
        ? new Response(listing, { headers: { "content-type": "text/turtle" } })
        : undefined;
    });
    expect((await s.store.list("active")).map(({ title }) => title)).toEqual(["Shop"]);
    expect((await s.store.list("active")).map(({ title }) => title)).toEqual(["Shop"]);
    expect(reads).toBe(1);
  });

  it("keeps both changes when a note was changed elsewhere, unless they are to the same words", async () => {
    const s = await fixture();
    const start = await s.store.create({ title: "Shop", body: "<p>Milk</p>", labels: ["home"] });
    const theirs = await s.store.save(
      start,
      { title: "Shopping", labels: ["home", "food"] },
      start.etag,
    );
    const mine = await s.store.save(start, { body: "<p>Oats</p>" }, start.etag);
    expect(mine).toMatchObject({
      title: "Shopping",
      body: "<p>Oats</p>",
      labels: ["home", "food"],
    });
    expect(mine.etag).not.toBe(theirs.etag);
    expect(await s.store.read(start.url)).toMatchObject({ title: "Shopping", body: "<p>Oats</p>" });
    // The version before the merge stays in the note's history.
    await expect(s.store.save(start, { title: "Food" }, start.etag)).rejects.toBeInstanceOf(
      NoteConflictError,
    );
    await s.store.trash(mine);
    await expect(s.store.save(start, { labels: [] }, start.etag)).rejects.toThrow();
  });

  it("leaves two different reminders to the person, and takes one that both chose", async () => {
    const s = await fixture();
    const reminder = "2027-01-01T08:00:00.000Z";
    const start = await s.store.create({ title: "Bins", body: "" });
    const theirs = await s.store.save(start, { reminder, repeat: "weekly" }, start.etag);
    for (const change of [{ reminder: null }, { reminder, repeat: "daily" as const }, { reminder }])
      await expect(s.store.save(start, change, start.etag)).rejects.toBeInstanceOf(
        NoteConflictError,
      );
    expect(
      await s.store.save(start, { title: "Out", reminder, repeat: "weekly" }, start.etag),
    ).toMatchObject({ title: "Out", reminder, repeat: "weekly" });
    const off = await s.store.save(theirs, { reminder: null }, 'W/"x"').catch(() => undefined);
    expect(off).toBeUndefined();
    const latest = (await s.store.read(start.url)) as StoredNote;
    await s.store.save(latest, { reminder: null }, latest.etag);
    // Both took the reminder away.
    const gone = await s.store.save(latest, { reminder: null, title: "Done" }, latest.etag);
    expect(gone).toMatchObject({ title: "Done" });
    expect(gone.reminder).toBeUndefined();
    const once = await s.store.save(gone, { reminder }, gone.etag);
    await s.store.save(once, { reminder, repeat: "monthly" }, once.etag);
    // Only how often it repeats was changed, on both sides.
    for (const repeat of ["daily", null] as const)
      await expect(s.store.save(once, { reminder, repeat }, once.etag)).rejects.toBeInstanceOf(
        NoteConflictError,
      );
  });

  // The list used to come back without the notes it couldn't read, so a connection lost at the
  // wrong moment showed an account with notes as one that had none.
  it("fails a list whose notes the lost connection kept back, and leaves out unreadable ones", async () => {
    const s = await fixture();
    const kept = await s.store.create({ title: "Kept", body: "" });
    s.intercept(async (url) => {
      if (url === kept.url) throw new TypeError("Failed to fetch");
      return undefined;
    });
    await expect(s.store.list("active")).rejects.toThrow();
    s.intercept(async (url) =>
      url === kept.url ? new Response(null, { status: 403 }) : undefined,
    );
    expect(await s.store.list("active")).toEqual([]);
  });

  it("reads each note again when the folder doesn't say when it changed", async () => {
    const s = await fixture();
    const kept = await s.store.create({ title: "Kept", body: "" });
    const { Container } = await import("@solid/object");
    const { LiteralFrom, NamedNodeAs, NamedNodeFrom, OptionalAs, SetFrom, TermWrapper } =
      await import("@rdfjs/wrapper");
    for (const dated of [false, true]) {
      const dataset = new Store();
      const container = new Container(ROOT, dataset, DataFactory);
      container.type.add("http://www.w3.org/ns/ldp#BasicContainer");
      SetFrom.subjectPredicate(
        container,
        "http://www.w3.org/ns/ldp#contains",
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ).add(kept.url);
      if (dated)
        OptionalAs.object(
          new TermWrapper(kept.url, dataset, DataFactory),
          "http://purl.org/dc/terms/modified",
          new Date("2026-01-01T00:00:00Z"),
          LiteralFrom.dateTime,
        );
      const body = await serializeTurtle(dataset);
      s.intercept(async (url) =>
        url === ROOT
          ? new Response(body, { headers: { "content-type": "text/turtle" } })
          : undefined,
      );
      const reads = async () => {
        s.calls.length = 0;
        expect((await s.store.list("active")).map((note) => note.title)).toEqual(["Kept"]);
        return s.calls.filter(({ url }) => url === kept.url).length;
      };
      expect(await reads()).toBe(1);
      expect(await reads()).toBe(dated ? 0 : 1);
    }
  });

  it("keeps a note with unknown permissions after a temporary server failure", async () => {
    const s = await fixture();
    const kept = await s.store.create({ title: "Retry" });
    let attempts = 0;
    s.intercept(async (url, init) => {
      if (url !== kept.url) return;
      if (!attempts++) return new Response(null, { status: 503 });
      const response = await s.pod.fetch(url, init);
      response.headers.delete("WAC-Allow");
      return response;
    });
    const listed = await s.store.list("active");
    expect(listed.map((item) => item.title)).toEqual(["Retry"]);
    expect(listed[0]?.readOnly).toBeUndefined();
    expect(attempts).toBe(2);
  });

  it("says so when the note went while it was being changed", async () => {
    const s = await fixture();
    const start = await s.store.create({ title: "Shop", body: "" });
    const answers: [Response, object][] = [
      [new Response(null, { status: 404 }), { name: "NoteConflictError" }],
      [new Response(null, { status: 500 }), { status: 500 }],
      // Something else is at the address now.
      [
        new Response("", { headers: { "content-type": "text/turtle", etag: '"x"' } }),
        { name: "NoteConflictError" },
      ],
    ];
    for (const [answer, failure] of answers) {
      s.intercept(async (url, init) => {
        if (url !== start.url) return undefined;
        return init?.method === "PUT" ? new Response(null, { status: 412 }) : answer;
      });
      await expect(s.store.save(start, { title: "Food" }, start.etag)).rejects.toMatchObject(
        failure,
      );
    }
  });

  it("does not take its own save, whose answer was lost, for someone else's change", async () => {
    const s = await fixture();
    const start = await s.store.create({ title: "Shop", body: "<p>Milk</p>" });
    s.intercept(async (url, init) => {
      if (url !== start.url || init?.method !== "PUT") return undefined;
      await s.pod.fetch(url, init);
      throw new TypeError("Failed to fetch");
    });
    await expect(s.store.save(start, { body: "<p>Milk and b</p>" }, start.etag)).rejects.toThrow();
    s.intercept(async () => undefined);
    const saved = await s.store.save(start, { body: "<p>Milk and bread</p>" }, start.etag);
    expect(saved.body).toBe("<p>Milk and bread</p>");
  });

  // Community Solid Server names no version after a write. The second change to a note was then
  // refused for want of one, again at every retry, and the note could not be archived either.
  it("goes on changing a note on a server that names no version after a write", async () => {
    const s = await fixture();
    const unnamed: Intercept = async (url, init) => {
      if (init?.method !== "PUT") return undefined;
      const { status } = await s.pod.fetch(url, init);
      return new Response(null, { status });
    };
    s.intercept(unnamed);
    let note = await s.store.create({ title: "Shop", body: "<p>Milk</p><p>Oats</p>" });
    note = await s.store.save(note, { body: "<p>Milk</p><p>Rye</p>" }, note.etag);
    note = await s.store.save(note, { title: "Shopping" }, note.etag);
    expect(note.etag).toBe((await s.store.read(note.url))?.etag);
    // Someone else saves before the note is read back: theirs is not taken for ours.
    s.intercept(async (url, init) => {
      const answer = await unnamed(url, init);
      if (answer && url === note.url) {
        s.intercept(async () => undefined);
        const latest = (await s.store.read(url)) as StoredNote;
        await s.store.save(latest, { title: "Groceries" }, latest.etag);
        s.intercept(unnamed);
      }
      return answer;
    });
    note = await s.store.save(note, { labels: ["food"] }, note.etag);
    expect(note.etag).toBeNull();
    s.intercept(unnamed);
    note = await s.store.save(note, { body: "<p>Milk</p><p>Rye bread</p>" }, note.etag);
    expect(note).toMatchObject({
      title: "Groceries",
      body: "<p>Milk</p><p>Rye bread</p>",
      labels: ["food"],
    });
    // Reading back can fail: the note is saved all the same.
    s.intercept(async (url, init) =>
      url !== note.url
        ? undefined
        : ((await unnamed(url, init)) ?? new Response(null, { status: 500 })),
    );
    const unread = await s.store.save(note, { title: "Food" }, note.etag);
    expect(unread).toMatchObject({ title: "Food", etag: null });
    s.intercept(unnamed);
    note = await s.store.save(unread, { labels: [] }, unread.etag);
    expect((await s.store.archive(note)).location).toBe("archived");
  });

  // The Community Solid Server answers a PUT without an ETag. Every edit of a note just written,
  // and every second edit of any note, then failed with "Couldn't save" until a reload.
  it("goes on saving and moving a note when the server doesn't say its version", async () => {
    const s = await fixture();
    s.intercept(async (url, init) => {
      if (init?.method !== "PUT") return undefined;
      const { status } = await s.pod.fetch(url, init);
      return new Response(null, { status });
    });
    let note = await s.store.create({ title: "Shop", body: "<p>Milk</p>" });
    note = await s.store.save(note, { body: "<p>Milk and bread</p>" }, note.etag);
    note = await s.store.save(note, { title: "Market" }, note.etag);
    expect(note).toMatchObject({ title: "Market", body: "<p>Milk and bread</p>" });
    const once = await s.store.createOnce({ title: "Seeds" }, "0123456789ab");
    expect(once.etag).toBeTruthy();
    expect((await s.store.archive(note)).etag).toBeTruthy();
  });

  it("asks for the version again at the next save when nobody answered", async () => {
    const s = await fixture();
    let answering = false;
    s.intercept(async (url, init) => {
      if (!url.endsWith("shop.ttl")) return undefined;
      if (init?.method === "PUT")
        return new Response(null, { status: (await s.pod.fetch(url, init)).status });
      if (!answering) throw new TypeError("Failed to fetch");
      return undefined;
    });
    const note = await s.store.create({ title: "Shop", body: "<p>Milk</p>" });
    expect(note.etag).toBeNull();
    await expect(s.store.save(note, { title: "Market" }, null)).rejects.toThrow();
    answering = true;
    expect(await s.store.save(note, { title: "Market" }, null)).toMatchObject({
      title: "Market",
      body: "<p>Milk</p>",
    });
  });

  it("merges again when the note keeps changing, and gives up in the end", async () => {
    const s = await fixture();
    const start = await s.store.create({ title: "Shop", body: "<p>Milk</p>" });
    let busy = 1;
    const other = createNotesStore({ ...s.options, fetch: s.pod.fetch });
    const race = async (url: string, init: RequestInit | undefined) => {
      if (url !== start.url || init?.method !== "PUT" || busy === 0) return undefined;
      busy--;
      const latest = (await other.read(start.url)) as StoredNote;
      await other.save(latest, { labels: [...latest.labels, `L${busy}`] }, latest.etag);
      return undefined;
    };
    s.intercept(race);
    await s.store.save(start, { body: "<p>Oats</p>" }, start.etag);
    busy = 2;
    await s.store.save(start, { title: "Shopping" }, start.etag);
    const latest = await other.read(start.url);
    expect(latest).toMatchObject({ title: "Shopping", body: "<p>Oats</p>" });
    expect(latest?.labels.length).toBeGreaterThan(1);
    busy = 20;
    await expect(s.store.save(start, { labels: ["Mine"] }, start.etag)).rejects.toBeInstanceOf(
      NoteConflictError,
    );
  });

  it("saves conditionally, preserves labels/timestamps, caps history across many saves and reports conflicts", async () => {
    const s = await fixture();
    let note = await s.store.create({ body: "first", labels: ["home"] });
    const original = note;
    for (let index = 1; index <= 25; index++) {
      s.clock(new Date(NOW.getTime() + index * 600_000));
      note = await s.store.save(note, { body: `body ${index}` }, note.etag);
      expect(note.revisions.length).toBe(Math.min(index + 1, 20));
      expect(note.revisions.at(-1)?.wasRevisionOf).toBeUndefined();
    }
    expect(note.created).toBe(original.created);
    expect(note.labels).toEqual(["home"]);
    expect(note.revisions[0]?.id).toBe(`${note.url}#rev-25`);
    expect(await s.store.read(note.url)).toEqual({
      ...note,
      readOnly: false,
      localGeneration: expect.any(Number),
    });
    await expect(
      s.store.save(original, { body: "Stale", preserveCurrent: true }, original.etag),
    ).rejects.toBeInstanceOf(NoteConflictError);
    await expect(s.store.save(note, {}, 'W/"x"')).rejects.toBeInstanceOf(ConcurrencyValidatorError);
    expect(new NoteConflictError(note.url)).toMatchObject({
      name: "NoteConflictError",
      url: note.url,
      status: 412,
    });
    s.intercept(async (_url, init) =>
      init?.method === "PUT" ? new Response(null, { status: 403 }) : undefined,
    );
    await expect(s.store.save(note, {}, note.etag)).rejects.toMatchObject({ status: 403 });
  });

  it("archives, unarchives, trashes and restores body, labels, provenance and rebased history", async () => {
    const s = await fixture();
    let note = await s.store.create({ title: "Roundtrip", body: "first", labels: ["label"] });
    s.clock(new Date(NOW.getTime() + 600_000));
    note = await s.store.save(note, { body: "second" }, note.etag);
    const contents = note.revisions.map(
      ({ id: _id, wasRevisionOf: _previous, ...revision }) => revision,
    );
    const originalUrl = note.url;
    for (const operation of [
      s.store.archive.bind(s.store),
      s.store.trash.bind(s.store),
      s.store.restore.bind(s.store),
      s.store.unarchive.bind(s.store),
      s.store.trash.bind(s.store),
      s.store.restore.bind(s.store),
    ]) {
      const source = note;
      note = await operation(note);
      expect(note.revisions.map((revision) => revision.id)).toEqual(
        source.revisions.map((revision) => revision.id.replace(source.url, note.url)),
      );
      expect(note).toMatchObject({
        body: "second",
        labels: ["label"],
        created: source.created,
        creator: WEBID,
      });
      expect(
        note.revisions.map(({ id: _id, wasRevisionOf: _previous, ...revision }) => revision),
      ).toEqual(contents);
      expect(
        note.revisions.every(
          (revision) =>
            revision.id.startsWith(`${note.url}#`) &&
            (!revision.wasRevisionOf || revision.wasRevisionOf.startsWith(`${note.url}#`)),
        ),
      ).toBe(true);
      expect(s.pod.has(source.url)).toBe(false);
      if (note.location === "trashed") {
        expect(note.previous).toBe(source.location);
        expect(note.trashedAt).toBe(new Date(NOW.getTime() + 600_000).toISOString());
        const { dataset } = await readRdf(note.url, s.pod.fetch);
        expect(parseNote(note.url, dataset, "trashed")).toMatchObject(noteWithoutEtag(note));
      } else {
        expect(note.trashedAt).toBeUndefined();
        expect(note.previous).toBeUndefined();
      }
    }
    expect(note.url).toBe(originalUrl);
    expect(await s.store.list("active")).toEqual([
      { ...note, readOnly: false, localGeneration: expect.any(Number) },
    ]);
    expect(await s.store.unarchive(note)).toBe(note);
    const archived = await s.store.archive(note);
    expect(await s.store.archive(archived)).toBe(archived);
    const trash = await s.store.trash(archived);
    expect(await s.store.trash(trash)).toBe(trash);
    await expect(s.store.archive(trash)).rejects.toMatchObject({ code: "invalid-transition" });
    await expect(s.store.restore(note)).rejects.toMatchObject({ code: "invalid-transition" });
  });

  it("allocates move collisions without overwriting and handles resources with no file extension or history", async () => {
    const s = await fixture();
    const original = await s.store.create({ title: "Same" });
    const first = await s.store.archive(original);
    const second = await s.store.create({ title: "Same" });
    expect((await s.store.archive(second)).url).toBe(`${ROOT}archive/same-2.ttl`);
    expect(await s.store.read(first.url)).toEqual({
      ...first,
      readOnly: false,
      localGeneration: expect.any(Number),
    });
    const url = `${ROOT}extensionless`;
    const dataset = buildNote(url, { title: "Plain" });
    await writeRdf(url, dataset, { createOnly: true, fetchImpl: s.pod.fetch });
    const stored = await s.store.read(url);
    assert(stored);
    const noHistory = { ...stored, revisions: [], modified: undefined };
    const moved = await s.store.archive(noHistory);
    expect(moved.url).toBe(`${ROOT}archive/extensionless`);
    const imported = await s.store.unarchive({
      ...moved,
      revisions: moved.revisions.map((revision) => ({
        ...revision,
        id: "https://foreign.example/#original",
      })),
    });
    expect(imported.revisions[0]?.id).toBe(`${imported.url}#imported-0`);
    const trash = await s.store.trash(imported);
    expect((await s.store.restore({ ...trash, previous: undefined })).location).toBe("active");
  });

  it("rolls back a move on source delete conflict, preserving the source and the original failure", async () => {
    const s = await fixture();
    const note = await s.store.create();
    await expect(s.store.archive({ ...note, etag: null })).rejects.toBeInstanceOf(
      ConcurrencyValidatorError,
    );
    await expect(s.store.archive({ ...note, etag: 'W/"weak"' })).rejects.toBeInstanceOf(
      ConcurrencyValidatorError,
    );
    s.intercept(async (url, init) =>
      url === note.url && init?.method === "DELETE"
        ? new Response(null, { status: 412 })
        : undefined,
    );
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteConflictError);
    expect(s.pod.has(note.url)).toBe(true);
    expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(false);
    expect(
      s.calls
        .filter((call) => call.method === "DELETE")
        .every((call) => Boolean(call.headers.get("if-match"))),
    ).toBe(true);
    s.intercept(async (_url, init) =>
      init?.method === "DELETE" ? new Response(null, { status: 500 }) : undefined,
    );
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteMoveCleanupError);
  });

  it.each([
    404, 410,
  ])("keeps the destination when a committed DELETE loses its response (%s)", async (status) => {
    const s = await fixture();
    const note = await s.store.create({ body: "Only copy" });
    let deleted = false;
    s.intercept(async (url, init) => {
      if (url !== note.url) return;
      if (init?.method === "DELETE") {
        await s.pod.fetch(url, init);
        deleted = true;
        throw new TypeError("Lost response");
      }
      if (deleted) return new Response(null, { status });
    });
    const moved = await s.store.archive(note);
    expect(s.pod.has(note.url)).toBe(false);
    expect(s.pod.has(moved.url)).toBe(true);
    expect(moved.body).toBe("Only copy");
    expect(s.calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  it.each([
    401, 403,
  ])("rolls back definite source DELETE refusals (%s) without verification", async (status) => {
    const s = await fixture();
    const note = await s.store.create();
    s.intercept(async (url, init) =>
      url === note.url && init?.method === "DELETE" ? new Response(null, { status }) : undefined,
    );
    await expect(s.store.archive(note)).rejects.toMatchObject({
      name: "ResourceDeleteError",
      status,
    });
    expect(s.pod.has(note.url)).toBe(true);
    expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(false);
    expect(s.calls.filter((call) => call.url === note.url && call.method === "GET")).toEqual([]);
  });

  it.each([
    404, 410, 502,
  ])("keeps the destination when source DELETE commits but reports %s", async (status) => {
    const s = await fixture();
    const note = await s.store.create({ body: "Only surviving copy" });
    s.intercept(async (url, init) => {
      if (url !== note.url || init?.method !== "DELETE") return;
      await s.pod.fetch(url, init);
      return new Response(null, { status });
    });
    const moved = await s.store.archive(note);
    expect(s.pod.has(note.url)).toBe(false);
    expect((await s.store.read(moved.url))?.body).toBe("Only surviving copy");
    expect(s.calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  it.each([
    408,
    429,
    409,
    500,
    502,
    "transport",
  ])("verifies the original validator before rolling back an ambiguous DELETE (%s)", async (status) => {
    const s = await fixture();
    const note = await s.store.create();
    s.intercept(async (url, init) => {
      if (url !== note.url || init?.method !== "DELETE") return;
      if (typeof status === "string") throw new TypeError("Offline");
      return new Response(null, { status });
    });
    await expect(s.store.archive(note)).rejects.toThrow();
    expect(s.pod.has(note.url)).toBe(true);
    expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(false);
    expect(s.calls.filter((call) => call.url === note.url && call.method === "GET")).toHaveLength(
      1,
    );
  });

  it.each([
    "archive",
    "trash",
  ] as const)("survives a late source DELETE after a 504 during %s", async (action) => {
    const s = await fixture();
    const note = await s.store.create({
      title: "Family",
      body: "<p>Only copy</p>",
      labels: ["Keep"],
      reminder: new Date(NOW.getTime() + 60_000).toISOString(),
    });
    const destination = s.store.destinationOf(note, action) as string;
    let delayed!: RequestInit;
    s.intercept(async (url, init) => {
      if (url === note.url && init?.method === "DELETE") {
        delayed = init;
        return new Response(null, { status: 504 });
      }
    });
    s.calls.length = 0;
    await expect(s.store[action](note)).rejects.toMatchObject({ status: 504 });
    expect(new Headers(delayed.headers).get("if-match")).toBe(note.etag);
    const answer = await s.pod.fetch(note.url, delayed);
    const fresh = createNotesStore(s.options);
    const remaining = await fresh.list("active");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({
      title: note.title,
      body: note.body,
      labels: note.labels,
      reminder: note.reminder,
      reminderId: note.reminderId,
      revisions: note.revisions,
      created: note.created,
    });
    expect(remaining[0]?.etag).not.toBe(note.etag);
    expect(answer.status).toBe(412);
    expect(s.pod.has(destination)).toBe(false);
    const writes = s.calls.filter(({ method }) => method === "PUT" || method === "DELETE");
    expect(writes.map(({ url, method }) => [method, url])).toEqual([
      ["PUT", destination],
      ["DELETE", note.url],
      ["PUT", note.url],
      ["DELETE", destination],
    ]);
    expect(writes[2]?.headers.get("if-match")).toBe(note.etag);
    // Retry from the action which still holds the note it was given.
    s.intercept(async () => undefined);
    const moved = await s.store[action](note);
    expect(moved.body).toBe(note.body);
    expect(s.pod.has(note.url)).toBe(false);
  });

  it.each([
    "deleted",
    "edited",
    "refused",
    "same tag",
    "no tag",
  ])("keeps the destination unless the pending DELETE has been fenced out (%s)", async (race) => {
    const s = await fixture();
    const note = await s.store.create({ body: "Original" });
    let delayed!: RequestInit;
    s.intercept(async (url, init) => {
      if (url !== note.url) return;
      if (init?.method === "DELETE") {
        delayed = init;
        throw new TypeError("Connection lost");
      }
      if (init?.method !== "PUT") return;
      if (race === "deleted") await s.pod.fetch(note.url, delayed);
      if (race === "edited")
        await writeRdf(note.url, buildNote(note.url, { title: "New", body: "Later edit" }), {
          fetchImpl: s.pod.fetch,
          etag: note.etag,
        });
      if (race === "refused") return new Response(null, { status: 403 });
      if (race === "same tag")
        return new Response(null, { headers: { etag: note.etag as string } });
      if (race === "no tag") return new Response(null, { status: 204 });
    });
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteMoveUncertainError);
    expect(s.calls.filter(({ method }) => method === "DELETE")).toHaveLength(1);
    if (race !== "deleted") await s.pod.fetch(note.url, delayed);
    const fresh = createNotesStore(s.options);
    expect((await fresh.list("archived")).map(({ body }) => body)).toEqual(["Original"]);
    expect((await fresh.list("active")).map(({ body }) => body)).toEqual(
      race === "edited" ? ["Later edit"] : [],
    );
  });

  it.each([
    "archive",
    "trash",
  ] as const)("never restores the bytes an earlier DELETE can still match after %s", async (action) => {
    const s = await fixture();
    const note = await s.store.create({ title: "Return", body: "Keep this" });
    const first = await s.store[action](note);
    const back = action === "archive" ? "unarchive" : "restore";
    const before = await s.store[back](first);
    const bytes = await (await s.pod.fetch(before.url)).text();
    let delayed!: RequestInit;
    s.intercept(async (url, init) => {
      if (url === before.url && init?.method === "DELETE" && !delayed) {
        delayed = init;
        return new Response(null, { status: 504 });
      }
    });
    await expect(s.store[action](before)).rejects.toThrow();
    const fresh = createNotesStore(s.options);
    const source = await fresh.read(before.url);
    assert(source);
    const again = await fresh[action](source);
    const restored = await fresh[back](again);
    expect(restored.url).toBe(before.url);
    expect(restored.body).toBe(before.body);
    // A pod using a content-based ETag would honour that old DELETE on identical bytes.
    expect(new Headers(delayed.headers).get("if-match")).toBe(before.etag);
    expect(await (await s.pod.fetch(restored.url)).text()).not.toBe(bytes);
  });

  it("keeps both copies when a 502 cannot be verified", async () => {
    const s = await fixture();
    const note = await s.store.create();
    s.intercept(async (url, init) =>
      url === note.url && init?.method !== "HEAD" ? new Response(null, { status: 502 }) : undefined,
    );
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteMoveUncertainError);
    expect(s.pod.has(note.url)).toBe(true);
    expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(true);
  });

  it.each([
    "new-etag",
    "same-etag",
    "no-etag",
  ])("keeps the original destination when another tab replaces the deleted slug (%s)", async (validator) => {
    const s = await fixture();
    const note = await s.store.create({ body: "Original body" });
    s.intercept(async (url, init) => {
      if (url !== note.url) return;
      if (init?.method === "DELETE") {
        await s.pod.fetch(url, init);
        await writeRdf(
          url,
          buildNote(url, { title: "Replacement", body: "Unrelated replacement" }),
          {
            createOnly: true,
            fetchImpl: s.pod.fetch,
          },
        );
        throw new TypeError("Lost DELETE response");
      }
      if (validator === "new-etag") return;
      const response = await s.pod.fetch(url, init);
      const headers = new Headers(response.headers);
      if (validator === "same-etag") headers.set("etag", note.etag as string);
      else headers.delete("etag");
      return new Response(await response.text(), { headers });
    });
    const moved = await s.store.archive(note);
    expect((await s.store.read(note.url))?.body).toBe("Unrelated replacement");
    expect((await s.store.read(moved.url))?.body).toBe("Original body");
    expect(s.calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  it("treats a missing verification validator as uncertain when the body is unchanged", async () => {
    const s = await fixture();
    const note = await s.store.create({ body: "Original body" });
    s.intercept(async (url, init) => {
      if (url !== note.url || init?.method === "HEAD") return;
      if (init?.method === "DELETE") throw new TypeError("Lost response");
      const response = await s.pod.fetch(url, init);
      const headers = new Headers(response.headers);
      headers.delete("etag");
      return new Response(await response.text(), { headers });
    });
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteMoveUncertainError);
    expect(s.pod.has(note.url)).toBe(true);
    expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(true);
  });

  it("never rolls back a destination that another tab has modified", async () => {
    const s = await fixture();
    const note = await s.store.create({ body: "Original body" });
    const destination = `${ROOT}archive/note.ttl`;
    s.intercept(async (url, init) => {
      if (url !== note.url || init?.method !== "DELETE") return;
      const moved = await s.store.read(destination);
      assert(moved);
      await s.store.save(moved, { body: "Newer destination edit" }, moved.etag);
      return new Response(null, { status: 412 });
    });
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(AggregateError);
    expect((await s.store.read(destination))?.body).toBe("Newer destination edit");
    const deletion = s.calls.find((call) => call.url === destination && call.method === "DELETE");
    expect(deletion?.headers.get("if-match")).toBeTruthy();
    expect(deletion?.headers.get("if-match")).not.toBe((await s.store.read(destination))?.etag);
  });

  it.each([
    "transport",
    "http",
  ])("preserves both possible copies if the verification read fails (%s)", async (failure) => {
    const s = await fixture();
    const note = await s.store.create();
    s.intercept(async (url, init) => {
      if (url !== note.url || init?.method === "HEAD") return;
      if (init?.method === "DELETE") throw new TypeError("Lost response");
      if (failure === "transport") throw new TypeError("Offline");
      return new Response(null, { status: 503 });
    });
    await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteMoveUncertainError);
    await expect(s.store.archive(note)).rejects.toMatchObject({
      name: "NoteMoveUncertainError",
      source: note.url,
      destination: `${ROOT}archive/note-2.ttl`,
      message: expect.stringContaining("may exist twice"),
    });
    expect(s.pod.has(note.url)).toBe(true);
    expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(true);
    expect(
      s.calls.filter((call) => call.method === "DELETE").every((call) => call.url === note.url),
    ).toBe(true);
  });

  it("purges older than 30 days, retains 29-day and unstamped trash, and reports failures", async () => {
    const s = await fixture();
    const urls: string[] = [];
    for (const [title, days] of [
      ["old", 31],
      ["recent", 29],
      ["boundary", 30],
      ["failed", 31],
    ] as const) {
      s.clock(new Date(NOW.getTime() - days * 86_400_000));
      urls.push((await s.store.trash(await s.store.create({ title }))).url);
    }
    const missing = `${ROOT}.trash/missing.ttl`;
    await writeRdf(missing, buildNote(missing, { title: "No timestamp" }), {
      createOnly: true,
      fetchImpl: s.pod.fetch,
    });
    s.clock(NOW);
    s.intercept(async (url, init) =>
      url === urls[3] && init?.method === "DELETE"
        ? new Response(null, { status: 403 })
        : undefined,
    );
    const result = await s.store.purgeTrash();
    expect(result.deleted).toEqual([urls[0]]);
    expect(result.failed).toEqual([
      { url: urls[3], error: expect.objectContaining({ status: 403 }) },
    ]);
    expect(s.pod.has(urls[1] as string)).toBe(true);
    expect(s.pod.has(urls[2] as string)).toBe(true);
    expect(s.pod.has(missing)).toBe(true);
    expect(await s.store.purgeTrash(32)).toEqual({ deleted: [], failed: [] });
    for (const days of [-1, Number.NaN, Infinity])
      await expect(s.store.purgeTrash(days)).rejects.toThrow(RangeError);
    const recent = await s.store.read(urls[1] as string);
    assert(recent);
    await s.store.deleteForever(recent.url, recent.etag);
    expect(s.pod.has(urls[1] as string)).toBe(false);
    const foreign = `${ROOT}.trash/foreign.ttl`;
    await writeRdf(foreign, new Store(), { createOnly: true, fetchImpl: s.pod.fetch });
    await expect(s.store.deleteForever(foreign, null)).rejects.toBeInstanceOf(
      ConcurrencyValidatorError,
    );
    expect(s.pod.has(foreign)).toBe(true);
  });

  it("renames and deletes labels across active and archived notes with per-note failures", async () => {
    const s = await fixture();
    const active = await s.store.create({ title: "Active", labels: ["before", "other"] });
    const archive = await s.store.archive(
      await s.store.create({ title: "Archived", labels: ["before"] }),
    );
    const trash = await s.store.trash(
      await s.store.create({ title: "Trashed", labels: ["before"] }),
    );
    await s.store.create({ title: "Unchanged", labels: ["other"] });
    expect(await s.store.renameLabelEverywhere("before", "after")).toEqual([]);
    expect((await s.store.read(active.url))?.labels).toEqual(["after", "other"]);
    expect((await s.store.read(archive.url))?.labels).toEqual(["after"]);
    expect((await s.store.read(trash.url))?.labels).toEqual(["before"]);
    expect(await s.store.renameLabelEverywhere("after", "after")).toEqual([]);
    s.intercept(async (url, init) =>
      url === archive.url && init?.method === "PUT"
        ? new Response(null, { status: 412 })
        : undefined,
    );
    const failures = await s.store.deleteLabelEverywhere("after");
    expect(failures).toEqual([{ url: archive.url, error: expect.any(NoteConflictError) }]);
    expect((await s.store.read(active.url))?.labels).toEqual(["other"]);
    expect((await s.store.read(archive.url))?.labels).toEqual(["after"]);
  });

  it("merges existing labels without duplicates and retries a partially failed rename", async () => {
    const s = await fixture();
    const active = await s.store.create({ title: "Active", labels: ["A", "B", "keep"] });
    const archived = await s.store.archive(
      await s.store.create({ title: "Archived", labels: ["A"] }),
    );
    const destination = await s.store.create({ title: "Destination", labels: ["B"] });
    let fail = true;
    s.intercept(async (url, init) =>
      url === archived.url && init?.method === "PUT" && fail
        ? new Response(null, { status: 412 })
        : undefined,
    );
    expect(await s.store.renameLabelEverywhere("A", "B")).toEqual([
      { url: archived.url, error: expect.any(NoteConflictError) },
    ]);
    expect((await s.store.read(active.url))?.labels).toEqual(["B", "keep"]);
    expect((await s.store.read(archived.url))?.labels).toEqual(["A"]);
    fail = false;
    expect(await s.store.renameLabelEverywhere("A", "B")).toEqual([]);
    expect((await s.store.read(archived.url))?.labels).toEqual(["B"]);
    expect(await s.store.read(destination.url)).toEqual({
      ...destination,
      readOnly: false,
      localGeneration: expect.any(Number),
    });
    expect(await s.store.renameLabelEverywhere("A", "B")).toEqual([]);
  });

  it("guards every URL argument and note/location pairing before I/O and refuses redirects", async () => {
    const s = await fixture();
    const note = await s.store.create();
    s.calls.length = 0;
    for (const url of [
      "no-url",
      "https://evil.example/note.ttl",
      `${POD}docs/note.ttl`,
      `${ROOT}nested/note.ttl`,
      `${ROOT}a%2Fb`,
      `${ROOT}a%5Cb`,
      `${ROOT}note.ttl?q=x`,
      `${ROOT}note.ttl#it`,
      `${ROOT}archive/`,
    ]) {
      await expect(s.store.read(url)).rejects.toBeInstanceOf(OutOfScopeError);
      await expect(s.store.save({ ...note, url }, {}, note.etag)).rejects.toBeInstanceOf(
        OutOfScopeError,
      );
      await expect(s.store.trash({ ...note, url })).rejects.toBeInstanceOf(OutOfScopeError);
      await expect(s.store.deleteForever(url, note.etag)).rejects.toBeInstanceOf(OutOfScopeError);
    }
    await expect(
      s.store.save({ ...note, location: "archived" }, {}, note.etag),
    ).rejects.toBeInstanceOf(OutOfScopeError);
    await expect(s.store.deleteForever(note.url, note.etag)).rejects.toBeInstanceOf(
      OutOfScopeError,
    );
    expect(s.calls).toEqual([]);
    s.intercept(
      async () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
    );
    await expect(s.store.read(note.url)).rejects.toMatchObject({
      cause: expect.any(RedirectRefusedError),
    });
  });
});

function noteWithoutEtag({ etag: _etag, localGeneration: _generation, ...note }: StoredNote) {
  return note;
}

it("never deletes a replacement at the confirmed trash URL", async () => {
  const s = await fixture();
  const confirmed = await s.store.trash(
    await s.store.create({ title: "Same title", body: "Original" }),
  );
  const restored = await s.store.restore(confirmed);
  await s.store.archive(restored);
  // Simulate another client reusing the address that Notes now reserves.
  await writeRdf(
    restored.url,
    buildNote(restored.url, { title: "Same title", body: "Replacement" }),
    {
      fetchImpl: s.pod.fetch,
      createOnly: true,
    },
  );
  const other = await s.store.read(restored.url);
  assert(other);
  const replacement = await s.store.trash(other);
  expect(replacement.url).toBe(confirmed.url);
  expect(replacement.etag).not.toBe(confirmed.etag);
  s.calls.length = 0;
  await expect(s.store.deleteForever(confirmed.url, confirmed.etag)).rejects.toBeInstanceOf(
    NoteConflictError,
  );
  expect(s.calls.map(({ url, method }) => ({ url, method }))).toEqual([
    { url: confirmed.url, method: "HEAD" },
    { url: `${confirmed.url}.acl`, method: "GET" },
    { url: confirmed.url, method: "DELETE" },
  ]);
  expect(s.calls.at(-1)?.headers.get("if-match")).toBe(confirmed.etag);
  expect(await s.store.read(replacement.url)).toEqual({
    ...replacement,
    readOnly: false,
    localGeneration: expect.any(Number),
  });
});

it("reports a typed purge conflict if trash is replaced after listing", async () => {
  const s = await fixture();
  s.clock(new Date(NOW.getTime() - 31 * 86_400_000));
  const old = await s.store.trash(await s.store.create({ title: "Expired" }));
  s.clock(NOW);
  let replace = true;
  s.intercept(async (url, init) => {
    if (url !== old.url || init?.method !== "DELETE" || !replace) return;
    replace = false;
    await s.pod.fetch(url, { method: "DELETE" });
    await writeRdf(url, buildNote(url, { title: "Unrelated", body: "Keep" }), {
      createOnly: true,
      fetchImpl: s.pod.fetch,
    });
  });
  expect(await s.store.purgeTrash()).toEqual({
    deleted: [],
    failed: [{ url: old.url, error: expect.any(NoteConflictError) }],
  });
  expect((await s.store.read(old.url))?.body).toBe("Keep");
});

it("rolls back the stale destination on a concurrent source edit without a verification read", async () => {
  const s = await fixture();
  const original = await s.store.create({ title: "Concurrent", body: "Old content" });
  const edited = await s.store.save(original, { body: "New content" }, original.etag);
  s.calls.length = 0;
  await expect(s.store.archive(original)).rejects.toBeInstanceOf(NoteConflictError);
  expect(s.calls.filter((call) => call.method === "GET" && call.url === original.url)).toEqual([]);
  expect(await s.store.read(original.url)).toEqual({
    ...edited,
    readOnly: false,
    localGeneration: expect.any(Number),
  });
  expect(s.pod.has(`${ROOT}archive/concurrent.ttl`)).toBe(false);
});

it("retracts only its own archive when a second device moved and edited the note during the copy", async () => {
  const s = await fixture();
  const other = createNotesStore({ ...s.options, fetch: s.pod.fetch });
  const source = await s.store.create({ title: "Journey", body: "Old route" });
  const target = s.store.destinationOf(source, "archive");
  let version: string | null = null;
  s.intercept(async (url, init) => {
    if (url !== target || init?.method !== "PUT") return;
    const moved = await other.trash(source);
    await other.save(moved, { body: "New route" }, moved.etag);
    const answer = await s.pod.fetch(url, init);
    version = answer.headers.get("etag");
    return answer;
  });
  await expect(s.store.archive(source)).rejects.toBeInstanceOf(NoteConflictError);
  const deletes = s.calls.filter(({ method }) => method === "DELETE");
  expect(deletes.map(({ url }) => url)).toEqual([target]);
  expect(deletes[0]?.headers.get("if-match")).toBe(version);
  expect(await other.list("active")).toEqual([]);
  expect(await other.list("archived")).toEqual([]);
  expect((await other.list("trashed")).map((note) => note.body)).toEqual(["New route"]);
});

it("retracts the staged copy when another move wins between the source check and DELETE", async () => {
  const s = await fixture();
  const other = createNotesStore({ ...s.options, fetch: s.pod.fetch });
  const source = await s.store.create({ title: "Journey", body: "Old route" });
  const target = s.store.destinationOf(source, "archive");
  let status: number | undefined;
  s.intercept(async (url, init) => {
    if (url !== source.url || init?.method !== "DELETE") return;
    const moved = await other.trash(source);
    await other.save(moved, { body: "New route" }, moved.etag);
    const answer = await s.pod.fetch(url, init);
    status = answer.status;
    return answer;
  });
  await expect(s.store.archive(source)).rejects.toBeInstanceOf(NoteConflictError);
  expect(status).toBe(412);
  const deletes = s.calls.filter(({ method }) => method === "DELETE");
  expect(deletes.map(({ url }) => url)).toEqual([source.url, target]);
  expect(deletes[0]?.headers.get("if-match")).toBe(source.etag);
  expect(await other.list("active")).toEqual([]);
  expect(await other.list("archived")).toEqual([]);
  expect((await other.list("trashed")).map((note) => note.body)).toEqual(["New route"]);
});

it.each([
  "removed",
  "replaced",
  "denied",
] as const)("keeps the source when a just-created destination is %s before its reply arrives", async (mode) => {
  const s = await fixture();
  const source = await s.store.create({ title: "Tickets", body: "Saturday" });
  const target = s.store.destinationOf(source, "archive");
  s.intercept(async (url, init) => {
    if (url !== target) return;
    if (init?.method === "HEAD" && mode === "denied") return new Response(null, { status: 403 });
    if (init?.method !== "PUT") return;
    const response = await s.pod.fetch(url, init);
    if (mode === "removed") {
      await s.pod.fetch(url, {
        method: "DELETE",
        headers: { "if-match": response.headers.get("etag") as string },
      });
    } else if (mode === "replaced") {
      await writeRdf(url, buildNote(url, { title: "Plans", body: "Sunday" }), {
        etag: response.headers.get("etag"),
        fetchImpl: s.pod.fetch,
      });
    }
    return response;
  });
  const action = s.store.archive(source);
  await expect(action).rejects.toBeInstanceOf(NoteMoveUncertainError);
  if (mode === "denied") await expect(action).rejects.toMatchObject({ status: 403 });
  expect(s.calls.some(({ method }) => method === "DELETE")).toBe(false);
  expect((await s.store.read(source.url))?.body).toBe("Saturday");
  if (mode === "replaced") expect((await s.store.list("archived"))[0]?.body).toBe("Sunday");
});

it("confirms the exact copy on a server that gives a version only on GET", async () => {
  const s = await fixture();
  const source = await s.store.create({ title: "Appointment", body: "Monday" });
  s.intercept(async (url, init) => {
    if (init?.method !== "HEAD") return;
    const response = await s.pod.fetch(url, init);
    response.headers.delete("etag");
    return response;
  });
  const moved = await s.store.archive(source);
  expect((await s.store.read(moved.url))?.body).toBe("Monday");
  expect(s.pod.has(source.url)).toBe(false);
});

it.each([
  "transport",
  "http",
  "redirect",
])("rolls back a failed, uncommitted source delete (%s)", async (failure) => {
  const s = await fixture();
  const original = await s.store.create();
  s.calls.length = 0;
  s.intercept(async (url, init) => {
    if (url !== original.url || init?.method !== "DELETE") return;
    if (failure === "transport") throw new TypeError("Offline");
    if (failure === "redirect")
      return new Response(null, { status: 302, headers: { location: "https://evil.example/" } });
    return new Response(null, { status: 403 });
  });
  await expect(s.store.archive(original)).rejects.toBeInstanceOf(
    failure === "transport"
      ? TypeError
      : failure === "redirect"
        ? RedirectRefusedError
        : ResourceDeleteError,
  );
  expect(s.calls.filter((call) => call.method === "GET" && call.url === original.url)).toHaveLength(
    failure === "http" ? 0 : 1,
  );
  expect(s.pod.has(original.url)).toBe(true);
  expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(false);
});

it("verifies a transport that rejects without an Error and rolls back its uncommitted copy", async () => {
  const s = await fixture();
  const original = await s.store.create();
  s.calls.length = 0;
  s.intercept(async (url, init) => {
    if (url === original.url && init?.method === "DELETE") return Promise.reject();
  });
  await expect(s.store.archive(original)).rejects.toBeUndefined();
  expect(s.calls.filter((call) => call.method === "GET" && call.url === original.url)).toHaveLength(
    1,
  );
  expect(s.pod.has(original.url)).toBe(true);
  expect(s.pod.has(`${ROOT}archive/note.ttl`)).toBe(false);
});

it("orders read starts and acknowledged writes locally even when the resource clock moves backwards", async () => {
  const s = await fixture();
  const original = await s.store.create({ title: "Original" });
  let resume!: () => void;
  let captured!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const started = new Promise<void>((resolve) => {
    captured = resolve;
  });
  s.intercept(async (url, init) => {
    if (url !== original.url || (init?.method ?? "GET") !== "GET") return;
    const snapshot = await s.pod.fetch(url, init);
    captured();
    await gate;
    return snapshot;
  });
  const reading = s.store.read(original.url);
  await started;
  s.clock(new Date(NOW.getTime() - 60_000));
  const saved = await s.store.save(original, { title: "Written later" }, original.etag);
  resume();
  const stale = await reading;
  expect(stale?.etag).toBe(original.etag);
  expect(stale?.localGeneration).toBeLessThan(saved.localGeneration as number);
  expect(Date.parse(saved.modified as string)).toBeLessThan(
    Date.parse(original.modified as string),
  );
  const fresh = await s.store.read(original.url);
  expect(fresh?.etag).toBe(saved.etag);
  expect(fresh?.localGeneration).toBeGreaterThan(saved.localGeneration as number);
});

it("names where a move puts a note first, and nothing for a move that leaves it in place", async () => {
  const s = await fixture();
  const note = await s.store.create({ body: "first" });
  const archive = s.store.destinationOf(note, "archive");
  expect(archive).toBe(`${s.store.containers.archived}${note.url.split("/").at(-1)}`);
  const archived = await s.store.archive(note);
  expect(archived.url).toBe(archive);
  const trash = s.store.destinationOf(archived, "trash");
  const trashed = await s.store.trash(archived);
  expect(trashed.url).toBe(trash);
  expect(s.store.destinationOf(trashed, "restore")).toBe(archive);
  expect(s.store.destinationOf({ ...trashed, previous: undefined }, "restore")).toBe(
    `${s.store.containers.active}${note.url.split("/").at(-1)}`,
  );
  expect(s.store.destinationOf(note, "unarchive")).toBeUndefined();
  // A move that no longer fits the note's place (restoring a note not in the trash) is none.
  expect(s.store.destinationOf(note, "restore")).toBeUndefined();
});

it.each([
  404, 410, 412,
])("keeps the edit for conflict recovery when the note moved during save and the pod answers %i", async (status) => {
  const s = await fixture();
  const other = createNotesStore({ ...s.options, fetch: s.pod.fetch });
  const original = await s.store.create({ title: "Letter", body: "Dear" });
  s.calls.length = 0;
  s.intercept(async (url, init) => {
    if (url !== original.url) return;
    if (init?.method === "PUT") {
      const moved = await other.archive(original);
      await other.save(moved, { body: "Dear Jo" }, moved.etag);
      return new Response(null, { status });
    }
    if (status === 410) return new Response(null, { status });
  });
  await expect(s.store.save(original, { body: "Dear Sam" }, original.etag)).rejects.toBeInstanceOf(
    NoteConflictError,
  );
  expect((await other.list("archived"))[0]?.body).toBe("Dear Jo");
  expect(await other.list("active")).toEqual([]);
  const writes = s.calls.filter(({ method }) => method === "PUT");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.headers.get("if-match")).toBe(original.etag);
});

it("never merges an offline edit into a different note at the same address", async () => {
  const s = await fixture();
  const note = await s.store.createOnce(
    { title: "Private diary", body: "<p>Before</p>" },
    "original-note",
  );
  await writeRdf(
    note.url,
    buildNote(note.url, {
      title: "New note",
      body: note.body,
      instanceId: "another-note",
      now: NOW,
    }),
    { etag: note.etag, fetchImpl: s.pod.fetch },
  );
  await expect(
    s.store.save(note, { body: "<p>Private details</p>" }, note.etag),
  ).rejects.toBeInstanceOf(NoteConflictError);
  expect(await s.store.read(note.url)).toMatchObject({
    title: "New note",
    body: note.body,
    instanceId: "another-note",
  });
});

it.each([
  false,
  true,
])("retains another person's labels after an unanswered save (accepted %s)", async (accepted) => {
  const s = await fixture();
  const start = await s.store.create({ title: "Shopping", body: "<p>Milk</p>", labels: ["Food"] });
  const mine = { title: start.title, body: start.body, labels: ["Food", "Today"] };
  s.intercept(async (url, init) => {
    if (url !== start.url || init?.method !== "PUT") return undefined;
    if (accepted) await s.pod.fetch(url, init);
    throw new TypeError("Failed to fetch");
  });
  await expect(s.store.save(start, mine, start.etag)).rejects.toThrow();
  s.intercept(async () => undefined);
  const other = createNotesStore(s.options);
  const before = await other.read(start.url);
  if (!before) throw new Error("Missing note");
  await other.save(before, { labels: [...before.labels, "Trip"] }, before.etag);
  const saved = await s.store.save(start, mine, start.etag);
  expect([...saved.labels].sort()).toEqual(["Food", "Today", "Trip"]);
  expect((await s.store.read(start.url))?.labels).toContain("Trip");
});

it("recognizes a replacement by its creation date on older notes without an identifier", async () => {
  const s = await fixture();
  const origin = {
    archived: true,
    created: "2026-01-08T16:00:00.000Z",
    updated: "2026-01-09T10:00:00.000Z",
  };
  const old = await s.store.create({ title: "Letter", body: "<p>Dear</p>" }, origin);
  const moved = await s.store.unarchive(old);
  // Notes now leaves this address to the note that moved. Another client can still use it.
  await writeRdf(old.url, buildNote(old.url, { title: "Letter", body: "<p>Dear</p>", now: NOW }), {
    fetchImpl: s.pod.fetch,
    createOnly: true,
  });
  const other = await s.store.read(old.url);
  assert(other);
  expect(other.created).not.toBe(old.created);
  expect(moved.created).toBe(origin.created);
  await expect(s.store.save(old, { body: "<p>Private</p>" }, old.etag)).rejects.toBeInstanceOf(
    NoteConflictError,
  );
  expect((await s.store.read(other.url))?.body).toBe(other.body);
});

it("stops after repeated name refusals without removing the original", async () => {
  const s = await fixture();
  const note = await s.store.create({ title: "Crowded" });
  let attempts = 0;
  s.intercept(async (_url, init) => {
    if (init?.method !== "PUT") return;
    // Bound even a broken loop in the test.
    if (++attempts > 20) throw new Error("Unbounded allocation");
    return new Response(null, { status: 412 });
  });
  await expect(s.store.archive(note)).rejects.toThrow("No free name");
  expect(attempts).toBe(20);
  expect(await s.store.read(note.url)).toMatchObject({ title: note.title });
  expect(s.calls.some(({ method }) => method === "DELETE")).toBe(false);
});

it("respects a pod's explicit read-only response on a fresh read", async () => {
  const s = await fixture();
  const note = await s.store.create();
  s.intercept(async (url, init) => {
    if (url !== note.url) return;
    const response = await s.pod.fetch(url, init);
    response.headers.set("WAC-Allow", 'user="read",public=""');
    return response;
  });
  expect((await s.store.read(note.url))?.readOnly).toBe(true);
});

it("rebases a queued move when an identical save is confirmed after a lost reply", async () => {
  const s = await fixture();
  const saved = vi.fn();
  const store = createNotesStore({ ...s.options, saved });
  const note = await store.create({ title: "Trip", body: "First" });
  const input = { body: "Next" };
  s.intercept(async (url, init) => {
    if (url !== note.url || init?.method !== "PUT") return;
    await s.pod.fetch(url, init);
    throw new TypeError("Failed to fetch");
  });
  await expect(store.save(note, input, note.etag)).rejects.toThrow();
  const accepted = await store.read(note.url);
  s.clock(new Date(NOW.getTime() + 600_000));
  s.intercept(async () => undefined);
  const retried = await store.save(note, input, note.etag);
  expect(saved).toHaveBeenCalledExactlyOnceWith(note.url, note.etag, accepted?.etag);
  expect(retried.etag).toBe(accepted?.etag);
});

it("uses an exact read after a weak PUT before editing or moving the note again", async () => {
  const s = await fixture();
  s.intercept(async (url, init) => {
    if (init?.method !== "PUT") return;
    const { status } = await s.pod.fetch(url, init);
    return new Response(null, { status, headers: { ETag: 'W/"transformed"' } });
  });
  const note = await s.store.create({ title: "Train", body: "On time" });
  const edited = await s.store.save(note, { body: "Platform 5" }, note.etag);
  const archived = await s.store.archive(edited);
  expect(archived.body).toBe("Platform 5");
  expect(archived.etag).toBe((await s.store.read(archived.url))?.etag);
  expect(s.calls.some(({ headers }) => headers.get("If-Match") === 'W/"transformed"')).toBe(false);
});

it.each([
  null,
  'W/"weak"',
])("keeps unsendable text for review when a read names %s", async (etag) => {
  const s = await fixture();
  const note = await s.store.create({ title: "Plan", body: "Before" });
  s.intercept(async (url, init) => {
    if (url !== note.url) return;
    const response = await s.pod.fetch(url, init);
    if (etag) response.headers.set("ETag", etag);
    else response.headers.delete("ETag");
    return response;
  });
  const current = await s.store.read(note.url);
  assert(current);
  expect(current.etag).toBeNull();
  s.calls.length = 0;
  await expect(s.store.save(current, { body: "New words" }, current.etag)).rejects.toBeInstanceOf(
    NoteConflictError,
  );
  expect(s.calls.every(({ method }) => method === "GET")).toBe(true);
});

it("never merges into an older note replaced by another author with the same timestamp", async () => {
  const s = await fixture();
  const original = await s.store.create({ title: "Letter", body: "Hello" });
  await writeRdf(
    original.url,
    buildNote(original.url, {
      title: original.title,
      body: original.body,
      creator: "https://other.example/#me",
      now: NOW,
    }),
    { etag: original.etag, fetchImpl: s.pod.fetch },
  );
  await expect(s.store.save(original, { body: "Personal" }, original.etag)).rejects.toBeInstanceOf(
    NoteConflictError,
  );
  expect((await s.store.read(original.url))?.body).toBe("Hello");
});

it.each([
  "changed",
  "missing",
  "refused",
  "weak",
])("keeps the source when the only confirmation of the new copy is %s", async (failure) => {
  const s = await fixture();
  const note = await s.store.create({ title: "Letter", body: "Only copy" });
  const destination = s.store.destinationOf(note, "archive") as string;
  s.intercept(async (url, init) => {
    if (url !== destination) return;
    if (init?.method === "PUT") {
      const response = await s.pod.fetch(url, init);
      if (failure === "changed") {
        await writeRdf(url, buildNote(url, { title: "Replacement", body: "Other" }), {
          etag: response.headers.get("ETag"),
          fetchImpl: s.pod.fetch,
        });
      }
      return new Response(null, { status: response.status });
    }
    if (failure === "missing") return new Response(null, { status: 404 });
    if (failure === "refused") return new Response(null, { status: 403 });
    if (failure === "weak") {
      const response = await s.pod.fetch(url, init);
      response.headers.set("ETag", 'W/"weak"');
      return response;
    }
  });
  await expect(s.store.archive(note)).rejects.toBeInstanceOf(NoteMoveUncertainError);
  expect(s.calls.filter(({ method }) => method === "DELETE")).toEqual([]);
  expect((await s.store.read(note.url))?.body).toBe("Only copy");
  s.intercept(async () => undefined);
  expect((await s.store.read(destination))?.body).toBe(failure === "changed" ? "Other" : note.body);
});

it.each([
  "same",
  "other",
  "different input",
])("recognizes only the exact restore after losing its reply (%s)", async (state) => {
  const s = await fixture();
  const note = await s.store.create({ title: "Draft", body: "Before" });
  const input = { body: "Restored", preserveCurrent: true };
  s.intercept(async (url, init) => {
    if (url !== note.url || init?.method !== "PUT") return;
    await s.pod.fetch(url, init);
    throw new TypeError("Network interrupted");
  });
  await expect(s.store.save(note, input, note.etag)).rejects.toThrow();
  s.intercept(async () => undefined);
  const confirmed = await s.store.read(note.url);
  assert(confirmed);
  if (state === "other") {
    const other = createNotesStore(s.options);
    await other.save(confirmed, { labels: ["Changed"] }, confirmed.etag);
  }
  const retry = s.store.save(
    note,
    state === "different input" ? { ...input, body: "Something else" } : input,
    note.etag,
  );
  if (state === "same") {
    const saved = await retry;
    expect(saved.etag).toBe(confirmed.etag);
    expect(saved.revisions).toEqual(confirmed.revisions);
    expect(saved.revisions.some((item) => item.body === "Before")).toBe(true);
  } else await expect(retry).rejects.toBeInstanceOf(NoteConflictError);
  expect((await s.store.read(note.url))?.body).toBe("Restored");
});
