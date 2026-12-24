// AUTHORED-BY Claude Opus 5.6
import {
  type WalletItemData,
  WalletPrivacyError,
  type WalletRecord,
  WalletUnsupportedError,
} from "@jeswr/solid-wallet";
import { type CacheStorage, MAX_CACHE_CHARS, requestOf } from "@/lib/offline/read-cache";
import type { PodSession } from "@/lib/session/pod-session";
import { walletCacheKey } from "./offline-cache-key";

/**
 * Wallet's saved copy for offline use, so a card and its code open where there is no signal.
 *
 * Unlike Contacts and Calendar it keeps the cards of the last complete load, not the documents
 * behind them (`OfflineReadCache`). Opening Wallet proves that its folders are private with HEADs
 * and access documents. Replaying those from a cache would let an old answer pass for a check
 * made now, and a change could then be sent on the strength of it. A list of cards can only be
 * looked at.
 *
 * The rules are otherwise the same:
 * - Cards are saved only after a load whose privacy checks passed, or a change to a saved list.
 * - The copy stands in only while the device is known to be offline.
 * - A 401 or 403 for the folder or a card removes it at once, as does a 404 for the folder and a
 *   privacy check that answered no.
 * - Settings > Offline turns it off, and signing out removes it (`@/lib/session/device-storage`).
 * Attached files and credentials are not in it.
 */
export interface SavedCards {
  items: WalletRecord[];
  /** Documents that load could not read as cards. */
  skippedRecords: number;
  savedAt: Date;
}
export interface WalletCopyOptions {
  /** Whether the pod is known to be out of reach. */
  offline: () => boolean;
  /** Settings > Offline; `null` while the settings are still loading. */
  enabled: boolean | null;
}
/** Says, once a load has failed, whether that is only because the pod could not be reached. */
export type LoadWatch = (error: unknown) => boolean;

const REQUIRED_DATES = ["created", "modified"] as const;
const OPTIONAL_DATES = ["validFrom", "expires"] as const;

/** The device's storage; none for the demo pod, which is on this device already. */
export function walletCopyStorage(mode: PodSession["mode"]): CacheStorage | null {
  if (mode === "demo") return null;
  try {
    return globalThis.localStorage;
  } catch {
    return null; /* Private browsing may block it. */
  }
}

function dateFrom(value: unknown): Date {
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new TypeError("Not a date");
  return date;
}

type StoredCard = Record<keyof WalletItemData | "url" | "etag", unknown>;
function cardFrom(stored: StoredCard): WalletRecord {
  if ([stored.url, stored.name, stored.kind].some((text) => typeof text !== "string"))
    throw new TypeError("Not a card");
  const dates = [...REQUIRED_DATES, ...OPTIONAL_DATES.filter((field) => stored[field])];
  return {
    ...stored,
    ...Object.fromEntries(dates.map((field) => [field, dateFrom(stored[field])])),
  } as WalletRecord;
}

export class WalletCopy {
  private readonly key: string;
  private readonly folder: string;
  private enabled: boolean | null;
  /** Saved while the setting was unknown: written once it is known to be on. */
  private waiting: SavedCards | undefined;
  /** Requests so far that never reached the pod, that it refused, and that it failed to answer. */
  private lost = 0;
  private refused = 0;
  private faults = 0;

  constructor(
    session: Pick<PodSession, "webId" | "storageUrl">,
    private readonly storage: CacheStorage | null,
    private readonly options: WalletCopyOptions,
  ) {
    this.key = walletCacheKey(session.webId, session.storageUrl);
    this.folder = new URL("wallet/", session.storageUrl).href;
    this.enabled = options.enabled;
  }

  /** Off: nothing is saved or shown, and the existing copy is removed. */
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) this.clear();
    else if (this.waiting) this.save(this.waiting);
  }

  clear() {
    this.waiting = undefined;
    try {
      this.storage?.removeItem(this.key);
    } catch {
      /* Storage may be blocked. */
    }
  }

  /** An unreadable copy is no copy. */
  private read(): SavedCards | undefined {
    try {
      const stored = JSON.parse(this.storage?.getItem(this.key) ?? "null");
      return {
        items: stored.items.map(cardFrom),
        skippedRecords: Number(stored.skippedRecords),
        savedAt: dateFrom(stored.savedAt),
      };
    } catch {
      return undefined;
    }
  }

  /** The cards to show in place of the pod's, while it is known to be out of reach. */
  standIn(): SavedCards | undefined {
    return this.enabled !== false && this.options.offline() ? this.read() : undefined;
  }

  /** Keep what a complete load returned. Call only when its privacy checks passed. */
  save(cards: SavedCards) {
    this.waiting = this.enabled === null ? cards : undefined;
    if (!this.enabled) return;
    try {
      const text = JSON.stringify(cards);
      if (text.length > MAX_CACHE_CHARS) throw new RangeError("Saved copy is too large.");
      this.storage?.setItem(this.key, text);
    } catch {
      // Some of the cards would look like all of them: keep none.
      this.clear();
    }
  }

  /**
   * Follow a change the pod accepted. It never starts a copy, so a change that finishes after
   * signing out, or after "Clear saved copies", brings nothing back.
   */
  change(url: string, card?: WalletRecord) {
    const cards = this.waiting ?? this.read();
    if (!cards) return;
    const others = cards.items.filter((item) => item.url !== url);
    this.save({ ...cards, items: card ? [...others, card] : others });
  }

  /** The folder itself, its cards and their access documents, not what is attached to them. */
  private holds(url: string) {
    return (
      url.startsWith(this.folder) &&
      !["files/", "credentials/"].some((name) => url.startsWith(this.folder + name))
    );
  }

  /** Notes what became of each read, and drops the copy at once when one is refused. */
  wrap(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
    return async (input, init) => {
      const { method, url, signal } = requestOf(input, init);
      let response: Response;
      try {
        response = await fetch(input, init);
      } catch (error) {
        // fetch's own network failure, and not a read that Wallet itself gave up.
        if (error instanceof TypeError && !signal?.aborted) this.lost++;
        throw error;
      }
      const { status } = response;
      if (status >= 500) this.faults++;
      const gone = (status === 404 || status === 410) && url === this.folder;
      if (
        (method === "GET" || method === "HEAD") &&
        (gone || ((status === 401 || status === 403) && this.holds(url)))
      ) {
        this.refused++;
        this.clear();
      }
      return response;
    };
  }

  /** Call when a load starts; the answer explains its failure. */
  watch(): LoadWatch {
    const { lost, refused, faults } = this;
    return (error) => {
      if (this.refused > refused) return false;
      // The privacy check reports a request that failed as "not proven private" and no more.
      if (this.lost > lost || this.options.offline()) return true;
      if (
        this.faults === faults &&
        (error instanceof WalletPrivacyError || error instanceof WalletUnsupportedError)
      )
        this.clear();
      return false;
    };
  }
}
