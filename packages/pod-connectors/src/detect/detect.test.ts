// AUTHORED-BY Claude Opus 5.6
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  APPLE_XML,
  ARCHIVE_SAMPLES,
  GOODREADS_CSV,
  NETFLIX_CSV,
  PLAIN_SAMPLES,
  REDDIT_SAVED_POSTS,
  REDDIT_SUBSCRIBED,
  STRAVA_CSV,
  zipOf,
} from "../../test/export-samples.js";
import { createBankStatementsFileAdapter } from "../bank-statements/file-adapter.js";
import { HSBC } from "../bank-statements/fixtures.js";
import { openArchiveMember } from "../core/archive-member.js";
import type { ImportFile } from "../core/file-import.js";
import { fileImport, memoryFile, streamedBytesFile } from "../core/testing.js";
import { FILE_ADAPTERS, fileAdapterById } from "../file-adapters.js";
import { InflationBudget, TotalInflatedLimit } from "../google-takeout/zip-reader.js";
import {
  detectExport,
  type ExportDetection,
  MAX_SNIFFED_ENTRIES,
  SNIFF_BYTES,
  type UnknownReason,
} from "./index.js";
import { jsonPaths, recogniseBytes } from "./shapes.js";

const file = (name: string, content: string | Uint8Array) => streamedBytesFile(name, content, 4096);
const detect = (content: string | Uint8Array, name = "download") =>
  detectExport(file(name, content));
/** What these samples are when nothing but their columns speaks for them. */
const GUESSES: Readonly<Record<string, string>> = {
  "NetflixViewingHistory.csv": "title-and-date",
  "saved_posts.csv": "saved-links",
  "subscribed_subreddits.csv": "community-list",
};
const netflixGuess = { adapterId: "netflix", guess: "title-and-date" };
const adapterOf = (found: ExportDetection) =>
  found.kind === "recognised" ? found.match.adapterId : found.kind;

/** Open what detection suggests and import it, as a host does. */
async function importDetected(dropped: ImportFile, found: ExportDetection) {
  if (found.kind !== "recognised") throw new Error(`not recognised: ${found.kind}`);
  const adapter = fileAdapterById(found.match.adapterId);
  if (!adapter) throw new Error("no adapter");
  const input = found.match.member ? await openArchiveMember(dropped, found.match.member) : dropped;
  return fileImport(adapter, input);
}

