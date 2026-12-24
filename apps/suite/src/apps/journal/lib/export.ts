// AUTHORED-BY Claude Opus 5.6
import { exportMarkdown, type JournalEntry } from "@jeswr/solid-journal";
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { dayOneEntry, JOURNAL_FILE } from "./day-one";

export interface JournalArchive {
  blob: Blob;
  /** Photos that couldn't be read and were left out. */
  missing: number;
}
/**
 * A ZIP to keep: every entry in one Markdown file that shows its photos, the photos, and the
 * same entries as `Journal.json`, which Journal can import again. Photos are read a few at a
 * time and handed to the browser as they come, so a long journal is never all in memory.
 */
export async function exportArchive(
  entries: readonly JournalEntry[],
  photo: (url: string) => Promise<Blob>,
  onProgress: (done: number, total: number) => void,
): Promise<JournalArchive> {
  const parts: Blob[] = [];
  const done = Promise.withResolvers<void>();
  // Its only error is a file added after the end, and none is.
  const zip = new Zip((_error, chunk, last) => {
    parts.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
    if (last) done.resolve();
  });
  const names = new Map<string, string>();
  const urls = [...new Set(entries.flatMap((entry) => entry.images ?? []))];
  let missing = 0;
  let finished = 0;
  const queue = urls.values();
  const work = async () => {
    for (const url of queue) {
      try {
        const blob = await photo(url);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const name = `${String(names.size + 1).padStart(4, "0")}.${blob.type.slice(6).replace("jpeg", "jpg")}`;
        names.set(url, name);
        // Photos are compressed already.
        const file = new ZipPassThrough(`photos/${name}`);
        zip.add(file);
        file.push(bytes, true);
      } catch {
        missing++;
      }
      onProgress(++finished, urls.length);
    }
  };
  await Promise.all(Array.from({ length: 4 }, work));
  const text = (path: string, value: string) => {
    const file = new ZipDeflate(path);
    zip.add(file);
    file.push(strToU8(value), true);
  };
  text(
    "my-journal.md",
    exportMarkdown(
      entries.map((entry) => ({
        ...entry,
        images: (entry.images ?? []).flatMap((url) => {
          const name = names.get(url);
          return name ? [`photos/${name}`] : [];
        }),
      })),
    ),
  );
  text(
    "Journal.json",
    JSON.stringify(
      { metadata: JOURNAL_FILE, entries: entries.map((entry) => dayOneEntry(entry, names)) },
      null,
      2,
    ),
  );
  zip.end();
  await done.promise;
  return { blob: new Blob(parts, { type: "application/zip" }), missing };
}
