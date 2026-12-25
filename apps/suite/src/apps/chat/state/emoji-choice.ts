// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useSyncExternalStore } from "react";
import { CHAT_STATE_PREFIX } from "@/lib/chat-blocked";
import { isEmoji } from "../lib/text/emoji";

/** The rows of "Recently used", at eight or nine to a row. */
export const MAX_RECENT_EMOJI = 27;
export interface EmojiChoice {
  /** The newest first, without a skin tone. */
  recent: readonly string[];
  /** 0 to 5, as `SkinTone`. */
  tone: number;
}
const NONE: EmojiChoice = { recent: [], tone: 0 };
export const emojiChoiceKey = (webId: string) =>
  `${CHAT_STATE_PREFIX}emoji:${JSON.stringify([webId])}`;

function parse(text: string | null): EmojiChoice {
  try {
    const { recent, tone } = JSON.parse(text ?? "null") as Record<string, unknown>;
    return {
      recent: (Array.isArray(recent) ? recent : [])
        .filter((item): item is string => typeof item === "string" && isEmoji(item))
        .slice(0, MAX_RECENT_EMOJI),
      tone:
        Number.isInteger(tone) && (tone as number) >= 0 && (tone as number) <= 5
          ? (tone as number)
          : 0,
    };
  } catch {
    return NONE;
  }
}
/** What was read or written last, for the same answer each time and where storage is denied. */
const seen = new Map<string, { text: string | null; choice: EmojiChoice }>();
const listeners = new Set<() => void>();
export function emojiChoice(webId: string): EmojiChoice {
  const key = emojiChoiceKey(webId);
  const known = seen.get(key);
  let text: string | null;
  try {
    text = localStorage.getItem(key);
  } catch {
    return known?.choice ?? NONE;
  }
  if (known && known.text === text) return known.choice;
  const choice = parse(text);
  seen.set(key, { text, choice });
  return choice;
}
function save(webId: string, choice: EmojiChoice): void {
  const key = emojiChoiceKey(webId);
  const text = JSON.stringify(choice);
  try {
    localStorage.setItem(key, text);
    seen.set(key, { text, choice });
  } catch {
    // Kept for this visit only.
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(key);
    } catch {
      /* Not readable either. */
    }
    seen.set(key, { text: stored, choice });
  }
  for (const listener of listeners) listener();
}
/** Puts an emoji (without a skin tone) first in "Recently used". */
export function rememberEmoji(webId: string, emoji: string): void {
  const { recent, tone } = emojiChoice(webId);
  save(webId, {
    recent: [emoji, ...recent.filter((item) => item !== emoji)].slice(0, MAX_RECENT_EMOJI),
    tone,
  });
}
function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    removeEventListener("storage", notify);
  };
}
/** The emoji an account used last and its skin tone, on this device. */
export function useEmojiChoice(webId: string) {
  const choice = useSyncExternalStore(
    subscribe,
    () => emojiChoice(webId),
    () => NONE,
  );
  const setTone = useCallback(
    (tone: number) => save(webId, { ...emojiChoice(webId), tone }),
    [webId],
  );
  return { ...choice, setTone };
}
