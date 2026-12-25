// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ChipRef, chipText } from "@jeswr/suite-sdk/chips";
import { Textarea } from "@jeswr/suite-ui";
import { ChipPicker } from "@jeswr/suite-ui/chips";
import {
  type ComponentProps,
  type CSSProperties,
  type RefObject,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useChipSearch } from "@/components/chips";
import { usePodSessionState } from "@/lib/session/pod-session";
import type { Room } from "../lib/client";
import { draftQuery, editDraft, emojiQuery, personLabel, shownDraft } from "../lib/text";
import { useChat } from "../state/chat-context";
import { EmojiSuggestions, type SuggestionKeys } from "./emoji-suggestions";

/** How long the suggestions wait for a member's name that is still being looked up. */
const NAME_WAIT_MS = 400;
const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The other people in a room, by the names Chat shows for them. */
function useMembers(room: Room | undefined): () => Promise<ChipRef[]> {
  const { client, session, blocked } = useChat();
  return useCallback(async () => {
    const people = (room?.members ?? []).filter(
      (webId) => webId !== session.webId && !blocked.ids.has(webId),
    );
    const late = new Promise<undefined>((resolve) => setTimeout(resolve, NAME_WAIT_MS));
    return Promise.all(
      people.map(async (iri) => {
        const known = client.knownName(iri);
        // Whoever keeps a room elsewhere writes its member list: nobody on it is looked up here.
        const name =
          known ?? (room?.remote ? undefined : await Promise.race([client.profile(iri), late]));
        return { iri, kind: "person" as const, label: name || personLabel(iri) };
      }),
    );
  }, [client, session.webId, blocked.ids, room]);
}
/** People in the room first, then other people, then everything else in the suite. */
function useMentionSearch(room: Room | undefined) {
  const state = usePodSessionState();
  const suite = useChipSearch(state.status === "ready" ? state.session : undefined);
  const members = useMembers(room);
  return useCallback(
    async (query: string, signal: AbortSignal): Promise<ChipRef[]> => {
      const wanted = folded(query.trim());
      const here = await members();
      // Nothing typed yet: the people in the room are the answer, without waiting for the rest.
      if (!wanted && here.length) return here;
      const matching = here.filter(({ label }) => folded(label).includes(wanted));
      let others: ChipRef[] = [];
      try {
        others = await suite(query, signal);
      } catch (error) {
        if (!matching.length) throw error;
      }
      const listed = new Set(matching.map(({ iri }) => iri));
      const rest = others.filter(({ iri }) => !listed.has(iri));
      return [
        ...matching,
        ...rest.filter(({ kind }) => kind === "person"),
        ...rest.filter(({ kind }) => kind !== "person"),
      ];
    },
    [members, suite],
  );
}

