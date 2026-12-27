// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Workouts from an Apple Health export. A phone can have thousands, so a year of them shares one
// document rather than each having its own, which the list would have to fetch one by one.
import { DataFactory } from "n3";
import {
  type AppleWorkout,
  clearDeleted,
  Details,
  emptyHealthDocument,
  type HealthDocument,
  HealthIoError,
  isDeleted,
  markDeleted,
  mentions,
  putBack,
  takeReading,
  WorkoutEnergy,
  type WorkoutSummary,
  withoutReadings,
  workouts,
} from "../model";
import { pause } from "../pause";
import {
  attachRoutes,
  ownRoute,
  AT_ONCE as ROUTES_AT_ONCE,
  type RouteCandidate,
  type RouteChoice,
  type RouteCounts,
  type RouteReceipt,
  removeMatchingRoute,
  removeRoute,
  routeFields,
} from "./apple-routes";
import { previewGpx, RouteRemovedError } from "./gpx";
import { changeShard, type HealthStore, readShard } from "./metrics";
import { UnansweredDeleteError } from "./unanswered-delete";

/** Where in Health's folder a workout is kept, and its name there: "apple-2026.ttl#apple-…". */
const PLACE = /^(apple-\d{4}\.ttl)#(apple-[A-Za-z0-9_-]+)$/;
const FOLDER = "workouts/";
/** The place of a workout that came from an Apple Health export; undefined for any other. */
export function appleWorkoutPlace(
  store: Pick<HealthStore, "base">,
  iri: string,
): string | undefined {
  const folder = `${store.base}${FOLDER}`;
  const place = iri.startsWith(folder) ? iri.slice(folder.length) : "";
  return PLACE.test(place) ? place : undefined;
}
/** The document, below Health's folder, that holds the workout at this place. */
const pathOf = (place: string) => `${FOLDER}${place.split("#")[0]}`;
const byAddress = (document: HealthDocument) =>
  new Map(workouts(document).map((workout) => [workout.iri, workout]));
// Direct deletion accepts a later calorie fill. Undo also checks who supplied that energy.
const same = (a: WorkoutSummary, b: WorkoutSummary) =>
  a.start?.getTime() === b.start?.getTime() &&
  a.end?.getTime() === b.end?.getTime() &&
  (["activity", "name", "distance", "source", "note", "gpx"] as const).every(
    (key) => a[key] === b[key],
  );

/** Workouts handled between two breaths of the page. */
const AT_ONCE = 200;
/** Health reads a document whole and none over 16 MiB, so a year with more couldn't be opened. */
export const MOST_IN_A_YEAR = 10_000;

/** Only fields we filled in. A digest alone is a file upload without a year edit. */
export interface WorkoutFill {
  iri: string;
  calories?: number;
  gpx?: string;
  routeDigest?: string;
}
export interface SavedWorkout extends WorkoutSummary {
  /** Only for removing a route that is still the one the import added. */
  routeDigest?: string;
}
export interface SavedYear {
  added: SavedWorkout[];
  filled: WorkoutFill[];
  known: number;
  leftOut: number;
  tooMany: number;
  routes: RouteCounts;
}
const emptyYear = (): SavedYear => ({
  added: [],
  filled: [],
  known: 0,
  leftOut: 0,
  tooMany: 0,
  routes: { linked: 0, known: 0, leftOut: 0 },
});
interface FromApple {
  summary: WorkoutSummary;
  references: string[];
}

