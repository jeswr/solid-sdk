// AUTHORED-BY Claude Opus 5.5
/**
 * Settings › Storage usage (02-suite-shell §9, 00-sdk-assumptions `usage()`): no storage advertises
 * a quota service (`caps.quota` is false in the first cut), so usage is the sum of the sizes the
 * storage itself reports in its container listings. Nothing is estimated: a file whose listing
 * carries no size is counted as unsized, and a walk that hits its budget or an unreadable folder is
 * reported as incomplete, so the page can say "at least" or "unknown" instead of a wrong number.
 */

import type { Entry, PageCursor, StorageClient } from "@jeswr/storage-client";
import { visibleTarget } from "@/apps/drive/state/saved-items";
import { type sampleUrls, storedSize } from "@/lib/demo-pod/assets";

export type LargestItem = { url: string; size: number };
/** A bounded ranking from the same listing pages that produce usage. */
export function largestItems(root: string) {
  const items: LargestItem[] = [];
  const add = (url: string, size: number) => {
    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      url.endsWith("/") ||
      !visibleTarget(url, root) ||
      items.some((item) => item.url === url)
    )
      return;
    items.push({ url, size });
    items.sort((a, b) => b.size - a.size || a.url.localeCompare(b.url));
    if (items.length > 10) items.pop();
  };
  return { items, add };
}

/** The folders a file is in, such as "money › transactions", or "" at the top of the storage. */
export function folderTrail(url: string, root: string): string {
  return url
    .slice(root.length)
    .split("/")
    .slice(0, -1)
    .map((name) => {
      try {
        return decodeURIComponent(name);
      } catch {
        return name;
      }
    })
    .join(" › ");
}

/**
 * The demo pod is measured from its saved copy. Every file counts at the size its listing reports,
 * samples included, so the total is never below what Drive shows for the same files.
 */
export function demoUsage(
  resources: Parameters<typeof sampleUrls>[0],
  include: (url: string, size: number) => void,
): UsageReport {
  let used = 0;
  for (const [url, { body }] of resources) {
    const size = storedSize(body);
    include(url, size);
    used += size;
  }
  return { status: "known", used };
}

export interface UsageBudget {
  /** Listing requests across the whole walk (pages included). */
  maxRequests: number;
  /** Listed entries across the whole walk. */
  maxEntries: number;
  /** Response bytes per listing page. */
  maxBytes: number;
}
export const USAGE_BUDGET: UsageBudget = {
  maxRequests: 300,
  maxEntries: 20_000,
  maxBytes: 1024 * 1024,
};

export interface UsageMeasurement {
  /** Bytes reported by the storage for the files that carried a size. */
  used: number;
  /** Files whose size was reported and added to `used`. */
  sized: number;
  /** Files listed without a size. */
  unsized: number;
  /** Folders whose listing failed (forbidden, unreachable, oversized, malformed). */
  unreadable: number;
  /** True when the request or entry budget stopped the walk early. */
  truncated: boolean;
}

export type UsageReport =
  | { status: "known"; used: number }
  | { status: "partial"; used: number; reason: "budget" | "unreadable" | "unsized" }
  | { status: "unknown" };

/** The storage surface the walk needs; a full StorageClient satisfies it. */
export type UsageStorage = Pick<StorageClient, "root" | "list" | "isWithinStorage">;

/** Breadth-first walk from the storage root, adding up the sizes the listings report. */
export async function measureUsage(
  storage: UsageStorage,
  signal: AbortSignal,
  budget: UsageBudget = USAGE_BUDGET,
  include?: (url: string, size: number) => void,
): Promise<UsageMeasurement> {
  const result: UsageMeasurement = {
    used: 0,
    sized: 0,
    unsized: 0,
    unreadable: 0,
    truncated: false,
  };
  const queue = [storage.root];
  const seen = new Set(queue);
  let requests = 0;
  let entries = 0;
  for (let position = 0; position < queue.length; position++) {
    signal.throwIfAborted();
    const container = queue[position] as string;
    const listed: Entry[] = [];
    try {
      let cursor: PageCursor | undefined;
      const cursors = new Set<string>();
      do {
        if (requests >= budget.maxRequests) {
          result.truncated = true;
          return result;
        }
        requests++;
        const page = await storage.list(container, {
          signal,
          maxBytes: budget.maxBytes,
          ...(cursor ? { cursor } : {}),
        });
        listed.push(...page.items);
        cursor = page.next ?? undefined;
        // A server that repeats a cursor would loop forever; treat it as an unreadable folder.
        if (cursor && cursors.has(cursor.url)) throw new Error("Repeated listing cursor");
        if (cursor) cursors.add(cursor.url);
      } while (cursor);
    } catch {
      signal.throwIfAborted();
      result.unreadable++;
      continue;
    }
    for (const entry of listed) {
      if (entries >= budget.maxEntries) {
        result.truncated = true;
        return result;
      }
      entries++;
      if (!storage.isWithinStorage(entry.url) || seen.has(entry.url)) continue;
      seen.add(entry.url);
      if (entry.kind === "container") queue.push(entry.url);
      else if (entry.size === null) result.unsized++;
      else {
        include?.(entry.url, entry.size);
        result.used += entry.size;
        result.sized++;
      }
    }
  }
  return result;
}

/** What the page may honestly claim from a measurement. */
export function usageReport(measurement: UsageMeasurement): UsageReport {
  const { used, sized, unsized, unreadable, truncated } = measurement;
  // Files exist but none carried a size: any number would be invented.
  if (sized === 0 && (unsized > 0 || unreadable > 0 || truncated)) return { status: "unknown" };
  if (truncated) return { status: "partial", used, reason: "budget" };
  if (unreadable > 0) return { status: "partial", used, reason: "unreadable" };
  if (unsized > 0) return { status: "partial", used, reason: "unsized" };
  return { status: "known", used };
}
