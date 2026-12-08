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
  const loaded = await store.load(accountDocument(root), true);
  return [...account(loaded.mailbox, root).emails].sort();
}
/** Adds addresses (lower-cased) to the account document, re-reading after a concurrent change. */
export async function recordOwnerAddresses(
  store: MailStore,
  root: string,
  addresses: readonly string[],
): Promise<void> {
  const wanted = [...new Set(addresses.map((value) => value.trim().toLowerCase()))].filter(Boolean);
  if (wanted.length === 0) return;
  for (let attempt = 0; ; attempt++) {
    const loaded = await store.load(accountDocument(root), true);
    const emails = account(loaded.mailbox, root).emails;
    const missing = wanted.filter((value) => !emails.has(value));
    if (missing.length === 0) return;
    for (const value of missing.slice(0, Math.max(0, MAX_OWNER_ADDRESSES - emails.size)))
      emails.add(value);
    try {
      await store.save(loaded);
      return;
    } catch (error) {
      if (!(error instanceof MailError && error.code === "conflict") || attempt === 2) throw error;
    }
  }
}
