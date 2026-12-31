// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { z } from "zod";
import { onDiscardUnsaved } from "@/lib/session/device-storage";
import type { NotesStore, StoredNote } from "../lib/model/store";
import type { CaptureDraft } from "../lib/offline/capture-drafts";
import { CAPTURE_DRAFT_PREFIX } from "../lib/offline/keys";
import { noteDraftSchema, storedNoteSchema } from "../lib/offline/stored-note";
import { fitNoteTitle } from "../lib/ui/capture";
import { createPendingDrafts, type PendingDraft } from "./pending-drafts";

const draft = noteDraftSchema;
const stored = storedNoteSchema;
const snapshot = z.object({
  note: stored,
  draft,
  status: z.enum(["saving", "failed", "conflict", "read-only"]),
  base: draft.pick({ title: true, body: true, labels: true }).optional(),
});
type RegistryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
interface RegistrySeams {
  storage: RegistryStorage;
  tabId?: string;
  now: () => number;
}

/** Characters of text and history from which a draft is written less often. */
export const HEAVY_DRAFT = 200_000;
/** How long a heavy draft's changes wait for each other, in milliseconds. */
export const HEAVY_WAIT = 600;

const TAB_KEY = "suite.notes.tab-id";
export const HEARTBEAT_TTL = 30_000;
export const heartbeatKey = (id: string) => `suite.notes.heartbeat:${id}`;

/** A heartbeat younger than the TTL means a live page owns that tab id. */
export function heartbeatLive(storage: Pick<Storage, "getItem">, id: string, now: number) {
  const last = storage.getItem(heartbeatKey(id));
  return last !== null && Number.isFinite(Number(last)) && now - Number(last) <= HEARTBEAT_TTL;
}

/**
 * The tab id lives in sessionStorage so a reload keeps its own drafts. A page
 * clears its heartbeat on pagehide, so a reload finds no live heartbeat and
 * reuses the id; a duplicated tab copies sessionStorage while the original is
 * still live, so it sees a fresh heartbeat and takes a new id. Each account's
 * registry needs its own id too, as a new note is stored under the tab id alone.
 */
function getTabId(webId: string): string {
  try {
    const saved = sessionStorage.getItem(TAB_KEY);
    if (saved && !heartbeatLive(localStorage, saved, Date.now())) {
      const capture = localStorage.getItem(`${CAPTURE_DRAFT_PREFIX}:${saved}`);
      if (capture === null || JSON.parse(capture)?.webId === webId) return saved;
    }
  } catch {
    // Don't overwrite a draft whose owner can't be checked.
  }
  const id = crypto.randomUUID();
  try {
    sessionStorage.setItem(TAB_KEY, id);
  } catch {
    // The account's registry still has this id for the lifetime of the page.
  }
  return id;
}

