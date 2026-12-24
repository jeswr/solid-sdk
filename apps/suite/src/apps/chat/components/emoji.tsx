// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { SmilePlus } from "lucide-react";
import { type KeyboardEvent, useRef } from "react";

/** The quick reactions on a message. */
export const REACTION_EMOJI = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏", "👀"];
/** The composer's own choice, reactions first. */
export const COMPOSER_EMOJI = [
  ...REACTION_EMOJI,
  ..."😀 😄 😉 😊 😍 🤔 😅 😎 😴 😭 😡 🤗 👋 👏 🙌 💪 ✅ ❌ 🔥 ✨ ⭐ 💡 ☕ 🍰".split(" "),
];
/**
 * The arrow keys of a picker, whose choices sit in rows: left and right along a row, up and down
 * between rows, and down from the last row to what the menu lists after them.
 */
export function emojiKeys(event: KeyboardEvent<HTMLElement>): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const top = items[0]?.offsetTop;
  const next = items.findIndex((item) => item.offsetTop !== top);
  const columns = next < 0 ? items.length : next;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
  if (step === undefined) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  event.stopPropagation();
  // Opened with a pointer, the menu has the focus and none of its choices do.
  const after = () => {
    const all = event.currentTarget.closest('[role="menu"]')?.querySelectorAll('[role="menuitem"]');
    const rest = [...(all ?? [])] as HTMLElement[];
    return event.key === "ArrowDown" ? rest[rest.indexOf(items.at(-1) as HTMLElement) + 1] : null;
  };
  (items[index < 0 ? 0 : index + step] ?? after())?.focus();
}
/** The emoji of a picker, as menu items. */
export function EmojiChoices({
  emoji,
  verb,
  onPick,
}: {
  emoji: readonly string[];
  /** What choosing one does, for its accessible name: "React with", "Insert". */
  verb: string;
  onPick: (emoji: string) => void;
}) {
  return emoji.map((item) => (
    <DropdownMenuItem key={item} aria-label={`${verb} ${item}`} onSelect={() => onPick(item)}>
      {item}
    </DropdownMenuItem>
  ));
}
/** The composer's emoji button. `onClosed` runs once the menu is gone, to put the cursor back. */
export function EmojiButton({
  disabled,
  onPick,
  onClosed,
}: {
  disabled: boolean;
  onPick: (emoji: string) => void;
  onClosed: () => void;
}) {
  const picked = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label="Insert emoji"
          variant="ghost"
          className="chat-emoji-button"
          disabled={disabled}
        >
          <SmilePlus size={18} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="chat-reaction-picker"
        data-wide=""
        aria-label="Insert emoji"
        onKeyDownCapture={emojiKeys}
        onCloseAutoFocus={(event) => {
          // Dismissing the menu leaves focus on its button, as any menu does.
          if (!picked.current) return;
          picked.current = false;
          event.preventDefault();
          onClosed();
        }}
      >
        <EmojiChoices
          emoji={COMPOSER_EMOJI}
          verb="Insert"
          onPick={(emoji) => {
            picked.current = true;
            onPick(emoji);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
