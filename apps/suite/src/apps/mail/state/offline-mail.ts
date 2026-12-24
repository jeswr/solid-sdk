// AUTHORED-BY Claude Opus 5.6
import { removeSavedEntries } from "@/lib/offline/read-cache";
import type { PodSession } from "@/lib/session/pod-session";
import type { RecentMail, SpareMail } from "../lib/model";

/**
 * Mail's saved copy for reading offline: each account's messages of the last 30 days with their
 * folders and conversations, in localStorage per WebID, storage and mail account. It stands in
 * for the pod only while the device is known to be offline, and nothing is ever saved from it: a
 * document read here has no version, which every save needs. Settings > Offline turns it off
 * (which removes it), and signing out removes it (`@/lib/session/device-storage`).
 */
export const MAIL_CACHE_PREFIX = "suite.mail.cache.v1.";
export const OFFLINE_DAYS = 30;
/** Characters of messages kept for one account; browser storage is shared by the whole suite. */
export const OFFLINE_CHARACTERS = 1024 * 1024;

type Owner = Pick<PodSession, "webId" | "storageUrl">;
const ownerKey = ({ webId, storageUrl }: Owner) =>
  `${MAIL_CACHE_PREFIX}${webId}\u0000${storageUrl}\u0000`;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

export class OfflineMail implements SpareMail {
  private saved: { children: Map<string, string[]>; documents: Map<string, string> } | undefined;
  private readonly prefix: string;
  /** Settings > Offline; `null` while the settings are still loading. */
  private enabled: boolean | null = null;
  constructor(
    private readonly storage: Storage,
    owner: Owner,
    readonly offline: () => boolean,
    /** Something was shown from the copy. */
    private readonly used: () => void = () => {},
  ) {
    this.prefix = ownerKey(owner);
  }
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) return;
    this.saved = undefined;
    removeSavedEntries(this.prefix, this.storage);
  }
  /** Replaces an account's copy; `accounts` are all there are, so that others' copies go. */
  save(account: string, mail: RecentMail, accounts: readonly string[]): void {
    if (this.enabled !== true) return;
    this.saved = undefined;
    for (const name of this.names()) if (!accounts.includes(name)) this.forget(name);
    try {
      this.storage.setItem(this.prefix + account, JSON.stringify(mail));
    } catch {
      // An older copy would show mail that may have been deleted since.
      this.forget(account);
    }
  }
  forget(account: string): void {
    this.saved = undefined;
    try {
      this.storage.removeItem(this.prefix + account);
    } catch {
      /* Storage may be blocked. */
    }
  }
  children(url: string): string[] | undefined {
    return this.answer(() => this.load().children.get(url));
  }
  document(url: string): string | undefined {
    return this.answer(() => this.load().documents.get(url));
  }
  private answer<T>(find: () => T | undefined): T | undefined {
    if (this.enabled === false || !this.offline()) return undefined;
    const found = find();
    if (found !== undefined) this.used();
    return found;
  }
  /** The mail accounts that have a copy. */
  private names(): string[] {
    try {
      return Array.from({ length: this.storage.length }, (_, index) => this.storage.key(index))
        .filter((key) => key?.startsWith(this.prefix))
        .map((key) => (key as string).slice(this.prefix.length));
    } catch {
      return []; /* Storage may be blocked. */
    }
  }
  private load() {
    if (this.saved) return this.saved;
    const children = new Map<string, string[]>();
    const documents = new Map<string, string>();
    for (const name of this.names()) {
      let mail: unknown;
      try {
        mail = JSON.parse(this.storage.getItem(this.prefix + name) ?? "null");
      } catch {
        continue;
      }
      if (!record(mail) || !record(mail.children) || !record(mail.documents)) continue;
      for (const [url, list] of Object.entries(mail.children))
        if (strings(list)) children.set(url, [...(children.get(url) ?? []), ...list]);
      for (const [url, text] of Object.entries(mail.documents))
        if (typeof text === "string") documents.set(url, text);
    }
    this.saved = { children, documents };
    return this.saved;
  }
}
