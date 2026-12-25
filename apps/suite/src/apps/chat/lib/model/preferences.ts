// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { z } from "zod";
import { advanceReadMarker, type ReadMarker } from "../unread";
import { roomContainer } from "./paths";
import { isoDate } from "./validation";

/** Passed to the later preference hook; persistence, caching and account selection stay outside the model. */
export const CHAT_READ_PREFERENCE_KEY = "chat.lastRead";
export const readPreferencesSchema = z.array(
  z
    .object({
      roomId: z.url({ protocol: /^https?$/ }),
      lastRead: z.number().int().min(-62_135_596_800_000).max(253_402_300_799_999).nullable(),
    })
    .strict(),
);
export type ReadPreferences = z.infer<typeof readPreferencesSchema>;
export function markRoomRead(
  preferences: ReadPreferences,
  room: string,
  at: Date,
): ReadPreferences {
  readPreferencesSchema.parse(preferences);
  isoDate(at);
  const roomId = roomContainer(room);
  let marker: ReadMarker = { roomId, lastRead: at.getTime() };
  const rest: ReadPreferences = [];
  for (const current of preferences) {
    if (current.roomId === roomId) marker = advanceReadMarker(marker, current);
    else rest.push({ ...current });
  }
  return [...rest, marker].sort((a, b) => a.roomId.localeCompare(b.roomId));
}

/**
 * Puts a read position back to where it was, for "Undo" after marking a conversation as read.
 * One read further since then, on this or another device, stays as it is.
 */
export function unmarkRoomRead(
  preferences: ReadPreferences,
  room: string,
  at: Date,
  before: number | null,
): ReadPreferences {
  const roomId = roomContainer(room);
  return preferences.map((marker) =>
    marker.roomId === roomId && marker.lastRead === at.getTime()
      ? { roomId, lastRead: before }
      : marker,
  );
}

/** Kept beside the read positions: which conversations are pinned, muted or archived. */
export const CHAT_SETTINGS_KEY = "chat.settings";
const flag = z.boolean().catch(false);
const roomSettingsSchema = z.object({
  roomId: z.url({ protocol: /^https?$/ }),
  pinned: flag,
  muted: flag,
  archived: flag,
  /** Marked as unread by the person, until the conversation is next read. */
  unread: flag,
});
export type RoomSettings = z.infer<typeof roomSettingsSchema>;
export type RoomSetting = "pinned" | "muted" | "archived" | "unread";
export interface ChatSettings {
  /** Desktop alerts are wanted, on each computer whose browser allows them. */
  alerts: boolean;
  /** False once read receipts were switched off: one's own are not sent, nor others' shown. */
  receipts?: false;
  /** False once "Show when I'm typing" was switched off: it is not shown of others either. */
  typing?: false;
  rooms: readonly RoomSettings[];
}
const settingsSchema = z.object({
  alerts: flag,
  receipts: z.literal(false).optional().catch(undefined),
  typing: z.literal(false).optional().catch(undefined),
  rooms: z.array(z.unknown()).catch([]),
});
/** What can be read of the saved settings: an entry this version can't use is left out. */
export function parseChatSettings(value: unknown): ChatSettings {
  const saved = settingsSchema.safeParse(value);
  if (!saved.success) return { alerts: false, rooms: [] };
  return {
    alerts: saved.data.alerts,
    ...(saved.data.receipts === false && { receipts: false as const }),
    ...(saved.data.typing === false && { typing: false as const }),
    rooms: saved.data.rooms.flatMap((entry) => {
      const room = roomSettingsSchema.safeParse(entry);
      return room.success ? [room.data] : [];
    }),
  };
}
/** Read receipts are on until somebody switches them off. */
export const sharesReceipts = (settings: ChatSettings): boolean => settings.receipts !== false;
export function changeReceipts(
  { receipts: _, ...settings }: ChatSettings,
  on: boolean,
): ChatSettings {
  return on ? settings : { ...settings, receipts: false };
}
/** Others see when one is typing until that is switched off. */
export const sharesTyping = (settings: ChatSettings): boolean => settings.typing !== false;
export function changeTyping({ typing: _, ...settings }: ChatSettings, on: boolean): ChatSettings {
  return on ? settings : { ...settings, typing: false };
}
export function roomSettings(settings: ChatSettings | undefined, room: string): RoomSettings {
  return (
    settings?.rooms.find(({ roomId }) => roomId === room) ?? {
      roomId: room,
      pinned: false,
      muted: false,
      archived: false,
      unread: false,
    }
  );
}
/** One conversation's settings as given; one with nothing set takes no room in the file. */
export function putRoomSettings(settings: ChatSettings, next: RoomSettings): ChatSettings {
  const rest = settings.rooms.filter((entry) => entry.roomId !== next.roomId);
  const kept = next.pinned || next.muted || next.archived || next.unread ? [...rest, next] : rest;
  return { ...settings, rooms: kept.sort((a, b) => a.roomId.localeCompare(b.roomId)) };
}
/** A pinned conversation is not archived, nor an archived one pinned: the last choice holds. */
export function changeRoomSetting(
  settings: ChatSettings,
  room: string,
  setting: RoomSetting,
  on: boolean,
): ChatSettings {
  const roomId = roomContainer(room);
  const next = { ...roomSettings(settings, roomId), [setting]: on };
  if (on && setting === "archived") next.pinned = false;
  if (on && setting === "pinned") next.archived = false;
  return putRoomSettings(settings, next);
}
export type { ReadMarker, UnreadSnapshot } from "../unread";
export { advanceReadMarker, countUnread } from "../unread";
