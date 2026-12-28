// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  DropdownMenuItem,
  IconButton,
  LoadingSkeleton,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@jeswr/suite-ui";
import { Plus, SmilePlus } from "lucide-react";
import {
  Component,
  type KeyboardEvent,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useRef,
  useState,
} from "react";
import { PHONE, useMedia } from "@/apps/drive/state/media";
import { useHorizontalStep } from "@/lib/horizontal-step";

/** The quick reactions on a message. */
export const REACTION_EMOJI = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏", "👀"];

/** The emoji of a quick choice, as menu items. */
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
/** A menu only knows up and down; these sit in a row, so left and right move along it too. */
function alongRow(event: KeyboardEvent<HTMLElement>, step: number) {
  if (!step) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const next = items[items.indexOf(document.activeElement as HTMLElement) + step];
  // Past either end the menu handles the key, including closing a submenu.
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}
/** The quick reactions and "More emoji", for the inside of a `chat-reaction-picker` menu. */
export function ReactionBar({
  onPick,
  onMore,
}: {
  onPick: (emoji: string) => void;
  /** Opens the full picker, once the menu has let go of the focus. */
  onMore: () => void;
}) {
  const horizontal = useHorizontalStep();
  return (
    <div
      className="chat-reaction-bar"
      role="none"
      onKeyDown={(event) => alongRow(event, horizontal(event.key))}
    >
      <EmojiChoices emoji={REACTION_EMOJI} verb="React with" onPick={onPick} />
      <DropdownMenuItem aria-label="More emoji" className="chat-reaction-plus" onSelect={onMore}>
        <Plus size={18} aria-hidden="true" />
      </DropdownMenuItem>
    </div>
  );
}

const load = () => import("./emoji-picker");
/** Offline, the picker may not have been fetched yet: that must not take the conversation down. */
class PickerBoundary extends Component<
  { children: ReactNode; retry: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="chat-emoji-failed">
        <p role="alert">Couldn't load the emoji. Check your connection.</p>
        <Button size="sm" variant="outline" onClick={this.props.retry}>
          Try again
        </Button>
      </div>
    );
  }
}
/** The full picker with every emoji, fetched when it is first shown. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  // A `lazy` component keeps its failure, so each try has one of its own.
  const [attempt, setAttempt] = useState(() => ({ Picker: lazy(load), number: 0 }));
  const { Picker, number } = attempt;
  return (
    <PickerBoundary
      key={number}
      retry={() => setAttempt({ Picker: lazy(load), number: number + 1 })}
    >
      <Suspense
        fallback={
          <div className="chat-emoji-picker">
            <LoadingSkeleton preset="list" label="Loading emoji" />
          </div>
        }
      >
        <Picker onPick={onPick} />
      </Suspense>
    </PickerBoundary>
  );
}
/**
 * The full picker beside what it belongs to, or as a sheet from the bottom on a phone. `anchor` is
 * where it is drawn and, unless `onClosed` puts it elsewhere, where the focus goes afterwards.
 */
export function EmojiPopover({
  open,
  onOpenChange,
  anchor,
  title,
  side = "bottom",
  align = "end",
  toggle = false,
  onPick,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RefObject<HTMLElement | null>;
  /** Its name for a screen reader, and its heading on a phone: "Add reaction". */
  title: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
  /** Pressing `anchor` closes the picker itself, so a press there must not do it as well. */
  toggle?: boolean;
  onPick: (emoji: string) => void;
  /** Where the focus goes once the picker is gone; `picked` says whether an emoji was chosen. */
  onClosed?: (picked: boolean) => void;
}) {
  const phone = useMedia(PHONE);
  const picked = useRef(false);
  const left = useRef(false);
  const pick = (emoji: string) => {
    picked.current = true;
    onPick(emoji);
    onOpenChange(false);
  };
  const closed = (event: Event) => {
    event.preventDefault();
    const chosen = picked.current;
    const elsewhere = left.current;
    picked.current = false;
    left.current = false;
    // Whoever pressed something else is there already.
    if (elsewhere && !chosen) return;
    if (onClosed) onClosed(chosen);
    else anchor.current?.focus();
  };
  if (phone)
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="chat-emoji-sheet"
          aria-describedby={undefined}
          onCloseAutoFocus={closed}
        >
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
          <EmojiPicker onPick={pick} />
        </SheetContent>
      </Sheet>
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor virtualRef={anchor as RefObject<HTMLElement>} />
      <PopoverContent
        side={side}
        align={align}
        collisionPadding={8}
        className="chat-emoji-popover"
        aria-label={title}
        // The picker puts the focus in its search box itself, also when it arrives late.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        onInteractOutside={(event) => {
          if (toggle && anchor.current?.contains(event.target as Node)) event.preventDefault();
          else left.current = true;
        }}
        onCloseAutoFocus={closed}
      >
        <EmojiPicker onPick={pick} />
      </PopoverContent>
    </Popover>
  );
}
/** The composer's emoji button. `onClosed` runs once an emoji was chosen, to put the cursor back. */
export function EmojiButton({
  disabled,
  onPick,
  onClosed,
}: {
  disabled: boolean;
  onPick: (emoji: string) => void;
  onClosed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton
        ref={button}
        label="Insert emoji"
        variant="ghost"
        className="chat-emoji-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((shown) => !shown)}
      >
        <SmilePlus size={18} aria-hidden="true" />
      </IconButton>
      <EmojiPopover
        open={open}
        onOpenChange={setOpen}
        anchor={button}
        title="Insert emoji"
        side="top"
        align="start"
        toggle
        onPick={onPick}
        // Closing it without a choice leaves the focus on its button, as any menu does.
        onClosed={(picked) => (picked ? onClosed() : button.current?.focus())}
      />
    </>
  );
}
