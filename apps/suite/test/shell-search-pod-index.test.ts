// AUTHORED-BY Claude Opus 5.6
import type { Entry } from "@jeswr/storage-client";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeDocument, PodIndex } from "../src/shell/search/pod-index";

const root = "https://pod.example/alice/";
const { namedNode, literal, blankNode } = DataFactory;
type Fact = readonly [subject: string, predicate: string, object: string];
/** Objects that are addresses become IRIs; the rest are literals. */
const facts = (...all: Fact[]) =>
  new Store(
    all.map(([subject, predicate, object]) =>
      DataFactory.quad(
        subject === "_" ? blankNode("b") : namedNode(subject),
        namedNode(predicate),
        object.startsWith("http") ? namedNode(object) : literal(object),
      ),
    ),
  );
const entry = (path: string, values: Partial<Entry> = {}): Entry => ({
  url: root + path,
  kind: path.endsWith("/") ? "container" : "resource",
  contentType: path.endsWith(".ttl") ? "text/turtle" : null,
  size: null,
  modified: null,
  types: [],
  ...values,
});
const titles = (index: PodIndex, query: string) => index.search(query).map((row) => row.title);

describe("describing a document", () => {
  const url = `${root}journal/a.ttl`;
  it("counts the one-word names of parts, such as slides, but no other single words", () => {
    const [item] = describeDocument(
      url,
      facts(
        [`${url}#it`, `${NS.DCT}title`, "Travel options"],
        [`${url}#slide-1`, `${NS.DCT}title`, "Ferries"],
        [`${url}#slide-1`, `${NS.SCHEMA}text`, "e7f3a"],
      ),
    ).values();
    expect(item?.body).toBe("Ferries");
  });
  // A note's words were shown as "Bob&#39;s".
  it("reads the characters that editors write as codes", () => {
    const [item] = describeDocument(
      url,
      facts(
        [`${url}#it`, `${NS.DCT}title`, "Tea"],
        [
          `${url}#it`,
          `${NS.SCHEMA}text`,
          "<p>Bob&#39;s&nbsp;tea &amp;amp; &lt;b&gt; &quot;x&quot;</p>",
        ],
      ),
    ).values();
    expect(item?.body).toBe(`Bob's tea &amp; <b> "x"`);
  });
  it("takes the main item's best name and all of the document's words", () => {
    const items = describeDocument(
      url,
      facts(
        [`${url}#it`, `${NS.RDFS}label`, "Second best"],
        [`${url}#it`, `${NS.SCHEMA}headline`, " Seedlings everywhere "],
        [`${url}#it`, `${NS.DCT}modified`, "2026-12-01T10:00:00Z"],
        [`${url}#it`, `${NS.RDF}type`, `${NS.SCHEMA}SocialMediaPosting`],
        [`${url}#it`, `${NS.SCHEMA}text`, "<p>Peas and @[Dana](https://pod.example/d)</p>"],
        [`${url}#it`, `${NS.SCHEMA}color`, "tint(0.5 0.11 250)"],
        [`${url}#rev-0`, `${NS.DCT}title`, "An old revision"],
        ["_", `${NS.SCHEMA}text`, "Marigolds too"],
      ),
    );
    expect([...items]).toEqual([
      [
        `${url}#it`,
        {
          title: "Seedlings everywhere",
          types: [`${NS.SCHEMA}SocialMediaPosting`],
          modified: new Date("2026-12-01T10:00:00Z"),
          body: "Second best · Peas and Dana · Marigolds too",
        },
      ],
    ]);
  });
  // Each saved version repeats the document, so words that were taken out were still found.
  it("leaves out what earlier versions said, and takes a document of one word", () => {
    const [item] = describeDocument(
      url,
      facts(
        [`${url}#it`, `${NS.DCT}title`, "Plan"],
        [`${url}#it`, `${NS.POD_DOCS}body`, "<p>Marigolds</p>"],
        [`${url}#rev-3`, `${NS.POD_DOCS}body`, "<p>Marigolds and secrets</p>"],
        // A renamed note was still found, and shown, by the title it used to have.
        [`${url}#rev-3`, `${NS.DCT}title`, "Divorce lawyer"],
      ),
    ).values();
    expect(item?.body).toBe("Marigolds");
  });
  it("names a record by what it is about, unless it has a name of its own", () => {
    const shelf = (...more: Fact[]) => [
      ...describeDocument(
        url,
        facts(
          [`${url}#it`, `${NS.CORE}about`, `${url}#work`],
          [`${url}#it`, "https://jeswr.org/ns/media-log#status", "want"],
          ...more,
        ),
      ).entries(),
    ];
    const work: Fact = [`${url}#work`, `${NS.DCT}title`, "Letters from the Moon"];
    expect(shelf(work).map(([id, { title }]) => [id, title])).toEqual([
      [`${url}#it`, "Letters from the Moon"],
    ]);
    expect(shelf(work, [`${url}#it`, `${NS.DCT}title`, "Mine"])[0]?.[1].title).toBe("Mine");
    // About something that this document doesn't describe, and a record of another document.
    expect(shelf()).toEqual([]);
    expect(shelf(["_", `${NS.CORE}about`, `${url}#work`])).toEqual([]);
  });
  it("lists each named item of a document without a main one", () => {
    const items = describeDocument(
      url,
      facts(
        [`${url}#a`, `${NS.SKOS}prefLabel`, "Food"],
        [`${url}#b`, `${NS.SKOS}prefLabel`, "Travel"],
        [`${url}#c`, `${NS.SCHEMA}color`, "red"],
        ["https://other.example/#it", `${NS.DCT}title`, "Someone else's"],
      ),
    );
    expect([...items.values()].map((item) => item.title)).toEqual(["Food", "Travel"]);
  });
  it("lists nothing for a main item without a name, or for the address book itself", () => {
    expect(
      describeDocument(
        url,
        facts([`${url}#it`, `${NS.SCHEMA}color`, "red"], [`${url}#x`, `${NS.DCT}title`, "Part"]),
      ).size,
    ).toBe(0);
    expect(
      describeDocument(
        url,
        facts(
          [`${url}#this`, `${NS.DCT}title`, "Contacts"],
          [`${url}#this`, `${NS.RDF}type`, `${NS.VCARD}AddressBook`],
        ),
      ).size,
    ).toBe(0);
  });
});

