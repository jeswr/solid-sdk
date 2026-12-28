// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useSyncExternalStore } from "react";
import { type ChatPreferences, classifyChatError } from "../lib/client";
import {
  type ChatSettings,
  changeRoomSetting,
  putRoomSettings,
  type RoomSetting,
  type RoomSettings,
} from "../lib/model";
import { useChat } from "./chat-context";

/**
 * The saved settings as the app last read them with the read positions, undefined until then. They
 * are kept in the pod, so they are the same on every device.
 */
export function useChatPreferences(): ChatPreferences | undefined {
  const { preferences } = useChat().client;
  return useSyncExternalStore(preferences.subscribe, preferences.snapshot, () => undefined);
}
/** Saves a change to the settings, and says so when it couldn't. */
export function useChangeSettings() {
  const { preferences } = useChat().client;
  const change = useCallback(
    async (update: (settings: ChatSettings) => ChatSettings): Promise<boolean> => {
      try {
        await preferences.changeSettings(update);
        return true;
      } catch (error) {
        toast.error(
          classifyChatError(error) === "forbidden"
            ? "You don't have access"
            : "Couldn't save that. Try again.",
        );
        return false;
      }
    },
    [preferences],
  );
  const changeRoom = useCallback(
    (room: string, setting: RoomSetting, on: boolean) =>
      change((settings) => changeRoomSetting(settings, room, setting, on)),
    [change],
  );
  /** One conversation's settings back as they were, for Undo. */
  const restoreRoom = useCallback(
    (before: RoomSettings) => change((settings) => putRoomSettings(settings, before)),
    [change],
  );
  return { change, changeRoom, restoreRoom };
}