describe("recognising a dropped export", () => {
  it("has a plain sample or an archive sample for every file adapter", () => {
    const covered = new Set(
      [...PLAIN_SAMPLES, ...ARCHIVE_SAMPLES].map(({ adapterId }) => adapterId),
    );
    expect([...covered].sort()).toEqual(FILE_ADAPTERS.map((a) => a.metadata.id).sort());
  });

  // The dropped name says nothing: people rename files, and phones invent names.
  it.each(PLAIN_SAMPLES)("recognises $label by its contents and can import it", async (sample) => {
    const found = await detect(sample.content, "untitled");
    const guess = GUESSES[sample.name];
    expect(found).toEqual({
      kind: "recognised",
      match: { adapterId: sample.adapterId, ...(guess && { guess }) },
    });
    const named = file(sample.name, sample.content);
    const own = await detectExport(named);
    expect(own).toEqual({ kind: "recognised", match: { adapterId: sample.adapterId } });
    const { report } = await importDetected(named, own);
    expect(report.written.length).toBeGreaterThan(0);
  });

  it.each(ARCHIVE_SAMPLES)("recognises the $label ZIP and can import it", async (sample) => {
    const dropped = file("untitled", sample.content);
    const found = await detectExport(dropped);
    expect(found).toEqual({
      kind: "recognised",
      match: { adapterId: sample.adapterId, ...(sample.member ? { member: sample.member } : {}) },
    });
    const { report } = await importDetected(dropped, found);
    expect(report.written.length).toBeGreaterThan(0);
  });

  it("does not believe a file name", async () => {
    expect(await detect("hello,world\n1,2\n", "NetflixViewingHistory.csv")).toEqual({
      kind: "unknown",
      reason: "unrecognised",
    });
    // Named like Strava's export, holding something else.
    expect(await detect(zipOf({ "activities.csv": "a,b\n1,2\n" }))).toEqual({
      kind: "unknown",
      reason: "archive-unrecognised",
    });
  });

  it("recognises HSBC UK's file without a header, and says which layout it needs", async () => {
    const found = await detect(HSBC);
    expect(found).toEqual({
      kind: "recognised",
      match: { adapterId: "bank-statements", csvFormat: "hsbc-uk" },
    });
    const { report } = await fileImport(
      createBankStatementsFileAdapter({ csvFormat: "hsbc-uk", accountLabel: "Joint" }),
      file("x.csv", HSBC),
    );
    expect(report.written.length).toBeGreaterThan(0);
  });

  it("recognises an ordinary bank CSV by its date and amount columns", async () => {
    for (const header of [
      "Date,Description,Amount",
      "Posting Date,Memo,Debit,Credit",
      "Value date,Details,Money Out,Money In",
    ])
      expect(adapterOf(await detect(`${header}\n2026-01-01,a,1\n`))).toBe("bank-statements");
    expect(adapterOf(await detect("Date,Weather,Mood\n2026-01-01,a,1\n"))).toBe("unknown");
    expect(adapterOf(await detect("soon,maybe,1\nlater,perhaps,2\n"))).toBe("unknown");
    expect(adapterOf(await detect("01/02/2026,maybe,lots\n"))).toBe("unknown");
  });

  it("points contact, calendar, bookmark, mail and photo files at the app that reads them", async () => {
    const cases: [string | Uint8Array, string][] = [
      ["BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Alex\r\nEND:VCARD\r\n", "contacts"],
      ["First Name,Last Name,E-mail 1 - Value\nAlex,Example,a@example.org\n", "contacts"],
      ["BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n", "calendar"],
      ["<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<TITLE>Bookmarks</TITLE>", "bookmarks"],
      ["From alex@example.org Mon Jan 01 00:00:00 2026\nSubject: Hello\n\nHi\n", "mail"],
      [Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0), "photos"],
      [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a), "photos"],
      [new Uint8Array([0, 0, 0, 24, ...strToU8("ftypheic"), 0, 0]), "photos"],
      [zipOf({ "contacts.txt": "BEGIN:VCARD\nEND:VCARD\n" }), "contacts"],
      [zipOf({ "a/one.jpg": "x", "a/two.HEIC": "x" }), "photos"],
      [zipOf({ "Home.ics": "x", "Work.ics": "x" }), "calendar"],
      [zipOf({ "contacts.vcf": "x" }), "contacts"],
      [zipOf({ "Inbox.mbox": "x" }), "mail"],
    ];
    for (const [content, app] of cases)
      expect(await detect(content), app).toEqual({ kind: "elsewhere", app });
  });

  it("explains what is wrong with a file that nothing can read", async () => {
    // Mail reads only .mbox files from a ZIP.
    expect(await detect(zipOf({ "Inbox.mbx": "x" }))).toEqual({
      kind: "unknown",
      reason: "archive-unrecognised",
    });
    const locked = zipOf({ "a.csv": NETFLIX_CSV });
    // Set the encrypted flag in the local and central headers.
    const view = new DataView(locked.buffer, locked.byteOffset);
    view.setUint16(6, view.getUint16(6, true) | 1, true);
    const central = view.getUint32(locked.length - 6, true);
    view.setUint16(central + 8, view.getUint16(central + 8, true) | 1, true);
    const damaged = zipOf({ "a.csv": NETFLIX_CSV });
    damaged[0 + 30] = 0x7a; // The local name no longer matches the directory.
    const cases: [string | Uint8Array, UnknownReason][] = [
      ["", "empty"],
      [" \n\t ", "empty"],
      [zipSync({}), "empty"],
      [zipOf({ "__MACOSX/a.csv": "x", "folder/._b.csv": "x" }), "empty"],
      [zipOf({ "a.csv": NETFLIX_CSV }).slice(0, 60), "archive-damaged"],
      [damaged, "archive-damaged"],
      [locked, "archive-locked"],
      [zipOf({ "notes.md": "x", "inner.csv": "x,y\n", "b.txt": "" }), "archive-unrecognised"],
      [
        zipOf({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" }),
        "spreadsheet",
      ],
      [Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0, 0), "spreadsheet"],
      [Uint8Array.of(0x1f, 0x8b, 8, 0), "compressed"],
      ["%PDF-1.7\n", "document"],
      [Uint8Array.of(1, 2, 0, 3), "unrecognised"],
      ["<html><body>Hello</body></html>", "unrecognised"],
      ["<", "unrecognised"],
      ['{"hello":"world"}', "unrecognised"],
      ['"an unfinished quote\nstill open', "unrecognised"],
      ["Dear diary, today was fine.", "unrecognised"],
    ];
    for (const [content, reason] of cases)
      expect(await detect(content), reason).toEqual({ kind: "unknown", reason });
  });

  it("asks which to add when one ZIP holds files from several services", async () => {
    const found = await detect(
      zipOf({ "netflix.csv": NETFLIX_CSV, "again.csv": NETFLIX_CSV, "books.csv": GOODREADS_CSV }),
    );
    expect(found).toEqual({
      kind: "choose",
      matches: [
        { ...netflixGuess, member: "again.csv", members: ["again.csv", "netflix.csv"] },
        { adapterId: "goodreads", member: "books.csv" },
      ],
    });
    // A route beside another file is offered from the whole archive.
    expect(
      await detect(zipOf({ "a.csv": NETFLIX_CSV, "b.gpx": "<gpx/>", "c.xml": "<gpx />" })),
    ).toEqual({
      kind: "choose",
      matches: [{ ...netflixGuess, member: "a.csv" }, { adapterId: "activity-files" }],
    });
  });

  it("finds the file that matters behind many others", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 60; i++) files[`a/${String(i).padStart(3, "0")}.csv`] = "x,y\n1,2\n";
    files["zz/deep/NetflixViewingHistory.csv"] = NETFLIX_CSV;
    expect(await detect(zipOf(files))).toEqual({
      kind: "recognised",
      // The person hears that some files were not looked at.
      match: { adapterId: "netflix", member: "zz/deep/NetflixViewingHistory.csv", unchecked: 37 },
    });
  });

  it("names every file of one service, in number order", async () => {
    const statement = "Date,Description,Amount\n2026-01-13,Tea,-1.00\n";
    expect(
      await detect(
        zipOf({ "s/10.csv": statement, "s/2.csv": statement, "s/readme.txt": "Your statements" }),
      ),
    ).toEqual({
      kind: "recognised",
      match: {
        adapterId: "bank-statements",
        member: "s/2.csv",
        members: ["s/2.csv", "s/10.csv"],
      },
    });
  });

  it("adds only the files a service named, and says which look alike", async () => {
    expect(
      await detect(
        zipOf({
          "NetflixViewingHistory (1).csv": NETFLIX_CSV,
          "seen-at-the-cinema.csv": NETFLIX_CSV,
        }),
      ),
    ).toEqual({
      kind: "recognised",
      match: {
        adapterId: "netflix",
        member: "NetflixViewingHistory (1).csv",
        unsure: ["seen-at-the-cinema.csv"],
      },
    });
  });

  it("does not take Reddit's hidden posts, votes or moderated communities for saves", async () => {
    for (const [name, content] of [
      ["hidden_posts.csv", REDDIT_SAVED_POSTS],
      ["post_votes (1).csv", REDDIT_SAVED_POSTS],
      ["moderated_subreddits.csv", REDDIT_SUBSCRIBED],
      ["approved_submitter_subreddits.csv", REDDIT_SUBSCRIBED],
    ] as const)
      expect(await detect(content, name), name).toEqual({
        kind: "unknown",
        reason: "unrecognised",
      });
  });

  it("recognises a bank's file with another separator or a preamble", async () => {
    for (const text of [
      "Buchungstag;Verwendungszweck;Betrag\n13.01.2026;Tee;-1,00\n",
      "Date\tDetails\tAmount\n2026-01-13\tTea\t-1.00\n",
      "Account: Joint\nFrom 1 January\n\nDate,Details,Amount\n2026-01-13,Tea,-1.00\n",
    ])
      expect(adapterOf(await detect(text)), text).toBe("bank-statements");
  });

  it("looks inside a nested ZIP no further", async () => {
    expect(await detect(zipOf({ "inner.csv": zipOf({ "a.csv": NETFLIX_CSV }) }))).toEqual({
      kind: "unknown",
      reason: "archive-unrecognised",
    });
  });
});

