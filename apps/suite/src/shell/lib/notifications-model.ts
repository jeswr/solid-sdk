// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
export type NotificationKind =
  | "shared"
  | "access-request"
  | "comment"
  | "task"
  | "sync-conflict"
  | "storage"
  | "system";
/** createdAt for a notification without a usable date: stable, sorts last, never displayed. */
export const UNDATED = -8640000000000000;
export interface SuiteNotification {
  id: string;
  kind: NotificationKind;
  /** Semantic source metadata used by the shared digest engine. */
  app?: string;
  category?: string;
  target?: { id: string; title: string };
  urgent?: boolean;
  blocking?: boolean;
  title: string;
  body?: string;
  href?: string;
  createdAt: Date;
  read: boolean;
  actor?: { name: string; webId?: string; photoUrl?: string };
  request?: {
    id: string;
    resource: string;
    resourceName: string;
    roles: ("viewer" | "commenter" | "editor")[];
    purpose?: string;
  };
  /** A successful decision stays visible after source reconciliation. */
  outcome?: string;
}
/** Notifications a source holds but doesn't list. */
export interface OlderNotifications {
  /** `showOlder` brings more. */
  more: boolean;
  /** There are too many for the source to read in full, so even new ones may be missing. */
  overflowing: boolean;
}
export interface NotificationCleaner {
  find(
    isRead: (id: string) => boolean,
    signal: AbortSignal,
  ): Promise<{ urls: string[]; truncated: boolean }>;
  clear(
    urls: readonly string[],
    signal: AbortSignal,
  ): Promise<{ cleared: string[]; kept: string[] }>;
}
export interface NotificationSource {
  id: string;
  /** Unavailable optional integrations contribute no items and do not block core readiness. */
  optional?: boolean;
  /** Give a slow optional source one more read in the background before the next poll. */
  retryOnTimeout?: boolean;
  list(signal: AbortSignal): Promise<SuiteNotification[]>;
  subscribe?(onChange: () => void): () => void;
  /**
   * `subscribe` asks the source's server whether it has live updates. It is used wherever they are
   * not turned off, and the source is polled as well, since the server may have none.
   */
  live?: boolean;
  /** What the last listing left out; undefined when it was complete. */
  older?(): OlderNotifications | undefined;
  /** Let the next listing hold more of what `older` said was left out. */
  showOlder?(): void;
  /** Old notifications that can be deleted for good: found first, then cleared once confirmed. */
  cleaner?: NotificationCleaner;
  markRead?(ids: string[]): Promise<void>;
  /** Restore unread state, so undoing "mark all read" survives a reload. */
  markUnread?(ids: string[]): Promise<void>;
}
export type AccessDecision =
  | { approve: true; role: string; duration?: "forever" | "day" | "month" | "year" }
  | { approve: false };
export interface AccessDecider {
  decide(
    request: NonNullable<SuiteNotification["request"]>,
    decision: AccessDecision,
  ): Promise<void>;
}
export interface NotificationOverlay {
  read: ReadonlySet<string>;
  dismissed: ReadonlySet<string>;
}

/** Newest copy owns content; a read confirmation from any copy wins. Inputs are never mutated. */
export function mergeNotifications(
  sources: readonly (readonly SuiteNotification[])[],
  overlay: NotificationOverlay,
): SuiteNotification[] {
  const merged = new Map<string, SuiteNotification>();
  for (const source of sources)
    for (const item of source) {
      if (overlay.dismissed.has(item.id)) continue;
      const previous = merged.get(item.id);
      const newest = previous && previous.createdAt > item.createdAt ? previous : item;
      merged.set(item.id, {
        ...newest,
        read: item.read || !!previous?.read || overlay.read.has(item.id),
      });
    }
  return [...merged.values()].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id),
  );
}

/** Keep local intent until every source carrying that id confirms it. Missing ids retain intent. */
export function reconcileReadIds(
  ids: ReadonlySet<string>,
  sources: readonly (readonly SuiteNotification[])[],
): Set<string> {
  const all = sources.flat();
  return new Set(
    [...ids].filter((id) => {
      const copies = all.filter((item) => item.id === id);
      return copies.length === 0 || copies.some((item) => !item.read);
    }),
  );
}
export function markNotificationsRead(
  overlay: NotificationOverlay,
  ids: readonly string[],
): NotificationOverlay {
  return { ...overlay, read: new Set([...overlay.read, ...ids]) };
}
export function dismissNotification(overlay: NotificationOverlay, id: string): NotificationOverlay {
  return { ...overlay, dismissed: new Set([...overlay.dismissed, id]) };
}
export function unreadCount(items: readonly SuiteNotification[]): number {
  return items.filter((item) => !item.read).length;
}
export function unreadLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}
export function groupNotifications(
  items: readonly SuiteNotification[],
  now: Date,
): { label: "Today" | "Earlier"; items: SuiteNotification[] }[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const today: SuiteNotification[] = [],
    earlier: SuiteNotification[] = [];
  for (const item of items)
    (item.createdAt.getTime() >= start && item.createdAt.getTime() < next ? today : earlier).push(
      item,
    );
  return [
    { label: "Today", items: today },
    { label: "Earlier", items: earlier },
  ].filter((group) => group.items.length > 0) as {
    label: "Today" | "Earlier";
    items: SuiteNotification[];
  }[];
}
