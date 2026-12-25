// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * The reactions on a message: the chips below it, who chose what, and the ways to add one.
 * `useReactions` holds what the parts of one message share; each part takes what it returns.
 */
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@jeswr/suite-ui";
import { SmilePlus } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Message } from "../lib/client";
import { personLabel } from "../lib/text";
import { type ReactionSummary, visibleReactions } from "../lib/timeline";
import { useChat, useChatActions } from "../state/chat-context";
import { ChatAvatar } from "./avatar";
import { useProfile } from "./chat-app";
import { EmojiPopover, ReactionBar } from "./emoji";

/** Names said in one sentence; the list of who reacted has everyone. */
const MAX_NAMES = 10;
/** People shown for one emoji. */
const MAX_PEOPLE = 100;
const HOLD_MS = 500;

export interface Reactions {
  message: Pick<Message, "id" | "reactions">;
  readOnly: boolean;
  /** A change is on its way to the pod. */
  reacting: boolean;
  /** Adds the reader's reaction, or takes it away where it is there already. */
  react(emoji: string): void;
  chips: RefObject<HTMLFieldSetElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  /** Where the full picker is drawn, and the focus afterwards. */
  anchor: RefObject<HTMLElement | null>;
  /** The full picker, or the list of who reacted, when it is open. */
  open: "all" | "people" | undefined;
  setOpen(open: "all" | "people" | undefined): void;
  /** Opens one of them once the menu it is chosen from has closed (see `menuClosed`). */
  openAfterMenu(open: "all" | "people"): void;
  /**
   * For the `onCloseAutoFocus` of a menu that holds `ReactionMenuItems`. True when it has taken
   * the focus from there, so the menu's own handler has nothing left to do.
   */
  menuClosed(event: Event): boolean;
}
/**
 * `fallback` is where the full picker is drawn, and the focus returned to, in a message without an
 * `AddReaction` button: its article.
 */
export function useReactions(
  url: string,
  message: Pick<Message, "id" | "reactions">,
  {
    readOnly = false,
    fallback,
  }: { readOnly?: boolean; fallback?: RefObject<HTMLElement | null> } = {},
): Reactions {
  const actions = useChatActions();
  // A ref guards double submits; chips stay focusable (aria-disabled) so focus is never dropped.
  // IconButton's `disabled` is aria-disabled too, so the picker returns focus to its trigger.
  const busy = useRef(false);
  const [reacting, setReacting] = useState(false);
  const [open, setOpen] = useState<"all" | "people">();
  const next = useRef<"all" | "people">(undefined);
  const chips = useRef<HTMLFieldSetElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const anchor = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return trigger.current ?? fallback?.current ?? null;
      },
    }),
    [fallback],
  );
  const { id, reactions } = message;
  const react = (emoji: string) => {
    if (busy.current || readOnly) return;
    busy.current = true;
    refocus.current = !!chips.current?.contains(document.activeElement);
    setReacting(true);
    void actions
      .react(url, id, emoji)
      .catch(() => {
        refocus.current = false;
        toast.error("Couldn't update reaction");
      })
      .finally(() => {
        busy.current = false;
        setReacting(false);
      });
  };
  // Removing the last reaction of an emoji unmounts the focused chip; keep focus in the message.
  useLayoutEffect(() => {
    // Only the first refresh after a finished write may move focus; a chip that survives that
    // refresh clears the request, so a later poll never steals focus or scrolls the timeline.
    if (!reactions || !refocus.current || busy.current) return;
    refocus.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    anchor.current?.focus();
  }, [reactions, anchor]);
  // Nobody is left to list: a reaction that comes later must not open the list by itself.
  const none = reactions.length === 0;
  useEffect(() => {
    if (none) setOpen((shown) => (shown === "people" ? undefined : shown));
  }, [none]);
  return {
    message,
    readOnly,
    reacting,
    react,
    chips,
    trigger,
    anchor,
    open,
    setOpen,
    openAfterMenu: (chosen) => {
      next.current = chosen;
    },
    menuClosed: (event) => {
      const chosen = next.current;
      if (!chosen) return false;
      next.current = undefined;
      event.preventDefault();
      setOpen(chosen);
      return true;
    },
  };
}

/** People as a sentence names them, the reader as "You". Asks for names when it is shown. */
function useNames(people: readonly string[]): string[] {
  const { client, session } = useChat();
  const [, setLoaded] = useState(0);
  const key = people.join(" ");
  useEffect(() => {
    let active = true;
    for (const webId of key.split(" "))
      if (webId && webId !== session.webId && !client.knownName(webId))
        void client.profile(webId).then(() => active && setLoaded((count) => count + 1));
    return () => {
      active = false;
    };
  }, [client, session.webId, key]);
  return people.map((webId) =>
    webId === session.webId ? "You" : client.knownName(webId) || personLabel(webId),
  );
}
/** "You, Bob and Sam reacted with 👍". */
function WhoReacted({ emoji, people = [], count }: ReactionSummary) {
  const names = useNames(people.slice(0, MAX_NAMES));
  const others = count - names.length;
  if (!names.length) return `${count} ${count === 1 ? "person" : "people"} reacted with ${emoji}`;
  const all = others > 0 ? [...names, `${others} ${others === 1 ? "other" : "others"}`] : names;
  return `${new Intl.ListFormat("en-GB").format(all)} reacted with ${emoji}`;
}

