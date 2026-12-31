// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { type EntryData, type JournalEntry, MOODS, validatePhoto } from "@jeswr/solid-journal";
import { unzipSync } from "fflate";
import { z } from "zod";
import { accessDenied } from "@/lib/bin";

/**
 * Day One's JSON export: a ZIP with one JSON file a journal and a `photos` folder. Journal's own
 * export is written the same way, with the mood added, so it can be read back here too.
 */
const photo = z.object({
  identifier: z.string(),
  md5: z.string().optional(),
  type: z.string().optional(),
});
const entry = z.object({
  creationDate: z.string(),
  modifiedDate: z.string().optional().catch(undefined),
  text: z.string().optional().catch(undefined),
  tags: z.array(z.string()).optional().catch(undefined),
  mood: z.enum(MOODS).optional().catch(undefined),
  title: z.string().optional().catch(undefined),
  photos: z.array(photo).optional().catch(undefined),
  location: z
    .object({
      placeName: z.string().optional(),
      localityName: z.string().optional(),
      country: z.string().optional(),
    })
    .optional()
    .catch(undefined),
  weather: z
    .object({
      conditionsDescription: z.string().optional(),
      temperatureCelsius: z.number().optional(),
    })
    .optional()
    .catch(undefined),
});
/** Marks a file that Journal wrote: its words are as they were typed, with nothing to undo. */
export const JOURNAL_FILE = { version: "1.0", generator: "Solid Journal" };
const journal = z.object({
  entries: z.array(z.unknown()),
  metadata: z.object({ generator: z.string().optional() }).optional().catch(undefined),
});

export interface DayOneEntry {
  data: EntryData;
  /** Within a single ZIP these names identify the pictures without unpacking them. */
  photoPaths: string[];
  /** Taken out of the file only when asked for: a long journal's photos are gigabytes. */
  photos: () => Blob[];
  /** Photos that Journal can't keep: another format, empty, over 10 MB, or not in the file. */
  missing: number;
}
export interface DayOneFile {
  entries: DayOneEntry[];
  /** Entries without a valid date, or with neither words, a title nor a photo we can keep. */
  skipped: number;
}
export class DayOneError extends Error {}

const MOMENT = /!\[[^\]]*\]\(dayone-moment:\/[^)]*\)/g;
const TYPES: Record<string, string> = {
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};
const LIMIT = 2 ** 31;
/** The words of a lifetime are a few megabytes; more would only be made to fill the memory. */
const TEXT_LIMIT = 200 * 1024 * 1024;
const second = (date: Date) => Math.floor(date.getTime() / 1000);
/** Possible matches. A title, mood or place can be the entire entry. */
export const sameEntry = ({ created, text, title, tags, mood, location, weather }: EntryData) =>
  JSON.stringify([
    second(created),
    text.trim(),
    title?.trim(),
    mood,
    location?.trim(),
    weather?.trim(),
    [...new Set(tags)].sort(),
  ]);

type ReadPhoto = (url: string) => Promise<Blob>;

/** Compare the actual pictures. The pod can list them in a different order. */
async function photoSet(files: readonly (string | Blob)[], read: ReadPhoto, signal: AbortSignal) {
  const sums: string[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const blob = typeof file === "string" ? await read(file) : file;
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    sums.push(new Uint8Array(digest).join("."));
  }
  return sums.sort().join("/");
}

/** When an import stopped part way through, skip only entries whose photos also made it. */
export async function entriesToImport(
  file: DayOneFile,
  saved: readonly JournalEntry[],
  read: ReadPhoto,
  signal: AbortSignal,
) {
  const groups = Map.groupBy(saved, sameEntry);
  const seen = new Set<string>();
  const checked = new Map<JournalEntry, string | null>();
  const fresh: DayOneEntry[] = [];
  let unchecked = false;
  let denied = false;
  next: for (const item of file.entries) {
    signal.throwIfAborted();
    const key = sameEntry(item.data);
    const source = JSON.stringify([key, item.photoPaths]);
    if (seen.has(source)) continue;
    seen.add(source);
    let wanted: string | undefined;
    for (const entry of groups.get(key) ?? []) {
      const images = entry.images ?? [];
      if (images.length !== item.photoPaths.length) continue;
      if (!images.length) continue next;
      wanted ??= await photoSet(item.photos(), read, signal);
      if (!checked.has(entry)) {
        try {
          checked.set(entry, await photoSet(images, read, signal));
        } catch (error) {
          signal.throwIfAborted();
          unchecked = true;
          denied ||= accessDenied(error);
          checked.set(entry, null);
        }
      }
      if (checked.get(entry) === wanted) continue next;
    }
    fresh.push(item);
  }
  return { fresh, unchecked, denied };
}

