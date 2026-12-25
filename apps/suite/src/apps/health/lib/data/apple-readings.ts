// AUTHORED-BY Claude Opus 5.6
//
// Which address in a month's document each reading from an Apple Health export has. It is made
// from what the export says of the reading, so the same file finds its readings again. Health used
// to make it from the export's own words, which change with the phone's time zone, the unit that is
// set, and for some devices with every export. Readings saved then keep the address they have.
import {
  type HealthDocument,
  inChosenUnit,
  type Measurement,
  type MetricKind,
  measurementOf,
  mentions,
  type Range,
  storedReading,
} from "../model";
import { pause } from "../pause";
import { isEdited, recordedBy, startsAsleep } from "./metrics";

/** How the name of a reading begins, so that one with an address of the first kind stands out. */
export const APPLE_NAME = "apple-v2-";
export interface AppleReading extends Measurement {
  /** The name this reading had in its document when Health first imported exports. */
  readonly firstName: string;
}
/** An export gives six figures, and the value stored may come from another six in another unit. */
const ROUNDING = 2e-5;
export const sameValue = (a: Measurement, b: Measurement): boolean =>
  a.value === b.value ||
  (inChosenUnit(a.kind) && Math.abs(a.value - b.value) <= ROUNDING * Math.max(a.value, b.value));

/** Readings handled between two breaths of the page. */
const AT_ONCE = 200;
const EVER: Range = { start: new Date(-8.64e15), end: new Date(8.64e15) };
/** One reading, as often as the file has it. */
type Repeats = [AppleReading, ...AppleReading[]];
const momentOf = (entry: Measurement) => `${entry.kind} ${entry.at.getTime()} ${recordedBy(entry)}`;
const dayOf = (entry: Measurement) =>
  `${entry.kind} ${entry.at.toISOString().slice(0, 10)} ${recordedBy(entry)}`;
const monthOf = (entry: Measurement) =>
  `${entry.kind} ${entry.at.toISOString().slice(0, 7)} ${recordedBy(entry)}`;
/** Ways to recognise a stored reading by its moment without its address, the surest first. */
const LIKENESS: readonly [
  keyOf: (entry: Measurement) => string,
  alike: (stored: Measurement, reading: Measurement) => boolean,
][] = [
  [momentOf, (stored, reading) => !isEdited(stored) && sameValue(stored, reading)],
  [momentOf, isEdited],
];
/**
 * Ways to recognise one whose time was corrected and its value wasn't, in its day and then in its
 * month. Another reading can have that value too, so each says for how many readings of the file
 * and how many stored ones it can be trusted.
 */
const ELSEWHEN: readonly [
  keyOf: (entry: Measurement) => string,
  clear: (inFile: number, stored: number) => boolean,
][] = [
  [dayOf, (inFile, stored) => inFile <= stored],
  [monthOf, (inFile, stored) => inFile === 1 && stored === 1],
];
/**
 * The addresses that readings in earlier batches of one import have, where a later batch could
 * take them for its own: those of corrected readings, and of weights and the like, which share a
 * name when only their value differs. The others would fill the memory.
 */
export type Given = ReadonlyMap<string, AppleReading>;
/**
 * The readings of these kinds that still have an address of the first kind, by their moment and
 * for a corrected one also by its day and its month.
 */
async function firstReadings(
  document: HealthDocument,
  kinds: ReadonlySet<MetricKind>,
): Promise<Map<string, Measurement[]>> {
  const found = new Map<string, Measurement[]>();
  const keep = (key: string, entry: Measurement) => {
    const others = found.get(key);
    if (others) others.push(entry);
    else found.set(key, [entry]);
  };
  let index = 0;
  for (const observation of document.observations) {
    if (++index % AT_ONCE === 0) await pause();
    const iri = observation.value;
    if (!startsAsleep({ iri }) || iri.includes(`#${APPLE_NAME}`)) continue;
    for (const kind of kinds) {
      const entry = measurementOf(document, observation, kind, EVER, () => {});
      if (!entry) continue;
      keep(momentOf(entry), entry);
      if (isEdited(entry)) for (const [keyOf] of ELSEWHEN) keep(keyOf(entry), entry);
      break;
    }
  }
  return found;
}
/** Readings with one name: the same one again, or others that only their value sets apart. */
function apart(readings: readonly AppleReading[]): Repeats[] {
  const groups: Repeats[] = [];
  for (const reading of readings) {
    const group = groups.find(([first]) => sameValue(first, reading));
    if (group) group.push(reading);
    else groups.push([reading]);
  }
  return groups;
}
/**
 * The address of each of a file's readings in the document of their month: the one where it is, or
 * was before it was deleted, or else a new one. Also what the next batch has to know of them.
 */
