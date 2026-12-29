// AUTHORED-BY Claude Opus 5.6
import { PEOPLE } from "@/lib/demo-pod/story/facts";

/** A local time on one of the story's days ("2027-01-09", "10:00"). */
export function at(day: string, time: string): Date {
  return new Date(`${day}T${time}:00`);
}
/** Alex's pod, which `host.ts` opens in memory only when an invitation in it is read. */
export const HOST_ROOT = new URL("/", PEOPLE.alex.webId).href;
export const BOOK_CLUB = `${HOST_ROOT}events/book-club/index.ttl`;
