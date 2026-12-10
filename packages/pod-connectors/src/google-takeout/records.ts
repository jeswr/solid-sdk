// AUTHORED-BY Claude Fable 5.2
/**
 * Takeout `Records.json` (raw Location History points) → stays.
 *
 * The raw track is never stored. Points are read as a stream, reduced to stays by the rule
 * below, and only the stays are written, through the same `PlaceVisit` mapping as Semantic
 * Location History visits.
 *
 * Stay rule (deterministic, one pass, constant state per stay):
 * 1. A record is a usable point when it has numeric `latitudeE7`/`longitudeE7` inside
 *    ±90°/±180° and a time (`timestamp`, strict ISO 8601 with an offset, or the older
 *    `timestampMs`) from 2000 to 2099. A time that is not a real calendar time
 *    (`2026-02-30`, `T24:00:00`) is not usable. Anything else is skipped and counted.
 *    Points are grouped by device (`deviceTag`, else `deviceId`, else one unnamed device) and
 *    each device is reduced on its own, so two devices reporting in turn do not break each
 *    other's stays. The rule needs time order within a device, which Takeout provides; one
 *    point is held back so that a single record out of order (one wrong clock reading, early
 *    or late) is skipped and counted alone instead of everything after it.
 * 2. A usable point whose `accuracy` is above 100 m is dropped (not counted as skipped: it is
 *    a valid record that cannot place the device within the stay radius). A missing or
 *    non-numeric `accuracy` is treated as unknown and kept.
 * 3. A stay is a run of consecutive kept points, each within 150 m of the mean of the points
 *    already in the run and at most 60 minutes after the previous one. The first point that
 *    breaks either condition ends the run and starts the next.
 * 4. A run is written only when its last point is at least 15 minutes after its first.
 *
 * Why these numbers: the radius has to exceed the worst accepted fix error (100 m), or a
 * stationary phone would split its own stay; 150 m is still well under the distance covered
 * in 15 minutes of walking. The 60-minute gap stops a stay from spanning a period with no
 * data (phone off, no signal): nothing shows where the device was then. A stay is therefore
 * "the device stayed within about 150 m for at least 15 minutes"; it is not a named place and
 * may be a long queue. The position is the mean of the run, rounded to 4 decimals (about
 * 11 m), which does not overstate what fixes of 10–100 m accuracy support.
 *
 * Identifiers: a stay is `location/takeout/Records/<YYYY-MM>.ttl#stay-<start>`, where the
 * month and `<start>` are the UTC time of the run's first point. The first point of a run does
 * not move when the run grows, so re-importing the same export, or a later export that
 * continues the history, addresses the same stays (the last stay of the earlier export keeps
 * its id and gets its later end time). An export that begins later (history auto-delete) can
 * cut its first stay short; the importer then continues the stored stay it falls inside
 * (`adoptStoredEdges`), so the id is kept. Only a stored stay that began before the file's
 * window is continued, and only by the device whose points open the window: a stored stay
 * inside the window is one the file derives itself or prunes. Ids carry no device: two devices
 * whose stays start in the same millisecond keep the longer one, and the other is counted as
 * skipped.
 *
 * Window: the first and the last accepted point of a device have only one neighbour, so the
 * hold-back in step 1 cannot judge them, and one wrong clock reading there (year 2000, year
 * 2098) must not decide what the file speaks for. A device's window therefore runs from its
 * second accepted point to its second-to-last one. The file's window is the earliest such
 * start to the latest such end over all devices: it is file-wide, not per device, because a
 * stored stay does not say which device it came from. For the same reason the stay that
 * starts at a device's first or second kept point is its head, and the stay closed by a
 * device's last point (or still open after it) is its tail.
 *
 * Pruning: a stored stay is removed only when this file did not write it and either it lies
 * wholly inside the window, or the file derived a stay with the same start and left it out
 * (`staysToKeep`).
 */
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import type { FileImportContext } from "../core/file-import.js";
import type { NormalisedDoc } from "../core/types.js";
import { SCHEMA } from "../core/vocab.js";
import { placeVisit } from "./products.js";
import { JsonArrayScanner, type JsonMember } from "./records-scanner.js";
import { PlaceVisit } from "./vocab.js";
import type { EntrySink } from "./zip-reader.js";