/** Make only the changes this document still needs. Repeated on every conditional retry. */
function prepare(
  document: HealthDocument,
  owner: string,
  there: Map<string, WorkoutSummary>,
  { summary, references }: FromApple,
  saved: SavedYear,
): RouteCandidate {
  const { iri, calories } = summary;
  if (there.has(iri)) {
    saved.known++;
    const fill: WorkoutFill = { iri };
    if (calories !== undefined && !energyOf(document, iri).hasValue) {
      energyOf(document, iri).kilocalories = calories;
      fill.calories = calories;
      saved.filled.push(fill);
    }
    return {
      iri,
      references,
      link: (receipt) => {
        if (fill.calories === undefined) saved.filled.push(fill);
        Object.assign(fill, receipt);
      },
    };
  }
  if (mentions(document, iri)) saved.leftOut++;
  else if (there.size + saved.added.length >= MOST_IN_A_YEAR) saved.tooMany++;
  else {
    const entry = { ...summary };
    describe(document, entry, owner);
    saved.added.push(entry);
    return {
      iri,
      references,
      link: (receipt) => {
        Object.assign(entry, receipt);
      },
    };
  }
  return { iri, references };
}

/**
 * The address is independent of whether a route was chosen. Each year is written once, after
 * the routes. Even when cancelled, finish the links for the last batch of files already sent.
 */
export async function saveAppleWorkouts(
  store: HealthStore,
  owner: string,
  items: readonly AppleWorkout[],
  fingerprint: (identity: string) => Promise<string>,
  onYear: (saved: SavedYear) => void,
  onInterrupted: (receipts: Pick<SavedYear, "added" | "filled">) => void = () => {},
  options: Partial<RouteChoice> = {},
): Promise<void> {
  const { files, signal } = options;
  const choice = files ? { ...options, files } : undefined;
  const years = new Map<string, FromApple[]>();
  for (const { identity, routes, ...workout } of items) {
    signal?.throwIfAborted();
    const path = `${FOLDER}apple-${workout.start.toISOString().slice(0, 4)}.ttl`;
    const iri = `${store.base}${path}#apple-${await fingerprint(identity)}`;
    const year = years.get(path) ?? [];
    years.set(path, year);
    year.push({
      summary: { ...workout, iri, gpx: undefined, note: undefined },
      references: routes,
    });
  }
  let ready: Promise<void> | undefined;
  const initialize = () => (ready ??= store.initialize());
  let completed = 0;
  for (const [path, year] of years) {
    signal?.throwIfAborted();
    let saved = emptyYear();
    const uploaded = new Map<string, RouteReceipt>();
    let unconfirmed = false;
    let stopAfter: number | undefined;
    const reported = new Set<string>();
    try {
      await changeShard(
        store,
        path,
        async (document) => {
          saved = emptyYear();
          const there = byAddress(document);
          let batch: RouteCandidate[] = [];
          for (const [index, item] of year.entries()) {
            const through = stopAfter ?? year.length;
            if (index >= through) break;
            if (index % AT_ONCE === AT_ONCE - 1) await pause();
            // Cancel can arrive during the read or a pause, with or without routes.
            // Only files already sent need us to finish writing their links.
            if (!uploaded.size) signal?.throwIfAborted();
            const candidate = prepare(document, owner, there, item, saved);
            if (!choice) continue;
            if (candidate.references.length) batch.push(candidate);
            if (batch.length === ROUTES_AT_ONCE || (index + 1 === through && batch.length)) {
              await attachRoutes(
                store,
                document,
                choice,
                batch,
                saved.routes,
                uploaded,
                initialize,
              );
              if (!uploaded.size) signal?.throwIfAborted();
              for (const { iri } of batch) reported.add(iri);
              choice.onRoutes?.(completed + reported.size);
              batch = [];
            }
            if (signal?.aborted) stopAfter ??= index + 1;
          }
          // Freeze the whole prepared prefix before the first PUT. Cancel during
          // that PUT must not truncate a retry before its last batch is linked.
          stopAfter ??= year.length;
          if (!uploaded.size) signal?.throwIfAborted();
          return saved.filled.length + saved.added.length > 0;
        },
        {
          onUnconfirmed: () => {
            unconfirmed = true;
          },
        },
      );
    } catch (error) {
      // A lost reply can leave both edits and files. A refusal, or a failed
      // reread after a conflict, can leave only our own unlinked uploads.
      if (unconfirmed) onInterrupted(saved);
      else {
        const filled: WorkoutFill[] = [];
        for (const { iri, routeDigest } of uploaded.values())
          if (routeDigest) filled.push({ iri, routeDigest });
        if (filled.length) onInterrupted({ added: [], filled });
      }
      throw error;
    }
    completed += reported.size;
    onYear(saved);
    await pause();
  }
}
const energyOf = (document: HealthDocument, iri: string) =>
  new WorkoutEnergy(iri, document, DataFactory);
