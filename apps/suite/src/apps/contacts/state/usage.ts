// AUTHORED-BY Claude Opus 5.5
import type { ListContact } from "../lib/list";
import type { StarStorage } from "./data";

/** How often, and when last, the user reached a contact from its card. */
export interface ContactUsage {
  count: number;
  last: number;
}
export type UsageMap = ReadonlyMap<string, ContactUsage>;

/** The most contacts remembered; the least used are forgotten first. */
export const MAX_USAGE_ENTRIES = 200;
const MAX_COUNT = 1_000_000;
/** The most contacts the Frequently contacted view lists. */
export const FREQUENT_LIMIT = 20;

export function usageKey(webId: string) {
  return `solid-suite:contacts:usage:${webId}`;
}

function valid(entry: unknown): entry is [string, ContactUsage] {
  if (!Array.isArray(entry) || entry.length !== 2) return false;
  const [id, usage] = entry as [unknown, unknown];
  if (typeof id !== "string" || typeof usage !== "object" || usage === null) return false;
  const { count, last } = usage as Record<string, unknown>;
  return (
    typeof count === "number" &&
    Number.isSafeInteger(count) &&
    count > 0 &&
    typeof last === "number" &&
    Number.isFinite(last)
  );
}

/** Usage counts saved in this browser for one account; malformed entries are ignored. */
export function readUsage(storage: StarStorage, webId: string): Map<string, ContactUsage> {
  try {
    const value: unknown = JSON.parse(storage.getItem(usageKey(webId)) ?? "[]");
    if (!Array.isArray(value)) return new Map();
    return new Map(
      value.filter(valid).map(([id, { count, last }]) => [id, { count, last }] as const),
    );
  } catch {
    return new Map();
  }
}

function rank(a: [string, ContactUsage], b: [string, ContactUsage]) {
  return b[1].count - a[1].count || b[1].last - a[1].last || (a[0] < b[0] ? -1 : 1);
}

/** Counts one email, call or profile visit and saves the bounded result. */
export function recordUsage(
  storage: StarStorage,
  webId: string,
  usage: UsageMap,
  id: string,
  now: number,
): Map<string, ContactUsage> {
  const count = Math.min((usage.get(id)?.count ?? 0) + 1, MAX_COUNT);
  return saveUsage(storage, webId, usage, id, { count, last: now });
}

/** Sets one contact's count, or forgets it, and saves the bounded result. */
export function saveUsage(
  storage: StarStorage,
  webId: string,
  usage: UsageMap,
  id: string,
  value: ContactUsage | undefined,
): Map<string, ContactUsage> {
  const next = new Map(usage);
  if (value) next.set(id, value);
  else next.delete(id);
  const kept = [...next].sort(rank).slice(0, MAX_USAGE_ENTRIES);
  storage.setItem(usageKey(webId), JSON.stringify(kept));
  return new Map(kept);
}

/** What a merged contact's count becomes: every email, call and visit to any of these contacts. */
export function combinedUsage(usage: UsageMap, ids: readonly string[]): ContactUsage | undefined {
  const found = ids.flatMap((id) => usage.get(id) ?? []);
  if (!found.length) return undefined;
  return {
    count: Math.min(
      found.reduce((sum, { count }) => sum + count, 0),
      MAX_COUNT,
    ),
    last: Math.max(...found.map(({ last }) => last)),
  };
}

/** Contacts the user reached at least once, most used first, then most recent. */
export function frequentContacts(
  contacts: readonly ListContact[],
  usage: UsageMap,
  limit = FREQUENT_LIMIT,
): ListContact[] {
  const byId = new Map(contacts.map((contact) => [contact.id, contact]));
  return [...usage]
    .filter(([id]) => byId.has(id))
    .sort(rank)
    .slice(0, limit)
    .map(([id]) => byId.get(id) as ListContact);
}
