// AUTHORED-BY Claude Opus 5.6
/** What a room says of itself: its name and what it is about, which its creator may change. */
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { ChatIoError, loadChat, saveChat } from "./io";
import { readRoomLayout } from "./layout";
import { roomContainer, roomIndex } from "./paths";
import { ChatNode, NS } from "./rdf";
import { type ChatRoom, readRoom } from "./rooms";
import { ChatModelError, strongEtag, text } from "./validation";

export const MAX_ROOM_NAME = 200;
export const MAX_ROOM_DESCRIPTION = 500;
export interface RoomAboutInput {
  name?: string;
  /** Empty takes the description away. */
  description?: string;
}
/**
 * The room's document with a new name or description, everything else in it kept as it is.
 * Refuses a direct conversation: it has no name of its own, and one would make it a room.
 */
export function describeRoom(
  dataset: DatasetCore,
  room: string,
  actor: string,
  { name, description }: RoomAboutInput,
): Store {
  const current = readRoom(room, dataset);
  if (!current) throw new ChatModelError("invalid-input");
  if (current.solidOs) throw new ChatModelError("read-only");
  if (current.creator !== actor) throw new ChatModelError("not-author");
  const direct =
    current.members.length === 2 && (current.name === "" || current.name.startsWith("dm:"));
  const title = name === undefined ? undefined : text(name);
  const about = description?.trim() ? text(description) : "";
  if (
    direct ||
    // A name that would make it read as a direct conversation once two people are left in it.
    title?.startsWith("dm:") ||
    (title?.length ?? 0) > MAX_ROOM_NAME ||
    about.length > MAX_ROOM_DESCRIPTION
  )
    throw new ChatModelError("invalid-input");
  const result = new Store([...dataset]);
  const doc = new ChatNode(`${roomIndex(room)}#it`, result, DataFactory);
  if (title !== undefined) doc.setText(`${NS.AS}name`, title);
  if (description !== undefined) doc.setText(`${NS.AS}summary`, about || undefined);
  return result;
}
/** Writes it under If-Match, on the document as it is now, once more when somebody got there first. */
export async function saveRoomAbout(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
  actor: string,
  about: RoomAboutInput,
): Promise<ChatRoom> {
  const attempt = async () => {
    const url = roomIndex(room);
    const current = await loadChat(fetch, roomContainer(storage), url);
    const dataset = describeRoom(current.dataset, room, actor, about);
    await saveChat(fetch, roomContainer(storage), url, dataset, {
      ifMatch: strongEtag(current.etag),
    });
    return (await readRoomLayout(room, dataset)) as ChatRoom;
  };
  return attempt().catch((error: unknown) => {
    if (!(error instanceof ChatIoError && error.status === 412)) throw error;
    return attempt();
  });
}