/** Independent tabs own independent durable snapshots, including for the same note. */
export function createDraftRegistry(webId: string, seams: RegistrySeams) {
  const { storage, now, tabId = getTabId(webId) } = seams;
  // One per storage in this tab. When browser storage refuses a draft this is its
  // only copy after a route change. Never offer it to a different account or pod.
  const unsavedCaptures = new Map<
    string,
    { saved: CaptureDraft; version: { current: string | null } }
  >();
  const key = `suite.notes.pending-drafts.${webId}`;
  const prefix = `${key}:`;
  const heartbeat = () => {
    try {
      storage.setItem(heartbeatKey(tabId), String(now()));
    } catch {
      // Storage failure must not prevent editing or the unload prompt.
    }
  };
  /** On pagehide: this page no longer owns its tab id, so a reload may reuse it. */
  const release = () => {
    try {
      storage.removeItem(heartbeatKey(tabId));
    } catch {
      // Without storage the heartbeat simply goes stale.
    }
  };
  heartbeat();
  const envelope = z.object({
    version: z.literal(3),
    webId: z.literal(webId),
    tabId: z.string().min(1),
    updatedAt: z.number().finite(),
    revision: z.string().min(1),
    snapshot,
    claims: z.array(z.object({ key: z.string(), revision: z.string() })).optional(),
  });
  const oldEnvelope = envelope
    .omit({ tabId: true, updatedAt: true })
    .extend({ version: z.literal(2) });
  const storageKeys = () =>
    Array.from({ length: storage.length }, (_, index) => storage.key(index) as string);
  const noteKey = (url: string) => `${prefix}${url}:${tabId}`;
  const initial = new Map<string, PendingDraft>();
  const persisted = new Map<string, { entry: PendingDraft; revision: string; updatedAt: number }>();
  const claimed = new Map<string, Map<string, string>>();
  const removeExact = (storageKey: string, text: string) => {
    try {
      if (storage.getItem(storageKey) === text) storage.removeItem(storageKey);
    } catch {
      // Retain recovery whenever storage ownership cannot be checked.
    }
  };
  const write = (entry: PendingDraft) => {
    const revision = crypto.randomUUID();
    const updatedAt = now();
    storage.setItem(
      noteKey(entry.note.url),
      JSON.stringify({
        version: 3,
        webId,
        tabId,
        updatedAt,
        revision,
        snapshot: entry,
        claims: [...(claimed.get(entry.note.url) ?? [])].map(([key, revision]) => ({
          key,
          revision,
        })),
      }),
    );
    persisted.set(entry.note.url, { entry, revision, updatedAt });
  };
  try {
    // Own snapshots survive reload regardless of the heartbeat's age.
    for (const storageKey of storageKeys()) {
      if (!storageKey.startsWith(prefix)) continue;
      try {
        const record = envelope.parse(JSON.parse(storage.getItem(storageKey) ?? "null"));
        if (record.tabId !== tabId || storageKey !== noteKey(record.snapshot.note.url)) continue;
        initial.set(record.snapshot.note.url, record.snapshot);
        claimed.set(
          record.snapshot.note.url,
          new Map(
            (record.claims ?? [])
              .filter((claim) => claim.key.startsWith(`${prefix}${record.snapshot.note.url}:`))
              .map((claim) => [claim.key, claim.revision]),
          ),
        );
        persisted.set(record.snapshot.note.url, {
          entry: record.snapshot,
          revision: record.revision,
          updatedAt: record.updatedAt,
        });
      } catch {
        // One invalid record does not hide other drafts.
      }
    }
    const legacyText = storage.getItem(key);
    const legacy = z.object({
      version: z.literal(1),
      webId: z.literal(webId),
      drafts: z.array(snapshot),
    });
    let parsed = legacy.safeParse(undefined);
    try {
      parsed = legacy.safeParse(JSON.parse(legacyText ?? "null"));
    } catch {
      // Damaged aggregate recovery must not hide valid round-2 per-note records.
    }
    const old = new Map<string, PendingDraft>(
      parsed.success ? parsed.data.drafts.map((entry) => [entry.note.url, entry]) : [],
    );
    const oldKeys = new Map<string, string>();
    for (const storageKey of storageKeys()) {
      if (!storageKey.startsWith(prefix)) continue;
      try {
        const text = storage.getItem(storageKey) as string;
        const record = oldEnvelope.parse(JSON.parse(text));
        if (storageKey !== `${prefix}${record.snapshot.note.url}`) continue;
        old.set(record.snapshot.note.url, record.snapshot);
        oldKeys.set(storageKey, text);
      } catch {
        // A damaged legacy record cannot replace valid recovery.
      }
    }
    for (const entry of old.values()) {
      if (initial.has(entry.note.url)) continue;
      initial.set(entry.note.url, entry);
      write(entry);
    }
    for (const [storageKey, text] of oldKeys) removeExact(storageKey, text);
    if (parsed.success) removeExact(key, legacyText as string);
  } catch {
    // Migration failure keeps both in-memory and original durable recovery.
  }
  // A long note with its history takes megabytes, and storage is written while the page waits.
  // Its first change is written at once, the next ones together a moment later, and all of them
  // before the page can go away (see `settle`).
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const written = new Map<string, number>();
  const heavy = ({ note, draft }: PendingDraft) =>
    draft.body.length +
      note.body.length +
      note.revisions.reduce((sum, revision) => sum + revision.body.length, 0) >
    HEAVY_DRAFT;
  const keep = (entry: PendingDraft, leaving = false) => {
    const { url } = entry.note;
    if (persisted.get(url)?.entry === entry) return;
    if (!leaving && heavy(entry) && now() - (written.get(url) ?? 0) < HEAVY_WAIT) {
      waiting ??= setTimeout(settle, HEAVY_WAIT);
      return;
    }
    try {
      write(entry);
      written.set(url, now());
    } catch {
      // Keep the in-memory draft and prompt until its save succeeds.
    }
  };
  /** Write what still waits, because the page may go away. */
  const settle = () => {
    clearTimeout(waiting);
    waiting = undefined;
    for (const entry of pending.all()) keep(entry, true);
  };
  const pending = createPendingDrafts({
    initial: [...initial.values()],
    beforeDiscard(url) {
      // An explicit choice must fail visibly if it would reappear after reload. Remove
      // the adopted sources first, leaving this tab's copy for a retry if any step fails.
      const versions = new Map(claimed.get(url));
      const own = persisted.get(url);
      if (own) versions.set(noteKey(url), own.revision);
      for (const [key, revision] of versions) {
        const text = storage.getItem(key);
        if (text === null) continue;
        const record = envelope.parse(JSON.parse(text));
        if (record.revision !== revision || record.snapshot.note.url !== url) continue;
        storage.removeItem(key);
        if (storage.getItem(key) === text) throw new Error("The draft is still on this device");
      }
      claimed.delete(url);
      persisted.delete(url);
    },
    saved(url) {
      for (const [storageKey, revision] of claimed.get(url) ?? []) {
        try {
          const text = storage.getItem(storageKey) as string;
          if (envelope.parse(JSON.parse(text)).revision === revision) removeExact(storageKey, text);
        } catch {
          // Leave changed or damaged source records alone.
        }
      }
      claimed.delete(url);
    },
    persist(entries) {
      const urls = new Set(entries.map((entry) => entry.note.url));
      for (const entry of entries) keep(entry);
      for (const [url, { revision }] of persisted) {
        if (urls.has(url)) continue;
        try {
          const storageKey = noteKey(url);
          const record = envelope.parse(JSON.parse(storage.getItem(storageKey) ?? "null"));
          if (record.revision === revision) storage.removeItem(storageKey);
          persisted.delete(url);
        } catch {
          // Do not remove a key whose ownership cannot be established.
        }
      }
    },
  });
  const recovering = new Map<string, Promise<void>>();
  const recover = (note: StoredNote, create?: NotesStore["create"]): Promise<void> => {
    const running = recovering.get(note.url);
    if (running) return running;
    const work = async () => {
      const orphans: { storageKey: string; text: string; record: z.infer<typeof envelope> }[] = [];
      const sources = new Set<string>();
      try {
        for (const storageKey of storageKeys()) {
          if (!storageKey.startsWith(prefix)) continue;
          try {
            const text = storage.getItem(storageKey) as string;
            const record = envelope.parse(JSON.parse(text));
            if (
              record.tabId === tabId ||
              claimed.get(note.url)?.get(storageKey) === record.revision ||
              record.snapshot.note.url !== note.url ||
              storageKey !== `${prefix}${note.url}:${record.tabId}`
            )
              continue;
            for (const claim of record.claims ?? [])
              sources.add(`${claim.key}\u0000${claim.revision}`);
            if (heartbeatLive(storage, record.tabId, now())) continue;
            orphans.push({ storageKey, text, record });
          } catch {
            // Ignore invalid and foreign records.
          }
        }
      } catch {
        return;
      }
      orphans.sort((a, b) => b.record.updatedAt - a.record.updatedAt);
      // A recovered snapshot can itself become orphaned on reload. Its sources
      // are the same edits, not extra drafts to turn into separate notes.
      const independent = orphans.filter(
        ({ storageKey, record }) => !sources.has(`${storageKey}\u0000${record.revision}`),
      );
      if (!pending.get(note.url) && independent.length) {
        const newest = independent.shift() as (typeof orphans)[number];
        claimed.set(
          note.url,
          new Map([
            ...(newest.record.claims ?? [])
              .filter((claim) => claim.key.startsWith(`${prefix}${note.url}:`))
              .map(({ key, revision }) => [key, revision] as const),
            [newest.storageKey, newest.record.revision],
          ]),
        );
        pending.restore(newest.record.snapshot);
      }
      // Only the open editor handles additional, independent versions. Background
      // recovery can resume a conditional save but cannot create unrelated copies.
      if (!create) return;
      for (const orphan of independent) {
        try {
          const { draft } = orphan.record.snapshot;
          await create({ ...draft, ...fitNoteTitle(`${draft.title} (recovered)`, draft.body) });
          for (const claim of orphan.record.claims ?? []) {
            if (!claim.key.startsWith(`${prefix}${note.url}:`)) continue;
            try {
              const text = storage.getItem(claim.key);
              if (text && envelope.parse(JSON.parse(text)).revision === claim.revision)
                removeExact(claim.key, text);
            } catch {
              // Damaged sources must not make a successful creation run twice.
            }
          }
          removeExact(orphan.storageKey, orphan.text);
        } catch {
          // Leave failed recoveries durable for the next open/retry.
        }
      }
    };
    const promise = work();
    recovering.set(note.url, promise);
    void promise.finally(() => recovering.delete(note.url));
    return promise;
  };
  /** This account's drafts of notes outside this storage, those of tabs that closed included. */
  const outside = (
    here: (url: string) => boolean,
    onLive?: (url: string) => void,
  ): PendingDraft[] => {
    const found = new Map<string, { entry: PendingDraft; updatedAt: number }>();
    try {
      for (const storageKey of storageKeys()) {
        if (!storageKey.startsWith(prefix)) continue;
        try {
          const record = envelope.parse(JSON.parse(storage.getItem(storageKey) as string));
          const { url } = record.snapshot.note;
          if (here(url)) continue;
          if (record.tabId !== tabId && heartbeatLive(storage, record.tabId, now())) {
            onLive?.(url);
            continue;
          }
          if ((found.get(url)?.updatedAt ?? -1) < record.updatedAt)
            found.set(url, { entry: record.snapshot, updatedAt: record.updatedAt });
        } catch {
          // Damaged records are left alone.
        }
      }
    } catch {
      // Blocked storage keeps no drafts.
    }
    for (const entry of pending.all())
      if (!here(entry.note.url)) found.set(entry.note.url, { entry, updatedAt: 0 });
    return [...found.values()].map(({ entry }) => entry);
  };
  /** Delete every draft of a note, except what another open tab is still writing. */
  const discardAll = (url: string) => {
    pending.discard(url);
    try {
      for (const storageKey of storageKeys()) {
        if (!storageKey.startsWith(`${prefix}${url}:`)) continue;
        const owner = storageKey.slice(prefix.length + url.length + 1);
        if (owner === tabId || !heartbeatLive(storage, owner, now()))
          storage.removeItem(storageKey);
      }
    } catch {
      // Blocked storage keeps no drafts.
    }
  };
  const kept = (url: string) => {
    const entry = pending.get(url);
    return !!entry && persisted.get(url)?.entry === entry;
  };
  const keptAt = (url: string) => persisted.get(url)?.updatedAt;
  return {
    ...pending,
    unsavedCaptures,
    tabId,
    heartbeat,
    release,
    recover,
    settle,
    outside,
    discardAll,
    kept,
    keptAt,
  };
}
export type DraftRegistry = ReturnType<typeof createDraftRegistry>;
const registries = new Map<string, DraftRegistry>();
onDiscardUnsaved((webId) => {
  const drafts = registries.get(webId);
  drafts?.unsavedCaptures.clear();
  drafts?.forget();
});

