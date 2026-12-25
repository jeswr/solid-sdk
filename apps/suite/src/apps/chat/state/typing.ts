// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Message } from "../lib/client";
import { changeTyping, sharesTyping } from "../lib/model";
import { useChat } from "./chat-context";
import { useChangeSettings, useChatPreferences } from "./settings";

/**
 * Who else is writing in a conversation, kept current by `useRoomUpdates`, and how its message
 * field says that the person is or no longer is.
 */
export function useTyping(url: string, messages: readonly Message[] | undefined) {
  const { client, blocked } = useChat();
  const { typing } = client;
  const now = useCallback(() => typing.of(url), [typing, url]);
  const known = useSyncExternalStore(typing.subscribe, now, now);
  const latest = useRef<ReadonlyMap<string, string>>(undefined);
  useEffect(() => {
    if (!messages) return;
    const last = new Map(messages.map(({ author, id }) => [author ?? "", id]));
    for (const [author, id] of last)
      if (latest.current && latest.current.get(author) !== id) typing.heard(url, author);
    latest.current = last;
  }, [messages, typing, url]);
  useEffect(() => {
    const stop = () => typing.stopped(url);
    // On phones a background tab may be discarded without a final pagehide event.
    const hidden = () => {
      if (document.visibilityState === "hidden") stop();
    };
    addEventListener("pagehide", stop);
    addEventListener("offline", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      removeEventListener("pagehide", stop);
      removeEventListener("offline", stop);
      document.removeEventListener("visibilitychange", hidden);
      latest.current = undefined;
      stop();
    };
  }, [typing, url]);
  const onTyping = useCallback(
    (writing: boolean) => {
      // A keyboard can deliver its final edit after the tab has been hidden.
      if (writing && document.visibilityState !== "hidden" && navigator.onLine !== false)
        typing.typed(url);
      else typing.stopped(url);
    },
    [typing, url],
  );
  const people = useMemo(() => known.filter((id) => !blocked.ids.has(id)), [known, blocked.ids]);
  return { people, onTyping };
}
/** Whether typing is shown, both ways; undefined until that is known. */
export function useTypingSetting() {
  const { typing } = useChat().client;
  const settings = useChatPreferences()?.settings;
  const { change } = useChangeSettings();
  const set = async (on: boolean) => {
    if ((await change((now) => changeTyping(now, on))) && !on) typing.withdraw();
  };
  return { on: settings && sharesTyping(settings), set };
}
