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
import { sampleWeek } from "../demo/sample";
import { readTimeline } from "../lib/import-worker";

/** What the edit form shows. A star given elsewhere does not stop its changes. */
const FORM_FIELDS = ["name", "category", "address", "notes", "latitude", "longitude"] as const;
const holds = (place: { data: PlaceData }, patch: PlacePatch) =>
  Object.entries(patch).every(([key, value]) => place.data[key as keyof PlaceData] === value);
/** The storage could not be asked, which says nothing about the places or who may see them. */
const unreachable = (error: unknown) =>
  error instanceof StorageError && (error.retryable || error.code === "server");
const empty = (): PlacesSnapshot => ({ places: [], visits: [], journeys: [] });
export interface PlacesState {
  status: "loading" | "ready" | "error";
  snapshot: PlacesSnapshot;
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
 * `onBusy` is told when changes begin to wait for the storage, and when none does.
 */
export function placesController(
  repository: PlacesRepository,
  demo: boolean,
  failed: (message: string) => void,
  warn: (message: string) => void = () => {},
  onBusy: (busy: boolean) => void = () => {},
) {
  let state: PlacesState = {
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
  const edits = new Map<number, { url: string; patch: PlacePatch }>();
  let nextEdit = 0;
  const publish = (next: Partial<PlacesState>) => {
    if (!alive) return;
    state = { ...state, ...next };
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
    publish({ snapshot: visible(), saving: Math.max(0, state.saving - 1) });
  };
  const visible = () => {
    const byUrl = new Map(confirmed.places.map((place) => [place.url, place]));
    for (const { url, patch } of edits.values()) {
      const original = byUrl.get(url);
      if (original)
        byUrl.set(url, { ...original, data: { ...original.data, ...patch } as PlaceData });
    }
    return { ...confirmed, places: [...byUrl.values()] };
  };
  // Opening writes folders, and an import writes many records; each write is announced back to
  // `refresh`. A reload started by those would run before Places is ready, fail, and replace the
  // open's own result with an error. So while opening, a change is only noted.
  let opening: number | undefined;
  let changedWhileOpening = false;
  async function open() {
    const current = ++generation;
    opening = current;
    publish({ status: "loading", error: null });
    try {
      // Type Index registration is best-effort: surface its warning, but open Places regardless.
      const opened = await repository.initialize();
      if (opened?.registrationWarning) warn(opened.registrationWarning);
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
        publish({ status: "ready", snapshot: visible() });
      }
    } catch {
      if (current === generation) {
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
  async function refresh() {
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
    if (!alive) return Promise.resolve(false);
    if (holds(place, patch)) return Promise.resolve(true);
    const id = ++nextEdit;
    edits.set(id, { url: place.url, patch });
    ++generation;
    begin();
    let changed = false;
    let unanswered = false;
    const task = queue.then(async () => {
      const known = confirmed.places.find((item) => item.url === place.url);
      if (!known && !form) throw new Error("Place no longer exists");
      // Another device, or an attempt whose answer was lost, has saved the same already.
      if (known && form && holds(known, patch)) return;
      if (known && form && FORM_FIELDS.some((key) => known.data[key] !== place.data[key]))
        throw new PlacesChangedError("Place");
      // A refresh can miss a place that a form is open on; the repository checks its version.
      const written = await repository.savePlace(known ?? place, patch);
      confirmed = {
        ...confirmed,
        places: known
          ? confirmed.places.map((item) => (item.url === place.url ? written : item))
          : [...confirmed.places, written],
      };
    });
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
  async function write<T>(work: () => Promise<T>, problem: string): Promise<T | undefined> {
    if (!alive) return undefined;
    ++generation;
    begin();
    const task = queue.then(work);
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
      return undefined;
    } finally {
      finish();
      if (alive && state.status === "loading" && opening === undefined) void refresh();
    }
  }
  const without = <T extends { url: string }>(records: T[], url: string) =>
    records.filter((record) => record.url !== url);
  const addPlace = (data: Omit<PlaceData, "created" | "modified">) =>
    write(async () => {
      const place = await repository.addPlace(data);
      confirmed = { ...confirmed, places: [...confirmed.places, place] };
      return place;
    }, "Could not add this place. Check your connection, then try again.");
  const addVisit = (placeUrl: string, data: Omit<VisitData, "place">) =>
    write(async () => {
      const visit = await repository.addVisit(placeUrl, data);
      confirmed = { ...confirmed, visits: [...confirmed.visits, visit] };
      return visit;
    }, "Could not save this visit. Check your connection, then try again.");
  const saveVisit = (visit: RecordValue<VisitData>, patch: VisitPatch) =>
    write(async () => {
      const written = await repository.saveVisit(visit, patch);
      confirmed = {
        ...confirmed,
        visits: confirmed.visits.map((item) => (item.url === visit.url ? written : item)),
      };
      return written;
    }, "Could not change this visit. Reload in case it changed elsewhere, then try again.");
  const removeVisit = (visit: RecordValue<VisitData>) =>
    write(async () => {
      const deleted = await repository.removeVisit(visit);
      confirmed = { ...confirmed, visits: without(confirmed.visits, visit.url) };
      return [deleted];
    }, "Could not delete this visit. Reload in case it changed elsewhere, then try again.");
  const removeJourney = (journey: RecordValue<JourneyData>) =>
    write(async () => {
      const deleted = await repository.removeJourney(journey);
      confirmed = { ...confirmed, journeys: without(confirmed.journeys, journey.url) };
      return [deleted];
    }, "Could not delete this journey. Reload in case it changed elsewhere, then try again.");
  /**
   * Deletes the visits to the place too: a visit is nothing without its place. After a failure
   * part of the way it still resolves to what was deleted, so that this can be put back.
   */
  const removePlace = async ({ url }: RecordValue<PlaceData>) => {
    const deleted: DeletedRecord[] = [];
    const all = await write(async () => {
      const place = confirmed.places.find((item) => item.url === url);
      if (!place) return deleted;
      const subject = entities.Place.subject(url);
      await repository.removePlace(
        place,
        confirmed.visits.filter(({ data }) => data.place === subject),
        (record) => {
          deleted.push(record);
          confirmed = {
            ...confirmed,
            places: without(confirmed.places, record.url),
            visits: without(confirmed.visits, record.url),
          };
        },
      );
      return deleted;
    }, "Could not delete all of this place. Check your connection, then try again.");
    return all ?? (deleted.length ? deleted : undefined);
  };
  /** Undo a deletion. Doing it again after a failure only adds what is still missing. */
  const restore = (deleted: readonly DeletedRecord[]) =>
    write(async () => {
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
    }, "Could not put everything back. Check your connection, then try again.");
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
    save,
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
      operation?.abort();
      generation++;
      listeners.clear();
    },
  };
}
export type PlacesController = ReturnType<typeof placesController>;
