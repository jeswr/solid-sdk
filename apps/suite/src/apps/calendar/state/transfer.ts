// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { mapConcurrent } from "@/lib/parallel";
import { type CalendarEvent, calendarIO, exportICal } from "../lib/model";
import { importCalendarFile } from "../lib/model/import-file";
import type { CalendarAccount, EventWrite } from "./repository";
import { accountOf, type CalendarInfo } from "./view";

/** Read masters once, including series and one-offs outside the visible window. */
async function masters(account: CalendarAccount, calendar: CalendarInfo) {
  const { fetch, storageUrl } = calendar.shared?.reader ?? accountOf(account, calendar);
  const io = calendarIO(fetch, storageUrl);
  const items = await mapConcurrent(await io.listResources(calendar.container), io.loadEvent);
  return items.filter((item) => item !== undefined);
}

export async function exportCalendar(
  account: CalendarAccount,
  calendar: CalendarInfo,
): Promise<string> {
  return exportICal({ events: await masters(account, calendar) });
}

/** A file's UID is untrusted text. Keep the name distinct from the verified links to invitations
 * and use the same create-only address on a retry or a simultaneous import on another device. */
export function importDocument(calendar: CalendarInfo, uid: string) {
  return new URL(`import-${bytesToHex(sha256(utf8ToBytes(uid)))}.ttl`, calendar.container).href;
}

export async function existingUids(
  account: CalendarAccount,
  calendar: CalendarInfo,
  writes: readonly EventWrite[],
) {
  const known = new Set((await masters(account, calendar)).map(({ url, data }) => data.uid ?? url));
  for (const write of writes) {
    if (write.kind !== "delete" && write.url.startsWith(calendar.container))
      known.add(write.data.uid ?? write.url);
  }
  return known;
}

export interface ImportResult {
  imported: number;
  failed: string[];
  duplicates?: number;
  refused?: boolean;
}

/** Three workers bound pod writes. Reserve a UID before awaiting its create, including across files. */
export async function importEvents<T extends CalendarEvent>(
  events: readonly T[],
  save: (event: T) => Promise<void>,
  progress: (done: number) => void,
  known = new Set<string>(),
): Promise<ImportResult> {
  let cursor = 0;
  let done = 0;
  const result: ImportResult = { imported: 0, failed: [] };
  await Promise.all(
    Array.from({ length: Math.min(3, events.length) }, async () => {
      while (cursor < events.length) {
        const event = events[cursor++] as T;
        if (event.uid && known.has(event.uid)) {
          result.duplicates = (result.duplicates ?? 0) + 1;
        } else {
          if (event.uid) known.add(event.uid);
          try {
            // Floating times already have the importing device's zone. A UTC rule must stay
            // anchored in UTC when the viewer's clocks change.
            await save(
              event.recurrence && event.start instanceof Date && !event.timeZone
                ? { ...event, timeZone: "UTC" }
                : event,
            );
            result.imported++;
          } catch (error) {
            if (Object(error).status === 403) result.refused = true;
            result.failed.push(event.name);
          }
        }
        progress(++done);
      }
    }),
  );
  return result;
}

export { importCalendarFile as importCalendar };
