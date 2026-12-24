// AUTHORED-BY Claude Opus 5.6
/**
 * What a person agreed to with "Open with your account", kept on this device so that they are
 * asked once. The rules, all of which hold here:
 *
 * - An agreement covers the exact addresses that were shown when the button was pressed. An
 *   address that ends with "/" would cover what is inside it, so it is never kept, and neither
 *   is any other address of the same press: a page that needs a folder asks again after a reload.
 * - It belongs to one account (WebID and storage), and is only ever used by that account.
 * - The stored list is the authority. It is read again before every request, and what is no longer
 *   in it is let go before that request is sent. A list that can't be read is an empty one.
 * - It holds addresses, a name, what kind of item it is and when it was agreed. No tokens, no content.
 *
 * Signing out and "Clear saved copies" delete it (`lib/session/device-storage.ts`).
 */
import type { SessionResourceGrant } from "@/shell/session/types";
import { cleanName } from "../profile/display-name";
import type { PodSession } from "../session/types";
import { mayOpenAddress } from "./address";

/** The items that can be kept, in the words that Settings shows for them. */
export const AGREED_KINDS = ["trip", "recipe", "presentation", "file"] as const;
export type AgreedKind = (typeof AGREED_KINDS)[number];
export interface Agreement {
  /** The item's own address. */
  url: string;
  kind: AgreedKind;
  /** What the item called itself when it last opened. */
  name?: string;
  /** Every address agreed to for this item, all on the item's own origin. */
  addresses: readonly string[];
  /** When the person last agreed to something of it. */
  agreed: number;
}
type Account = Pick<PodSession, "webId" | "storageUrl">;
type SolidSession = Extract<PodSession, { mode: "solid" }>;

/** The newest are kept; an older one is asked for again. */
export const MOST_ITEMS = 50;
/** Enough for a trip with its bookings. An item with more is not kept. */
export const MOST_ADDRESSES = 100;
export const LONGEST_ADDRESS = 2000;
/** For all the addresses of one item together, in characters. */
export const LONGEST_ITEM = 20_000;
/** For one account's whole list, in characters. */
export const LONGEST_LIST = 100_000;

export const AGREEMENTS_PREFIX = "suite.agreed-addresses.v1:";
const keyOf = ({ webId, storageUrl }: Account) =>
  `${AGREEMENTS_PREFIX}${JSON.stringify([webId, storageUrl])}`;

