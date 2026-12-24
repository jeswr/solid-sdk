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
import { useRef } from "react";

/** The quick reactions on a message. */
export const REACTION_EMOJI = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏", "👀"];
/** The composer's own choice, reactions first. */
export const COMPOSER_EMOJI = [
  ...REACTION_EMOJI,
  ..."😀 😄 😉 😊 😍 🤔 😅 😎 😴 😭 😡 🤗 👋 👏 🙌 💪 ✅ ❌ 🔥 ✨ ⭐ 💡 ☕ 🍰".split(" "),
];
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
