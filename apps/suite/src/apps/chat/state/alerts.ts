// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import { encodeRef } from "@/lib/refs";
import { desktopPermission, showDesktopNotification } from "@/shell/notifications/desktop";
import { type ChatClient, type Room, type RoomSummary, roomTitle } from "../lib/client";
import { roomSettings } from "../lib/model";
import { messagePreview, personLabel } from "../lib/text";
import { decideNotification } from "../lib/unread";
import { useChat } from "./chat-context";
import { useChatPreferences } from "./settings";

/**
 * The newest message each room had when it was last looked at. Kept with the client, so the list
 * showing again elsewhere on the page never alerts twice.
 */
const heard = new WeakMap<ChatClient, { since: number; rooms: Map<string, number> }>();
const attended = () => document.visibilityState === "visible" && document.hasFocus();

/**
 * Shows a desktop alert for a new message while Chat is open and out of sight, where the person
 * switched alerts on and the browser allows them. What was there when Chat opened is not news.
 */
export function useDesktopAlerts(
  rooms: readonly Room[],
  summaries: Record<string, RoomSummary> | undefined,
) {
  const { client, session, blocked } = useChat();
  const preferences = useChatPreferences();
  // Looked at when a message arrives: a change to one of these is no reason to alert.
  const latest = useRef({ rooms, preferences, unknown: blocked.unknown });
  latest.current = { rooms, preferences, unknown: blocked.unknown };
  useEffect(() => {
    const { rooms, preferences, unknown } = latest.current;
    if (!summaries || !rooms.length) return;
    const first = !heard.has(client);
    const known = heard.get(client) ?? { since: Date.now(), rooms: new Map<string, number>() };
    heard.set(client, known);
    for (const room of rooms) {
      const message = summaries[room.url]?.latest;
      const timestamp = Date.parse(message?.published ?? "");
      if (!message?.author || Number.isNaN(timestamp)) continue;
      const before = known.rooms.get(room.url) ?? (first ? timestamp : known.since);
      known.rooms.set(room.url, Math.max(timestamp, before));
      if (timestamp <= before) continue;
      // Until it is known who is blocked, nobody's message is announced.
      if (!preferences?.settings.alerts || unknown || attended()) continue;
      const { muted, archived } = roomSettings(preferences.settings, room.url);
      const decision = decideNotification(
        {
          type: "create",
          message: {
            id: message.id,
            roomId: room.url,
            senderId: message.author,
            timestamp,
            // A muted conversation stays quiet for a mention too.
            mentionIds: [],
          },
        },
        {
          marker: {
            roomId: room.url,
            lastRead: preferences.read.find(({ roomId }) => roomId === room.url)?.lastRead ?? null,
          },
          viewerId: session.webId,
          muted: muted || archived,
        },
      );
      if (!decision.notify || desktopPermission() !== "granted") continue;
      const name = client.knownName(message.author) || personLabel(message.author);
      const text = messagePreview(message.content, room.url);
      void showDesktopNotification({
        // The same in every tab, so a second one replaces the alert instead of repeating it.
        id: message.id,
        kind: "comment",
        title: room.isDirect ? name : roomTitle(room),
        body: room.isDirect ? text : `${name}: ${text}`,
        href: `/chat/r/${encodeRef(room.url)}`,
        createdAt: new Date(timestamp),
        read: false,
      }).catch(() => {
        // The conversation list shows it all the same.
      });
    }
  }, [client, session.webId, summaries]);
}
