// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Reads the owner's pod for Ask: bounded, several files at a time, the apps' own data first. */
import type { PodItem } from "@jeswr/pod-ask";
import {
  createPodClient,
  type Entry,
  type PageCursor,
  type StorageClient,
} from "@jeswr/storage-client";
import { inLeftOutApp } from "@/lib/left-out-apps";
import type { PodSession } from "@/lib/session/pod-session";
import { inInbox, profileInboxes } from "./inbox";
import { type PodDocument, podItems } from "./items";
import { mailSnoozes } from "./items/people";
import { documentOf } from "./items/source";
import { registeredFolders } from "./registered";
import { askSearchCapabilities } from "./storage-description";

/** What people ask about most is read first, so that a limit is reached in the rest. */
const FIRST = [
  "calendar",
  "tasks",
  "trips",
  "contacts",
  "wallet",
  "money",
  "notes",
  "mail",
  "chat",
  "docs",
  "sheets",
  "places",
  "journal",
  "events",
  "slides",
  "recipes",
  "bookmarks",
  "media",
  "photos",
  "health",
  "music",
];
/** Folders that hold how the pod is run, not what is in it. */
const SKIPPED = new Set(["settings", "agent", "private", "apps", "templates", "public"]);
/** Parts of apps that repeat what another file says, or hold no words or what was deleted. */
const SKIPPED_PATHS =
  /^(?:(?:.*\/)?\.trash(?:\/|$)|mail\/attachments\/|photos\/(?:originals|thumbs|trash)\/|wallet\/(?:credentials|files)\/|places\/journeys\/)/;
const CONCURRENCY = 12;
const MAX_REQUESTS = 1200;
/** No single app may use up the reading of the others. */
const MAX_PER_FOLDER = 400;
const MAX_DEPTH = 10;
const MAX_LISTED = 5000;
const MAX_BYTES = 1024 * 1024;

const RDF_TYPE =
  /^(?:text\/turtle|application\/(?:ld\+json|n-triples|n-quads|trig|rdf\+xml))(?:;|$)/i;
const TEXT_TYPE = /^text\/(?:plain|markdown|csv)(?:;|$)/i;

export interface PodReading {
  items: PodItem[];
  /** Something was left out: a limit was reached, or a file or folder could not be read. */
  limited: boolean;
  inboxUnidentified: boolean;
}
export interface ReadProgress {
  /** Files and folders read so far, of those found so far. */
  read: number;
  found: number;
}
export interface ReadPodOptions {
  signal: AbortSignal;
  onProgress?: (progress: ReadProgress) => void;
  now?: Date;
  timeZone?: string;
}

interface Job {
  url: string;
  kind: "container" | "rdf" | "text";
  depth: number;
  rank: number;
  modified?: string;
}

/** How a listed file can be read, by its type or, when the server gives none, by its name. */
export function readable(entry: Pick<Entry, "url" | "contentType">): "rdf" | "text" | undefined {
  const name = new URL(entry.url).pathname.split("/").at(-1) as string;
  if (name.startsWith(".") || /\.(?:acl|acr|meta)$/i.test(name)) return undefined;
  if (entry.contentType)
    return RDF_TYPE.test(entry.contentType)
      ? "rdf"
      : TEXT_TYPE.test(entry.contentType)
        ? "text"
        : undefined;
  if (/\.(?:md|markdown|txt|csv)$/i.test(name)) return "text";
  return /\.(?:ttl|jsonld|nt|nq|trig|rdf)$/i.test(name) || !name.includes(".") ? "rdf" : undefined;
}

async function listing(
  storage: StorageClient,
  url: string,
  signal: AbortSignal,
  spend: () => boolean,
): Promise<{ entries: Entry[]; cut: boolean }> {
  const entries: Entry[] = [];
  const cursors = new Set<string>();
  let cursor: PageCursor | undefined;
  do {
    const page = await storage.list(url, {
      signal,
      maxBytes: 4 * MAX_BYTES,
      ...(cursor ? { cursor } : {}),
    });
    entries.push(...page.items);
    cursor = page.next ?? undefined;
    // A server that repeats a page would otherwise be read for ever.
    if (cursor && (cursors.has(cursor.url) || entries.length >= MAX_LISTED || !spend()))
      return { entries, cut: true };
    if (cursor) cursors.add(cursor.url);
  } while (cursor);
  return { entries, cut: false };
}

/** Newest first, so that a limit leaves out what is oldest. */
const byAge = (a: Entry, b: Entry) =>
  (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0) || b.url.localeCompare(a.url);

