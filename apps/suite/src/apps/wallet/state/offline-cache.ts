// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type WalletItemData,
  WalletPrivacyError,
  type WalletRecord,
  WalletUnsupportedError,
} from "@jeswr/solid-wallet";
import { type CacheStorage, MAX_CACHE_CHARS, requestOf } from "@/lib/offline/read-cache";
import type { PodSession } from "@/lib/session/pod-session";
import { removeWalletCopy, walletCacheKey } from "./offline-cache-key";
import { type Preview, WalletFiles } from "./offline-files";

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
 * - The copy stands in only while the device is known to be offline, or when a load got no answer
 *   to anything it asked. Once the pod has answered, only the pod says what may be shown.
 * - A 401 or 403 for the folder or a card removes it at once, as does a 404 for the folder and a
 *   privacy check that answered no.
 * - Settings > Offline turns it off, and signing out removes it (`@/lib/session/device-storage`).
 * Photos and PDFs go in the account's IndexedDB database, tied to this list. Credentials stay
 * on the pod.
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
/**
 * Why a load failed:
 * - "unreached": the device is offline, or nothing the load asked got an answer.
 * - "failing": some of it got no answer, or a server error, which says nothing about who can see
 *   the cards. Those already on the screen may stay.
 * - "answered": the pod refused, the folder is shared, or something else is wrong.
 */
export type LoadFailure = "unreached" | "failing" | "answered";
export interface LoadWatch {
  /** Whether nothing the load asked has been answered yet. */
  silent(): boolean;
  /** Some privacy checks only return "not proven", even when the pod explicitly denied access. */
  denied(): boolean;
  failure(error: unknown): LoadFailure;
}

const REQUIRED_DATES = ["created", "modified"] as const;
const OPTIONAL_DATES = ["validFrom", "expires"] as const;

/** The device's storage. The demo keeps a copy too: its pod can't be reached offline either. */
export function walletCopyStorage(): CacheStorage | null {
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
  readonly files: WalletFiles;
  private readonly key: string;
  private readonly folder: string;
  private enabled: boolean | null;
  private closed = false;
  /** Saved while the setting was unknown: written once it is known to be on. */
  private waiting: SavedCards | undefined;
  private preview: Preview | undefined;
  /** What became of the requests so far. */
  private seen = {
    /** Got an answer of any kind. */
    answered: 0,
    /** Never reached the pod. */
    lost: 0,
    /** Were not sent, as when the sign-in has ended. */
    unsent: 0,
    /** Refused by the pod. */
    refused: 0,
    denied: 0,
    /** Answered with a server error. */
    faults: 0,
  };
  /** The browser has no room for the cards, or won't store them. */
  unsaved = false;

  constructor(
    session: Pick<PodSession, "webId" | "storageUrl">,
    private readonly storage: CacheStorage | null,
    private readonly options: WalletCopyOptions,
  ) {
    this.key = walletCacheKey(session.webId, session.storageUrl);
    this.folder = new URL("wallet/", session.storageUrl).href;
    this.enabled = options.enabled;
    this.files = new WalletFiles(this.key, `${this.folder}files/`, () =>
      this.enabled ? (this.read()?.items ?? []) : [],
    );
  }

  /** Off: nothing is saved or shown, and the existing copy is removed. */
  setEnabled(enabled: boolean) {
    if (this.closed) return;
    this.enabled = enabled;
    if (!enabled) this.clear();
    else if (this.waiting) this.save(this.waiting, this.preview);
  }

  private cancelPending() {
    this.waiting = undefined;
    this.preview = undefined;
    this.files.cancel();
  }

  /** Sign-out settles this instance before the shell clears copies for the departing account. */
  close() {
    this.closed = true;
    this.enabled = false;
    this.cancelPending();
  }

  clear() {
    if (this.closed) return;
    this.cancelPending();
    try {
      removeWalletCopy(this.storage, this.key);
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

  /**
   * The cards to show in place of the pod's, while it is known to be out of reach or a load has
   * just found it `unreached`.
   */
  standIn(unreached = false): SavedCards | undefined {
    return this.enabled !== false && (unreached || this.options.offline())
      ? this.read()
      : undefined;
  }

  /** Keep what a complete load returned. Call only when its privacy checks passed. */
  save(cards: SavedCards, preview?: Preview) {
    this.waiting = this.enabled === null ? cards : undefined;
    this.preview = this.waiting ? preview : undefined;
    this.unsaved = false;
    if (!this.enabled) return;
    try {
      const text = JSON.stringify(cards);
      if (text.length > MAX_CACHE_CHARS) throw new RangeError("Saved copy is too large.");
      const attachments =
        cards.items.some((item) => item.file) || this.read()?.items.some((item) => item.file);
      if (!this.storage) throw new Error("Storage is unavailable.");
      this.storage.setItem(this.key, text);
      if (attachments) void this.files.sync(preview);
    } catch {
      // Some of the cards would look like all of them: keep none, and say so (`unsaved`).
      this.clear();
      this.unsaved = true;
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
    this.save({ ...cards, items: card ? [...others, card] : others }, this.preview);
  }

  /** Undefined when the list itself is not being saved. */
  async keepUpload(url: string, blob: Blob) {
    if (this.enabled && !this.unsaved) return this.files.save(url, blob);
    return undefined;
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
        // fetch's own network failure or a time limit, and not a read that Wallet itself gave up.
        if ((error as Error | undefined)?.name === "TimeoutError") this.seen.lost++;
        else if (!signal?.aborted) this.seen[error instanceof TypeError ? "lost" : "unsent"]++;
        throw error;
      }
      if (this.closed) return response;
      this.seen.answered++;
      const { status } = response;
      if (status >= 500) this.seen.faults++;
      const gone = (status === 404 || status === 410) && url === this.folder;
      const reading = method === "GET" || method === "HEAD";
      const files = `${this.folder}files/`;
      // A preview or credential read can overlap a list refresh. Its refusal applies only
      // to that document. The folders themselves are checked when opening the wallet.
      if (
        reading &&
        status === 403 &&
        (this.holds(url) || url === files || url === `${this.folder}credentials/`)
      )
        this.seen.denied++;
      if (reading && url.startsWith(files) && [401, 403, 404, 410].includes(status)) {
        // If the browser won't remove just that file, no saved list may unlock it again.
        if (url === files || !(await this.files.forget(url))) this.clear();
      }
      if (reading && (gone || ((status === 401 || status === 403) && this.holds(url)))) {
        this.seen.refused++;
        this.clear();
      }
      return response;
    };
  }

  /** Call when a load starts; the answer explains its failure. */
  watch(): LoadWatch {
    const before = { ...this.seen };
    const since = (what: keyof typeof before) => this.seen[what] - before[what];
    return {
      silent: () => since("answered") === 0,
      denied: () => since("denied") > 0,
      failure: (error) => {
        if (since("refused")) return "answered";
        if (this.options.offline() || (since("lost") && !since("answered"))) return "unreached";
        // The privacy check reports a request that failed as "not proven private" and no more.
        if (since("lost") || since("faults")) return "failing";
        if (
          !since("unsent") &&
          (error instanceof WalletPrivacyError || error instanceof WalletUnsupportedError)
        )
          this.clear();
        return "answered";
      },
    };
  }
}
