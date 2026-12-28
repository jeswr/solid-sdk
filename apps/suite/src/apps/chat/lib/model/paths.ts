// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { assertWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { invitationRoomTarget } from "../../../../lib/chat-invitation-room";
import { ChatModelError, httpIri, isoDate, segment } from "./validation";

export function roomContainer(value: string): string {
  const parsed = new URL(httpIri(value));
  if (parsed.search || parsed.hash) throw new ChatModelError("invalid-input");
  return normalizePodBase(value);
}
/** Offers name a Chat room container or its canonical index subject, never arbitrary pod paths. */
export function invitationRoom(value: string, storage?: string): string {
  try {
    return invitationRoomTarget(value, storage);
  } catch {
    throw new ChatModelError("invalid-input");
  }
}
export function roomIndex(room: string): string {
  return `${roomContainer(room)}index.ttl`;
}
export function joinedRoomsUrl(storage: string): string {
  return assertWithinPodScope(roomContainer(storage), "chat/rooms.ttl");
}
/** UTC, zero padded; the instant's local timezone never changes its shard. */
export function dayKey(at: Date): string {
  return isoDate(at).slice(0, 10).replaceAll("-", "/");
}
export function dayUrl(room: string, at: Date): string {
  return `${roomContainer(room)}${dayKey(at)}.ttl`;
}
/** SolidOS keeps a day in `yyyy/mm/dd/chat.ttl` where Chat uses `yyyy/mm/dd.ttl`. */
export function solidOsDay(dayUrl: string): string {
  if (!/\/\d{4}\/\d{2}\/\d{2}\.ttl$/.test(dayUrl)) throw new ChatModelError("invalid-input");
  return `${dayUrl.slice(0, -".ttl".length)}/chat.ttl`;
}
export function messageSubject(room: string, at: Date, id: string): string {
  return `${dayUrl(room, at)}#${segment(id)}`;
}
export function messageResource(room: string, subject: string): string {
  const target = new URL(httpIri(subject));
  const base = roomContainer(room);
  const url = assertWithinPodScope(base, subject);
  if (
    target.search ||
    !/^#[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(target.hash) ||
    !/^(?:members\/[a-f0-9]{32}\/)?\d{4}\/\d{2}\/\d{2}\.ttl$/.test(
      url.slice(base.length, url.indexOf("#")),
    )
  )
    throw new ChatModelError("invalid-input");
  target.hash = "";
  return target.href;
}
/** The UTC day whose document holds a message, going by its address; undefined where it says none. */
export function messageDay(id: string): Date | undefined {
  const [, year, month, day] = /\/(\d{4})\/(\d{2})\/(\d{2})(?:\/chat)?\.ttl#/.exec(id) ?? [];
  const at = new Date(`${year}-${month}-${day}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? undefined : at;
}
export interface DayPage {
  urls: string[];
  next: Date | null;
}
/** Bounded backwards pagination, inclusive of before and since. Empty days still consume budget. */
export function dayPage(room: string, before: Date, since: Date, days: number): DayPage {
  dayKey(before);
  dayKey(since);
  if (!Number.isSafeInteger(days) || days < 1 || days > 366)
    throw new ChatModelError("invalid-input");
  const cursor = new Date(`${isoDate(before).slice(0, 10)}T00:00:00Z`);
  const lower = dayKey(since);
  const urls: string[] = [];
  while (urls.length < days && cursor.getUTCFullYear() > 0 && dayKey(cursor) >= lower) {
    urls.push(dayUrl(room, cursor));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return { urls, next: cursor.getUTCFullYear() > 0 && dayKey(cursor) >= lower ? cursor : null };
}