/** Day One escapes punctuation that needs none, which would show in search and while editing. */
function plain(text: string): string {
  return text
    .replace(MOMENT, "")
    .replace(/^(\s*\d*)\\(?=[.)+-])|\\([.!()+-])/gm, (whole, start, mark) =>
      start === undefined ? mark : whole,
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function titled(text: string): Pick<EntryData, "title" | "text"> {
  const [, title, rest] = /^#{1,2} +(.+)\n*([\s\S]*)$/.exec(text) ?? [];
  return title && rest?.trim() ? { title: title.trim(), text: rest.trim() } : { text };
}

export async function readDayOne(file: Blob): Promise<DayOneFile> {
  if (file.size > LIMIT) throw new DayOneError("This file is over 2 GB. Export fewer entries.");
  const zip = new Uint8Array(await file.arrayBuffer());
  const names = new Map<string, { path: string; size: number }>();
  let documents: Record<string, Uint8Array>;
  let words = 0;
  try {
    documents = unzipSync(zip, {
      filter: ({ name, originalSize }) => {
        const base = name.split("/").pop() as string;
        names.set(base.toLowerCase(), { path: name, size: originalSize });
        if (!/^[^._].*\.json$/i.test(base)) return false;
        words += originalSize;
        return words <= TEXT_LIMIT;
      },
    });
  } catch {
    throw new DayOneError("This isn't a ZIP file. In Day One, choose Export, then JSON.");
  }
  if (words > TEXT_LIMIT) throw new DayOneError("This journal is too large to import at once.");
  const result: DayOneFile = { entries: [], skipped: 0 };
  let found = false;
  for (const bytes of Object.values(documents)) {
    let parsed: ReturnType<typeof journal.safeParse>;
    try {
      parsed = journal.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      continue;
    }
    if (!parsed.success) continue;
    found = true;
    const ours = parsed.data.metadata?.generator === JOURNAL_FILE.generator;
    for (const raw of parsed.data.entries) {
      const item = entry.safeParse(raw).data;
      const created = new Date(item?.creationDate ?? "");
      const written = item?.text ?? "";
      const text = ours ? written : plain(written);
      if (!item || Number.isNaN(created.getTime())) {
        result.skipped++;
        continue;
      }
      const modified = new Date(item.modifiedDate ?? created);
      const { location, weather, mood, title } = item;
      const place = location?.placeName || location?.localityName || location?.country;
      const degrees = weather?.temperatureCelsius;
      const sky = [
        weather?.conditionsDescription,
        degrees === undefined ? undefined : `${Math.round(degrees)}°C`,
      ].filter(Boolean);
      const wanted = item.photos ?? [];
      const pictures = wanted.flatMap(({ md5, identifier, type = "jpeg" }) => {
        const mime = TYPES[type.toLowerCase()];
        const at =
          names.get(`${md5}.${type}`.toLowerCase()) ??
          names.get(`${identifier}.${type}`.toLowerCase());
        return mime && at && at.size > 0 && at.size <= 10 * 1024 * 1024
          ? [{ path: at.path, mime }]
          : [];
      });
      // Journal keeps an entry of only a mood or a place. Day One's own always have words.
      const noted = ours && Boolean(mood || place || sky.length || item.tags?.length);
      if (!text.trim() && !pictures.length && !title?.trim() && !noted) {
        result.skipped++;
        continue;
      }
      result.entries.push({
        photoPaths: pictures.map(({ path }) => path).sort(),
        data: {
          ...(title ? { title, text } : ours ? { text } : titled(text)),
          created,
          modified: Number.isNaN(modified.getTime()) ? created : modified,
          ...(mood ? { mood } : {}),
          ...(item.tags?.length ? { tags: item.tags } : {}),
          ...(place ? { location: place } : {}),
          ...(sky.length ? { weather: sky.join(", ") } : {}),
        },
        photos: () => {
          const paths = new Set(pictures.map(({ path }) => path));
          if (!paths.size) return [];
          const bytes = unzipSync(zip, { filter: ({ name }) => paths.has(name) });
          return pictures.map(({ path, mime }) => {
            const blob = new Blob([bytes[path] as Uint8Array<ArrayBuffer>], { type: mime });
            validatePhoto(blob);
            return blob;
          });
        },
        missing: wanted.length - pictures.length,
      });
    }
  }
  if (!found)
    throw new DayOneError("There's no journal in this file. In Day One, choose Export, then JSON.");
  return result;
}

/** One entry as Day One writes it. `photos` maps each photo's address to its name in the file. */
export function dayOneEntry(
  { title, text, created, modified, tags, location, weather, mood, images }: JournalEntry,
  photos: ReadonlyMap<string, string>,
) {
  return {
    creationDate: created.toISOString(),
    ...(modified ? { modifiedDate: modified.toISOString() } : {}),
    ...(title ? { title } : {}),
    text,
    ...(tags?.length ? { tags } : {}),
    ...(mood ? { mood } : {}),
    ...(location ? { location: { placeName: location } } : {}),
    ...(weather ? { weather: { conditionsDescription: weather } } : {}),
    ...(images?.length
      ? {
          photos: images.flatMap((url) => {
            const name = photos.get(url);
            if (!name) return [];
            const dot = name.lastIndexOf(".");
            return [{ identifier: name.slice(0, dot), type: name.slice(dot + 1) }];
          }),
        }
      : {}),
  };
}
