// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  type DeletedRecord,
  entities,
  type JourneyData,
  type PlaceData,
  type PlacePatch,
  PlacesChangedError,
  PlacesPrivacyError,
  type PlacesRepository,
  type PlacesSnapshot,
  type RecordValue,
  type TimelineImport,
  type VisitData,
  type VisitPatch,
} from "@jeswr/solid-places";
import { StorageError } from "@jeswr/storage-client";
import { ownWrites } from "@/shell/lib/own-writes";
import type { Unsaved } from "@/shell/lib/unsaved";
import { sampleWeek } from "../demo/sample";
import { readTimeline } from "../lib/import-worker";
import { changedLists, type ListChange } from "../lib/lists";
import { type Addition, type Choice, localPlace, onDevice, type PlaceCopies } from "../lib/offline";

/** What the edit form shows. A star given elsewhere does not stop its changes. */
const FORM_FIELDS = ["name", "category", "address", "notes", "latitude", "longitude"] as const;
const holds = (place: { data: PlaceData }, patch: PlacePatch) =>
  Object.entries(patch).every(([key, value]) => place.data[key as keyof PlaceData] === value);
/** The storage could not be asked, which says nothing about the places or who may see them. */
const unreachable = (error: unknown) =>
  error instanceof StorageError && (error.retryable || error.code === "server");
/** Someone else's version is there now, so this one was not written. */
const overtaken = (error: unknown) =>
  error instanceof PlacesChangedError ||
  (error instanceof StorageError && error.code === "precondition-failed");
/** Whether a record holds all of what was to be saved. */
const matches = (data: object, wanted: object) => {
  const held = new Map<string, unknown>(Object.entries(data));
  return Object.entries(wanted).every(
    ([field, value]) => JSON.stringify(held.get(field)) === JSON.stringify(value),
  );
};
const CLOSED = new DOMException("Places closed", "AbortError");
/** One write, by what it changes for someone who has left Places when it fails. */
interface Change<T> extends Pick<Unsaved, "what" | "act"> {
  work(): Promise<T>;
  /**
   * `work` for another try once Places has closed, on places read afresh. It does only what is
   * still missing and never replaces a newer change. Default: `work`.
   */
  again?(): Promise<unknown>;
}
const empty = (): PlacesSnapshot => ({ places: [], visits: [], journeys: [] });
export interface PlacesState {
  status: "loading" | "ready" | "error";
  snapshot: PlacesSnapshot;
  /** Only the last starred places are available, without visits or journeys. */
  copy: boolean;
  pending: Addition[];
  syncFailed: boolean;
  saving: number;
  error: string | null;
  import: {
    preview: TimelineImport | null;
    stage: "idle" | "reading" | "saving" | "done";
    progress: { done: number; total: number };
    error: string;
    filename: string;
  };
}
/**
 * One serialized mutation queue; confirmed values plus pending patches govern rollback. Changes
 * made before `dispose` are still saved, because the person has seen them; only an import stops.
 * `onBusy` is told when changes begin to wait for the storage, and when none does. `onLost` is told
 * of a change that failed after `dispose`, when `failed` has nobody to tell.
 */
