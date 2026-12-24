// AUTHORED-BY Claude Opus 5.6
import { Container } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { createConcurrentMapper } from "../../../../lib/parallel";
import { loadChat, loadMemberChat, type MemberReadOptions } from "./io";
import { memberDocument, readableContainers, readRoomLayout } from "./layout";
import { type ChatMessage, readMessages } from "./messages";
import { roomContainer, roomIndex } from "./paths";
import { isoDate } from "./validation";

/** Member folders read for one room's latest message; a room with more is not searched. */
export const MAX_LATEST_FOLDERS = 8;

const MONTHS: readonly RegExp[] = [/^(\d{4})\/$/, /^(\d{2})\/$/];
const DAY: readonly RegExp[] = [...MONTHS, /^(\d{2})\.ttl$/];
const SOLID_OS_DAY: readonly RegExp[] = [...MONTHS, /^(\d{2})\/$/, /^chat\.ttl$/];

/**
 * The newest day document in a folder, on or before the day `until` (its year, month and day).
 * Without one, only the newest folder at each step is opened.
 */
async function newestDay(
  read: (url: string) => Promise<Store>,
  folder: string,
  [step, ...rest]: readonly RegExp[],
  until: readonly string[] = [],
): Promise<string | undefined> {
  const [limit, ...further] = until;
  const entries = [...new Container(folder, await read(folder), DataFactory).contains]
    .flatMap(({ id }) => {
      const match = id.startsWith(folder) && (step as RegExp).exec(id.slice(folder.length));
      return match ? [{ id, part: match[1] }] : [];
    })
    .filter(({ part }) => limit === undefined || (part as string) <= limit)
    .sort((a, b) => b.id.localeCompare(a.id));
  for (const { id, part } of entries) {
    if (!rest.length) return id;
    const found = await newestDay(read, id, rest, part === limit ? further : []);
    // Only the folder that holds `until` itself can have nothing early enough in it.
    if (found !== undefined || part !== limit) return found;
  }
  return undefined;
}

/** Runs `work` for each member's folder; undefined for a room with too many to look through. */
async function eachFolder<T>(
  fetch: typeof globalThis.fetch,
  room: string,
  { reader, map = createConcurrentMapper() }: MemberReadOptions,
  work: (folder: {
    url: string;
    owner: string | undefined;
    solidOs: boolean;
    read(url: string): Promise<Store>;
  }) => Promise<T>,
): Promise<T[] | undefined> {
  const base = roomContainer(room);
  const [layout] = await map([room], async () =>
    readRoomLayout(room, (await loadChat(fetch, base, roomIndex(room))).dataset),
  );
  const containers = layout && readableContainers(layout);
  const folders: { url: string; owner: string | undefined }[] = containers ?? [
    { url: base, owner: undefined },
  ];
  if (folders.length > MAX_LATEST_FOLDERS) return undefined;
  const solidOs = layout?.solidOs === true;
  return map(folders, ({ url, owner }) =>
    work({
      url,
      owner,
      solidOs,
      read: async (document) =>
        (await loadMemberChat(fetch, base, document, owner, reader)).document.dataset,
    }),
  );
}
/**
 * The newest message of a room that has been quiet for a while, found through its folders rather
 * than by asking for every day in turn: in each member's folder the newest year, month and day,
 * then that one day. At most four reads per member plus the room's index.
 */
export async function loadLatestMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  options: MemberReadOptions,
): Promise<ChatMessage | undefined> {
  const found = await eachFolder(fetch, room, options, async ({ url, owner, solidOs, read }) => {
    const newest = await newestDay(read, url, solidOs ? SOLID_OS_DAY : DAY);
    if (newest === undefined) return [];
    const day = await read(newest);
    return readMessages(owner === undefined ? day : memberDocument(day, newest, owner).dataset, {
      solidOs,
    });
  });
  return found
    ?.flat()
    .filter((message) => !message.tombstone && message.deletedAt === undefined && message.published)
    .sort(
      (a, b) =>
        (a.published as string).localeCompare(b.published as string) || a.id.localeCompare(b.id),
    )
    .at(-1);
}
/**
 * The newest UTC day, `before` included, for which a room has a file: null when there is none,
 * undefined for a room with too many members to look through.
 */
export async function loadDayBefore(
  fetch: typeof globalThis.fetch,
  room: string,
  before: Date,
  options: MemberReadOptions,
): Promise<Date | null | undefined> {
  const until = isoDate(before).slice(0, 10).split("-");
  const found = await eachFolder(fetch, room, options, async ({ url, solidOs, read }) =>
    (await newestDay(read, url, solidOs ? SOLID_OS_DAY : DAY, until))?.slice(
      url.length,
      url.length + "yyyy/mm/dd".length,
    ),
  );
  if (!found) return undefined;
  const newest = found
    .filter((day) => day !== undefined)
    .sort()
    .at(-1);
  return newest === undefined ? null : new Date(`${newest.replaceAll("/", "-")}T00:00:00Z`);
}