describe("files in a ZIP that cannot be opened", () => {
  const bytesAt = (zip: Uint8Array) => new DataView(zip.buffer, zip.byteOffset);
  /** Break one member: its directory entry says that it is encrypted, or its local name differs. */
  function spoil(files: Record<string, string>, name: string, how: "locked" | "damaged") {
    const zip = zipOf(files);
    const view = bytesAt(zip);
    let at = view.getUint32(zip.length - 6, true);
    while (new TextDecoder().decode(zip.subarray(at + 46, at + 46 + name.length)) !== name)
      at += 46 + view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    if (how === "damaged") zip[local + 30] = 0x7a;
    else for (const flags of [local + 6, at + 8]) view.setUint16(flags, 1, true);
    return zip;
  }

  it("are named beside what was recognised", async () => {
    // They used to vanish without a word.
    const files = { "a.csv": GOODREADS_CSV, "b.csv": GOODREADS_CSV, "c.jpg": "x" };
    for (const how of ["locked", "damaged"] as const)
      expect(await detect(spoil(files, "b.csv", how))).toEqual({
        kind: "recognised",
        match: {
          adapterId: "goodreads",
          member: "a.csv",
          unread: [{ name: "b.csv", reason: how }],
        },
      });
    // A picture would not have been added in any case.
    expect(await detect(spoil(files, "c.jpg", "locked"))).toMatchObject({
      match: { adapterId: "goodreads", members: ["a.csv", "b.csv"] },
    });
    expect(await detect(spoil(files, "c.jpg", "locked"))).not.toHaveProperty("match.unread");
  });

  it("are named for an archive that is read whole, and for routes", async () => {
    const unread = [{ name: "two.gpx", reason: "locked" }];
    expect(
      await detect(spoil({ "one.gpx": "<gpx/>", "two.gpx": "<gpx/>" }, "two.gpx", "locked")),
    ).toEqual({ kind: "recognised", match: { adapterId: "activity-files", unread } });
    for (const files of [
      { "Takeout/a.txt": "x", "two.gpx": "x" },
      { "activities.csv": STRAVA_CSV, "two.gpx": "x" },
    ])
      expect(await detect(spoil(files, "two.gpx", "locked"))).toMatchObject({
        kind: "recognised",
        match: { unread },
      });
  });

  it("are the answer when nothing else in the ZIP is known", async () => {
    const files = { "a.csv": NETFLIX_CSV, "b.txt": "notes" };
    for (const [how, reason] of [
      ["locked", "archive-locked"],
      ["damaged", "archive-damaged"],
    ] as const)
      expect(await detect(spoil(files, "a.csv", how))).toEqual({ kind: "unknown", reason });
  });

  it("are not blamed for a budget that others spent", async () => {
    const files: Record<string, string> = { "NetflixViewingHistory.csv": NETFLIX_CSV };
    for (let i = 0; i < 3; i++) files[`${i}.csv`] = "x,y\n1,2\n";
    const charge = vi.spyOn(InflationBudget.prototype, "charge").mockImplementation(() => {
      if (charge.mock.calls.length > 1) throw new TotalInflatedLimit();
    });
    expect(await detect(zipOf(files))).toEqual({
      kind: "recognised",
      match: { adapterId: "netflix", member: "NetflixViewingHistory.csv", unchecked: 3 },
    });
    charge.mockRestore();
  });
});

