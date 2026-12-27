// AUTHORED-BY Claude Opus 5.5
/**
 * Crash-recovery drafts shared by every Slides window of one account. Each window writes only
 * its own entry and keeps the others, so two tabs never overwrite each other's unsaved work.
 * A new window adopts the entries of windows that have closed: with Web Locks, a window is
 * open while it holds its lock; without them, an entry untouched for `staleAfter` counts as
 * closed. With Web Locks, an adopting window also claims each closed window's lock (if it is
 * still free) and holds it until it closes, so two windows opening at once never both adopt
 * the same drafts.
 */
interface Entry {
  at: number;
  value: string;
}
interface Locks {
  request(
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: unknown) => Promise<void>,
  ): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[] }>;
}
export interface DraftStorage {
  /** Draft records to restore: those left by windows that have closed. */
  load(): Promise<string[]>;
  /** Replace this window's record. Throws when device storage is full or blocked. */
  save(value: string): void;
  dispose(): void;
}
const VERSION = 2;
const LEGACY = "legacy";

function hasEntries(value: string): boolean {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.length > 0;
    return ["drafts", "conflicts", "trash", "conflict"].some((key) => {
      const field = parsed?.[key];
      return Array.isArray(field) ? field.length > 0 : Boolean(field);
    });
  } catch {
    return true;
  }
}

export function createDraftStorage(
  key: string,
  options: {
    storage?: () => Storage;
    locks?: Locks | null;
    id?: string;
    now?: () => number;
    staleAfter?: number;
  } = {},
): DraftStorage {
  const storage = options.storage ?? (() => localStorage);
  const locks =
    options.locks === undefined
      ? ((globalThis.navigator as { locks?: Locks } | undefined)?.locks ?? null)
      : options.locks;
  const id = options.id ?? crypto.randomUUID();
  const now = options.now ?? Date.now;
  const staleAfter = options.staleAfter ?? 30 * 60 * 1000;
  const prefix = `${key}:window:`;
  // Only one current window writes the legacy key. Others write their own v2 records,
  // so concurrent localStorage read/modify/write cycles cannot erase another draft.
  let destination = key;
  const adopted = new Map<string, Map<string, string>>();
  let release: (() => void) | undefined;
  /** Settles when this window closes; every lock it holds is held until then. */
  const holding = new Promise<void>((resolve) => {
    release = resolve;
  });
  /** Settles once this window holds its lock (or could not take it). */
  let acquired: Promise<void> | undefined;
  if (locks) {
    acquired = new Promise<void>((resolve) => {
      locks
        .request(`${prefix}${id}`, {}, () => {
          resolve();
          return holding;
        })
        .catch(() => resolve());
    });
  }
  /**
   * Takes a closed window's lock if it is free and keeps it while this window is open, so no
   * other window adopts the same entry. Resolves false when another window holds it, and
   * undefined when the lock could not be requested at all.
   */
  const claim = (name: string): Promise<boolean | undefined> =>
    new Promise((resolve) => {
      try {
        (locks as Locks)
          .request(name, { ifAvailable: true }, (lock) => {
            resolve(Boolean(lock));
            return lock ? holding : Promise.resolve();
          })
          .catch(() => resolve(undefined));
      } catch {
        resolve(undefined);
      }
    });
  const read = (source: string): Record<string, Entry> | undefined => {
    const raw = storage().getItem(source);
    if (raw === null) return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.version !== undefined && parsed.version !== VERSION) return undefined;
      if (parsed?.version === VERSION && parsed.windows && typeof parsed.windows === "object") {
        const windows: Record<string, Entry> = Object.create(null);
        for (const [owner, entry] of Object.entries(parsed.windows as Record<string, Entry>))
          if (typeof entry?.value === "string" && Number.isFinite(entry.at)) windows[owner] = entry;
        return windows;
      }
    } catch {
      /* An unreadable record is offered as a legacy draft; restore reports it. */
    }
    return { [LEGACY]: { at: 0, value: raw } };
  };
  const liveWindows = async (): Promise<Set<string> | undefined> => {
    if (!locks) return undefined;
    await acquired;
    const names = (await locks.query()).held?.map((lock) => lock.name ?? "") ?? [];
    return new Set(
      names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)),
    );
  };
  const write = (source: string, windows: Record<string, Entry>) => {
    if (Object.keys(windows).length)
      storage().setItem(source, JSON.stringify({ version: VERSION, windows }));
    else storage().removeItem(source);
  };
  const remaining = (source: string) => {
    const windows = read(source);
    if (windows) {
      for (const [owner, value] of adopted.get(source) ?? []) {
        // In browsers without locks a sleeping tab might have come back meanwhile.
        if (windows[owner]?.value === value) delete windows[owner];
      }
    }
    return windows;
  };
  return {
    async load() {
      const sources = [key];
      const local = storage();
      if (typeof local.key === "function") {
        for (let at = 0; at < local.length; at++) {
          const name = local.key(at);
          if (name?.startsWith(prefix)) sources.push(name);
        }
      }
      const records = sources.map((source) => [source, read(source)] as const);
      let live: Set<string> | undefined;
      try {
        live = await liveWindows();
      } catch {
        live = undefined;
      }
      if (typeof local.key === "function") {
        // A window holding its own lock can only see itself alone if it got there first.
        // Where taking locks works but listing them isn't supported, reserve the slot instead.
        const first = live?.size === 1 && live.has(id);
        const reserved =
          locks && typeof locks.query !== "function" && (await claim(`${key}:primary`));
        if (!first && !reserved) destination = prefix + id;
      }
      const values: string[] = [];
      for (const [source, windows] of records) {
        if (!windows) continue;
        const accepted = adopted.get(source) ?? new Map<string, string>();
        for (const [owner, entry] of Object.entries(windows)) {
          if (owner === id) continue;
          const open = live ? live.has(owner) : now() - entry.at < staleAfter;
          if (open) continue;
          let value = entry.value;
          if (locks && !accepted.has(owner)) {
            if ((await claim(prefix + owner)) === false) continue;
            // Another window may have adopted and cleared the entry before the claim.
            const latest = read(source)?.[owner];
            if (!latest) continue;
            value = latest.value;
          }
          accepted.set(owner, value);
          values.push(value);
        }
        if (accepted.size) adopted.set(source, accepted);
      }
      return values;
    },
    save(value) {
      let windows = remaining(destination);
      if (!windows) {
        // A newer window may have upgraded either the shared record or our own slot.
        // Keep the same owner and lock but write only in an unused slot.
        const own = prefix + id;
        destination = storage().getItem(own) === null ? own : prefix + crypto.randomUUID();
        windows = {};
      }
      if (hasEntries(value)) windows[id] = { at: now(), value };
      else delete windows[id];
      write(destination, windows);
      // Do this only once the combined record has been stored successfully.
      for (const source of adopted.keys()) {
        if (source === destination) continue;
        const left = remaining(source);
        if (left) write(source, left);
      }
      adopted.clear();
    },
    dispose() {
      release?.();
    },
  };
}