/** Open capture boxes can be ahead of device storage, or storage may be full. */
export const openCaptures = new Set<() => string>();

export function unsavedPictureTexts(webId: string) {
  const pending = getPendingDrafts(webId);
  return [
    ...Array.from(openCaptures, (read) => read()),
    ...Array.from(pending.unsavedCaptures.values(), ({ saved }) => JSON.stringify(saved)),
    ...pending
      .all()
      .flatMap(({ note, draft }) =>
        [draft, note, ...note.revisions].flatMap(({ title, body }) => [title ?? "", body]),
      ),
  ];
}

/** One registry per browser document; storage survives reload even if its PUT is cancelled. */
export function getPendingDrafts(webId: string): DraftRegistry {
  const existing = registries.get(webId);
  if (existing) return existing;
  // Defer storage access through methods so unavailable browser storage remains recoverable in memory.
  const storage: RegistryStorage = {
    get length() {
      return localStorage.length;
    },
    key: (index) => localStorage.key(index),
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
  };
  const pending = createDraftRegistry(webId, {
    storage,
    now: Date.now,
  });
  const retry = () => void pending.retry();
  const leaving = () => {
    pending.settle();
    retry();
  };
  if (typeof window !== "undefined") {
    setInterval(pending.heartbeat, 10_000);
    window.addEventListener("online", retry);
    window.addEventListener("pagehide", (event) => {
      leaving();
      // A page entering the back/forward cache is still alive: keep its heartbeat.
      if (!event.persisted) pending.release();
    });
    window.addEventListener("pageshow", (event) => {
      // Restored from the back/forward cache: this page is live again.
      if (event.persisted) pending.heartbeat();
    });
    window.addEventListener("beforeunload", (event) => {
      pending.beforeUnload(event);
      if (pending.unsavedCaptures.size) {
        event.preventDefault();
        event.returnValue = "";
      }
      leaving();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") leaving();
    });
  }
  registries.set(webId, pending);
  return pending;
}