export const STAY_RADIUS_METRES = 150;
export const STAY_MIN_MS = 15 * 60_000;
export const STAY_MAX_GAP_MS = 60 * 60_000;
export const MAX_ACCURACY_METRES = 100;
/** Streamed, so not bound by the 64 MiB whole-entry cap; the 16 GiB run cap still applies. */
export const MAX_RAW_LOCATION_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_RAW_LOCATION_RECORDS = 10_000_000;
/** Imported semantic visits retained (two numbers each) to compare with derived stays. */
export const MAX_SEMANTIC_VISITS = 1_000_000;
const MIN_TIME = Date.UTC(2000, 0, 1);
const MAX_TIME = Date.UTC(2100, 0, 1);
/** Devices reduced separately in one file; records of any further device are skipped. */
export const MAX_RAW_LOCATION_DEVICES = 64;
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const KEYS = new Set([
  "latitudeE7",
  "longitudeE7",
  "timestamp",
  "timestampMs",
  "accuracy",
  "deviceTag",
  "deviceId",
]);
export const STAY_DESCRIPTION = "Stay derived from Location History raw points";

export interface Stay {
  /** Epoch milliseconds of the first and last point. */
  readonly start: number;
  readonly end: number;
  readonly latitude: number;
  readonly longitude: number;
}

interface Point {
  readonly latitude: number;
  readonly longitude: number;
  readonly time: number;
  readonly poor: boolean;
}

function pointTime(member: JsonMember): number {
  const { timestamp, timestampMs } = member;
  if (typeof timestamp === "string") {
    const match = ISO.exec(timestamp);
    if (!match) return Number.NaN;
    // `Date.parse` rolls 30 February and 24:00 forward; a real time survives this round trip.
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const check = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, day, hour));
    return check.getUTCDate() === day && check.getUTCHours() === hour
      ? Date.parse(timestamp)
      : Number.NaN;
  }
  if (typeof timestampMs === "string")
    return /^\d{1,16}$/.test(timestampMs) ? Number(timestampMs) : Number.NaN;
  return typeof timestampMs === "number" ? timestampMs : Number.NaN;
}

/** `undefined` for a record that cannot be used: wrong types, out of range, bad time. */
export function recordPoint(member: JsonMember | undefined): Point | undefined {
  if (!member) return undefined;
  const { latitudeE7, longitudeE7, accuracy } = member;
  if (typeof latitudeE7 !== "number" || typeof longitudeE7 !== "number") return undefined;
  const latitude = latitudeE7 / 1e7;
  const longitude = longitudeE7 / 1e7;
  const time = pointTime(member);
  // NaN fails every comparison, so an unparseable time or coordinate is rejected here.
  if (
    !(Math.abs(latitude) <= 90) ||
    !(Math.abs(longitude) <= 180) ||
    !Number.isInteger(time) ||
    time < MIN_TIME ||
    time >= MAX_TIME
  )
    return undefined;
  return {
    latitude,
    longitude,
    time,
    poor: typeof accuracy === "number" && accuracy > MAX_ACCURACY_METRES,
  };
}

