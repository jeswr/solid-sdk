// AUTHORED-BY Claude Opus 5.6
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { createConcurrentMapper } from "../../../../lib/parallel";
import { loadChat, loadMemberChat, type MemberReadOptions } from "./io";
import { memberDocument, readableContainers, readRoomLayout } from "./layout";
import { type ChatMessage, readMessages } from "./messages";
import { roomContainer, roomIndex } from "./paths";

/** Member folders read for one room's latest message; a room with more is not searched. */
export const MAX_LATEST_FOLDERS = 8;

/**
 * The newest message of a room that has been quiet for a while, found through its folders rather
 * than by asking for every day in turn: in each member's folder the newest year, month and day,
 * then that one day. At most four reads per member plus the room's index.
 */
export async function loadLatestMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  { reader, map = createConcurrentMapper() }: MemberReadOptions,
): Promise<ChatMessage | undefined> {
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
  const steps = solidOs
    ? [/^\d{4}\/$/, /^\d{2}\/$/, /^\d{2}\/$/, /^chat\.ttl$/]
    : [/^\d{4}\/$/, /^\d{2}\/$/, /^\d{2}\.ttl$/];
  const found = await map(folders, async ({ url: folder, owner }) => {
    const read = async (url: string) =>
      (await loadMemberChat(fetch, base, url, owner, reader)).document.dataset;
    let url = folder;
    for (const step of steps) {
      const names = [...new Container(url, await read(url), DataFactory).contains]
        .filter(({ id }) => id.startsWith(url) && step.test(id.slice(url.length)))
        .map(({ id }) => id)
        .sort();
      const newest = names.at(-1);
      if (newest === undefined) return [];
      url = newest;
    }
    const day = await read(url);
    return readMessages(owner === undefined ? day : memberDocument(day, url, owner).dataset, {
      solidOs,
    });
  });
  return found
    .flat()
    .filter((message) => !message.tombstone && message.deletedAt === undefined && message.published)
    .sort(
      (a, b) =>
        (a.published as string).localeCompare(b.published as string) || a.id.localeCompare(b.id),
    )
    .at(-1);
}
