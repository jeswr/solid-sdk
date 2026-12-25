// AUTHORED-BY Claude Opus 5.6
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
/** Remember that everything that has arrived so far was seen. */
export function markSeen(person: string, form: string, arrivals: readonly (Date | undefined)[]) {
  if (deviceWritesEnded({ webId: person })) return;
  const seen = load(person);
  const newest = Math.max(0, ...arrivals.slice(0, 1).map((at) => at?.getTime() ?? 0));
  if (Object.hasOwn(seen, form) && (seen[form] as number) >= newest) return;
  try {
    localStorage.setItem(`${PREFIX}${person}`, JSON.stringify({ ...seen, [form]: newest }));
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
    return arrivals.filter((at) => at !== undefined && at.getTime() > last).length;
  markSeen(person, form, arrivals);
  return 0;
}
