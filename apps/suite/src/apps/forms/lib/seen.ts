// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
      .map(([url, when]) => [url, { when, count: seen[`${url}#${when}`] }]),
  );
}

export function newSince(
  arrivals: readonly (Date | undefined)[],
  last: { when: number; count: number | undefined },
) {
  let later = 0;
  let same = 0;
  for (const at of arrivals) {
    if (at && at.getTime() > last.when) later++;
    if (at?.getTime() === last.when) same++;
  }
  const { count } = last;
  // Earlier tabs stored only a timestamp. Treat the answers at that time as already seen.
  return (
    later +
    (typeof count === "number" && Number.isSafeInteger(count) && count >= 0
      ? Math.max(0, same - count)
      : 0)
  );
}
/** Remember that everything that has arrived so far was seen. */
export function markSeen(
  person: string,
  form: string,
  arrivals: readonly (Date | undefined)[],
  newestCount?: number,
) {
  if (deviceWritesEnded({ webId: person })) return;
  const seen = load(person);
  const newest = Math.max(0, arrivals[0]?.getTime() ?? 0);
  // Several answers can have exactly the same storage time. Keep their count
  // beside the original timestamp so an older tab can still read and advance it.
  const tied = newestCount ?? arrivals.filter((at) => at?.getTime() === newest).length;
  const last = seen[form];
  const count = `${form}#${newest}`;
  if (
    typeof last === "number" &&
    (last > newest || (last === newest && (seen[count] ?? 0) >= tied))
  )
    return;
  const next = { ...seen, [form]: newest, [count]: tied };
  if (last !== newest) delete next[`${form}#${last}`];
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
): number {
  const seen = load(person);
  const last = Object.hasOwn(seen, form) ? seen[form] : undefined;
  if (typeof last === "number")
    return newSince(arrivals, { when: last, count: seen[`${form}#${last}`] });
  markSeen(person, form, arrivals);
  return 0;
}