async function readDocuments(
  storage: StorageClient,
  inboxes: readonly string[],
  signal: AbortSignal,
  onProgress: ReadPodOptions["onProgress"],
  now: Date,
): Promise<{ documents: PodDocument[]; limited: boolean }> {
  const documents: PodDocument[] = [];
  const queues: Job[][] = [...FIRST, "the rest"].map(() => []);
  const perFolder = new Map<number, number>();
  const seen = new Set([storage.root]);
  const threadFolders = new Map<string, () => void>();
  const needed = new Set<string>();
  let requests = 0;
  let limited = false;
  const progress = { read: 0, found: 1 };
  const spend = () => {
    if (requests >= MAX_REQUESTS) {
      limited = true;
      return false;
    }
    requests++;
    return true;
  };
  const open = (entry: Entry, parent: Job) => {
    if (!storage.isWithinStorage(entry.url) || seen.has(entry.url)) return;
    const path = entry.url.slice(storage.root.length);
    // Read the actual messages first. Only a mixed snooze needs its thread
    // checked. Keep both passes within the same limits and listed entries.
    if (/^mail\/[^/]+\/threads\//.test(path) && !needed.has(entry.url)) {
      if (entry.kind === "container" && path.endsWith("/threads/"))
        threadFolders.set(entry.url, () => open(entry, parent));
      return;
    }
    seen.add(entry.url);
    const folder = path.split("/", 1).join();
    if (inLeftOutApp(path) || (SKIPPED.has(folder) && path !== folder)) return;
    if (SKIPPED_PATHS.test(path) || inInbox(entry.url, inboxes)) return;
    const kind = entry.kind === "container" ? "container" : readable(entry);
    if (!kind) return;
    // A text file inside an app's folder is the app's own bookkeeping, except for sheets.
    const known = FIRST.indexOf(folder);
    if (kind === "text" && known >= 0 && folder !== "sheets") return;
    if (parent.depth >= MAX_DEPTH || (entry.size ?? 0) > MAX_BYTES) {
      limited = true;
      return;
    }
    const rank = known < 0 ? FIRST.length : known;
    const count = (perFolder.get(rank) ?? 0) + 1;
    if (count > MAX_PER_FOLDER) {
      limited = true;
      return;
    }
    perFolder.set(rank, count);
    progress.found++;
    (queues[rank] as Job[]).push({
      url: entry.url,
      kind,
      depth: parent.depth + 1,
      rank,
      ...(entry.modified ? { modified: entry.modified.toISOString() } : {}),
    });
  };
  const run = async (job: Job) => {
    const { url, kind } = job;
    if (kind === "container") {
      const { entries, cut } = await listing(storage, url, signal, spend);
      limited ||= cut;
      for (const entry of entries.sort(byAge)) open(entry, job);
      return;
    }
    const document: PodDocument = { url, ...(job.modified ? { modified: job.modified } : {}) };
    if (kind === "rdf")
      document.dataset = (await storage.readRdf(url, { signal, maxBytes: MAX_BYTES })).dataset;
    else document.body = await (await storage.read(url, { signal, maxBytes: MAX_BYTES })).text();
    documents.push(document);
  };
  // Without the top folder there is nothing to answer from: that failure is the caller's.
  requests++;
  await run({ url: storage.root, kind: "container", depth: 0, rank: 0 });
  progress.read++;
  const drain = (resolve: () => void) => {
    let active = 0;
    const take = () => {
      if (signal.aborted) return undefined;
      const queue = queues.find((jobs) => jobs.length);
      return queue && spend() ? queue.shift() : undefined;
    };
    const next = () => {
      while (active < CONCURRENCY) {
        const job = take();
        if (!job) break;
        active++;
        void run(job)
          .catch(() => {
            limited = true;
          })
          .finally(() => {
            active--;
            progress.read++;
            onProgress?.({ ...progress });
            next();
          });
      }
      if (!active) resolve();
    };
    next();
  };
  await new Promise<void>(drain);
  signal.throwIfAborted();
  if (threadFolders.size) {
    const mail = documents.filter(({ url }) => url.startsWith(`${storage.root}mail/`));
    for (const iri of mailSnoozes(mail, now).mixed.keys()) {
      const url = documentOf(iri);
      const folder = new URL(".", url).href;
      needed.add(url);
      needed.add(folder);
      threadFolders.get(folder)?.();
    }
    await new Promise<void>(drain);
    signal.throwIfAborted();
  }
  return { documents, limited };
}

export async function readPodItems(
  session: PodSession,
  { signal, onProgress, now = new Date(), timeZone }: ReadPodOptions,
): Promise<PodReading> {
  const [{ storage }, inboxes] = await Promise.all([
    askSearchCapabilities(session, signal).then((capabilities) =>
      createPodClient({
        storage: session.storageUrl,
        fetch: session.fetch,
        capabilities,
        signal,
      }),
    ),
    profileInboxes(session, signal),
  ]);
  const [{ documents, limited }, registered] = await Promise.all([
    readDocuments(storage, inboxes.urls, signal, onProgress, now),
    registeredFolders(session, storage.root, signal),
  ]);
  const items = await podItems(
    documents,
    {
      storageUrl: storage.root,
      webId: session.webId,
      name: session.displayName,
      ...(inboxes.profile ? { profile: inboxes.profile } : {}),
    },
    { registered, now, timeZone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone },
  );
  signal.throwIfAborted();
  return { items, limited, inboxUnidentified: inboxes.unidentified };
}