/** The chips below a message, and the list of who reacted. Nothing where nobody has. */
export function ReactionChips({ reactions }: { reactions: Reactions }) {
  const { message, reacting, readOnly, react, chips, open, setOpen } = reactions;
  const { shown, hidden } = visibleReactions(message.reactions);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const release = useCallback(() => clearTimeout(hold.current), []);
  useEffect(() => release, [release]);
  if (!message.reactions.length) return null;
  const who = () => {
    release();
    setOpen("people");
  };
  return (
    <>
      <fieldset ref={chips} className="chat-reactions" aria-label="Reactions">
        <TooltipProvider delayDuration={300}>
          {shown.map((summary) => {
            const { emoji, count, reactedByMe } = summary;
            return (
              <Tooltip key={emoji}>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    className="chat-reaction"
                    aria-pressed={reactedByMe}
                    aria-label={`${emoji} ${count} ${count === 1 ? "reaction" : "reactions"}${reactedByMe ? ", including you" : ""}`}
                    aria-disabled={reacting || readOnly || undefined}
                    // Holding a finger on it says who; the message's own menu stays closed.
                    onPointerDown={(event) => {
                      if (event.pointerType !== "touch") return;
                      event.stopPropagation();
                      release();
                      hold.current = setTimeout(who, HOLD_MS);
                    }}
                    onPointerUp={release}
                    onPointerCancel={release}
                    onPointerLeave={release}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      who();
                    }}
                    onClick={() => {
                      // Letting go after holding is not a tap: the list is open by then.
                      if (open !== "people") react(emoji);
                    }}
                  >
                    <span aria-hidden="true">{emoji}</span> {count}
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="chat-reaction-who">
                  <WhoReacted {...summary} />
                </TooltipContent>
              </Tooltip>
            );
          })}
        </TooltipProvider>
        {hidden > 0 && (
          <Button
            size="sm"
            variant="link"
            className="chat-reaction-more"
            aria-label={`${hidden} more reactions. Show who reacted`}
            onClick={() => setOpen("people")}
          >
            +{hidden} more
          </Button>
        )}
      </fieldset>
      {open === "people" && <WhoReactedDialog reactions={reactions} />}
    </>
  );
}
function Person({ webId, onRemove }: { webId: string; onRemove: (() => void) | undefined }) {
  const { session } = useChat();
  const { displayName } = useProfile(webId);
  const name = displayName || personLabel(webId);
  return (
    <li>
      <ChatAvatar id={webId} name={name} small />
      <span className="chat-reaction-name">{webId === session.webId ? "You" : name}</span>
      {onRemove && (
        <Button size="sm" variant="ghost" onClick={onRemove}>
          Remove
        </Button>
      )}
    </li>
  );
}
function WhoReactedDialog({ reactions }: { reactions: Reactions }) {
  const { session } = useChat();
  const { message, chips, anchor, readOnly, reacting, react, setOpen } = reactions;
  const opener = useRef(document.activeElement as HTMLElement | null);
  return (
    <Dialog open onOpenChange={(open) => !open && setOpen(undefined)}>
      <DialogContent
        className="chat-dialog chat-who-reacted"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const back = opener.current;
          (back?.isConnected && chips.current?.contains(back) ? back : anchor.current)?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Who reacted</DialogTitle>
        </DialogHeader>
        <div className="chat-who-list">
          {[...message.reactions]
            .sort((a, b) => b.count - a.count)
            .map(({ emoji, count, people = [] }) => (
              <section key={emoji} aria-label={`${emoji} ${count}`}>
                <h3>
                  <span>{emoji}</span> {count}
                </h3>
                <ul>
                  {people.slice(0, MAX_PEOPLE).map((webId) => (
                    <Person
                      key={webId}
                      webId={webId}
                      onRemove={
                        webId === session.webId && !readOnly && !reacting
                          ? () => {
                              react(emoji);
                              setOpen(undefined);
                            }
                          : undefined
                      }
                    />
                  ))}
                </ul>
                {count > Math.min(people.length, MAX_PEOPLE) && (
                  <p className="chat-hint">
                    and {count - Math.min(people.length, MAX_PEOPLE)} more
                  </p>
                )}
              </section>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The button that adds a reaction: the quick ones, then every emoji. Draws the full picker. */
export function AddReaction({ reactions }: { reactions: Reactions }) {
  const { reacting, react, trigger, openAfterMenu, menuClosed } = reactions;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={trigger}
            label="Add reaction"
            size="icon-sm"
            variant="ghost"
            disabled={reacting}
          >
            <SmilePlus size={18} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="chat-reaction-picker"
          aria-label="Add reaction"
          onCloseAutoFocus={menuClosed}
        >
          <ReactionBar onPick={react} onMore={() => openAfterMenu("all")} />
        </DropdownMenuContent>
      </DropdownMenu>
      <AllReactions reactions={reactions} />
    </>
  );
}
/** The full picker by itself, for a message without an `AddReaction` button. */
export function AllReactions({ reactions }: { reactions: Reactions }) {
  const { react, anchor, open, setOpen } = reactions;
  return (
    <EmojiPopover
      open={open === "all"}
      onOpenChange={(shown) => setOpen(shown ? "all" : undefined)}
      anchor={anchor}
      title="Add reaction"
      onPick={react}
    />
  );
}
/** "Add reaction" and "Who reacted" for a message's menu. Pass `menuClosed` to that menu. */
export function ReactionMenuItems({
  reactions,
  picker = true,
}: {
  reactions: Reactions;
  /** False in a menu that already shows the quick reactions. */
  picker?: boolean;
}) {
  const { message, readOnly, reacting, react, openAfterMenu } = reactions;
  return (
    <>
      {picker && !readOnly && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={reacting}>Add reaction</DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent className="chat-reaction-picker" aria-label="Add reaction">
              <ReactionBar onPick={react} onMore={() => openAfterMenu("all")} />
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      )}
      {message.reactions.length > 0 && (
        <DropdownMenuItem onSelect={() => openAfterMenu("people")}>Who reacted</DropdownMenuItem>
      )}
    </>
  );
}
