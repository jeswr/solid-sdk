// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { type CalendarDate, type CalendarEvent, validateEvent } from "../lib/model";
import { createSeriesIntents, type SeriesRecovery } from "./intents";
import type { EventWrite } from "./repository";
export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
/** Once the editor has closed, a refused write needs a place to be reviewed. */
export interface DeferredDelivery {
  key: string;
  ready(write: EventWrite): boolean;
  problem(error: unknown): NonNullable<EventWrite["stopped"]>;
}
/** A change this tab saved, for taking back exactly that change. */
export interface WrittenChange {
  /** The version it became: null when the pod named none, undefined until it has been sent. */
  etag(): string | null | undefined;
  /**
   * Puts `before` in its place while it still waits to be sent; false once it has been sent.
   * Fails when the event was changed again since.
   */
  takeBack(before: CalendarEvent): Promise<boolean>;
}
const UNAVAILABLE = "Calendar network unavailable";
/** What a request fails with when there is no connection: the change waits for it. */
export const networkUnavailable = () => new TypeError(UNAVAILABLE);
/** Also when it was the reading before an update that failed, which reports it as the cause. */
export function isNetworkUnavailable(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if (cause instanceof TypeError && cause.message === UNAVAILABLE) return true;
  return false;
}
const changedSince = () => new Error("The event was changed again since");
export const outboxKey = (webId: string) => `suite:calendar:outbox:${webId}`;
function date(value: string): CalendarDate {
  return value.length === 10 ? value : new Date(value);
}
/** Revive only model date fields; a date-shaped title always stays text. */
export function reviveEventWrite(write: EventWrite): EventWrite {
  if (!["create", "update", "delete"].includes(write.kind) || typeof write.url !== "string")
    throw new TypeError("Invalid outbox");
  if (write.kind !== "create" && (!write.etag || write.etag === "*" || write.etag.startsWith("W/")))
    throw new TypeError("Invalid ETag");
  if (write.kind === "delete") {
    if (write.keep !== undefined && typeof write.keep !== "string")
      throw new TypeError("Invalid outbox");
    return write;
  }
  const raw = write.data;
  if (
    raw.retainFrom !== undefined &&
    (write.kind !== "create" || typeof raw.retainFrom !== "string")
  )
    throw new TypeError("Invalid outbox");
  const data: CalendarEvent = {
    ...raw,
    start: date(String(raw.start)),
    end: raw.end === undefined ? undefined : date(String(raw.end)),
    recurrence: raw.recurrence
      ? {
          ...raw.recurrence,
          until:
            raw.recurrence.until === undefined ? undefined : date(String(raw.recurrence.until)),
          exceptDate: raw.recurrence.exceptDate?.map((ex) => date(String(ex))),
        }
      : undefined,
    reminders: raw.reminders?.map((r) => ({
      ...r,
      triggerTime: r.triggerTime === undefined ? undefined : new Date(String(r.triggerTime)),
    })),
  };
  validateEvent(data);
  return { ...write, data };
}
export function createEventOutbox(
  webId: string,
  storage: OutboxStorage,
  /** `followed`: another change to the event waits, and needs the version this one becomes. */
  send: (write: EventWrite, followed?: boolean) => Promise<unknown>,
  changed: (writes: EventWrite[], offline: boolean, kept?: boolean, failed?: boolean) => void,
  allowed: (write: EventWrite) => void,
  recovery?: SeriesRecovery,
  delivery?: DeferredDelivery,
) {
  const key = delivery?.key ?? outboxKey(webId);
  const intents = recovery && createSeriesIntents(webId, send, allowed, recovery);
  let offline = false;
  // One WebID may use several storages, and they share this queue: a write for another storage
  // waits here, untouched, until Calendar opens on that one.
  const here = ({ url }: EventWrite) =>
    !recovery || podScopedUrl(recovery.storageUrl, url, { allowRoot: false }) !== undefined;
  const stored = (): EventWrite[] => {
    try {
      const envelope = JSON.parse(storage.getItem(key) ?? "null");
      if (
        envelope?.v === 1 &&
        envelope.webId === webId &&
        Array.isArray(envelope.writes) &&
        envelope.writes.length <= 100
      )
        return envelope.writes.map(reviveEventWrite);
    } catch {
      /* Corrupt or unavailable storage does not prevent in-memory saves. */
    }
    return [];
  };
  let entries: EventWrite[] = stored().filter(here);
  // A second open tab can queue a different event between two saves in this one. Only
  // replace the entries this tab actually saw or published, including on restore and Undo.
  let ours = new Set(entries.map((write) => write.url));
  const elsewhere = () =>
    stored().filter((write) => !here(write) || (delivery && !ours.has(write.url)));
  // A refused foreground save returns to its editor. Once that has closed, keep the draft here.
  const deferred = new WeakSet(entries);
  // A cross-calendar move or split can only be completed in the foreground.
  const transient = new WeakSet<EventWrite>();
  function publish(failed = false) {
    let kept = true;
    try {
      const saved = entries.filter((entry) => !transient.has(entry));
      storage.setItem(
        key,
        JSON.stringify({
          v: 1,
          webId,
          writes: [...elsewhere(), ...saved],
        }),
      );
      ours = new Set(saved.map((write) => write.url));
    } catch {
      /* The current tab retains the queue when storage is full. */
      kept = false;
    }
    if (delivery) changed([...entries], offline, kept, failed);
    else changed([...entries], offline);
  }
  let running: Promise<void> | undefined;
  const outcomes = new WeakMap<EventWrite, unknown>();
  const etags = new Map<string, string | null>();
  const knownEtags = new Map<string, Set<string | null>>();
  let sending: EventWrite | undefined;
  /** The write that carries an event's data to the pod, and the version each one became. */
  const holders = new WeakMap<CalendarEvent, Exclude<EventWrite, { kind: "delete" }>>();
  const versions = new WeakMap<EventWrite, string | null>();
  function conditional(write: EventWrite) {
    if (write.kind !== "create") {
      if (!write.etag || write.etag === "*" || write.etag.startsWith("W/"))
        throw new Error("Reload this event before saving");
    }
  }
  async function drain() {
    while (entries.length) {
      const write = entries.find(
        (entry) => !delivery || (!entry.stopped && (!deferred.has(entry) || delivery.ready(entry))),
      );
      if (!write) return;
      try {
        conditional(write);
        if (
          delivery &&
          !recovery &&
          deferred.has(write) &&
          write.kind !== "delete" &&
          write.data.retainFrom !== undefined
        )
          throw new Error("Open this event again to make a copy.");
        allowed(write);
        sending = write;
        const followed = entries.some((entry) => entry !== write && entry.url === write.url);
        const etag = await (followed ? send(write, true) : send(write));
        if (typeof etag === "string" || etag === null) versions.set(write, etag);
        if (etag === null) {
          // Deleted, or saved as a version nobody named: what is there next may have any version,
          // one from before included, as where a version is made from the content.
          etags.delete(write.url);
          knownEtags.delete(write.url);
        }
        if (typeof etag === "string") {
          etags.set(write.url, etag);
          const known = knownEtags.get(write.url) ?? new Set<string | null>();
          known.add(write.kind === "create" ? null : write.etag);
          known.add(etag);
          knownEtags.set(write.url, known);
          for (const entry of entries)
            if (entry !== write && entry.url === write.url && entry.kind !== "create")
              entry.etag = etag;
        }
      } catch (error) {
        if (isNetworkUnavailable(error)) {
          offline = true;
          publish();
          return;
        }
        etags.delete(write.url);
        knownEtags.delete(write.url);
        if (delivery && deferred.has(write)) {
          for (const entry of entries)
            if (entry.url === write.url) entry.stopped = delivery.problem(error);
          publish();
          continue;
        }
        // A dependent intent must never run after its prerequisite failed.
        for (const entry of entries) if (entry.url === write.url) outcomes.set(entry, error);
        entries = entries.filter((entry) => entry.url !== write.url);
      } finally {
        sending = undefined;
      }
      entries = entries.filter((e) => e !== write);
      publish(outcomes.has(write));
    }
  }
  function flush(): Promise<void> {
    if (running) return running;
    offline = false;
    const work = async () => {
      if (intents && !(await intents.recoverLocked())) return;
      await drain();
    };
    running = (intents ? intents.lock(work) : drain()).finally(() => {
      running = undefined;
    });
    return running;
  }
  return {
    restore: publish,
    flush,
    /** Only a stopped change can be discarded here. A retry still needs its original ETag. */
    review(url: string, action: "discard" | "retry") {
      if (action === "discard")
        entries = entries.filter((entry) => entry.url !== url || !entry.stopped);
      else for (const entry of entries) if (entry.url === url) delete entry.stopped;
      publish();
      return flush();
    },
    /**
     * What takes back a deletion that is still waiting, undefined when none is; it returns
     * false once the deletion is on its way.
     */
    withdrawal(url: string): (() => boolean) | undefined {
      const waiting = entries.findLast((entry) => entry.url === url);
      if (waiting?.kind !== "delete") return undefined;
      return () => {
        if (!entries.includes(waiting) || waiting === sending) return false;
        entries = entries.filter((entry) => entry !== waiting);
        publish();
        return true;
      };
    },
    /** The change that saved exactly this data, undefined when it wasn't saved from here. */
    written(data: CalendarEvent): WrittenChange | undefined {
      const entry = holders.get(data);
      return (
        entry && {
          etag: () => versions.get(entry),
          async takeBack(before) {
            if (entry === sending) await running;
            if (outcomes.has(entry) || entry.data !== data) throw changedSince();
            if (!entries.includes(entry)) return false;
            if (entries.findLast(({ url }) => url === entry.url) !== entry) throw changedSince();
            if (entry.kind === "create") {
              entry.data = before;
              holders.set(before, entry);
            } else entries = entries.filter((other) => other !== entry);
            publish();
            return true;
          },
        }
      );
    },
    compound: intents
      ? async (...args: Parameters<typeof intents.run>) => {
          await flush();
          const task = intents.lock(() => {
            if (entries.some((entry) => entry.url === args[0].url || entry.url === args[1].url))
              throw new Error(
                "Reconnect before finishing this series edit. Your draft is still here.",
              );
            return intents.run(...args);
          });
          // Our own pod notifications join the active compound operation. They must not
          // schedule an immediate second recovery after a failed compensation.
          const settled = task
            .then(
              () => undefined,
              () => undefined,
            )
            .then(() => {
              if (running !== settled) return;
              running = undefined;
              // Saves that joined this compound must wait for their own drain as well.
              // flush() recovers any pending compound before sending ordinary writes.
              if (entries.length && !offline) return flush();
            });
          running = settled;
          try {
            return await task;
          } finally {
            await settled;
          }
        }
      : undefined,
    async resolve(url: string, etag: string | null, requireConfirmation = true): Promise<string> {
      const dependencies = entries.filter((entry) => entry.url === url);
      if (dependencies.length) await flush();
      for (const dependency of dependencies)
        if (outcomes.has(dependency)) throw outcomes.get(dependency);
      if (entries.some((entry) => entry.url === url)) {
        if (!requireConfirmation) return etag ?? "";
        throw new Error("Reconnect before finishing this series edit. Your draft is still here.");
      }
      const current = knownEtags.get(url)?.has(etag) ? etags.get(url) : etag;
      if (!current || current === "*" || current.startsWith("W/"))
        throw new Error("Reload this event before saving");
      return current;
    },
    /**
     * `exact`: replaces the version it names and no other, so it is refused behind another change
     * to the event instead of following it.
     */
    async save(write: EventWrite, requireConfirmation = false, exact = false) {
      // Delivery state belongs to this attempt, never to the event or its caller.
      if (delivery) write = { ...write };
      intents?.assertAvailable(write.url);
      const dependency = entries.find((entry) => entry.url === write.url);
      if (dependency?.stopped)
        throw new Error("Review your earlier change to this event before saving again.");
      if (exact && dependency) throw changedSince();
      if (!dependency) conditional(write);
      allowed(write);
      // A create waiting offline has no server ETag yet: edit or cancel that queued intent.
      if (
        !requireConfirmation &&
        dependency?.kind === "create" &&
        dependency !== sending &&
        write.kind !== "create"
      ) {
        if (write.kind === "delete") entries = entries.filter((entry) => entry !== dependency);
        else {
          dependency.data = write.data;
          holders.set(write.data, dependency);
        }
        publish();
        return;
      }
      const others = elsewhere();
      if (delivery && others.some((other) => other.url === write.url))
        throw new Error("Another tab has a change waiting for this event. Check it before saving.");
      const queued = [...others, ...entries];
      if (queued.length >= 100 || JSON.stringify([...queued, write]).length > 512000)
        throw new Error("Calendar outbox is full");
      entries.push(write);
      if (delivery && !recovery && requireConfirmation) transient.add(write);
      if (write.kind !== "delete") holders.set(write.data, write);
      publish();
      if (!offline) await flush();
      const error = outcomes.get(write);
      if (error !== undefined) throw error;
      deferred.add(write);
      if (requireConfirmation && entries.includes(write)) {
        entries = entries.filter((entry) => entry !== write);
        publish();
        throw new Error("Reconnect before finishing this series edit. Your draft is still here.");
      }
    },
  };
}