describe("the pod index", () => {
  it("leaves working data out", () => {
    const index = new PodIndex(root);
    for (const path of [
      "",
      ".well-known/x",
      "drive/.acl",
      "drive/a.csv.acl",
      "drive/Trip/Lisbon plan.shortcut.ttl",
      "settings/prefs.ttl",
      "groups/team.ttl",
      "wallet/credentials/a.json",
      "mail/a/messages/1.ttl",
      "photos/originals/a.jpg",
      "music/shared/5d1f0c9a-share-list/list.ttl",
      "music/shared/5d1f0c9a-share-list/a.mp3",
      "forms/survey-answers/1.ttl",
      "events/launch/rsvps/reply-0.ttl",
    ])
      expect(index.skips(root + path), path).toBe(true);
    expect(index.skips("https://other.example/a.ttl")).toBe(true);
    for (const path of [
      "forms/survey.ttl",
      "events/launch/index.ttl",
      "drive/settings/a.ttl",
      "notes/a.ttl",
      "mail/a/threads/1.ttl",
    ])
      expect(index.skips(root + path), path).toBe(false);
  });

  it("names files and folders in Drive, but not the apps' own files", () => {
    const index = new PodIndex(root);
    index.list(
      root,
      [
        entry("drive/Trip%20photo.jpg"),
        entry("drive/Trip/"),
        entry("chat/trip.bin"),
        entry("trip/"),
      ],
      true,
    );
    expect(titles(index, "trip").sort()).toEqual(["Trip", "Trip photo.jpg", "trip"]);
  });

  it("falls back to the file name for a document that names nothing", async () => {
    const index = new PodIndex(root);
    const file = entry("drive/readings.ttl");
    index.list(`${root}drive/`, [file], true);
    expect(titles(index, "readings")).toEqual([]);
    await index.describe(file, facts([`${file.url}#x`, `${NS.SCHEMA}color`, "red"]));
    expect(titles(index, "readings")).toEqual(["readings.ttl"]);
  });

  it("replaces what a document said before and drops what left a complete listing", async () => {
    const index = new PodIndex(root);
    const note = entry("notes/a.ttl", { modified: new Date(1000) });
    index.list(`${root}notes/`, [note, entry("notes/b.ttl")], true);
    await index.describe(note, facts([`${note.url}#it`, `${NS.DCT}title`, "Tulips"]));
    await index.describe(note, facts([`${note.url}#it`, `${NS.DCT}title`, "Daffodils"]));
    expect(titles(index, "tulips")).toEqual([]);
    expect(index.search("daffodils")[0]?.modified).toEqual(new Date(1000));
    expect(index.isCurrent(note)).toBe(true);
    expect(index.isCurrent({ ...note, modified: new Date(2000) })).toBe(false);
    index.list(`${root}notes/`, [], false);
    expect(titles(index, "daffodils")).toEqual(["Daffodils"]);
    index.list(`${root}notes/`, [], true);
    expect(titles(index, "daffodils")).toEqual([]);
  });

  it("forgets a folder with everything in it", () => {
    const index = new PodIndex(root);
    index.list(root, [entry("drive/")], true);
    index.list(`${root}drive/`, [entry("drive/Work/")], true);
    index.name(entry("drive/Work/Plan.csv"));
    index.add(`${root}drive/Work/Plan.csv`);
    expect(titles(index, "plan")).toEqual(["Plan.csv"]);
    index.remove(`${root}drive/`);
    expect(titles(index, "plan")).toEqual([]);
    expect(titles(index, "work")).toEqual([]);
  });

  it("matches words in the text and shows them", async () => {
    const index = new PodIndex(root);
    const note = entry("notes/a.ttl");
    await index.describe(
      note,
      facts(
        [`${note.url}#it`, `${NS.DCT}title`, "Garden"],
        [`${note.url}#it`, `${NS.SCHEMA}text`, "Water the seedlings on Friday"],
      ),
    );
    expect(index.search("seedl")).toMatchObject([
      { title: "Garden", snippet: "Water the seedlings on Friday", parent: `${root}notes/` },
    ]);
  });

  // Only the first 5,000 characters were searched, so the end of a report was never found.
  it("finds words anywhere in a long document, and shows the passage they are in", async () => {
    const index = new PodIndex(root);
    const report = entry("docs/report.ttl");
    const page = "<p>The ferry left the harbour on time again.</p>".repeat(5000);
    await index.describe(
      report,
      facts(
        [`${report.url}#it`, `${NS.DCT}title`, "Yearly report"],
        [`${report.url}#it`, `${NS.POD_DOCS}body`, `${page}<p>Seals &amp; <b>por</b>poises.</p>`],
      ),
    );
    expect(index.cut).toBe(false);
    expect(index.search("porpoi")).toMatchObject([
      { title: "Yearly report", snippet: "…on time again. Seals & porpoises." },
    ]);
  });

  it("says when a text is longer than what is searched", async () => {
    const index = new PodIndex(root);
    const file = entry("notes/a.ttl");
    const said = facts([`${file.url}#it`, `${NS.DCT}title`, "Log"]);
    await index.describe(file, said, "tide ".repeat(210_000));
    expect(index.cut).toBe(true);
    expect(titles(index, "tide")).toEqual(["Log"]);
  });

  it("changes nothing when the account goes while a long text is read", async () => {
    const index = new PodIndex(root);
    const file = entry("notes/a.ttl");
    const left = new AbortController();
    const reading = index.describe(
      file,
      facts([`${file.url}#it`, `${NS.DCT}title`, "Tulips"]),
      "bulbs ".repeat(20_000),
      left.signal,
    );
    left.abort();
    await expect(reading).rejects.toThrow();
    expect(titles(index, "tulips")).toEqual([]);
  });

  it("keeps an unread document's old entry, or its name, and has it read again", async () => {
    const index = new PodIndex(root);
    const modified = new Date(1000);
    const file = entry("drive/tulips.ttl", { modified });
    index.unread(file);
    expect(titles(index, "tulips")).toEqual(["tulips.ttl"]);
    expect(index.isCurrent(file)).toBe(false);
    await index.describe(file, facts([`${file.url}#it`, `${NS.DCT}title`, "Tulips"]));
    expect(index.isCurrent(file)).toBe(true);
    index.unread(file);
    expect(titles(index, "tulips")).toEqual(["Tulips"]);
    expect(index.isCurrent(file)).toBe(false);
  });

  it("has a document listed without a type read, and lists it by name until then", () => {
    const index = new PodIndex(root);
    const file = entry("drive/plan", { modified: new Date(1000) });
    index.list(`${root}drive/`, [file], true);
    expect(titles(index, "plan")).toEqual(["plan"]);
    expect(index.isCurrent(file)).toBe(false);
    index.name(file);
    index.list(`${root}drive/`, [file], true);
    expect(index.isCurrent(file)).toBe(true);
  });

  it("dates mail by the conversation, never by when its file was written", async () => {
    const index = new PodIndex(root);
    const modified = new Date("2026-12-23T09:00:00Z");
    const [undated, dated] = ["a", "b"].map((id) =>
      entry(`mail/me/threads/${id}.ttl`, { modified }),
    ) as [Entry, Entry];
    await index.describe(undated, facts([`${undated.url}#it`, `${NS.DCT}title`, "Harbour map"]));
    await index.describe(
      dated,
      facts(
        [`${dated.url}#it`, `${NS.DCT}title`, "Garden plan"],
        [`${dated.url}#it`, `${NS.DCT}modified`, "2026-11-10T09:00:00Z"],
      ),
    );
    expect(index.search("harbour")[0]?.modified).toBeUndefined();
    expect(index.search("garden")[0]?.modified).toEqual(new Date("2026-11-10T09:00:00Z"));
    expect(index.isCurrent(undated)).toBe(true);
  });
});

it("knows when a task is due", () => {
  const url = `${root}tasks/a.ttl`;
  const due = (value: string) =>
    describeDocument(
      url,
      facts(
        [`${url}#it`, `${NS.DCT}title`, "Water the peas"],
        [`${url}#it`, `${NS.WF}dateDue`, value],
      ),
    ).get(`${url}#it`)?.due;
  expect(due("2026-12-24T09:00:00Z")).toEqual(new Date("2026-12-24T09:00:00Z"));
  expect(due("soon")).toBeUndefined();
});

describe("in a build without Chat", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("leaves Chat's folder out, which is searched otherwise", () => {
    const index = new PodIndex(root);
    const day = `${root}chat/rooms/a/2026/12/24.ttl`;
    expect(index.skips(day)).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
    expect(index.skips(day)).toBe(true);
    expect(index.skips(`${root}notes/a.ttl`)).toBe(false);
  });
});