function describe(document: HealthDocument, summary: WorkoutSummary, owner: string): void {
  const workout = document.mintWorkout(summary.iri);
  workout.patient = owner;
  workout.activityType = summary.activity as AppleWorkout["activity"];
  workout.startTime = summary.start;
  workout.endTime = summary.end;
  workout.distance = summary.distance as number | undefined;
  energyOf(document, summary.iri).kilocalories = summary.calories;
  const details = new Details(summary.iri, document, DataFactory);
  details.name = summary.name;
  details.source = summary.source;
}

interface UndoItem {
  added?: SavedWorkout;
  filled?: WorkoutFill;
}

/**
 * Remove the route only at the address we gave this workout and only if its contents still
 * match. A lost answer can leave just the file, or just its link. Undo can finish either.
 */
async function unlink(
  store: HealthStore,
  document: HealthDocument,
  change: { iri: string; gpx?: string | undefined; routeDigest?: string },
): Promise<"unchanged" | "removed" | "replaced"> {
  const { iri, gpx, routeDigest } = change;
  if (!gpx && !routeDigest) return "unchanged";
  // A receipt can cover the link, the file, or both. Never remove an
  // unattached upload if another import has since linked it to the workout.
  const expected = ownRoute(store, iri).gpx;
  const file = routeFields(document, iri);
  if (
    (gpx && gpx !== expected) ||
    (file.specified && (!gpx || file.gpx !== gpx || file.format !== "application/gpx+xml")) ||
    (routeDigest && !(await removeMatchingRoute(store, { iri, routeDigest })))
  )
    return "replaced";
  if (!file.gpx) return "unchanged";
  file.gpx = undefined;
  file.format = undefined;
  return "removed";
}

/**
 * Undo only the fields that still match this import. An edited workout keeps its edits, but
 * a track that this import added is still taken back. Ordinary Undo leaves no deletion mark.
 */
export async function undoAppleWorkouts(
  store: HealthStore,
  added: readonly SavedWorkout[],
  filled: readonly WorkoutFill[] = [],
): Promise<number> {
  const years = new Map<string, Map<string, UndoItem>>();
  function itemFor(iri: string) {
    const place = appleWorkoutPlace(store, iri);
    if (!place) throw new TypeError("Not an Apple workout");
    const path = pathOf(place);
    const year = years.get(path) ?? new Map<string, UndoItem>();
    years.set(path, year);
    const item = year.get(iri) ?? {};
    year.set(iri, item);
    return item;
  }
  for (const workout of added) {
    const item = itemFor(workout.iri);
    item.added = { ...item.added, ...workout };
  }
  for (const change of filled) {
    const item = itemFor(change.iri);
    item.filled = { ...item.filled, ...change };
  }
  let kept = 0;
  for (const [path, year] of years) {
    let left = 0;
    await changeShard(store, path, async (document) => {
      const there = byAddress(document);
      const taken: string[] = [];
      left = 0;
      let changed = false;
      for (const [iri, { added: workout, filled: fill }] of year) {
        const now = there.get(iri);
        const link = await unlink(store, document, { ...workout, ...fill, iri });
        if (link === "removed") changed = true;
        let keep = link === "replaced";
        if (workout) {
          // An interrupted import can add a workout on its first try and fill in
          // the route on the next. Only a link verified by unlink belongs to us.
          const expected = link === "removed" ? { ...workout, gpx: now?.gpx } : workout;
          const calories = fill?.calories ?? workout.calories;
          if (
            now &&
            !keep &&
            same(now, expected) &&
            now.calories === calories &&
            (calories !== undefined || !energyOf(document, iri).hasValue)
          )
            taken.push(iri);
          else if (now || mentions(document, iri)) keep = true;
        } else if (!now) keep ||= mentions(document, iri);
        else if (fill?.calories !== undefined && now.calories !== undefined) {
          if (now.calories !== fill.calories) keep = true;
          else {
            energyOf(document, iri).kilocalories = undefined;
            changed = true;
          }
        }
        if (keep) left++;
      }
      return taken.length ? withoutReadings(document, taken) : changed;
    });
    kept += left;
    await pause();
  }
  return kept;
}