/** Where the character at `index` is drawn, from the corner of the field. */
function caretPoint(field: HTMLTextAreaElement, index: number): { x: number; y: number } {
  const style = getComputedStyle(field);
  const copy = document.createElement("div");
  for (const property of [
    "boxSizing",
    "width",
    "padding",
    "border",
    "font",
    "letterSpacing",
    "lineHeight",
    "textIndent",
    "tabSize",
  ] as const)
    copy.style[property] = style[property];
  Object.assign(copy.style, {
    position: "absolute",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  copy.textContent = field.value.slice(0, index);
  const mark = document.createElement("span");
  mark.textContent = "@";
  copy.append(mark);
  document.body.append(copy);
  const point = { x: mark.offsetLeft, y: mark.offsetTop - field.scrollTop };
  copy.remove();
  return point;
}

/**
 * The message field: a mention is stored as the link that is sent, and reads "@Bob Meadow" while
 * writing. Typing @ suggests who and what to mention, right above where it was typed, and a colon
 * with the start of a name suggests emoji.
 */
export function MentionField({
  draft,
  onDraft,
  caret,
  room,
  field,
  onKeyDown,
  onBlur,
  onSelect,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  /** The draft as stored. */
  draft: string;
  onDraft: (draft: string) => void;
  /** Where to put the caret once a changed draft shows, for a change made outside the field. */
  caret: RefObject<number | null>;
  /** The conversation, whose members are suggested first. */
  room: Room | undefined;
  field: RefObject<HTMLTextAreaElement | null>;
}) {
  const search = useMentionSearch(room);
  const shown = shownDraft(draft);
  const dismissed = useRef<number | null>(null);
  const [range, setRange] = useState<
    (NonNullable<ReturnType<typeof draftQuery>> & { style: CSSProperties }) | null
  >(null);
  /** Emoji to suggest. The field keeps the focus, so they are gone once the caret is elsewhere. */
  const [naming, setNaming] = useState<
    (NonNullable<ReturnType<typeof emojiQuery>> & { style: CSSProperties }) | null
  >(null);
  const suggestions = useRef<SuggestionKeys>(null);
  const [marked, setMarked] = useState<string>();
  const list = useId();
  const stopNaming = () => {
    setNaming(null);
    setMarked(undefined);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caret moves when the text does
  useLayoutEffect(() => {
    if (caret.current === null || document.activeElement !== field.current) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [shown]);
  const change = (next: string, at: number) => {
    const edited = editDraft(draft, next, at);
    // The field would jump to its end when it shows something other than what was typed.
    if (shownDraft(edited.draft) !== next) caret.current = edited.caret;
    onDraft(edited.draft);
    return edited;
  };
  const place = (node: HTMLTextAreaElement, from: number): CSSProperties => {
    const { x, y } = caretPoint(node, from);
    const above = Math.min(Math.max(y, 0), node.offsetHeight);
    const top = node.closest(".chat-room, .chat-thread")?.getBoundingClientRect().top ?? 0;
    return {
      insetInlineStart: `clamp(0px, ${x}px, calc(100% - 22rem))`,
      insetBlockEnd: `calc(100% - ${above}px + var(--space-1))`,
      maxHeight: `max(10rem, ${Math.round(node.getBoundingClientRect().top + above - top - 8)}px)`,
    };
  };
  const put = (from: number, to: number, text: string) => {
    const node = field.current;
    if (!node || node.disabled || node.readOnly) return;
    const rest = shown.slice(to);
    const start = `${shown.slice(0, from)}${text}${/^\s/.test(rest) ? "" : " "}`;
    node.focus();
    // The field does not show this yet, whatever it reads: its caret would go to the end.
    caret.current = change(start + rest, start.length).caret;
  };
  return (
    <div className="chat-mention-field">
      <Textarea
        {...props}
        aria-autocomplete="list"
        aria-controls={naming && marked ? list : undefined}
        aria-activedescendant={naming ? marked : undefined}
        onKeyDown={(event) => {
          if (naming && !event.nativeEvent.isComposing && suggestions.current?.(event)) {
            event.preventDefault();
            // Escape would close the thread, or give up an edit, too.
            event.stopPropagation();
            return;
          }
          onKeyDown?.(event);
        }}
        onBlur={(event) => {
          stopNaming();
          onBlur?.(event);
        }}
        onSelect={(event) => {
          const { selectionStart, selectionEnd } = event.currentTarget;
          if (naming && (selectionStart !== naming.to || selectionEnd !== naming.to)) stopNaming();
          onSelect?.(event);
        }}
        ref={field}
        value={shown}
        onChange={(event) => {
          const node = event.target;
          const at = node.selectionStart;
          const edited = change(node.value, at);
          const query = draftQuery(edited.draft, edited.caret);
          const name = query ? undefined : emojiQuery(shownDraft(edited.draft), edited.caret);
          if (!query && !name) dismissed.current = null;
          setNaming(
            name && dismissed.current !== name.from
              ? { ...name, style: place(node, name.from) }
              : null,
          );
          setRange(
            query && dismissed.current !== query.from
              ? { ...query, style: place(node, query.from) }
              : null,
          );
        }}
      />
      {range && (
        <div className="suite-chip-picker-anchor chat-mention-picker" style={range.style}>
          <ChipPicker
            initialQuery={range.query}
            search={search}
            onClose={(restoreFocus) => {
              dismissed.current = range.from;
              setRange(null);
              if (restoreFocus) field.current?.focus();
            }}
            onChoose={(reference) => {
              setRange(null);
              put(range.from, range.to, chipText(reference));
            }}
          />
        </div>
      )}
      {naming && (
        <div className="suite-chip-picker-anchor chat-mention-picker" style={naming.style}>
          <EmojiSuggestions
            id={list}
            query={naming.query}
            keys={suggestions}
            onMark={setMarked}
            onClose={() => {
              dismissed.current = naming.from;
              stopNaming();
            }}
            onChoose={(emoji) => {
              stopNaming();
              put(naming.from, naming.to, emoji);
            }}
          />
        </div>
      )}
    </div>
  );
}
