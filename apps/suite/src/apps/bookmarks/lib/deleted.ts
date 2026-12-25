// AUTHORED-BY Claude Opus 5.6
import { daysLeft } from "@/lib/bin";
import { formatAge } from "@/lib/dates";

/** "Deleted 3 days ago, deleted for good in 27 days". */
export function deletedWhen(item: { deletedAt: Date }, now = Date.now()): string {
  const left = daysLeft(item, now);
  const until = left < 1 ? "within a day" : left === 1 ? "in 1 day" : `in ${left} days`;
  return `Deleted ${formatAge(item.deletedAt, now)}, deleted for good ${until}`;
}