/** One exact address: spelled as it is requested, and never a folder, a query or a fragment. */
function isExact(value: unknown): value is string {
  if (typeof value !== "string" || value.length > LONGEST_ADDRESS || !URL.canParse(value))
    return false;
  const { href, protocol, username, password } = new URL(value);
  return (
    href === value &&
    (protocol === "https:" || protocol === "http:") &&
    !username &&
    !password &&
    !/[?#]|\/$/.test(value)
  );
}
const originOf = (url: string) => new URL(url).origin;

function valid(entry: unknown): Agreement[] {
  const { url, kind, name, addresses, agreed } = Object(entry);
  if (
    !isExact(url) ||
    !AGREED_KINDS.includes(kind) ||
    !Array.isArray(addresses) ||
    !addresses.length ||
    addresses.length > MOST_ADDRESSES ||
    addresses.join().length > LONGEST_ITEM ||
    !addresses.every((address) => isExact(address) && originOf(address) === originOf(url)) ||
    !Number.isFinite(agreed)
  )
    return [];
  const called = typeof name === "string" ? cleanName(name) : undefined;
  return [{ url, kind, ...(called ? { name: called } : {}), addresses, agreed }];
}

const NONE: readonly Agreement[] = [];
/** The last list read for each key, so that reading before every request costs one look-up. */
const lastRead = new Map<string, { raw: string; items: readonly Agreement[] }>();
/** Lists that storage would neither shorten nor delete: nothing in them counts in this page. */
const unusable = new Set<string>();
function read(key: string): readonly Agreement[] {
  if (unusable.has(key)) return NONE;
  try {
    const raw = localStorage.getItem(key);
    const known = lastRead.get(key);
    if (known && known.raw === raw) return known.items;
    lastRead.delete(key);
    if (raw === null || raw.length > LONGEST_LIST) return NONE;
    const parsed: unknown = JSON.parse(raw);
    const items = (Array.isArray(parsed) ? parsed.slice(0, MOST_ITEMS) : [])
      .flatMap(valid)
      .filter(({ url }, index, all) => all.findIndex((item) => item.url === url) === index);
    lastRead.set(key, { raw, items });
    return items;
  } catch {
    // Blocked storage, or something else under this key: nothing was agreed.
    return NONE;
  }
}
/** Stores the list without its oldest items where it is too long. Throws when storage does. */
function write(key: string, items: readonly Agreement[]): void {
  const kept = items.slice(0, MOST_ITEMS);
  while (JSON.stringify(kept).length > LONGEST_LIST) kept.pop();
  if (kept.length) localStorage.setItem(key, JSON.stringify(kept));
  else localStorage.removeItem(key);
  unusable.delete(key);
}

/** Permission that this page holds to send the account to one address. */
interface Held {
  key: string;
  session: SolidSession;
  /** The item it was given for; absent when it was given from the stored list. */
  item?: string;
  url: string;
  handle: SessionResourceGrant;
  /** Whether the stored list has to name the address for as long as this is held. */
  kept: boolean;
}
const held = new Set<Held>();
const listeners = new Set<() => void>();
function letGo(which: (entry: Held) => boolean): void {
  for (const entry of [...held])
    if (which(entry)) {
      held.delete(entry);
      entry.handle.revoke();
    }
}
const isListed = (key: string, url: string) =>
  read(key).some(({ addresses }) => addresses.includes(url));
/** Let go of everything that the stored lists no longer name. */
function settle(): void {
  const listed = new Map<string, ReadonlySet<string>>();
  letGo(({ key, url, kept }) => {
    if (!kept) return false;
    const addresses = listed.get(key) ?? new Set(read(key).flatMap((item) => [...item.addresses]));
    listed.set(key, addresses);
    return !addresses.has(url);
  });
}
function changed(): void {
  settle();
  for (const listener of [...listeners]) listener();
}
/** Another tab withdrew, cleared or added something. A cleared storage names no key. */
const onStorage = ({ key }: StorageEvent) => {
  if (key === null || key.startsWith(AGREEMENTS_PREFIX)) changed();
};
function hold(entry: Held): void {
  // Adding the same listener again does nothing.
  addEventListener("storage", onStorage);
  held.add(entry);
}

/** This account's agreements, the newest first. The same list until something changes. */
export const readAgreements = (account: Account): readonly Agreement[] => read(keyOf(account));
export function onAgreementsChange(listener: () => void): () => void {
  addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
/** Whether this account agreed to this exact address on this device. */
export const hasAgreed = (session: PodSession, url: string): boolean =>
  session.mode === "solid" && isListed(keyOf(session), url);
/**
 * Whether this page now sends the account to this exact address, because the person agreed to that
 * and the session allowed it. An agreement that is only listed has not been given permission yet.
 */
export function isAllowed(session: PodSession, url: string): boolean {
  settle();
  return (
    session.mode === "solid" &&
    session.active?.() !== false &&
    [...held].some((entry) => entry.session === session && entry.url === url)
  );
}
/** The exact addresses this account agreed to for one item on this device. */
export const agreedAddresses = (session: PodSession, url: string): readonly string[] =>
  (session.mode === "solid" && read(keyOf(session)).find((item) => item.url === url)?.addresses) ||
  [];
/** What was asked about: an item's own address and what it is. Not every kind can be kept. */
export interface AskedItem {
  url: string;
  kind: string;
}
/** Whether an agreement to all of these can be kept, for the words beside the button. */
export const canKeep = (item: AskedItem, addresses: readonly string[]): boolean =>
  valid({ ...item, addresses, agreed: 0 }).length > 0;

/**
 * Note what the person has just agreed to for one item, with the permission each address was
 * given: one for that address alone (`exact`), as each is let go of separately. Call only from
 * "Open with your account" (`components/open-shared-link.tsx`), once every address was allowed.
 * What can't be kept stays allowed until the page is reloaded.
 */
export function keepAgreement(
  session: SolidSession,
  { url, kind }: AskedItem,
  granted: ReadonlyMap<string, SessionResourceGrant>,
): void {
  const key = keyOf(session);
  const known = read(key);
  const before = known.find((item) => item.url === url);
  const [next] = valid({
    ...before,
    url,
    kind,
    addresses: [...new Set([...(before?.addresses ?? []), ...granted.keys()])],
    agreed: Date.now(),
  });
  let kept = false;
  // An account that was signed out meanwhile has had its list deleted.
  if (next && session.active?.() !== false)
    try {
      write(key, [next, ...known.filter((item) => item.url !== url)]);
      kept = true;
    } catch {
      // Without device storage the person is asked again after a reload.
    }
  for (const [address, handle] of granted)
    hold({ key, session, item: url, url: address, handle, kept });
  changed();
}
/** What the item calls itself, for Settings. Names only what is already kept. */
export function nameAgreement(account: Account, url: string, name: string): void {
  const key = keyOf(account);
  const called = cleanName(name);
  const known = read(key);
  if (!called || !known.some((item) => item.url === url && item.name !== called)) return;
  try {
    write(
      key,
      known.map((item) => (item.url === url ? { ...item, name: called } : item)),
    );
  } catch {
    // It keeps the name it had.
  }
  changed();
}
/**
 * The person takes back what they agreed to for an item, or forgets the item. It takes effect
 * before this returns, here, and in other tabs before their next request.
 */
export function withdrawAgreement(account: Account, url: string): void {
  const key = keyOf(account);
  const known = read(key);
  const gone = known.find((item) => item.url === url)?.addresses ?? [];
  if (gone.length)
    try {
      write(
        key,
        known.filter((item) => item.url !== url),
      );
    } catch {
      // A list that can't be shortened is deleted: being asked again is the safe side.
      unusable.add(key);
      try {
        localStorage.removeItem(key);
        unusable.delete(key);
      } catch {
        // It stays unused.
      }
    }
  // A folder opened in this page may cover the item as well.
  letGo(
    (entry) =>
      entry.key === key &&
      (entry.item === url ||
        [url, ...gone].some(
          (address) =>
            entry.url === address || (entry.url.endsWith("/") && address.startsWith(entry.url)),
        )),
  );
  changed();
}
/** Delete a whole list, for sign-out and "Clear saved copies". */
export function forgetAgreements(storage: Pick<Storage, "removeItem">, key: string): void {
  storage.removeItem(key);
  changed();
}

const pending = new WeakMap<SolidSession, Map<string, Promise<void>>>();
/** Allow an address the person agreed to earlier, or nothing when they did not. */
function allow(session: SolidSession, url: string): Promise<void> | undefined {
  settle();
  const { grantResource } = session;
  const key = keyOf(session);
  if (!grantResource || !isListed(key, url) || !mayOpenAddress(session, url)) return;
  if ([...held].some((entry) => entry.session === session && entry.url === url)) return;
  const waiting = pending.get(session) ?? new Map<string, Promise<void>>();
  pending.set(session, waiting);
  const started =
    waiting.get(url) ??
    grantResource(url, { agreedBefore: true })
      .then(
        (handle) => {
          hold({ key, session, url, handle, kept: true });
          // It may have been withdrawn, or the account signed out, while this was on its way.
          settle();
        },
        () => {
          // Refused or offline: the request goes without the account, and the page asks again.
        },
      )
      .finally(() => waiting.delete(url));
  waiting.set(url, started);
  return started;
}
/**
 * The session's own `fetch`, which sends the account to an address outside its storage only while
 * the person's agreement to that exact address stands. An address that redirects is not followed
 * (`@jeswr/pod-auth`), so where it leads is not covered.
 */
export function agreedFetch(session: SolidSession): typeof fetch {
  if (!session.grantResource) return session.fetch;
  return async (input, init) => {
    await allow(session, input instanceof Request ? input.url : String(input));
    return session.fetch(input, init);
  };
}
