// AUTHORED-BY Claude Opus 5.5
import { type ImportedMail, MAX_OWNER_ADDRESSES } from "../model";

export function address(iri: string): string {
  const value = iri.replace(/^mailto:/i, "");
  try {
    return decodeURIComponent(value);
  } catch {
    // Keep a malformed address visible. Reply validation still rejects it.
    return value;
  }
}
/** The reader's own addresses, lower case: the WebID and the account's recorded addresses. */
export type Own = ReadonlySet<string>;
export const isOwn = (iri: string | undefined, owner: Own) =>
  iri !== undefined && owner.has(address(iri).toLowerCase());

/** A bare, lower-case address from a `mailto:` IRI. */
export function bareAddress(iri: string): string {
  return decodeURIComponent(iri.replace(/^mailto:/i, "")).toLowerCase();
}

/**
 * Learns the mailbox owner's own addresses while a mailbox is imported: every Delivered-To
 * address, and the sender of every message filed in Sent. Replies use them so Reply all
 * never addresses the person writing.
 */
export class OwnerTally {
  private readonly counts = new Map<string, number>();
  private bump(value: string): void {
    const key = value.toLowerCase();
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }
  observe(item: ImportedMail): void {
    for (const value of item.deliveredTo) this.bump(value);
    if (item.opened || !item.folders.some((folder) => folder.title === "Sent")) return;
    const sender = item.mailbox.findMessage(item.message)?.sender;
    if (sender?.toLowerCase().startsWith("mailto:")) this.bump(bareAddress(sender));
  }
  /** Most frequent first, at most {@link MAX_OWNER_ADDRESSES}. */
  addresses(): string[] {
    return [...this.counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, MAX_OWNER_ADDRESSES)
      .map(([value]) => value);
  }
}
