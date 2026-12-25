// AUTHORED-BY Claude Opus 5.6
"use client";
import { useState } from "react";
import { type Room, roomTitle } from "../lib/client";
import { avatarTone, initials, personLabel } from "../lib/text";
import { useChat } from "../state/chat-context";
import { usePersonPhoto } from "../state/people-photos";
import { useProfile } from "./chat-app";

/**
 * A person's own picture, or initials in a colour that stays the same for one address: until it is
 * there, and where there is none. People are round, rooms square.
 */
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
  const photo = usePersonPhoto(room ? undefined : id);
  const [broken, setBroken] = useState<string>();
  return (
    <span
      className="chat-avatar"
      data-tone={avatarTone(id)}
      data-room={room ? "" : undefined}
      data-small={small ? "" : undefined}
      aria-hidden="true"
    >
      {photo && photo !== broken ? (
        // biome-ignore lint/performance/noImgElement: the picture's bytes are a local object URL
        <img className="chat-avatar-photo" src={photo} alt="" onError={() => setBroken(photo)} />
      ) : (
        initials(name)
      )}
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
    <ChatAvatar id={room.url} name={roomTitle(room)} room />
  );
}
