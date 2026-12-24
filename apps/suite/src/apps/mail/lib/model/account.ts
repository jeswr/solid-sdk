// AUTHORED-BY Claude Opus 5.5
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { MailError, type MailStore } from "./io.js";
import { SCHEMA } from "./vocab.js";

/** At most this many own addresses are kept per account. */
export const MAX_OWNER_ADDRESSES = 20;

/** `mail/<account>/account.ttl`: facts about the mailbox owner, such as their own addresses. */
export function accountDocument(root: string): string {
  return new URL("account.ttl", root).href;
}
/** The account owner's own addresses, as schema:email literals on `account.ttl#it`. */
class MailAccount extends TermWrapper {
  get emails(): Set<string> {
    return SetFrom.subjectPredicate(this, `${SCHEMA}email`, LiteralAs.string, LiteralFrom.string);
  }
}
function account(dataset: DatasetCore, root: string) {
  return new MailAccount(`${accountDocument(root)}#it`, dataset, DataFactory);
}
export async function readOwnerAddresses(store: MailStore, root: string): Promise<string[]> {
  const loaded = await store.recall(accountDocument(root), true);
  return [...account(loaded.mailbox, root).emails].sort();
}
function cleaned(addresses: readonly string[]): string[] {
  return [...new Set(addresses.map((value) => value.trim().toLowerCase()))].filter(Boolean);
}
/** Applies `apply` to the fresh account's addresses and saves, re-reading after a conflict. */
async function updateOwnerAddresses(
  store: MailStore,
  root: string,
  apply: (emails: Set<string>) => boolean,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const loaded = await store.load(accountDocument(root), true);
    if (!apply(account(loaded.mailbox, root).emails)) return;
    try {
      await store.save(loaded);
      return;
    } catch (error) {
      if (!(error instanceof MailError && error.code === "conflict") || attempt === 2) throw error;
    }
  }
}
/** Adds addresses (lower-cased) to the account document, re-reading after a concurrent change. */
export async function recordOwnerAddresses(
  store: MailStore,
  root: string,
  addresses: readonly string[],
): Promise<void> {
  const wanted = cleaned(addresses);
  if (wanted.length === 0) return;
  await updateOwnerAddresses(store, root, (emails) => {
    const missing = wanted.filter((value) => !emails.has(value));
    if (missing.length === 0) return false;
    for (const value of missing.slice(0, Math.max(0, MAX_OWNER_ADDRESSES - emails.size)))
      emails.add(value);
    return true;
  });
}
/** Thrown when an edit would keep more than {@link MAX_OWNER_ADDRESSES} own addresses. */
export class OwnerAddressLimitError extends RangeError {
  readonly code = "too-many-addresses";
  constructor() {
    super(`An account keeps at most ${MAX_OWNER_ADDRESSES} of your own addresses.`);
    this.name = "OwnerAddressLimitError";
  }
}
/**
 * The owner's edit of their own addresses. It is applied to the stored list as a change, so
 * addresses an import records meanwhile are kept; unlike learning at import, going over the
 * limit fails instead of dropping addresses. Addresses are not validated here.
 */
export async function editOwnerAddresses(
  store: MailStore,
  root: string,
  change: { add?: readonly string[]; remove?: readonly string[] },
): Promise<void> {
  const add = cleaned(change.add ?? []);
  const remove = new Set(cleaned(change.remove ?? []));
  await updateOwnerAddresses(store, root, (emails) => {
    const next = new Set([...emails].filter((value) => !remove.has(value)));
    for (const value of add) next.add(value);
    if (next.size > MAX_OWNER_ADDRESSES) throw new OwnerAddressLimitError();
    if (next.size === emails.size && [...next].every((value) => emails.has(value))) return false;
    for (const value of [...emails]) if (!next.has(value)) emails.delete(value);
    for (const value of next) emails.add(value);
    return true;
  });
}
