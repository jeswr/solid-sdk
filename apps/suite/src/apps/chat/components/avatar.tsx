// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Room } from "../lib/client";
import { avatarTone, initials, personLabel } from "../lib/text";
import { useChat } from "../state/chat-context";
import { useProfile } from "./chat-app";

/** Initials in a colour that stays the same for one address: people are round, rooms square. */
export function ChatAvatar({
  id,
  name,
  room = false,
  small = false,
}: {
  id: string;
  name: string;
  room?: boolean;
  small?: boolean;
}) {
  return (
    <span
      className="chat-avatar"
      data-tone={avatarTone(id)}
      data-room={room ? "" : undefined}
      data-small={small ? "" : undefined}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}
/** The other person in a direct message; a room of one's own names oneself. */
export function directPartner(room: Room, webId: string): string {
  return room.members.find((member) => member !== webId) ?? webId;
}
/** The other person for a direct message, otherwise the room's own initials. */
export function RoomAvatar({ room }: { room: Room }) {
  const { session } = useChat();
  const partner = room.isDirect ? directPartner(room, session.webId) : "";
  const { displayName } = useProfile(partner);
  return room.isDirect ? (
    <ChatAvatar id={partner} name={displayName || personLabel(partner)} />
  ) : (
    <ChatAvatar id={room.url} name={room.name || "Untitled room"} room />
  );
}
