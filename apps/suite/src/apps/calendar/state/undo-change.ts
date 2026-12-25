// AUTHORED-BY Claude Opus 5.6
import { isomorphic } from "rdf-isomorphic";
import { buildEvent, type CalendarEvent, parseEvent, type StoredItem } from "../lib/model";
import type { SeriesMutations, SeriesPlan } from "./editing";

type Load = (url: string) => Promise<StoredItem<CalendarEvent> | null | undefined>;
/** The version of an event that the pod holds now, when it is what `written` says. */
export async function versionOf(load: Load, url: string, written: CalendarEvent): Promise<string> {
  const found = await load(url);
  const { retainFrom: _, ...data } = written;
  // As it reads back: a part that was left empty isn't stored.
  const stored = parseEvent(url, buildEvent(url, data)) as CalendarEvent;
  if (!found?.etag || !isomorphic([...buildEvent(url, found.data)], [...buildEvent(url, stored)]))
    throw new Error("The event can't be put back");
  return found.etag;
}
/** Asked for at once; that it failed matters only when it is needed. */
function begin<T>(asked: Promise<T>): Promise<T> {
  asked.catch(() => undefined);
  return asked;
}

/**
 * What takes back a change that has just been saved: the event as it was `before`, over exactly
 * the version that the change wrote. It fails, changing nothing, once anyone has changed the event
 * again, from here or elsewhere. A change still waiting to be sent is taken out of the queue.
 */
export function undoUpdate({
  mutations,
  load,
  url,
  before,
  written,
}: {
  mutations: Pick<SeriesMutations, "update" | "written">;
  load: Load;
  url: string;
  before: CalendarEvent;
  written: CalendarEvent;
}): () => Promise<void> {
  const change = mutations.written?.(url, written);
  const named = () => {
    const etag = change?.etag();
    return etag?.startsWith("W/") ? null : etag;
  };
  const look = () => versionOf(load, url, written);
  // Some pods don't name the version they saved: it is asked for now, before anyone changes it.
  const seen = !change || named() === null ? begin(look()) : undefined;
  return async () => {
    if (await change?.takeBack(before)) return;
    await mutations.update(url, before, named() ?? (await (seen ?? look())), false, true);
  };
}

/**
 * What takes back a move or a resize (`undoUpdate`). Part of a series that became an event of its
 * own (`createdUrl`) goes again once the series is whole. Undefined when the change replaced the
 * event altogether.
 */
export function undoChange({
  mutations,
  load,
  source,
  plan,
  createdUrl,
}: {
  mutations: Pick<SeriesMutations, "update" | "delete" | "preview" | "written">;
  load: Load;
  source: StoredItem<CalendarEvent>;
  plan: SeriesPlan;
  createdUrl: string | undefined;
}): (() => Promise<void>) | undefined {
  const { url, data } = source;
  const { original, created } = plan;
  if (!original || (createdUrl && !created)) return undefined;
  if (!createdUrl || !created)
    return undoUpdate({ mutations, load, url, before: data, written: original });
  // It was given an identity of its own as it was saved.
  const own: Load = async (at) => {
    const item = await load(at);
    return item && { ...item, data: { ...item.data, uid: created.uid } };
  };
  const written = begin(
    Promise.all([versionOf(load, url, original), versionOf(own, createdUrl, created)]),
  );
  return async () => {
    const [series, part] = await written;
    // Looked at before the series is touched: changed since, both stay as they are.
    if ((await load(createdUrl))?.etag !== part) throw new Error("The event can't be put back");
    // Not shown beside the series while the two writes are under way.
    const release = mutations.preview?.({ kind: "delete", url: createdUrl, etag: part });
    try {
      await mutations.update(url, data, series, true, true);
      await mutations.delete(createdUrl, part, true, true);
    } finally {
      release?.();
    }
  };
}
