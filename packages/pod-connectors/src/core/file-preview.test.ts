// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  ARCHIVE_SAMPLES,
  LETTERBOXD_DIARY,
  NETFLIX_CSV,
  PLAIN_SAMPLES,
  TAKEOUT_ACTIVITY,
  TAKEOUT_VCF,
  zipOf,
} from "../../test/export-samples.js";
import { fileAdapterById } from "../file-adapters.js";
import { DamagedExportError, IntegrationSyncError } from "./errors.js";
import { type FileImportAdapter, type ImportFile, runFileImport } from "./file-import.js";
import { MAX_PREVIEW_BYTES, previewFileImport } from "./file-preview.js";
import { copyDataset } from "./incremental.js";
import { createStorageMemoryPod, memoryFile, streamedBytesFile, testPodWriter } from "./testing.js";
import { CLASSES, SCHEMA, WatchAction } from "./vocab.js";

const adapterFor = (id: string) => fileAdapterById(id) as FileImportAdapter;
const fileOf = (content: string | Uint8Array, name = "export") =>
  typeof content === "string" ? memoryFile(name, content) : streamedBytesFile(name, content, 4096);
const preview = (id: string, ...contents: (string | Uint8Array)[]) =>
  previewFileImport({ adapter: adapterFor(id), files: contents.map((one) => fileOf(one)) });

describe("what a file holds, before any of it is added", () => {
  it("counts the records, names a few and gives their dates", async () => {
    expect(await preview("netflix", NETFLIX_CSV)).toEqual({
      kinds: [
        {
          forClass: `${SCHEMA}WatchAction`,
          items: 2,
          names: ["Harbour Lights: Season 1: The Tide", "Paper Lanterns"],
          from: new Date("2026-01-02"),
          to: new Date("2026-02-14"),
        },
      ],
      skipped: 0,
      unread: 0,
    });
  });

  it("names and dates plays by the tracks and moments they point to", async () => {
    const { content } = ARCHIVE_SAMPLES.find(({ adapterId }) => adapterId === "spotify") as {
      content: Uint8Array;
    };
    const found = await preview("spotify", content);
    expect(found?.kinds).toEqual([
      {
        forClass: `${NS.MEDIA}PlaybackEvent`,
        items: 1,
        names: ["Slow Morning"],
        from: expect.any(Date),
        to: expect.any(Date),
      },
    ]);
  });

  it("tells the kinds in one archive apart, and counts people rather than their address book", async () => {
    const more = TAKEOUT_VCF.replaceAll("Alex", "Sam").replace("alex@", "sam@");
    const archive = zipOf({
      "Takeout/My Activity/YouTube/MyActivity.json": TAKEOUT_ACTIVITY,
      "Takeout/Contacts/All Contacts/All Contacts.vcf": TAKEOUT_VCF + more,
    });
    const held = await preview("google-takeout", archive);
    expect(held?.kinds.map(({ forClass, items, names }) => ({ forClass, items, names }))).toEqual([
      {
        forClass: "http://www.w3.org/2006/vcard/ns#Individual",
        items: 2,
        names: expect.arrayContaining(["Alex Example", "Sam Example"]),
      },
      { forClass: CLASSES.WatchAction, items: 1, names: ["Watched How to prune a fern"] },
    ]);
  });

  it.each(
    [...PLAIN_SAMPLES, ...ARCHIVE_SAMPLES.filter(({ member }) => !member)].map(
      (sample) => [sample.label, sample] as const,
    ),
  )("gives the number that the import then adds: %s", async (_label, sample) => {
    const { adapterId, name, content } = sample;
    const adapter = adapterFor(adapterId);
    const held = await previewFileImport({ adapter, files: [fileOf(content, name)] });
    const { records } = await runFileImport({
      adapter,
      file: fileOf(content, name),
      podWriter: testPodWriter(await createStorageMemoryPod(), adapterId),
    });
    expect(held?.kinds.reduce((sum, { items }) => sum + items, 0)).toBe(records?.added);
  });

  it("does not take a birthday for the time a contact is from", async () => {
    const born = TAKEOUT_VCF.replace("EMAIL", "BDAY:1950-03-04\r\nEMAIL");
    const archive = zipOf({ "Takeout/Contacts/All Contacts/All Contacts.vcf": born });
    const [people] = (await preview("google-takeout", archive))?.kinds ?? [];
    expect(people).toEqual({
      forClass: `${NS.VCARD}Individual`,
      items: 1,
      names: ["Alex Example"],
    });
  });

  it("counts what several files of one download hold together", async () => {
    const second = 'Title,Date\n"Night Ferry",3/1/2026\n"Paper Lanterns",2/14/2026\n';
    const held = await preview("netflix", NETFLIX_CSV, second);
    // The one that is in both files is one record.
    expect(held?.kinds).toMatchObject([{ items: 3, to: new Date("2026-03-01") }]);
  });

  it("says when there is nothing to add, and keeps the count when one file of several is empty", async () => {
    expect(await preview("netflix", "a,b\n1,2\n")).toEqual({ kinds: [], skipped: 0, unread: 0 });
    const held = await preview("netflix", "a,b\n1,2\n", NETFLIX_CSV);
    expect(held?.kinds).toMatchObject([{ items: 2 }]);
  });

  it("does not read a large download twice", async () => {
    const text = vi.fn(async () => NETFLIX_CSV);
    const half = {
      ...memoryFile("a.csv", ""),
      size: MAX_PREVIEW_BYTES / 2 + 1,
      text,
    } as ImportFile;
    expect(
      await previewFileImport({ adapter: adapterFor("netflix"), files: [half, half] }),
    ).toBeUndefined();
    expect(text).not.toHaveBeenCalled();
  });

  it("stops when it is told to", async () => {
    const stop = new AbortController();
    const reason = new Error("no longer wanted");
    stop.abort(reason);
    await expect(
      previewFileImport({
        adapter: adapterFor("letterboxd"),
        files: [fileOf(LETTERBOXD_DIARY)],
        signal: stop.signal,
      }),
    ).rejects.toBe(reason);
  });

  it("does not wait for an import of the same service that is running", async () => {
    const pod = await createStorageMemoryPod();
    const adapter = adapterFor("netflix");
    const [report, held] = await Promise.all([
      runFileImport({
        adapter,
        file: fileOf(NETFLIX_CSV),
        podWriter: testPodWriter(pod, "netflix"),
      }),
      preview("netflix", NETFLIX_CSV),
    ]);
    expect(report.records?.added).toBe(2);
    expect(held?.kinds).toMatchObject([{ items: 2 }]);
  });
});

