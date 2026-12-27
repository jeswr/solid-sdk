// AUTHORED-BY Codex GPT-6
import { isDirectChild } from "@jeswr/solid-docs/layout";
import {
  type EntryData,
  type JournalEntry,
  MOODS,
  validateEntry,
  validatePhoto,
} from "@jeswr/solid-journal";
import type { Outbox } from "@jeswr/suite-sdk/offline";
import { z } from "zod";
import { strongVersion } from "@/lib/session/edit-scope";

export const JOURNAL_REPLAY = "journal.entry.v1";
export const journalFolder = (root: string) => new URL("journal/", root).href;
const CONTENT_TYPE = "application/vnd.solid-suite.journal";
const LOCAL = "journal-local-";
export const isWaitingEntry = (entry: JournalEntry) => !!entry.etag?.startsWith(LOCAL);

export interface Owner {
  webId: string;
  storageUrl: string;
}
const fields = z.object({
  text: z.string(),
  title: z.string().optional(),
  tags: z.array(z.string()).optional(),
  mood: z.enum(MOODS).optional(),
  images: z.array(z.string()).optional(),
  location: z.string().optional(),
  weather: z.string().optional(),
  created: z.iso.datetime().transform((date) => new Date(date)),
  modified: z.iso
    .datetime()
    .transform((date) => new Date(date))
    .optional(),
});
const record = z.object({
  webId: z.string(),
  storageUrl: z.string(),
  revision: z.uuidv4(),
  reservation: z.uuidv4().optional(),
  url: z.url(),
  data: fields,
  original: z.union([z.null(), z.object({ etag: z.string(), previous: fields.optional() })]),
  files: z.array(
    z.object({ id: z.uuidv4(), size: z.number().int().nonnegative(), type: z.string() }),
  ),
});

const imageUrl = (folder: string, file: { id: string; type: string }) =>
  new URL(`${file.id}.${file.type.slice(6).replace("jpeg", "jpg")}`, folder).href;
const malformed = () => new Error("This saved journal change couldn't be read safely.");

export function decodeEntry(owner: Owner, url: string, body: Uint8Array | null) {
  if (!body) throw malformed();
  const line = body.indexOf(10);
  if (line < 1) throw malformed();
  const folder = journalFolder(owner.storageUrl);
  const read = record.safeParse(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(0, line))),
  );
  if (!read.success) throw malformed();
  const { data, files, original, revision, webId, storageUrl, url: intended } = read.data;
  if (
    owner.webId !== webId ||
    owner.storageUrl !== storageUrl ||
    url !== intended ||
    !url.endsWith(".ttl") ||
    !isDirectChild(url, folder) ||
    (!original && url !== `${folder}${revision}.ttl`) ||
    (original &&
      !(original.previous ? original.etag.startsWith(LOCAL) : strongVersion(original.etag)))
  )
    throw malformed();
  let offset = line + 1;
  const pictures = files.map((file) => {
    const bytes = body.subarray(offset, offset + file.size);
    offset += file.size;
    const blob = new Blob([bytes.slice()], { type: file.type });
    validatePhoto(blob);
    const target = imageUrl(folder, file);
    if (!data.images?.includes(target)) throw malformed();
    return { blob, url: target, bytes, file };
  });
  if (offset !== body.byteLength) throw malformed();
  return {
    revision,
    reservation: read.data.reservation,
    original: original && {
      etag: original.etag,
      previous: original.previous && validateEntry(original.previous as EntryData),
    },
    entry: {
      ...validateEntry(data as EntryData),
      url,
      etag: LOCAL + revision,
    } satisfies JournalEntry,
    pictures,
  };
}
export type WaitingEntry = ReturnType<typeof decodeEntry>;

/** The header, words and original photo bytes are one atomic outbox record. */
export async function keepEntry(
  owner: Owner,
  outbox: Outbox,
  data: EntryData,
  existing: JournalEntry | undefined,
  photos: readonly Blob[],
): Promise<JournalEntry> {
  const folder = journalFolder(owner.storageUrl);
  const revision = crypto.randomUUID();
  const url = existing?.url ?? `${folder}${revision}.ttl`;
  if (!isDirectChild(url, folder) || !url.endsWith(".ttl")) throw malformed();
  if (existing && !isWaitingEntry(existing) && !strongVersion(existing.etag))
    throw new Error("Reload this entry before editing it.");
  const files: z.infer<typeof record>["files"] = photos.map((photo) => {
    validatePhoto(photo);
    return { id: crypto.randomUUID(), size: photo.size, type: photo.type };
  });
  const clean = validateEntry({
    ...data,
    images: [...(data.images ?? []), ...files.map((file) => imageUrl(folder, file))],
  });
  // A pending revision can be discarded independently of the next one. Give
  // that next revision its own bytes for the local photos it still refers to.
  const blobs = [...photos];
  if (existing && isWaitingEntry(existing) && data.images?.length) {
    const retained = new Set(data.images);
    for (const item of outbox.pending().reverse()) {
      if (item.url !== url || item.guard?.tag !== JOURNAL_REPLAY) continue;
      const body = await outbox.localBody(item.id);
      if (!body) continue;
      const prior = decodeEntry(owner, url, body);
      for (const photo of prior.pictures) {
        if (!retained.delete(photo.url)) continue;
        files.push(photo.file);
        blobs.push(photo.blob);
      }
      // New records already include all the preceding local photos. Older
      // records need the walk back to the original upload.
      if (!retained.size || (prior.reservation && prior.entry.etag === existing.etag)) break;
    }
  }
  const original = existing
    ? { etag: existing.etag, ...(isWaitingEntry(existing) ? { previous: existing } : {}) }
    : null;
  const header = JSON.stringify({
    webId: owner.webId,
    storageUrl: owner.storageUrl,
    revision,
    reservation: crypto.randomUUID(),
    url,
    original,
    data: clean,
    files,
  });
  const body = new Blob([header, "\n", ...blobs], { type: CONTENT_TYPE });
  const name = `${revision}.ttl`;
  await outbox.enqueue({
    op: existing ? "write" : "create",
    url,
    ...(!existing
      ? { container: folder, name, createOptions: { name, contentType: CONTENT_TYPE } }
      : strongVersion(existing.etag)
        ? { ifMatch: existing.etag }
        : {}),
    label: "Journal entry",
    guard: { tag: JOURNAL_REPLAY, assertions: { url, revision } },
    contentType: CONTENT_TYPE,
    body,
  });
  return { ...clean, url, etag: LOCAL + revision };
}
