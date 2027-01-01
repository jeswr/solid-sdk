// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { deviceWritesEnded } from "@/lib/session/device-storage";

/**
 * When the newest answer that the person has seen arrived, by form, so that the list can say how
 * many are new. It is kept on this device only: reading answers writes nothing to the storage.
 * Also known to `src/lib/session/device-storage.ts`, which removes it at sign-out.
 */
const PREFIX = "forms:seen:1:";
type Seen = Record<string, number>;

function load(person: string): Seen {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(`${PREFIX}${person}`) ?? "null");
    return kept && typeof kept === "object" ? (kept as Seen) : {};
  } catch {
    return {};
  }
}
const CHANGED = "suite:form-answers";
/** Reload notice counts in this tab. The event contains no form names or answers. */
export function signalAnswers() {
  window.dispatchEvent(new Event(CHANGED));
}
export function onAnswers(person: string, refresh: () => void) {
  const elsewhere = (event: StorageEvent) => {
    if (event.key === PREFIX + person) refresh();
  };
  window.addEventListener(CHANGED, refresh);
  window.addEventListener("storage", elsewhere);
  return () => {
    window.removeEventListener(CHANGED, refresh);
    window.removeEventListener("storage", elsewhere);
  };
}
function asCount(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
function receipt(seen: Seen, form: string, when: number) {
  const key = `${form}#${when}`;
  return { when, count: seen[key], files: seen[`${key}#files`] };
}
/** A local timestamp is only a hint. It never supplies a URL to fetch. */
export function knownForms(person: string, folder: string) {
  const seen = load(person);
  return new Map(
    Object.entries(seen)
      .filter(
        ([url, when]) =>
          url.startsWith(folder) &&
          /^[a-z0-9][\w-]*\.ttl$/i.test(url.slice(folder.length)) &&
          Number.isFinite(when),
      )
      .map(([url, when]) => [url, receipt(seen, url, when)]),
  );
}

type Times = readonly (Date | undefined)[];
// Keep the evidence with this one snapshot. No document names, answer
// contents or identifiers are saved on the device.
const singles = new WeakMap<Times, Times>();
export function recordSingles(arrivals: Times, unique: Times) {
  singles.set(arrivals, unique);
}

export function newSince(
  arrivals: readonly (Date | undefined)[],
  last: { when: number; count: number | undefined; files?: number | undefined },
  listed = arrivals,
) {
  let later = 0;
  let same = 0;
  for (const at of arrivals) {
    if (at && at.getTime() > last.when) later++;
    if (at?.getTime() === last.when) same++;
  }
  const count = asCount(last.count);
  const files = asCount(last.files);
  // Earlier tabs stored only a timestamp. Treat the answers at that time as already seen.
  if (count === undefined) return later;
  let fresh = Math.max(0, same - count);
  // Reformatting an older file can make a copy at the last seen time look
  // like a first arrival. No new file arrived at that time in this case.
  if (fresh && files !== undefined && files > count) {
    const atTime = listed.filter((at) => at?.getTime() === last.when).length;
    // A retry may itself have moved to a later date, leaving a new
    // submission in its place. The file count alone loses that answer.
    const separate = singles.get(arrivals)?.filter((at) => at?.getTime() === last.when).length ?? 0;
    fresh = Math.min(fresh, Math.max(0, atTime - files, separate - count));
  }
  return later + fresh;
}
/** Remember that everything that has arrived so far was seen. */
export function markSeen(
  person: string,
  form: string,
  arrivals: readonly (Date | undefined)[],
  newestCount?: number,
  newestFiles?: number,
) {
  if (deviceWritesEnded({ webId: person })) return;
  const seen = load(person);
  const newest = Math.max(0, arrivals[0]?.getTime() ?? 0);
  // Several answers can have exactly the same storage time. Keep their count
  // beside the original timestamp so an older tab can still read and advance it.
  const tied = newestCount ?? arrivals.filter((at) => at?.getTime() === newest).length;
  const last = asCount(seen[form]);
  const count = `${form}#${newest}`;
  const files = `${count}#files`;
  const listed = newestFiles ?? tied;
  const known = asCount(seen[count]) ?? 0;
  const knownFiles = asCount(seen[files]) ?? known;
  if (
    last !== undefined &&
    (last > newest || (last === newest && known >= tied && knownFiles >= listed))
  )
    return;
  const next = { ...seen, [form]: newest, [count]: Math.max(known, tied) };
  if (listed > tied) next[files] = Math.max(knownFiles, listed);
  if (last !== undefined && last !== newest) {
    delete next[`${form}#${last}`];
    delete next[`${form}#${last}#files`];
  }
  try {
    localStorage.setItem(`${PREFIX}${person}`, JSON.stringify(next));
    if (Object.hasOwn(seen, form)) signalAnswers();
  } catch {
    // Private browsing can refuse storage; then nothing is called new.
  }
}
/**
 * How many answers arrived since the person last looked, newest first. The first time this device
 * meets a form, what is there already is not new.
 */
export function countNew(
  person: string,
  form: string,
  arrivals: readonly (Date | undefined)[],
  listed = arrivals,
): number {
  const seen = load(person);
  const last = Object.hasOwn(seen, form) ? seen[form] : undefined;
  if (typeof last === "number") return newSince(arrivals, receipt(seen, form, last), listed);
  const newest = listed[0]?.getTime();
  const atNewest = (date: Date | undefined) => date?.getTime() === newest;
  markSeen(person, form, listed, arrivals.filter(atNewest).length, listed.filter(atNewest).length);
  return 0;
}