/** An adapter that reads, replaces and removes what it wrote, as the real ones do. */
const steps = (importFile: FileImportAdapter["importFile"]): FileImportAdapter => ({
  ...adapterFor("netflix"),
  paged: false,
  importFile,
});
const film = (url: string, name: string) => {
  const dataset = copyDataset();
  const action = new WatchAction(url, dataset, DataFactory);
  action.types.add(CLASSES.WatchAction);
  action.types.add(CLASSES.Movie);
  action.name = name;
  return dataset;
};

describe("the store behind a preview", () => {
  const files = [memoryFile("export", "")];
  const document = (ctx: Parameters<FileImportAdapter["importFile"]>[1], slug: string) => ({
    slug,
    category: "media",
    forClass: CLASSES.WatchAction,
    additionalClasses: [CLASSES.Movie],
    dataset: film(`${ctx.resolve(slug)}#1`, slug),
  });

  it("answers with what was written, and forgets what was removed", async () => {
    const adapter = steps(async (_file, ctx) => {
      expect(await ctx.read("one.ttl")).toBeUndefined();
      await ctx.write(document(ctx, "one.ttl"));
      expect((await ctx.read("one.ttl"))?.size).toBeGreaterThan(0);
      await ctx.write(document(ctx, "one.ttl"));
      await ctx.write(document(ctx, "two.ttl"));
      await ctx.remove("two.ttl");
      const stored = await ctx.writeBinary({
        slug: "photo.jpg",
        contentType: "image/jpeg",
        body: new Uint8Array([1]),
      });
      expect(stored.created).toBe(true);
      ctx.skip();
    });
    // One record with two of the document's classes counts once.
    expect(await previewFileImport({ adapter, files })).toEqual({
      kinds: [{ forClass: CLASSES.WatchAction, items: 1, names: ["one.ttl"] }],
      skipped: 1,
      unread: 0,
    });
  });

  it("throws the importer's own error only when no other file could be read", async () => {
    let turn = 0;
    const damaged = steps(async (_file, ctx) => {
      if (turn++ % 2 === 0) throw new DamagedExportError("cut short");
      await ctx.write(document(ctx, "one.ttl"));
    });
    const both = await previewFileImport({ adapter: damaged, files: [...files, ...files] });
    expect(both?.kinds).toMatchObject([{ items: 1 }]);
    expect(both?.unread).toBe(1);
    const failed = previewFileImport({ adapter: damaged, files });
    await expect(failed).rejects.toBeInstanceOf(IntegrationSyncError);
    await expect(failed).rejects.toThrow("This file is damaged");
  });
});
