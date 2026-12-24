// AUTHORED-BY Claude Opus 5.6
/**
 * What the shell needs to know about Chat's blocked list without loading Chat: how to compare two
 * WebIDs, and when the list changed. The list itself is read by `loadBlockedWebIds`.
 */

/** Everything Chat keeps on this device is under this key. */
export const CHAT_STATE_PREFIX = "solid-suite:chat:v1:";
const BLOCKED_CHANGED = "chat-blocked-changed";
/** One change writes several records, and the reader wants the last. */
const SETTLE_MS = 250;

/**
 * One spelling of an address. A sender writes their own address, so a blocked one must not pass by
 * writing its host in capitals or with a final dot, naming the default port, leaving out the "s"
 * of "https" or escaping a letter.
 */
export function addressKey(address: string): string {
  try {
    const url = new URL(address);
    if (url.protocol === "http:") url.protocol = "https:";
    url.hostname = url.hostname.replace(/\.$/, "");
    return url.href.replace(/%[\da-f]{2}/gi, (code) => {
      const character = String.fromCharCode(Number.parseInt(code.slice(1), 16));
      return /[\w.~-]/.test(character) ? character : code.toUpperCase();
    });
  } catch {
    return address;
  }
}

/** Addresses, found again however they are spelled (see `addressKey`). */
export class AddressSet extends Set<string> {
  private readonly spellings = new Set<string>();
  constructor(addresses: Iterable<string>) {
    super();
    for (const address of addresses) this.add(address);
  }
  override add(address: string): this {
    this.spellings.add(addressKey(address));
    return super.add(address);
  }
  override has(address: string): boolean {
    return super.has(address) || (this.size > 0 && this.spellings.has(addressKey(address)));
  }
}

/** Tells this window that the list on this device was written. */
export function blockedListWritten(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BLOCKED_CHANGED));
}

/** Calls back after the list changes, in this window or another. */
export function onBlockedListChange(listener: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(listener, SETTLE_MS);
  };
  const stored = ({ key }: StorageEvent) => {
    if (/^blocked(-here)?:/.test(key?.split(CHAT_STATE_PREFIX)[1] ?? "")) changed();
  };
  window.addEventListener(BLOCKED_CHANGED, changed);
  window.addEventListener("storage", stored);
  return () => {
    clearTimeout(timer);
    window.removeEventListener(BLOCKED_CHANGED, changed);
    window.removeEventListener("storage", stored);
  };
}
