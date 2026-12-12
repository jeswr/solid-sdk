// AUTHORED-BY Claude Opus 5.5
import type { OutboxItem } from "@jeswr/suite-ui/sync";

/**
 * Changes that an app keeps in its own offline queue rather than the shell outbox (Contacts'
 * outbox), so the shell's sync status counts them too. An app reports its whole queue on every
 * change; the shell lists the items as waiting. They are always `pending`: the app replays its
 * own queue, so the shell offers no Retry for them, and marks them `appQueued` so the Sync sheet's
 * Retry all (which retries the shell outbox) is not offered for them alone.
 */
type Listener = () => void;
const queues = new Map<string, { key: string; items: readonly OutboxItem[] }>();
const listeners = new Set<Listener>();
let snapshot: readonly OutboxItem[] = [];

const keyOf = (items: readonly OutboxItem[]) =>
  JSON.stringify(items.map((item) => [item.id, item.label, item.where, +item.queuedAt]));

/**
 * Report `app`'s queued changes (an empty list clears them). Returns a function that clears
 * them, unless the app reported a newer list meanwhile.
 */
export function reportAppQueue(app: string, items: readonly OutboxItem[]): () => void {
  const key = keyOf(items);
  if ((queues.get(app)?.key ?? "[]") !== key) {
    if (items.length)
      queues.set(app, { key, items: items.map((item) => ({ ...item, appQueued: true })) });
    else queues.delete(app);
    snapshot = [...queues.values()].flatMap((queue) => queue.items);
    for (const listener of listeners) listener();
  }
  return () => {
    if (queues.get(app)?.key === key) reportAppQueue(app, []);
  };
}
export function subscribeAppQueues(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** Every app's queued changes, in report order; stable until a report changes them. */
export function appQueueItems(): readonly OutboxItem[] {
  return snapshot;
}
