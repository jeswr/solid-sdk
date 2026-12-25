// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { type Message, type Room, receiptMembers } from "../lib/client";
import { changeReceipts, type SeenReceipt, sharesReceipts } from "../lib/model";
import { useChat } from "./chat-context";
import { useChangeSettings, useChatPreferences } from "./settings";

/** Somebody who has seen a message. */
export interface SeenPerson {
  webId: string;
  /** When they had seen it at the latest, where that is known. */
  at: Date | undefined;
  /** Whether `at` is when they saw it: later messages move the one time that is kept. */
  exact: boolean;
}
/** How far one of the reader's own messages got. */
export interface MessageSeen {
  /** "sent": the pod has it. "seen": everyone it was sent to has read it. */
  status: "sent" | "seen";
  /** Who has seen it, the latest first. */
  seen: readonly SeenPerson[];
  /** Who has not, or keeps that to themselves. */
  waiting: readonly string[];
}
const NONE: readonly string[] = [];

/** Works out, for each of `webId`'s own messages, which of `people` have read it. */
export function seenBy(
  messages: readonly Message[],
  webId: string,
  people: readonly string[],
  receipts: ReadonlyMap<string, SeenReceipt>,
): ReadonlyMap<string, MessageSeen> {
  const readers = people
    .flatMap((person) => {
      const receipt = receipts.get(person);
      return receipt ? [{ person, upTo: receipt.upTo.getTime(), at: receipt.at }] : [];
    })
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
  const result = new Map<string, MessageSeen>();
  for (const { id, author, published, deleted } of messages) {
    if (author !== webId || deleted) continue;
    const time = Date.parse(published ?? "");
    const seen = readers
      .filter(({ upTo }) => upTo >= time)
      .map(({ person, upTo, at }) => ({
        webId: person,
        // A clock that runs behind can't have it read before it was sent.
        at: at && new Date(Math.max(at.getTime(), time)),
        exact: upTo === time,
      }));
    const names = new Set(seen.map((reader) => reader.webId));
    result.set(id, {
      status: people.length > 0 && seen.length === people.length ? "seen" : "sent",
      seen,
      waiting: people.filter((person) => !names.has(person)),
    });
  }
  return result;
}
/**
 * For each of the reader's own messages that the pod has, who has seen it. In rooms that keep no
 * receipts (SolidOS chats, rooms made before member folders, very large ones), or with receipts
 * switched off, each is only "sent", with nobody to wait for. Kept current with the conversation
 * by `useRoomUpdates`; it asks the pod only while the newest own message is unseen by somebody.
 */
export function useSeen(
  room: Room | undefined,
  messages: readonly Message[] | undefined,
): ReadonlyMap<string, MessageSeen> {
  const { client, session, blocked, revision, roomRevisions } = useChat();
  const settings = useChatPreferences()?.settings;
  const sharing = settings !== undefined && sharesReceipts(settings);
  const url = room?.url ?? "";
  const { receipts } = client;
  const known = useSyncExternalStore(
    receipts.subscribe,
    useCallback(() => receipts.of(url), [receipts, url]),
    useCallback(() => receipts.of(url), [receipts, url]),
  );
  const people = useMemo(
    () =>
      sharing
        ? receiptMembers(room, session.webId, (webId) => blocked.ids.has(webId)).map(
            ({ owner }) => owner,
          )
        : NONE,
    [room, session.webId, blocked.ids, sharing],
  );
  const newest = useMemo(() => {
    const times = (messages ?? [])
      .filter(({ author, deleted }) => author === session.webId && !deleted)
      .map(({ published }) => Date.parse(published ?? ""))
      .filter((time) => !Number.isNaN(time));
    return times.length ? Math.max(...times) : undefined;
  }, [messages, session.webId]);
  const again = roomRevisions[url];
  // biome-ignore lint/correctness/useExhaustiveDependencies: whatever has the messages read again
  useEffect(() => {
    if (!url) return;
    receipts.want(url, newest);
    void receipts.refresh(url);
    return () => receipts.want(url, undefined);
  }, [receipts, url, newest, settings, people, revision, again]);
  return useMemo(
    () => seenBy(messages ?? [], session.webId, people, known),
    [messages, session.webId, people, known],
  );
}
/** Whether receipts are sent and shown, undefined until that is known, and how to change it. */
export function useReceiptsSetting(): {
  on: boolean | undefined;
  set: (on: boolean) => Promise<boolean>;
} {
  const { client } = useChat();
  const settings = useChatPreferences()?.settings;
  const { change } = useChangeSettings();
  const set = useCallback(
    async (on: boolean) => {
      const saved = await change((now) => changeReceipts(now, on));
      // Goes on by itself; a room that can't be reached is seen to when it is next opened.
      if (saved && !on) void client.receipts.withdraw();
      return saved;
    },
    [change, client],
  );
  return { on: settings && sharesReceipts(settings), set };
}
