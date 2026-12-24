// AUTHORED-BY Claude Opus 5.6
import type { CalendarEvent, StoredItem } from "../lib/model";
import type { SeriesMutations, SeriesPlan } from "./editing";

/**
 * What takes back a change that has just been saved: the event as it was, over exactly the version
 * that the change wrote. Part of a series that became an event of its own (`createdUrl`) goes again
 * once the series is whole. Undefined when the change replaced the event altogether.
 */
export function undoChange({
  mutations,
  load,
  source,
  plan,
  createdUrl,
}: {
  mutations: Pick<SeriesMutations, "resolve" | "update" | "delete" | "preview">;
  load: (url: string) => Promise<StoredItem<CalendarEvent> | null | undefined>;
  source: StoredItem<CalendarEvent>;
  plan: SeriesPlan;
  createdUrl: string | undefined;
}): (() => Promise<void>) | undefined {
  const { url, data } = source;
  if (!plan.original) return undefined;
  if (!createdUrl)
    return async () =>
      mutations.update(url, data, await mutations.resolve(url, source.etag, false));
  // The versions this change wrote: one that somebody has changed since is left alone.
  const written = Promise.all([load(url), load(createdUrl)]);
  written.catch(() => undefined);
  return async () => {
    const [series, created] = await written;
    if (!series?.etag || !created?.etag) throw new Error("The event can't be put back");
    // Not shown beside the series while the two writes are under way.
    const release = mutations.preview?.({ kind: "delete", url: createdUrl, etag: created.etag });
    try {
      await mutations.update(url, data, series.etag, true);
      await mutations.delete(createdUrl, created.etag, true);
    } finally {
      release?.();
    }
  };
}