export function placesController(
  source: PlacesRepository | (() => Promise<PlacesRepository>),
  demo: boolean,
  failed: (message: string) => void,
  warn: (message: string) => void = () => {},
  onBusy: (busy: boolean) => void = () => {},
  onLost: (unsaved: Unsaved) => void = () => {},
  device?: PlaceCopies,
) {
  // Discovery also needs the network. Opening a saved copy must still be possible without it.
  let repository: PlacesRepository;
  if (typeof source !== "function") repository = source;
  let pending = device?.waiting() ?? [];
  const moved = new Map<string, string>();
  let state: PlacesState = {
    pending,
    copy: false,
    syncFailed: false,
    status: "loading",
    snapshot: empty(),
    saving: 0,
    error: null,
    import: {
      preview: null,
      stage: "idle",
      progress: { done: 0, total: 0 },
      error: "",
      filename: "",
    },
  };
  let operation: AbortController | undefined;
  const listeners = new Set<() => void>();
  let alive = true;
  let generation = 0;
  let queue = Promise.resolve();
  let confirmed = empty();
  /** What each change on its way does to the places, over what the storage has confirmed. */
  const edits = new Map<number, (place: RecordValue<PlaceData>) => PlacePatch | undefined>();
  let nextEdit = 0;
  const publish = (next: Partial<PlacesState>) => {
    if (!alive) return;
    state = { ...state, ...next, pending };
    for (const listener of listeners) listener();
  };
  /** Changes on their way. Unlike `state.saving` this is also kept once Places has closed. */
  let waiting = 0;
  const begin = () => {
    if (!waiting++) onBusy(true);
    publish({ snapshot: visible(), saving: state.saving + 1 });
  };
  const finish = () => {
    if (!--waiting) onBusy(false);
    if (alive && !state.copy && state.status === "ready") device?.keep(confirmed.places);
    publish({ snapshot: visible(), saving: Math.max(0, state.saving - 1) });
  };
  const own = ownWrites();
  /** What to tell someone who has left Places, with the way to try again. */
  function lost(change: Change<unknown>, error: unknown): Unsaved {
    const { what, act } = change;
    const unsaved: Unsaved = { app: "Places", what, act };
    if (overtaken(error)) return { ...unsaved, changed: true };
    return {
      ...unsaved,
      detail:
        error instanceof PlacesPrivacyError
          ? "We couldn't confirm that only you can see it. Check who can see your places in Drive, then try again."
          : undefined,
      async retry() {
        if (!waiting++) onBusy(true);
        const task = queue.then(async () => {
          confirmed = await repository.load();
          await (change.again ?? change.work)();
        });
        queue = task.catch(() => {});
        try {
          await task;
          return undefined;
        } catch (cause) {
          return lost(change, cause);
        } finally {
          if (!--waiting) onBusy(false);
        }
      },
    };
  }
  const visible = () => {
    let { places } = confirmed;
    for (const edit of edits.values())
      places = places.map((place) => {
        const patch = edit(place);
        return patch ? { ...place, data: { ...place.data, ...patch } as PlaceData } : place;
      });
    if (pending.length) places = [...places, ...pending.map(localPlace)];
    return { ...confirmed, places };
  };
  // Opening writes folders, and an import writes many records; each write is announced back to
  // `refresh`. A reload started by those would run before Places is ready, fail, and replace the
  // open's own result with an error. So while opening, a change is only noted.
  let opening: number | undefined;
  let changedWhileOpening = false;
  async function open(background = false) {
    const current = ++generation;
    opening = current;
    if (!background) publish({ status: "loading", error: null });
    try {
      if (device?.mode().offline) throw new TypeError("Offline");
      if (typeof source === "function") repository = await source();
      // Type Index registration is best-effort: surface its warning, but open Places regardless.
      const opened = await repository.initialize();
      if (opened?.registrationWarning) warn(opened.registrationWarning);
      let syncFailed = false;
      if (device && pending.length) {
        try {
          await device.send(
            repository,
            () => alive && current === generation,
            (before, after) => {
              moved.set(before, after.url);
              // A read after a successful save can itself fail.
              const places = device.recall().filter((entry) => entry.url !== after.url);
              device.keep([...places, after]);
            },
          );
        } catch {
          syncFailed = true;
        }
        pending = device.waiting();
      }
      changedWhileOpening = false;
      let data = await repository.load();
      // The sample is relative to today, so it is only added once: to a demo without any places.
      if (demo && !data.places.length) {
        await repository.importTimeline(sampleWeek());
        changedWhileOpening = false;
        data = await repository.load();
      }
      if (alive && current === generation) {
        confirmed = data;
        device?.keep(data.places);
        publish({ status: "ready", snapshot: visible(), copy: false, syncFailed, error: null });
      }
    } catch (error) {
      if (current === generation) {
        if (
          device &&
          (error instanceof TypeError || unreachable(error)) &&
          (device.mode().keep || pending.length)
        ) {
          confirmed = { ...empty(), places: device.recall() };
          publish({
            status: "ready",
            snapshot: visible(),
            copy: true,
            syncFailed: !device.mode().offline,
            error: null,
          });
          return;
        }
        device?.forget();
        confirmed = empty();
        publish({
          status: "error",
          snapshot: empty(),
          error:
            "We could not confirm private access to your places. Check your connection and storage permissions, then try again.",
        });
      }
    } finally {
      if (opening === current) {
        opening = undefined;
        // Another operation that overtook the opening left it to this reload to show the places.
        const overtaken = current !== generation && state.status === "loading";
        if (alive && (overtaken || (changedWhileOpening && state.status === "ready")))
          void refresh();
      }
    }
  }
  async function reconnect() {
    if (!alive || opening !== undefined || state.saving || device?.mode().offline) return;
    if (state.copy || pending.length) await open(true);
  }
  async function decide(addition: Addition, choice: Choice) {
    if (!alive || !device) return;
    try {
      const changed = await device.decide(addition, choice);
      pending = device.waiting();
      publish({ snapshot: visible() });
      if (changed && choice === "separate") await reconnect();
    } catch {
      failed("This device couldn't update the waiting place. Your copy is still here.");
    }
  }
  async function refresh() {
    if (device?.mode().offline) return;
    if (state.copy) return reconnect();
    if (opening !== undefined) {
      changedWhileOpening = true;
      return;
    }
    if (state.saving) return;
    const current = ++generation;
    try {
      const data = await repository.load();
      if (alive && current === generation) {
        confirmed = data;
        device?.keep(data.places);
        publish({ snapshot: visible(), status: "ready", error: null });
      }
    } catch (error) {
      if (current !== generation) return;
      if (state.status === "ready" && unreachable(error)) {
        publish({
          error: "Your places could not be refreshed, so these may be out of date.",
        });
        return;
      }
      // Never keep showing places whose access may have changed.
      device?.forget();
      confirmed = empty();
      publish({
        status: "error",
        snapshot: empty(),
        error: "Your places could not be refreshed. Reconnect and try again.",
      });
    }
  }
  /**
   * Resolves to whether the change was saved. With `form`, `place` is the version that a form was
   * opened with, and the change is refused if what the form shows has changed since.
   */
  function save(
    place: RecordValue<PlaceData>,
    patch: PlacePatch,
    { form = false }: { form?: boolean } = {},
  ): Promise<boolean> {
    if (!alive || onDevice(place.url)) return Promise.resolve(false);
    if (holds(place, patch)) return Promise.resolve(true);
    const id = ++nextEdit;
    edits.set(id, ({ url }) => (url === place.url ? patch : undefined));
    ++generation;
    begin();
    let changed = false;
    let unanswered = false;
    const at = own.begin();
    const base = confirmed.places.find((item) => item.url === place.url) ?? place;
    const write = async (known: RecordValue<PlaceData> | undefined, change: PlacePatch) => {
      // A refresh can miss a place that a form is open on; the repository checks its version.
      const written = await repository.savePlace(known ?? place, change);
      replace(known ?? place, written);
      own.saved(place.url, change, at);
      confirmed = {
        ...confirmed,
        places: known
          ? confirmed.places.map((item) => (item.url === place.url ? written : item))
          : [...confirmed.places, written],
      };
    };
    const work = async () => {
      const known = confirmed.places.find((item) => item.url === place.url);
      if (!known && !form) throw new Error("Place no longer exists");
      // Another device, or an attempt whose answer was lost, has saved the same already.
      if (known && form && holds(known, patch)) return;
      if (known && form && FORM_FIELDS.some((key) => known.data[key] !== place.data[key]))
        throw new PlacesChangedError("Place");
      await write(known, patch);
    };
    const again = async () => {
      const known = confirmed.places.find((item) => item.url === place.url);
      const change = known && own.left(place.url, patch, base.data, known.data, at);
      if (!change) throw new PlacesChangedError("Place");
      if (Object.keys(change).length) await write(known, change);
    };
    const task = queue.then(work);
    queue = task.catch(() => {});
    return task
      .then(
        () => alive,
        (error) => {
          changed = error instanceof PlacesChangedError;
          // It may have been saved although the answer was lost, which only the storage can tell.
          unanswered = form && !changed;
          if (alive)
            failed(
              error instanceof PlacesPrivacyError
                ? "Could not confirm owner-only access to this place. Check your storage permissions, then reload."
                : changed
                  ? `This place was changed somewhere else, so nothing was saved. ${
                      form
                        ? "Copy what you want to keep, then close the form and edit the place again."
                        : "Try again."
                    }`
                  : "Could not save this place. Your change was rolled back; reconnect or reload and try again.",
            );
          else onLost(lost({ what: `place ${base.data.name}`, work, again }, error));
          return false;
        },
      )
      .finally(() => {
        edits.delete(id);
        finish();
        // `refresh` waits for saves, so the last one shows the places an overtaken opening left.
        if (alive && (changed || unanswered || state.status === "loading") && opening === undefined)
          void refresh();
      });
  }
  /**
   * Run one write after those before it, then show what it confirmed. Resolves to its result, or
   * to undefined once `failed` has explained why there is none.
   */
  async function write<T>(
    change: Change<T>,
    problem: string,
    ended: () => void = () => {},
  ): Promise<T | undefined> {
    if (!alive) return undefined;
    ++generation;
    begin();
    const task = queue.then(change.work);
    queue = task.then(
      () => {},
      () => {},
    );
    try {
      return await task;
    } catch (error) {
      if (alive)
        failed(
          error instanceof PlacesPrivacyError
            ? "Could not confirm that only you can see this. Check your storage permissions, then reload."
            : problem,
        );
      else onLost(lost(change, error));
      return undefined;
    } finally {
      ended();
      finish();
      if (alive && state.status === "loading" && opening === undefined) void refresh();
    }
  }
  const without = <T extends { url: string }>(records: T[], url: string) =>
    records.filter((record) => record.url !== url);
  const visitName = (place: string) => {
    const found = confirmed.places.find(({ url }) => entities.Place.subject(url) === place);
    return found ? `visit to ${found.data.name}` : "visit";
  };
  const addPlace = (data: Omit<PlaceData, "created" | "modified">, { canWait = false } = {}) => {
    let before = confirmed.places;
    // A visit also creates a place, but needs its pod address at once.
    const local =
      canWait && device
        ? {
            storage: device,
            addition: { key: crypto.randomUUID(), created: new Date(), data },
          }
        : undefined;
    const work = async () => {
      before = confirmed.places;
      const waitingHere = (storage: PlaceCopies, addition: Addition) => {
        const place = storage.add(addition);
        pending = storage.waiting();
        return place;
      };
      if (local && (state.copy || local.storage.mode().offline))
        return waitingHere(local.storage, local.addition);
      try {
        const place = await (local
          ? repository.addPlace(data, { key: local.addition.key, created: local.addition.created })
          : repository.addPlace(data));
        confirmed = { ...confirmed, places: [...confirmed.places, place] };
        return place;
      } catch (error) {
        if (local?.storage.mode().keep && (error instanceof TypeError || unreachable(error)))
          return waitingHere(local.storage, local.addition);
        throw error;
      }
    };
    const again = async () => {
      // Its answer may have been all that was lost.
      const there = confirmed.places.some(
        (item) => matches(item.data, data) && !before.some(({ url }) => url === item.url),
      );
      if (there) return;
      confirmed = { ...confirmed, places: [...confirmed.places, await repository.addPlace(data)] };
    };
    return write(
      { what: `place ${data.name}`, work, again },
      local && (state.copy || local.storage.mode().offline)
        ? "This device couldn't keep the place. Check its free space or reconnect, then try again."
        : "Could not add this place. Check your connection, then try again.",
    );
  };
  const addVisit = (placeUrl: string, data: Omit<VisitData, "place">) => {
    if (onDevice(placeUrl)) return Promise.resolve(undefined);
    const place = entities.Place.subject(placeUrl);
    let before = confirmed.visits;
    const work = async () => {
      before = confirmed.visits;
      const visit = await repository.addVisit(placeUrl, data);
      confirmed = { ...confirmed, visits: [...confirmed.visits, visit] };
      return visit;
    };
    const again = async () => {
      const there = confirmed.visits.some(
        (item) =>
          matches(item.data, { ...data, place }) && !before.some(({ url }) => url === item.url),
      );
      if (there) return;
      const visit = await repository.addVisit(placeUrl, data);
      confirmed = { ...confirmed, visits: [...confirmed.visits, visit] };
    };
    return write(
      { what: visitName(place), work, again },
      "Could not save this visit. Check your connection, then try again.",
    );
  };
  const saveVisit = (visit: RecordValue<VisitData>, patch: VisitPatch) => {
    const at = own.begin();
    const save = async (on: RecordValue<VisitData>, change: VisitPatch) => {
      const written = await repository.saveVisit(on, change);
      replace(on, written);
      own.saved(visit.url, change, at);
      confirmed = {
        ...confirmed,
        visits: confirmed.visits.map((item) => (item.url === visit.url ? written : item)),
      };
      return written;
    };
    const again = async () => {
      const now = confirmed.visits.find(({ url }) => url === visit.url);
      const change = now && own.left(visit.url, patch, visit.data, now.data, at);
      if (!change) throw new PlacesChangedError("Visit");
      if (Object.keys(change).length) await save(now, change);
    };
    return write(
      { what: visitName(visit.data.place), work: () => save(visit, patch), again },
      "Could not change this visit. Reload in case it changed elsewhere, then try again.",
    );
  };
  /**
   * The versions this page replaced with its own saves, by address and version. A deletion that is
   * tried again after them is of what the person saw.
   */
  const replaced = new Map<string, string | null | undefined>();
  const replace = (old: RecordValue<unknown>, now: RecordValue<unknown>) => {
    // Some servers name a version by its content, so an earlier one can come back. The newest
    // leads nowhere, which keeps the way to it from going round.
    replaced.delete(`${now.url} ${now.etag}`);
    if (old.etag !== now.etag) replaced.set(`${old.url} ${old.etag}`, now.etag);
  };
  const isSame = (now: RecordValue<unknown>, seen: RecordValue<unknown>) => {
    let { etag } = seen;
    for (let key = `${now.url} ${etag}`; replaced.has(key); key = `${now.url} ${etag}`)
      etag = replaced.get(key) as typeof etag;
    return now.etag === etag;
  };
  /** The record to delete, if it is still there. One changed since by someone else is refused. */
  const stillThere = <T>(
    records: readonly RecordValue<T>[],
    seen: RecordValue<T>,
    kind: "Place" | "Visit" | "Journey",
  ) => {
    const now = records.find(({ url }) => url === seen.url);
    if (now && !isSame(now, seen)) throw new PlacesChangedError(kind);
    return now;
  };
  const removeVisit = (visit: RecordValue<VisitData>) => {
    const work = async (now = visit) => {
      const deleted = await repository.removeVisit(now);
      confirmed = { ...confirmed, visits: without(confirmed.visits, visit.url) };
      return [deleted];
    };
    return write(
      {
        what: visitName(visit.data.place),
        act: "delete",
        work,
        again: async () => {
          const now = stillThere(confirmed.visits, visit, "Visit");
          if (now) await work(now);
        },
      },
      "Could not delete this visit. Reload in case it changed elsewhere, then try again.",
    );
  };
  const removeJourney = (journey: RecordValue<JourneyData>) => {
    const work = async () => {
      const deleted = await repository.removeJourney(journey);
      confirmed = { ...confirmed, journeys: without(confirmed.journeys, journey.url) };
      return [deleted];
    };
    return write(
      {
        what: "journey",
        act: "delete",
        work,
        again: async () => stillThere(confirmed.journeys, journey, "Journey") && work(),
      },
      "Could not delete this journey. Reload in case it changed elsewhere, then try again.",
    );
  };
  /**
   * Deletes the visits to the place too: a visit is nothing without its place. After a failure
   * part of the way it still resolves to what was deleted, so that this can be put back.
   */
  const removePlace = async (target: RecordValue<PlaceData>) => {
    const { url } = target;
    const deleted: DeletedRecord[] = [];
    const subject = entities.Place.subject(url);
    const visits = () => confirmed.visits.filter(({ data }) => data.place === subject);
    let seen = { place: target, visits: visits() };
    const work = async () => {
      const place = confirmed.places.find((item) => item.url === url);
      if (!place) return deleted;
      seen = { place, visits: visits() };
      await repository.removePlace(place, seen.visits, (record) => {
        deleted.push(record);
        confirmed = {
          ...confirmed,
          places: without(confirmed.places, record.url),
          visits: without(confirmed.visits, record.url),
        };
      });
      return deleted;
    };
    const again = async () => {
      if (!stillThere(confirmed.places, seen.place, "Place")) return;
      // A visit that came or changed since would go too, and the person hasn't seen it.
      const known = (visit: RecordValue<VisitData>) =>
        seen.visits.some((old) => old.url === visit.url && isSame(visit, old));
      if (!visits().every(known)) throw new PlacesChangedError("Place");
      await work();
    };
    const all = await write(
      { what: `place ${target.data.name}`, act: "delete", work, again },
      "Could not delete all of this place. Check your connection, then try again.",
    );
    return all ?? (deleted.length ? deleted : undefined);
  };
  /** Undo a deletion. Doing it again after a failure only adds what is still missing. */
  const restore = (deleted: readonly DeletedRecord[]) => {
    const place = deleted.find((record) => record.kind === "Place");
    const work = async () => {
      await repository.restore(deleted, ({ kind, record }) => {
        const { places, visits, journeys } = confirmed;
        confirmed =
          kind === "Place"
            ? { ...confirmed, places: [...without(places, record.url), record] }
            : kind === "Visit"
              ? { ...confirmed, visits: [...without(visits, record.url), record] }
              : { ...confirmed, journeys: [...without(journeys, record.url), record] };
      });
      return true;
    };
    return write(
      { what: place ? `place ${place.data.name}` : "deleted history", act: "put back", work },
      "Could not put everything back. Check your connection, then try again.",
    );
  };
  /**
   * Put places in a list, take them out of one, or both to rename it. Resolves to the places that
   * were changed, for an undo, or to undefined once `failed` has explained why not all were. Each
   * place gets this one change to whatever lists it has by then, so trying again does no harm.
   */
  async function relist(urls: readonly string[], change: ListChange) {
    if (urls.some(onDevice)) {
      failed("A place in this list is still on this device. Save it before changing the list.");
      return;
    }
    const chosen = new Set(urls);
    const id = ++nextEdit;
    edits.set(id, ({ url, data }) => {
      const lists = chosen.has(url) ? changedLists(data, change) : undefined;
      return lists && { lists };
    });
    const changed: string[] = [];
    const work = async () => {
      for (const place of confirmed.places) {
        const { url } = place;
        const lists = chosen.has(url) ? changedLists(place.data, change) : undefined;
        if (!lists) continue;
        const written = await repository.savePlace(place, {
          lists: lists.length ? lists : undefined,
        });
        replace(place, written);
        changed.push(url);
        confirmed = {
          ...confirmed,
          places: confirmed.places.map((item) => (item.url === url ? written : item)),
        };
      }
      return changed;
    };
    const { add, remove } = change;
    const done = await write(
      { what: `list ${add ?? remove}`, work },
      "Could not change this list for every place. Check your connection, then try again.",
      () => edits.delete(id),
    );
    // Someone else may have changed one of these places, which only the storage can tell.
    if (!done && alive) void refresh();
    return done;
  }
  const publishImport = (next: Partial<PlacesState["import"]>) =>
    publish({ import: { ...state.import, ...next } });
  async function readFile(file: File) {
    if (!alive || state.import.stage === "saving") return;
    operation?.abort();
    const active = new AbortController();
    operation = active;
    publishImport({ preview: null, stage: "reading", error: "", filename: file.name });
    try {
      const preview = await readTimeline(file, active.signal);
      if (operation === active && !active.signal.aborted) publishImport({ preview, stage: "idle" });
    } catch (reason) {
      if (operation === active)
        publishImport({
          stage: "idle",
          error: active.signal.aborted
            ? "Reading cancelled."
            : reason instanceof Error
              ? reason.message
              : "Could not read this file.",
        });
    }
  }
  async function importTimeline(input: TimelineImport) {
    if (!alive || state.import.stage === "saving" || state.import.stage === "reading") return;
    const active = new AbortController();
    operation = active;
    ++generation;
    begin();
    publishImport({
      stage: "saving",
      error: "",
      progress: {
        done: 0,
        total: input.places.length + input.visits.length + input.journeys.length,
      },
    });
    // Account-owned work survives view unmounts. Only explicit cancel or disposal aborts.
    const task = queue.then(() => {
      active.signal.throwIfAborted();
      return repository.importTimeline(
        input,
        (done, total) => {
          if (!active.signal.aborted) publishImport({ progress: { done, total } });
        },
        active.signal,
      );
    });
    queue = task.catch(() => {});
    try {
      await task;
      active.signal.throwIfAborted();
      publishImport({ stage: "done" });
    } catch (reason) {
      publishImport({
        stage: "idle",
        error: active.signal.aborted
          ? "Import cancelled. Records already saved are kept; re-importing this file will skip them."
          : "The import stopped. Records already saved are kept. Reconnect or check your private storage, then retry.",
      });
      if (alive && !active.signal.aborted)
        failed("Some history could not be saved. You can safely retry this file.");
      if (!alive && (!active.signal.aborted || active.signal.reason === CLOSED))
        onLost({
          app: "Places",
          what: "location history",
          detail: "What was saved already is kept. Open Places and import the same file again.",
        });
      throw reason;
    } finally {
      finish();
      if (alive) await refresh();
    }
  }
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    refresh,
    reconnect,
    decide,
    resolve: (url: string) => moved.get(url) ?? url,
    save,
    relist,
    addPlace,
    addVisit,
    saveVisit,
    removePlace,
    removeVisit,
    removeJourney,
    restore,
    importTimeline,
    readFile,
    cancelImport: () => operation?.abort(),
    dispose: () => {
      alive = false;
      operation?.abort(CLOSED);
      generation++;
      listeners.clear();
    },
  };
}
export type PlacesController = ReturnType<typeof placesController>;