describe("a file that is not UTF-8", () => {
  const latin = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
  it("is recognised by the same columns", async () => {
    const text = "Buchungstag;Empf\xe4nger;Betrag;W\xe4hrung\n13.01.2026;M\xfcller;-1,00;EUR\n";
    expect(adapterOf(await detect(latin(text)))).toBe("bank-statements");
    const wide = new Uint8Array(Uint16Array.from(`\uFEFF${text}`, (c) => c.charCodeAt(0)).buffer);
    expect(adapterOf(await detect(wide))).toBe("bank-statements");
  });
  it("does not freeze on a heading made of spaces", async () => {
    const from = performance.now();
    await detect(`Date,a${" ".repeat(60_000)}b\n1,2\n`);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});

describe("the bounds of recognition", () => {
  it("reads only the start of a very large file", async () => {
    let read = 0;
    const huge: ImportFile = {
      name: "export.xml",
      type: "",
      size: 5 * 1024 * 1024 * 1024,
      text: () => Promise.reject(new Error("must not read the whole file")),
      stream: () => {
        throw new Error("must not open the whole file");
      },
      slice: (start, end) => {
        read += end - start;
        return streamedBytesFile("", APPLE_XML.padEnd(end - start, " "), 4096) as {
          stream(): ReadableStream<Uint8Array>;
        };
      },
    };
    expect(adapterOf(await detectExport(huge))).toBe("apple-health");
    expect(read).toBe(SNIFF_BYTES);
  });

  it("stops a stream that has no ranges after the prefix", async () => {
    const cancel = vi.fn();
    const endless: ImportFile = {
      name: "a",
      type: "",
      size: Number.MAX_SAFE_INTEGER,
      text: () => Promise.reject(new Error("no")),
      stream: () =>
        new ReadableStream(
          {
            pull: (controller) => controller.enqueue(new Uint8Array(10_000).fill(0x61)),
            cancel,
          },
          { highWaterMark: 0 },
        ),
    };
    expect(await detectExport(endless)).toEqual({ kind: "unknown", reason: "unrecognised" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("works with a host that offers only text", async () => {
    expect(adapterOf(await detectExport(memoryFile("a", NETFLIX_CSV)))).toBe("netflix");
  });

  it("counts looks at likely names against the same limit", async () => {
    const files: Record<string, string> = { "activities.csv": "a,b\n" };
    for (let i = 0; i < MAX_SNIFFED_ENTRIES; i++)
      files[`${String(i).padStart(2, "0")}.csv`] = "a,b\n";
    // Sorted last among more entries than are looked at.
    files["zz.csv"] = NETFLIX_CSV;
    expect(adapterOf(await detect(zipOf(files)))).toBe("unknown");
  });

  it("gives a damaged entry no say and keeps looking", async () => {
    const zip = zipOf({ "a.csv": GOODREADS_CSV, "b.csv": NETFLIX_CSV });
    // Break the first entry's compressed data.
    zip.fill(0xff, 35, 60);
    expect(await detect(zip)).toEqual({
      kind: "recognised",
      match: {
        ...netflixGuess,
        member: "b.csv",
        unread: [{ name: "a.csv", reason: "damaged" }],
      },
    });
  });

  it("stops when it is cancelled, before and during the look", async () => {
    const aborted = AbortSignal.abort(new Error("cancelled"));
    await expect(detectExport(file("a", NETFLIX_CSV), aborted)).rejects.toThrow("cancelled");
    const controller = new AbortController();
    const zip = zipOf({ "a.csv": GOODREADS_CSV });
    const source = file("a", zip);
    const stopping: ImportFile = {
      ...source,
      slice: (start, end) => {
        // The first range is the prefix, the second the directory: stop at the entry's data.
        if (start > 0 && end - start > 22 && start < 60)
          controller.abort(new Error("cancelled midway"));
        return (source.slice as NonNullable<ImportFile["slice"]>)(start, end);
      },
    };
    await expect(detectExport(stopping, controller.signal)).rejects.toThrow("cancelled midway");
  });

  it("does not take a header cut off by the prefix for a whole one", () => {
    const bytes = strToU8("Title,Date");
    expect(recogniseBytes(bytes, true)).toEqual(netflixGuess);
    expect(recogniseBytes(bytes, false)).toEqual({ reason: "unrecognised" });
    expect(recogniseBytes(strToU8("   "), false)).toEqual({ reason: "unrecognised" });
  });

  it("reads keys from cut-off, escaped and malformed JSON", () => {
    expect([...jsonPaths('[{"a\\"b":1,"c":{"d":[{"e":')]).toEqual(['[].a\\"b', "[].c", "[].c.d"]);
    expect([...jsonPaths('{"a":{"b":{"c":{"d":{"e":1}}}}}')]).toEqual([
      "a",
      "a.b",
      "a.b.c",
      "a.b.c.d",
    ]);
    expect([...jsonPaths(']:{"a')]).toEqual([]);
  });

  it("tells a Telegram chat from other JSON with messages", async () => {
    expect(adapterOf(await detect('{"messages":[{"from_id":"user1"}]}'))).toBe("telegram");
    expect(adapterOf(await detect('{"left_chats":{"list":[]}}'))).toBe("telegram");
    expect(adapterOf(await detect('{"messages":[{"body":"x"}]}'))).toBe("unknown");
    expect(adapterOf(await detect('{"conversations":[{"mapping":{}}]}'))).toBe("chatgpt");
    expect(adapterOf(await detect('{"games":[{"appid":1}]}'))).toBe("steam");
    expect(adapterOf(await detect('[{"appid":1}]'))).toBe("steam");
  });

  it("recognises other headers the adapters accept", async () => {
    for (const [header, id] of [
      ["Work Id,Edition Id,Bookshelf", "storygraph"],
      ["Order Id,Title", "amazon-orders"],
      ["Begin Trip Time,Fare Amount", "uber"],
      ["Cycle start time,Cycle end time", "whoop"],
    ])
      expect(adapterOf(await detect(`${header}\n1,2,3\n`))).toBe(id);
    expect(adapterOf(await detect(STRAVA_CSV.replace("Activity ID", "ID de l'activité")))).toBe(
      "unknown",
    );
    expect(adapterOf(await detect('<ns:gpx xmlns:ns="x">'))).toBe("activity-files");
    expect(adapterOf(await detect("<OFX>\n<BANKMSGSRSV1>"))).toBe("bank-statements");
    expect(adapterOf(await detect("<!-- <HealthData> --><note />"))).toBe("unknown");
    // A system line that only looks like a chat.
    expect(adapterOf(await detect("14/02/2026, 09:30 - Something else entirely\nand more"))).toBe(
      "unknown",
    );
  });
});