/**
 * Remove a workout's private route first and its entry second. Keep the exact graph and file for
 * Undo. If the yearly edit failed, repair the route unless the deletion actually landed.
 */
export async function deleteAppleWorkout(
  store: HealthStore,
  place: string,
  seen: WorkoutSummary,
): Promise<{ index: HealthDocument; xml: string } | null> {
  const path = pathOf(place);
  const route = ownRoute(store, seen.iri);
  if (seen.gpx && seen.gpx !== route.gpx) throw new TypeError("This route belongs to another file");
  let removed: { index: HealthDocument; xml: string } | undefined;
  let routeGone = false;
  let attempted = false;
  const remove = changeShard(store, path, async (document) => {
    const now = byAddress(document).get(seen.iri);
    if (!now) return false;
    if (!same(now, seen)) throw new HealthIoError(412, "delete workout");
    const index = emptyHealthDocument();
    takeReading(document, seen.iri, index);
    markDeleted(document, seen.iri);
    if (!removed) removed = { index, xml: "" };
    else removed.index = index;
    // A failed yearly PUT can leave a finished track with no link. Only look
    // for it at Health's own complete fingerprint, with no other attachment.
    const possibleUpload =
      /^apple-[a-f0-9]{64}$/.test(route.key) && !routeFields(index, seen.iri).specified;
    if (!routeGone && (seen.gpx || possibleUpload)) {
      const current = await store.readRoute(route.key);
      if (current) {
        if (!seen.gpx) previewGpx(current.xml);
        removed.xml = current.xml;
        try {
          await removeRoute(store, seen.iri, current.etag);
          routeGone = true;
        } catch (error) {
          // A lost answer may be all that was lost. Keep a copy until the check is complete.
          routeGone = !(error instanceof HealthIoError && error.status < 500) && !!current.etag;
          throw error;
        }
      }
    }
    attempted = true;
    return true;
  });
  try {
    await remove;
  } catch (error) {
    const copy = removed;
    if (!copy) throw error;
    const restore = () => restoreAppleWorkout(store, place, copy.index, copy.xml);
    if (attempted && !(error instanceof HealthIoError && error.status < 500)) {
      const left = await readShard(store, path).catch(() => undefined);
      if (!left) throw new UnansweredDeleteError(restore, error);
      if (isDeleted(left.document, seen.iri)) return copy;
    }
    if (routeGone)
      await restore().catch(() => {
        throw new RouteRemovedError(place, copy.xml, copy.index, error);
      });
    throw error;
  }
  return removed ?? null;
}

/** Recreate the file first. Never replace a later version or undo a subsequent label change. */
export async function restoreAppleWorkout(
  store: HealthStore,
  place: string,
  taken: HealthDocument,
  xml: string,
): Promise<void> {
  const iri = `${store.base}${FOLDER}${place}`;
  const route = ownRoute(store, iri);
  await changeShard(store, pathOf(place), async (document) => {
    const present = mentions(document, iri) && !isDeleted(document, iri);
    if (xml) {
      const file = routeFields(present ? document : taken, iri);
      // Restore an unlinked file as it was. Retrying the import can then link it.
      if (file.gpx === route.gpx || (!file.specified && !routeFields(taken, iri).specified)) {
        await store.initialize();
        await store.saveRoute(route.key, xml);
      }
    }
    if (present) return false;
    clearDeleted(document, iri);
    putBack(document, taken, []);
    return true;
  });
}
