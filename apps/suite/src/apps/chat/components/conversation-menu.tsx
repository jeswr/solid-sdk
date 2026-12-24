// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * What can be done with a whole conversation. One list of actions, drawn in the row's own menu, in
 * the menu a right click or a long press opens, and at the top of the conversation.
 */
import {
  ContextMenuItem,
  ContextMenuSeparator,
  DropdownMenuItem,
  DropdownMenuSeparator,
  toast,
} from "@jeswr/suite-ui";
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Link2,
  LogOut,
  MailOpen,
  MessageSquareDot,
  Pin,
  PinOff,
  Search,
  Unplug,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { Room } from "../lib/client";
import { type RoomSetting, roomSettings } from "../lib/model";
import { useChat, useChatActions } from "../state/chat-context";
import { useChangeSettings, useChatPreferences } from "../state/settings";
import { roomSearchHref } from "./search";
import { copyRoomLink } from "./share-link";

const parts = {
  dropdown: { Item: DropdownMenuItem, Separator: DropdownMenuSeparator },
  context: { Item: ContextMenuItem, Separator: ContextMenuSeparator },
};

/** Changes one setting and says so, with Undo that puts back everything the change touched. */
export function useRoomSetting(url: string) {
  const { client } = useChat();
  const { changeRoom, restoreRoom } = useChangeSettings();
  return async (setting: RoomSetting, on: boolean, done: string) => {
    const before = roomSettings(client.preferences.snapshot()?.settings, url);
    if (!(await changeRoom(url, setting, on))) return;
    toast(done, { action: { label: "Undo", onClick: () => void restoreRoom(before) } });
  };
}

export interface ConversationMenuItemsProps {
  room: Pick<Room, "url" | "isDirect" | "solidOs" | "remote">;
  /** The menu these items are drawn in. */
  menu?: keyof typeof parts;
  /** Whether the conversation is in the person's list; one that isn't has nothing saved about it. */
  joined?: boolean;
  /** Whether what was written in it can be read just now. */
  readable?: boolean;
  /** How many messages wait to be read, and when the newest was sent. None where it is open. */
  unread?: number;
  latest?: string | undefined;
}

export function ConversationMenuItems({
  room,
  menu = "dropdown",
  joined = true,
  readable = true,
  unread = 0,
  latest,
}: ConversationMenuItemsProps) {
  const { url } = room;
  const { Item, Separator } = parts[menu];
  const { client, currentRoom } = useChat();
  const actions = useChatActions();
  const router = useRouter();
  const offline = useConnectionState() !== "online";
  const settings = roomSettings(useChatPreferences()?.settings, url);
  const change = useRoomSetting(url);
  const waiting = unread > 0 || settings.unread;
  const markRead = () =>
    void actions.markAllRead(url, latest).then(
      (undo) =>
        toast("Marked as read", {
          action: {
            label: "Undo",
            onClick: () => void undo().catch(() => toast.error("Couldn't undo")),
          },
        }),
      () => toast.error("Couldn't save that. Try again."),
    );
  const leave = () =>
    void actions.leave(url).then(
      // Leaving needs no confirmation: it only edits the person's own list, and Undo joins again
      // (sst-ndcw F18).
      (undo) => {
        toast(room.isDirect ? "Conversation removed from your list" : "You left this room", {
          action: {
            label: "Undo",
            onClick: () => void undo().catch(() => toast.error("Couldn't undo")),
          },
        });
        // Leaving a room in another pod also closes it, so there is nothing here to stay on.
        if (currentRoom === url && !client.canOpen(url)) router.replace("/chat");
      },
      () => toast.error(room.isDirect ? "Couldn't remove it" : "Couldn't leave this room"),
    );
  return (
    <>
      {joined && readable && (
        <>
          <Item
            disabled={offline}
            onSelect={waiting ? markRead : () => void change("unread", true, "Marked as unread")}
          >
            {waiting ? (
              <MailOpen size={16} aria-hidden="true" />
            ) : (
              <MessageSquareDot size={16} aria-hidden="true" />
            )}
            {waiting ? "Mark as read" : "Mark as unread"}
          </Item>
          <Item
            disabled={offline}
            onSelect={() =>
              void change(
                "pinned",
                !settings.pinned,
                settings.pinned ? "Unpinned" : "Pinned to the top",
              )
            }
          >
            {settings.pinned ? (
              <PinOff size={16} aria-hidden="true" />
            ) : (
              <Pin size={16} aria-hidden="true" />
            )}
            {settings.pinned ? "Unpin" : "Pin to the top"}
          </Item>
          <Item
            disabled={offline}
            onSelect={() =>
              void change("muted", !settings.muted, settings.muted ? "Unmuted" : "Muted")
            }
          >
            {settings.muted ? (
              <Bell size={16} aria-hidden="true" />
            ) : (
              <BellOff size={16} aria-hidden="true" />
            )}
            {settings.muted ? "Unmute" : "Mute"}
          </Item>
          <Item
            disabled={offline}
            onSelect={() =>
              void change(
                "archived",
                !settings.archived,
                settings.archived ? "Moved out of the archive" : "Archived",
              )
            }
          >
            {settings.archived ? (
              <ArchiveRestore size={16} aria-hidden="true" />
            ) : (
              <Archive size={16} aria-hidden="true" />
            )}
            {settings.archived ? "Move out of archive" : "Archive"}
          </Item>
          <Separator />
        </>
      )}
      {joined && readable && !room.solidOs && (
        <Item asChild>
          <Link href={roomSearchHref(url)}>
            <Search size={16} aria-hidden="true" />
            Search in this conversation
          </Link>
        </Item>
      )}
      <Item onSelect={() => copyRoomLink(client, url)}>
        <Link2 size={16} aria-hidden="true" />
        {room.isDirect || room.solidOs ? "Copy link" : "Copy invite link"}
      </Item>
      {room.remote && client.grants.isOpen(url) && (
        <Item onSelect={() => client.grants.close(url)}>
          <Unplug size={16} aria-hidden="true" />
          Stop using my account there
        </Item>
      )}
      {joined && (
        <>
          <Separator />
          <Item disabled={offline} onSelect={leave}>
            <LogOut size={16} aria-hidden="true" />
            {room.isDirect ? "Remove from my list" : "Leave room"}
          </Item>
        </>
      )}
    </>
  );
}
