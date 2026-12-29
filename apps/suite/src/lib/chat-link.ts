// AUTHORED-BY Claude Opus 5.6
import { invitationRoomTarget } from "./chat-invitation-room";
import { encodeIdentifierRef, encodeRef } from "./refs";

/** What Chat shows of a room: its description, and the days its messages are kept by. */
const SHOWN = /^(?:(?:index|(?:members\/[a-f\d]{32}\/)?\d{4}\/\d\d\/\d\d(?:\/chat)?)\.ttl)?$/;
/** A message Chat can bring into view, as `messageResource` reads one. */
const MESSAGE = /\/\d{4}\/\d\d\/\d\d\.ttl#[A-Za-z\d][\w-]{0,127}$/;

/** The room whose folder holds this address, in the person's own pod or in another. */
export function chatRoomOf(address: string, storage?: string): string | undefined {
  const [room] = /^[^?#]*?\/chat\/rooms\/[^/?#]+\//.exec(address) ?? [];
  try {
    return room && invitationRoomTarget(room, storage);
  } catch {
    return undefined;
  }
}

/**
 * Chat's page for a room, or for one of its messages. Undefined for anything else, including files
 * sent in a room, which Drive shows. A room in another pod asks before anything is requested from it.
 */
export function chatPage(address: string, storage?: string): string | undefined {
  const room = chatRoomOf(address, storage);
  const file = address.split("#")[0] as string;
  if (!room || !SHOWN.test(file.slice(room.length))) return undefined;
  const message = MESSAGE.test(address) ? `?message=${encodeIdentifierRef(address)}` : "";
  return `/chat/r/${encodeRef(room)}${message}`;
}