export async function appleAddresses(
  document: HealthDocument,
  url: string,
  readings: readonly AppleReading[],
  earlier: Given = new Map(),
): Promise<{ addresses: Map<Measurement, string>; given: Given }> {
  const given = new Map(earlier);
  const addresses = new Map<Measurement, string>();
  const taken = new Set<string>();
  const give = (group: Repeats, iri: string | undefined): boolean => {
    if (iri === undefined) return false;
    taken.add(iri);
    const [reading] = group;
    const old = !iri.includes(`#${APPLE_NAME}`) && storedReading(document, { ...reading, iri });
    if (inChosenUnit(reading.kind) || (old && isEdited(old))) given.set(iri, reading);
    for (const reading of group) addresses.set(reading, iri);
    return true;
  };
  const free = (iri: string) => !taken.has(iri) && !earlier.has(iri);
  const named = new Map<string, AppleReading[]>();
  for (const reading of readings) {
    const name = reading.iri.slice(reading.iri.indexOf("#"));
    const others = named.get(name);
    if (others) others.push(reading);
    else named.set(name, [reading]);
  }
  const before = new Map<string, [iri: string, reading: AppleReading][]>();
  for (const [iri, reading] of earlier) {
    const others = before.get(reading.iri);
    if (others) others.push([iri, reading]);
    else before.set(reading.iri, [[iri, reading]]);
  }
  /** Where an earlier batch put this same reading: a file can say a thing twice. */
  const again = (reading: AppleReading) =>
    before.get(reading.iri)?.find(([, other]) => sameValue(other, reading))?.[0];
  /** A second reading that only its value sets apart has a number after the name. */
  const numbered = (name: string, number: number) =>
    `${url}${name}${number === 1 ? "" : `-${number}`}`;
  let unknown: Repeats[] = [];
  let index = 0;
  for (const [name, sharing] of named) {
    if (++index % AT_ONCE === 0) await pause();
    const groups = apart(sharing);
    const there: string[] = [];
    for (let number = 1; ; number++) {
      const iri = numbered(name, number);
      if (mentions(document, iri)) there.push(iri);
      // Undo may have taken out an earlier one and left a later one that had been corrected.
      else if (number >= groups.length) break;
    }
    const byValue = (reading: AppleReading) =>
      there.find((iri) => {
        const stored = free(iri) && storedReading(document, { iri, kind: reading.kind });
        return stored && sameValue(stored, reading);
      });
    const byFirstName = (group: Repeats) =>
      group.map(({ firstName }) => `${url}#${firstName}`).find((iri) => mentions(document, iri));
    unknown.push(
      ...groups
        .filter((group) => !give(group, again(group[0])))
        .filter((group) => !give(group, byValue(group[0])))
        .filter((group) => !give(group, byFirstName(group)))
        // What is left here was deleted or corrected, or another app changed it. Its place in the
        // file is the best sign of which one it was.
        .filter((group) => {
          const own = numbered(name, groups.indexOf(group) + 1);
          return !give(group, there.includes(own) && free(own) ? own : undefined);
        })
        .filter((group) => !give(group, there.find(free))),
    );
  }
  if (!unknown.length) return { addresses, given };
  const first = await firstReadings(document, new Set(unknown.map(([{ kind }]) => kind)));
  if (first.size) {
    for (const [keyOf, alike] of LIKENESS)
      unknown = unknown.filter((group) => {
        const [reading] = group;
        const stored = first
          .get(keyOf(reading))
          ?.find((entry) => free(entry.iri) && alike(entry, reading));
        return !give(group, stored?.iri);
      });
    for (const [keyOf, clear] of ELSEWHEN) {
      const missing = new Map<string, Repeats[]>();
      for (const group of unknown) {
        const key = keyOf(group[0]);
        const others = missing.get(key);
        if (others) others.push(group);
        else missing.set(key, [group]);
      }
      for (const [key, groups] of missing) {
        const there = first.get(key) ?? [];
        for (const entry of there) {
          const inFile = groups.filter(
            ([reading]) => !addresses.has(reading) && sameValue(entry, reading),
          );
          const stored = there.filter((other) => free(other.iri) && sameValue(entry, other));
          const [group] = inFile;
          if (group && free(entry.iri) && clear(inFile.length, stored.length))
            give(group, entry.iri);
        }
      }
      unknown = unknown.filter(([reading]) => !addresses.has(reading));
    }
  }
  for (const group of unknown) {
    const name = group[0].iri.slice(group[0].iri.indexOf("#"));
    let number = 1;
    while (!free(numbered(name, number)) || mentions(document, numbered(name, number))) number++;
    give(group, numbered(name, number));
  }
  return { addresses, given };
}
