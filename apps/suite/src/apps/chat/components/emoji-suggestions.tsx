// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type KeyboardEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Emoji } from "../lib/emoji";
import { applyTone, type SkinTone } from "../lib/emoji/variants";
import { suggestShortcodes } from "../lib/text";
import { useChat } from "../state/chat-context";
import { rememberEmoji, useEmojiChoice } from "../state/emoji-choice";

/** What a key pressed in the message field does here; false when it means nothing here. */
export type SuggestionKeys = (event: KeyboardEvent) => boolean;
interface Suggestion {
  emoji: string;
  name: string;
  toned: boolean;
}
const MOST = 8;
type Search = (query: string) => Emoji[];
/** The whole list is large: until it is here, and without a connection, the best known names do. */
let everything: Search | undefined;

/**
 * Emoji for the name being typed after a colon. The message field keeps the focus: it hands its
 * keys here, and points at the marked one.
 */
export function EmojiSuggestions({
  id,
  query,
  keys,
  onMark,
  onChoose,
  onClose,
}: {
  id: string;
  query: string;
  keys: Ref<SuggestionKeys>;
  /** The id of the marked emoji, undefined while there is none to suggest. */
  onMark: (id: string | undefined) => void;
  /** An emoji was chosen, in the person's skin tone. */
  onChoose: (emoji: string) => void;
  onClose: () => void;
}) {
  const { session } = useChat();
  const tone = useEmojiChoice(session.webId).tone as SkinTone;
  const [search, setSearch] = useState<Search | undefined>(() => everything);
  useEffect(() => {
    if (search) return;
    let here = true;
    void import("../lib/emoji").then(
      ({ searchEmoji }) => {
        everything = searchEmoji;
        if (here) setSearch(() => searchEmoji);
      },
      () => {},
    );
    return () => {
      here = false;
    };
  }, [search]);
  const found = useMemo(() => {
    const all = search?.(query) ?? [];
    const toned = new Set(all.filter((item) => item.toned).map(({ emoji }) => emoji));
    const named: Suggestion[] = suggestShortcodes(query, MOST).map(({ emoji, shortcode }) => ({
      emoji,
      name: `:${shortcode}:`,
      toned: toned.has(emoji),
    }));
    const listed = new Set(named.map(({ emoji }) => emoji));
    return [...named, ...all.filter(({ emoji }) => !listed.has(emoji))].slice(0, MOST);
  }, [search, query]);
  const [mark, setMark] = useState({ query, index: 0 });
  // Another letter typed: the closest is the first again.
  const index = mark.query === query ? Math.min(mark.index, found.length - 1) : 0;
  const box = useRef<HTMLDivElement>(null);
  const option = (at: number) => `${id}-${at}`;
  const marked = found.length ? option(index) : undefined;
  useLayoutEffect(() => {
    onMark(marked);
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [marked, onMark]);
  const choose = ({ emoji, toned }: Suggestion) => {
    rememberEmoji(session.webId, emoji);
    onChoose(toned ? applyTone(emoji, tone) : emoji);
  };
  useImperativeHandle(keys, () => (event) => {
    const chosen = found[index];
    if (!chosen || event.ctrlKey || event.metaKey || event.altKey) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined && !event.shiftKey)
      setMark({ query, index: (index + step + found.length) % found.length });
    else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) choose(chosen);
    else if (event.key === "Escape") onClose();
    else return false;
    return true;
  });
  if (!found.length) return null;
  return (
    <div className="suite-chip-picker chat-emoji-suggestions">
      <div ref={box} id={id} role="listbox" aria-label="Emoji">
        {found.map((item, at) => (
          <button
            type="button"
            role="option"
            key={item.emoji}
            id={option(at)}
            tabIndex={-1}
            aria-selected={at === index}
            // The field keeps the focus, and with it a phone keeps its keyboard.
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(item)}
          >
            <span className="chat-emoji-suggested" aria-hidden="true">
              {item.toned ? applyTone(item.emoji, tone) : item.emoji}
            </span>
            <span>{item.name}</span>
          </button>
        ))}
      </div>
      <p className="sr-only" role="status">
        {found.length === 1 ? "1 emoji" : `${found.length} emoji`} suggested
      </p>
    </div>
  );
}
