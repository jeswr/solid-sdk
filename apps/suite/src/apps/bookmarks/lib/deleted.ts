// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { type DeletionTime, daysLeft } from "@/lib/bin";
import { formatAge } from "@/lib/dates";

/** "Deleted 3 days ago, deleted for good in 27 days". */
export function deletedWhen(item: DeletionTime, now = Date.now()): string {
  if (item.ageMs === null) return "We couldn't check when this was deleted";
  const left = daysLeft(item, now);
  const until = left < 1 ? "within a day" : left === 1 ? "in 1 day" : `in ${left} days`;
  const when = item.ageMs === undefined ? item.deletedAt : new Date(now - item.ageMs);
  return `Deleted ${formatAge(when, now)}, deleted for good ${until}`;
}