const RADIANS = Math.PI / 180;
/** Great-circle distance in metres (haversine, mean Earth radius). */
export function metresBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const lat = (bLat - aLat) * RADIANS;
  const lng = (bLng - aLng) * RADIANS;
  const h =
    Math.sin(lat / 2) ** 2 +
    Math.cos(aLat * RADIANS) * Math.cos(bLat * RADIANS) * Math.sin(lng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Into [-180, 180): keeps a run that straddles the antimeridian in one frame. */
const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
// `+ 0` turns -0 into 0 so a literal never reads "-0".
const round4 = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

/** Rule steps 3 and 4. Feed kept points in time order; each call may close one stay. */
export class StayDeriver {
  private count = 0;
  private first = 0;
  private last = 0;
  private origin = 0;
  private latitudes = 0;
  private offsets = 0;

  add(latitude: number, longitude: number, time: number): Stay | undefined {
    if (this.count) {
      const offset = wrap(longitude - this.origin);
      if (
        time - this.last <= STAY_MAX_GAP_MS &&
        metresBetween(
          this.latitudes / this.count,
          this.origin + this.offsets / this.count,
          latitude,
          this.origin + offset,
        ) <= STAY_RADIUS_METRES
      ) {
        this.count++;
        this.last = time;
        this.latitudes += latitude;
        this.offsets += offset;
        return undefined;
      }
    }
    const closed = this.end();
    this.count = 1;
    this.first = time;
    this.last = time;
    this.origin = longitude;
    this.latitudes = latitude;
    this.offsets = 0;
    return closed;
  }

  /** Close the open run, if it qualifies. */
  end(): Stay | undefined {
    const count = this.count;
    this.count = 0;
    if (!count || this.last - this.first < STAY_MIN_MS) return undefined;
    return {
      start: this.first,
      end: this.last,
      latitude: round4(this.latitudes / count),
      longitude: round4(wrap(this.origin + this.offsets / count)),
    };
  }
}

export interface RecordsResult {
  /** In start order, one per start time; at most `maxStays`. */
  readonly stays: readonly Stay[];
  /**
   * Unusable or out-of-order records, records past the record or device cap, stays past the
   * cap and stays dropped because another device's stay starts in the same millisecond.
   */
  readonly skipped: number;
  /**
   * The period this file speaks for: from the earliest second accepted point of a device to
   * the latest second-to-last one, so that no single record sets either bound.
   * `[Infinity, -Infinity]` when no device has two accepted points.
   */
  readonly window: readonly [first: number, last: number];
  /**
   * At most one: the stay that begins at the first or second kept point of the device whose
   * points open the window (possibly cut short by the start of the file).
   */
  readonly heads: readonly Stay[];
  /**
   * Per device, the stay closed by its last accepted point or still open after it (possibly
   * cut short by the end of the file).
   */
  readonly tails: readonly Stay[];
}

interface Device {
  readonly deriver: StayDeriver;
  /** Time of the last accepted point. */
  last: number;
  /** Time of the accepted point before `last`: where this device's window ends. */
  previous: number;
  /** Time of the second accepted point: where this device's window starts. */
  second: number | undefined;
  /** The one point held back to judge the order of the next. */
  held: Point | undefined;
  /** Times of the first and second kept points: a stay starting at either is the head. */
  first: number | undefined;
  next: number | undefined;
  head: Stay | undefined;
}

/** The device never leaves this module: it only separates the tracks. */
function deviceKey(member: JsonMember): string {
  const tag = member.deviceTag ?? member.deviceId;
  return typeof tag === "number" || typeof tag === "string" ? `${typeof tag}:${tag}` : "";
}

/**
 * Stream one `Records.json` entry. Nothing is handed on until the ZIP reader has verified the
 * entry's size and CRC (`final`), so a truncated or corrupt file imports nothing: `complete`
 * then receives `undefined`. Memory is the scanner's fixed state, a fixed state for each of
 * at most `MAX_RAW_LOCATION_DEVICES` devices, and the stays found so far.
 */
export function recordsSink(
  limits: { readonly maxStays: number; readonly maxRecords: number },
  complete: (result: RecordsResult | undefined) => Promise<void>,
): EntrySink {
  const stays: Stay[] = [];
  const tails: Stay[] = [];
  const devices = new Map<string, Device>();
  let failed = false;
  let records = 0;
  let skipped = 0;
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  const keep = (stay: Stay | undefined, device: Device, edge?: Stay[]) => {
    if (!stay) return;
    if (stays.length >= limits.maxStays) {
      skipped++;
      return;
    }
    stays.push(stay);
    // A stay that starts at the first kept point holds the second, so only one stay matches.
    if (stay.start === device.first || stay.start === device.next) device.head = stay;
    edge?.push(stay);
  };
  const accept = (device: Device, point: Point, edge?: Stay[]) => {
    if (device.last !== Number.NEGATIVE_INFINITY) device.second ??= point.time;
    device.previous = device.last;
    device.last = point.time;
    if (point.poor) return;
    if (device.first === undefined) device.first = point.time;
    else device.next ??= point.time;
    keep(device.deriver.add(point.latitude, point.longitude, point.time), device, edge);
  };
  const deviceFor = (key: string): Device | undefined => {
    let device = devices.get(key);
    if (!device && devices.size < MAX_RAW_LOCATION_DEVICES) {
      device = {
        deriver: new StayDeriver(),
        last: Number.NEGATIVE_INFINITY,
        previous: Number.NEGATIVE_INFINITY,
        second: undefined,
        held: undefined,
        first: undefined,
        next: undefined,
        head: undefined,
      };
      devices.set(key, device);
    }
    return device;
  };
  const scanner = new JsonArrayScanner("locations", KEYS, (member) => {
    const point = records++ < limits.maxRecords ? recordPoint(member) : undefined;
    const device = point && deviceFor(deviceKey(member as JsonMember));
    // Earlier than a point already accepted: this record alone is out of order.
    if (!point || !device || point.time < device.last) {
      skipped++;
      return;
    }
    const held = device.held;
    device.held = point;
    if (!held) return;
    // Later than both its neighbours: the held record is the one out of order.
    if (point.time < held.time) skipped++;
    else accept(device, held);
  });
  return {
    async push(bytes, final) {
      if (!failed)
        try {
          scanner.push(bytes);
          if (final) scanner.end();
        } catch {
          // The scanner only throws its fixed grammar and limit errors.
          failed = true;
          stays.length = 0;
        }
      if (!final) return;
      if (failed) {
        await complete(undefined);
        return;
      }
      let lead: Device | undefined;
      for (const device of devices.values()) {
        // A device exists only once its first point is held, and one is held from then on.
        // Its last point may be the wrong one, so a stay that point closes is a tail too.
        accept(device, device.held as Point, tails);
        keep(device.deriver.end(), device, tails);
        // A device with a single accepted point has no point with a neighbour: no window.
        if (device.second === undefined) continue;
        // Devices are visited in the order they first appear, so a tie has a fixed winner.
        if (device.second < first) {
          first = device.second;
          lead = device;
        }
        last = Math.max(last, device.previous);
      }
      // A device that starts after the window opens begins mid-file: it has no head.
      const heads = lead?.head ? [lead.head] : [];
      // Devices close their stays at different times; ids are start times, so one per start.
      stays.sort((a, b) => a.start - b.start || b.end - a.end);
      const unique = stays.filter((stay, i) => stay.start !== stays[i - 1]?.start);
      skipped += stays.length - unique.length;
      await complete({ stays: unique, skipped, window: [first, last], heads, tails });
    },
  };
}

/** Sorted, disjoint union of `[start, end]` pairs given as a flat array. */
function union(pairs: readonly number[]): number[] {
  const order = Array.from({ length: pairs.length / 2 }, (_, i) => i * 2).sort(
    (a, b) => (pairs[a] as number) - (pairs[b] as number),
  );
  const merged: number[] = [];
  for (const i of order) {
    const start = pairs[i] as number;
    const end = pairs[i + 1] as number;
    const top = merged.length - 1;
    if (top > 0 && start <= (merged[top] as number))
      merged[top] = Math.max(merged[top] as number, end);
    else merged.push(start, end);
  }
  return merged;
}

const two = (value: number) => String(value).padStart(2, "0");
const STAY_ROOT = "location/takeout/Records/";
/** The document of the UTC month `months` after the month of `time`. */
export const staySlug = (time: number, months = 0) => {
  const date = new Date(time);
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  return `${STAY_ROOT}${month.getUTCFullYear()}-${two(month.getUTCMonth() + 1)}.ttl`;
};

/**
 * The stays one stored month document holds, by subject. A `#stay-` subject that cannot be
 * read as a stay (edited by hand, another writer) maps to `undefined`.
 */
export function storedStays(
  existing: DatasetCore,
  document: string,
): Map<string, Stay | undefined> {
  const prefix = `${document}#stay-`;
  const found = new Map<string, Stay | undefined>();
  for (const { subject } of existing) {
    if (subject.termType !== "NamedNode" || !subject.value.startsWith(prefix)) continue;
    if (found.has(subject.value)) continue;
    let stay: Stay | undefined;
    try {
      const [start, end, latitude, longitude] = new PlaceVisit(
        subject.value,
        existing,
        DataFactory,
      ).stored();
      if ([start, end, latitude, longitude].every(Number.isFinite))
        stay = { start, end, latitude, longitude };
    } catch {
      // A missing or malformed value: not a stay this module can reason about.
    }
    found.set(subject.value, stay);
  }
  return found;
}

/**
 * Subjects of stored stays this file must not remove: every `#stay-` subject except a
 * readable stay that lies wholly inside the file's window or starts when a stay this file
 * derived starts (`derived`: the file accounts for that id even at its edges, for example
 * when it leaves the stay out for a semantic visit). Any other stay that starts before the
 * window or ends after it is outside what the file can speak for.
 */
export function staysToKeep(
  existing: DatasetCore,
  document: string,
  window: readonly [first: number, last: number],
  derived: ReadonlySet<number> = new Set(),
): string[] {
  const keep: string[] = [];
  for (const [subject, stay] of storedStays(existing, document))
    if (!stay || (!derived.has(stay.start) && (stay.start < window[0] || stay.end > window[1])))
      keep.push(subject);
  return keep;
}

/**
 * Join the file's edge stays to the stays already stored, so an export that starts or ends
 * inside a stored stay continues it instead of duplicating or shortening it:
 * - the head stay (cut short by the start of the file) that begins inside a stored stay at the
 *   same place, in the same or the previous month document, takes that stay's start (so its
 *   id), position and the later of the two ends, but only when the stored stay began before
 *   the file's window: one that began inside it is a stay the file derives or prunes itself
 *   (another device's, when two devices are at one place);
 * - a tail stay (cut short by the end of the file) whose stored stay of the same id ends
 *   later takes the stored end and position.
 * `read` returns the stored document for a slug, if any. Result is in start order.
 */
export async function adoptStoredEdges(
  result: Pick<RecordsResult, "stays" | "heads" | "tails" | "window">,
  ctx: Pick<FileImportContext, "resolve">,
  read: (slug: string) => Promise<DatasetCore | undefined>,
): Promise<Stay[]> {
  const cache = new Map<string, Stay[]>();
  const stored = async (slug: string): Promise<Stay[]> => {
    let stays = cache.get(slug);
    if (!stays) {
      const existing = await read(slug);
      stays = existing
        ? [...storedStays(existing, ctx.resolve(slug)).values()].filter(
            (stay) => stay !== undefined,
          )
        : [];
      cache.set(slug, stays);
    }
    return stays;
  };
  // A stored stay this file derives itself belongs to one of its devices: a head never continues it.
  const own = new Set(result.stays.map((stay) => stay.start));
  const adopted: Stay[] = [];
  for (const stay of result.stays) {
    let next = stay;
    if (result.heads.includes(stay)) {
      const cover = [
        ...(await stored(staySlug(stay.start))),
        ...(await stored(staySlug(stay.start, -1))),
      ]
        .filter(
          (old) =>
            old.start < result.window[0] &&
            !own.has(old.start) &&
            old.start < stay.start &&
            old.end >= stay.start &&
            metresBetween(old.latitude, old.longitude, stay.latitude, stay.longitude) <=
              STAY_RADIUS_METRES,
        )
        .sort((a, b) => b.start - a.start)[0];
      if (cover) next = { ...cover, end: Math.max(cover.end, stay.end) };
    }
    if (result.tails.includes(stay)) {
      const start = next.start;
      const same = (await stored(staySlug(start))).find((old) => old.start === start);
      if (same && same.end > next.end) next = same;
    }
    adopted.push(next);
  }
  return adopted.sort((a, b) => a.start - b.start);
}

/**
 * One document per UTC month of stay starts, in order, built lazily (one month in memory).
 * A stay that overlaps an imported semantic visit in time (`start < visitEnd` and
 * `visitStart < end`) is left out: the semantic visit is Google's own, named account of the
 * same period. A month whose stays are all left out still yields its (empty) document, so
 * reconciliation removes stays an earlier import derived for it.
 */
export function* stayDocuments(
  stays: readonly Stay[],
  semanticVisits: readonly number[],
  ctx: Pick<FileImportContext, "resolve">,
): Generator<NormalisedDoc> {
  const visits = union(semanticVisits);
  let visit = 0;
  let slug = "";
  let dataset = new Store();
  const doc = (): NormalisedDoc => ({
    slug,
    category: "mobility",
    forClass: `${SCHEMA}Place`,
    dataset,
  });
  for (const stay of stays) {
    const start = new Date(stay.start);
    const next = staySlug(stay.start);
    if (next !== slug) {
      if (slug) yield doc();
      slug = next;
      dataset = new Store();
    }
    while (visit < visits.length && (visits[visit + 1] as number) <= stay.start) visit += 2;
    if (visit < visits.length && (visits[visit] as number) < stay.end) continue;
    placeVisit(
      `${ctx.resolve(slug)}#stay-${start.toISOString().replace(/[-:.]/g, "")}`,
      dataset,
      DataFactory,
      {
        description: STAY_DESCRIPTION,
        latitude: stay.latitude,
        longitude: stay.longitude,
        start,
        end: new Date(stay.end),
      },
    );
  }
  if (slug) yield doc();
}
