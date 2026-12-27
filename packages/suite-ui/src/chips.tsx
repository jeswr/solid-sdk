// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ChipKind,
  type ChipRef,
  chipIri,
  chipQuery,
  chipText,
  type ResolvedChip,
  textChips,
} from "@jeswr/suite-sdk/chips/core";
import {
  Calendar,
  CheckSquare,
  ClipboardList,
  File,
  FileText,
  Link,
  Lock,
  Mail,
  MapPin,
  Presentation,
  Sheet,
  StickyNote,
  User,
} from "lucide-react";
import {
  type ComponentProps,
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "./components/ui/button.js";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./components/ui/hover-card.js";
import { Input } from "./components/ui/input.js";
import { Textarea } from "./components/ui/textarea.js";

const icons = {
  person: User,
  file: File,
  doc: FileText,
  sheet: Sheet,
  presentation: Presentation,
  form: ClipboardList,
  email: Mail,
  note: StickyNote,
  event: Calendar,
  task: CheckSquare,
  place: MapPin,
  link: Link,
  lock: Lock,
};
const kindNames: Record<ChipKind, string> = {
  person: "Person",
  file: "File",
  doc: "Document",
  sheet: "Spreadsheet",
  presentation: "Presentation",
  form: "Form",
  email: "Email",
  note: "Note",
  event: "Event",
  task: "Task",
  place: "Place",
  link: "Link",
};

export function Chip({
  reference,
  resolve,
  href = reference.iri,
  resolveOnMount = false,
  selected = false,
  onSelect,
  onRemove,
}: {
  reference: ChipRef;
  resolve?: ((ref: ChipRef) => Promise<ResolvedChip>) | undefined;
  href?: string;
  resolveOnMount?: boolean;
  /** Whether the surrounding editor has this item selected. Its card closes when that ends. */
  selected?: boolean;
  /**
   * For a chip inside an editor. While the text can be edited, select the item, focus the editor
   * and return true: a click then shows the card, whose link opens the item. Return false while
   * the text is only read, and a click opens the item. Also gives focus back from the card.
   */
  onSelect?: (() => boolean) | undefined;
  /** Takes the link out of the text. Offered once the item is known to be gone. */
  onRemove?: (() => void) | undefined;
}) {
  const [live, setLive] = useState<ResolvedChip>();
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLAnchorElement>(null);
  const cardLink = useRef<HTMLAnchorElement>(null);
  const focusCard = useRef(false);
  /** Closed by a key: a pointer already resting on the item must not bring the card back. */
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dismissed = useRef(false);
  useEffect(() => (selected ? () => setOpen(false) : undefined), [selected]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Clear metadata when the resource or session resolver changes.
  useEffect(() => {
    setLive(undefined);
  }, [reference, resolve]);
  useEffect(() => {
    let active = true;
    if (resolve && chipIri(reference.iri) && (resolveOnMount || open))
      void resolve(reference)
        .then((value) => {
          if (active) setLive(value);
        })
        .catch(() => {
          if (active) setLive({ ...reference, readable: false, icon: "lock" });
        });
    return () => {
      active = false;
    };
  }, [reference, resolve, resolveOnMount, open]);
  const label = live?.label ?? reference.label;
  const Icon = icons[live?.icon ?? reference.kind] ?? icons.link;
  if (!chipIri(reference.iri)) return <span>{label}</span>;
  const target = live?.readable === false ? reference.iri : href;
  const dialog = onSelect && chip.current?.closest<HTMLElement>('[role="dialog"]');
  return (
    <HoverCard
      open={open}
      onOpenChange={(next) => {
        if (!next || !dismissed.current) setOpen(next);
      }}
      openDelay={250}
      closeDelay={200}
    >
      <HoverCardTrigger asChild>
        <a
          ref={chip}
          className="suite-chip"
          data-unreadable={live?.readable === false ? "true" : undefined}
          href={target}
          data-chip=""
          data-chip-kind={reference.kind}
          data-chip-label={reference.label}
          data-selected={selected ? "" : undefined}
          rel="noopener noreferrer"
          onPointerEnter={() => {
            dismissed.current = false;
          }}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            if (!onSelect?.()) return;
            event.preventDefault();
            clearTimeout(closing.current);
            setOpen(true);
            // No pointer was used: take the keyboard to the card's link, now or once it is drawn.
            if (event.detail !== 0) return;
            if (cardLink.current) cardLink.current.focus();
            else focusCard.current = true;
          }}
          // Focus decides at once here; the hover card's own timers would undo it a moment later.
          onFocus={(event) => {
            event.preventDefault();
            setOpen(true);
          }}
          onBlur={(event) => {
            event.preventDefault();
            if (
              !(event.relatedTarget instanceof Element) ||
              !event.relatedTarget.closest(".suite-chip-card")
            )
              // Not before focus has arrived: a dialog that sees a node go while focus is between
              // two controls takes it back to its top, and Tab could never pass this item.
              closing.current = setTimeout(() => {
                if (document.activeElement !== chip.current) setOpen(false);
              });
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
        >
          <Icon size={14} aria-hidden="true" />
          {label}
        </a>
      </HoverCardTrigger>
      <HoverCardContent
        className="suite-chip-card"
        // A dialog keeps focus inside itself, so the card of an item in one has to be there too,
        // clear of the edges where the dialog would cut it off.
        container={dialog}
        collisionBoundary={dialog ?? []}
        collisionPadding={8}
        onFocusCapture={() => setOpen(true)}
        onEscapeKeyDown={(event) => {
          // Escape closes the card and nothing else: editors have their own use for it.
          event.stopPropagation();
          dismissed.current = true;
          if (document.activeElement === cardLink.current) onSelect?.();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Tab" || !onSelect?.()) return;
          event.preventDefault();
          dismissed.current = true;
          setOpen(false);
        }}
      >
        <strong>{label}</strong>
        <p>
          {live?.readable === false
            ? live.gone
              ? "Deleted, or not shared with you"
              : "Private or unavailable"
            : kindNames[live?.kind ?? reference.kind]}
        </p>
        {live?.owner && <p>Owner: {live.owner}</p>}
        <a
          ref={(node) => {
            cardLink.current = node;
            if (!node || !focusCard.current) return;
            focusCard.current = false;
            node.focus({ preventScroll: true });
          }}
          href={target}
          rel="noopener noreferrer"
        >
          Open {label}
        </a>
        {live?.gone && onRemove && (
          <Button size="sm" variant="outline" onClick={onRemove}>
            Remove link
          </Button>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

/** Finds what may be linked. `early` hears what was found while the search is still going on. */
export type ChipSearch = (
  query: string,
  signal: AbortSignal,
  early?: (refs: ChipRef[]) => void,
) => Promise<ChipRef[]>;

/** A focused combobox keeps the editor's captured insertion range stable while searching. */
export function ChipPicker({
  search,
  initialQuery = "",
  onChoose,
  onClose,
}: {
  search: ChipSearch;
  initialQuery?: string;
  onChoose: (ref: ChipRef) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState<ChipRef[]>([]);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState("Searching…");
  /** The item that Enter would take, which stays the one when more are found. */
  const current = useRef<string>(undefined);
  current.current = items[active]?.iri;
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    setItems([]);
    setActive(0);
    setStatus("Searching…");
    const show = (refs: ChipRef[]) => {
      setItems(refs);
      setActive(
        Math.max(
          0,
          refs.findIndex(({ iri }) => iri === current.current),
        ),
      );
    };
    const timer = setTimeout(() => {
      void search(query, abort.signal, (refs) => {
        if (!abort.signal.aborted) show(refs);
      })
        .then((refs) => {
          if (abort.signal.aborted) return;
          show(refs);
          setStatus(refs.length ? "" : "No matches");
        })
        .catch(() => {
          if (!abort.signal.aborted) setStatus("Couldn't search. Try again.");
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, search]);
  return (
    <div
      className="suite-chip-picker"
      role="dialog"
      aria-label="Insert a mention"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onClose();
      }}
    >
      <Input
        ref={input}
        role="combobox"
        aria-label="Mention a person or resource"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={items[active] ? `${id}-${active}` : undefined}
        value={query}
        placeholder="Search people, files, events…"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" || event.key === "Tab") {
            if (event.key === "Escape") event.preventDefault();
            event.stopPropagation();
            onClose(event.key === "Escape");
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setActive((value) =>
              items.length
                ? (value + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
                : 0,
            );
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (items[active]) onChoose(items[active]);
          }
        }}
      />
      <div role="listbox" id={`${id}-list`} aria-label="Mention suggestions">
        {items.map((ref, index) => {
          const Icon = icons[ref.kind] ?? icons.link;
          return (
            <button
              type="button"
              tabIndex={-1}
              key={ref.iri}
              role="option"
              aria-label={`${ref.label} (${kindNames[ref.kind].toLowerCase()})`}
              id={`${id}-${index}`}
              aria-selected={active === index}
              onMouseMove={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onChoose(ref)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{ref.label}</span>
              <small>{kindNames[ref.kind].toLowerCase()}</small>
            </button>
          );
        })}
      </div>
      {status && <p role="status">{status}</p>}
    </div>
  );
}

const GAP = 8;
/** Room for the search box and a useful part of the list. */
const ROOM = 320;

/**
 * Puts the picker under the words it is for, or over them where there is more room, and inside
 * both the part of the window that can be seen and the dialog that would cut it off.
 */
function placeBeside(node: HTMLElement, words: DOMRect, dialog: DOMRect | undefined) {
  const view = window.visualViewport;
  const seen = {
    top: view?.offsetTop ?? 0,
    left: view?.offsetLeft ?? 0,
    width: view?.width ?? window.innerWidth,
    height: view?.height ?? window.innerHeight,
  };
  const top = Math.max(seen.top, dialog?.top ?? 0) + GAP;
  const left = Math.max(seen.left, dialog?.left ?? 0) + GAP;
  const right = Math.min(seen.left + seen.width, dialog?.right ?? Number.POSITIVE_INFINITY) - GAP;
  const bottom = Math.min(seen.top + seen.height, dialog?.bottom ?? Number.POSITIVE_INFINITY) - GAP;
  // Words scrolled out of sight still leave the picker in it.
  const under = Math.min(Math.max(words.bottom + GAP / 2, top), bottom);
  const over = Math.max(Math.min(words.top - GAP / 2, bottom), top);
  const below = bottom - under >= ROOM || bottom - under >= over - top;
  const { style } = node;
  style.bottom = "auto";
  style.left = "0px";
  style.top = "0px";
  style.maxHeight = `${below ? bottom - under : over - top}px`;
  // Zero is the window's corner, or that of a dialog which moves what is fixed inside it.
  const { x, y, width, height } = node.getBoundingClientRect();
  style.left = `${Math.max(left, Math.min(words.left, right - width)) - x}px`;
  style.top = `${(below ? under : over - height) - y}px`;
}

/** Where the character at `index` is drawn, from the outer corner of the field. */
export function caretPoint(
  field: HTMLTextAreaElement,
  index: number,
): { x: number; y: number; height: number } {
  const style = getComputedStyle(field);
  const copy = document.createElement("div");
  for (const property of [
    "padding",
    "border",
    "font",
    "letterSpacing",
    "wordSpacing",
    "lineHeight",
    "textAlign",
    "textIndent",
    "textTransform",
    "tabSize",
    "direction",
  ] as const)
    copy.style[property] = style[property];
  const borders =
    (Number.parseFloat(style.borderLeftWidth) || 0) +
    (Number.parseFloat(style.borderRightWidth) || 0);
  Object.assign(copy.style, {
    position: "absolute",
    top: "0",
    left: "0",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    boxSizing: "border-box",
    // A scrollbar takes its width from the text.
    width: `${field.clientWidth + borders}px`,
  });
  copy.textContent = field.value.slice(0, index);
  const mark = document.createElement("span");
  mark.textContent = "@";
  copy.append(mark);
  document.body.append(copy);
  const point = {
    x: mark.offsetLeft + field.clientLeft,
    y: mark.offsetTop + field.clientTop - field.scrollTop,
    height: mark.offsetHeight,
  };
  copy.remove();
  return point;
}

/** Where the character at `index` is on the screen; the field's edge if it is scrolled away. */
function caretRect(field: HTMLTextAreaElement, index: number): DOMRect | undefined {
  if (!field.isConnected) return undefined;
  const box = field.getBoundingClientRect();
  const { x, y, height } = caretPoint(field, index);
  const within = (at: number) => box.top + Math.min(Math.max(at, 0), box.height);
  const top = within(y);
  return new DOMRect(box.left + x, top, 0, within(y + height) - top);
}

/** Remembers the text cursor as it is now, to say later where it is on the screen. */
function currentCaret(): () => DOMRect | undefined {
  const field = document.activeElement;
  if (field instanceof HTMLTextAreaElement) {
    const at = field.selectionStart;
    return () => caretRect(field, at);
  }
  const selection = document.getSelection();
  if (!field?.closest("[contenteditable]") || !selection?.rangeCount) return () => undefined;
  const cursor = selection.getRangeAt(0).cloneRange();
  cursor.collapse(false);
  return () => {
    const { startContainer: node } = cursor;
    if (!node.isConnected) return undefined;
    // An empty line has no text to measure, so its own box stands in for it.
    const drawn = cursor.getClientRects?.()[0];
    return drawn ?? (node instanceof Element ? node : node.parentElement)?.getBoundingClientRect();
  };
}

/** Shared portal positioning for text and rich-text composers. */
export function ChipPickerAnchor({
  children,
  beside,
}: {
  children: ReactNode;
  /** Where the words being completed are. Without it the picker opens at the text cursor. */
  beside?: (() => DOMRect | undefined) | undefined;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  // Read before the picker's own search box takes the focus.
  const [caret] = useState(currentCaret);
  const words = useRef(beside);
  words.current = beside;
  // A dialog keeps focus and clicks inside itself, so a picker for its text has to be there too.
  const [host] = useState(
    () => document.activeElement?.closest<HTMLElement>('[role="dialog"]') ?? document.body,
  );
  useLayoutEffect(() => {
    const node = anchor.current;
    if (!node) return;
    const place = () => {
      const at = words.current?.() ?? caret();
      if (at)
        placeBeside(node, at, host === document.body ? undefined : host.getBoundingClientRect());
    };
    const scrolled = (event: Event) => {
      if (!(event.target instanceof Node) || !node.contains(event.target)) place();
    };
    place();
    // The list grows as results come in.
    const grown = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    grown?.observe(node);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", scrolled, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      grown?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", scrolled, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [host, caret]);
  return createPortal(
    <div
      ref={anchor}
      className="suite-chip-picker-anchor"
      style={{ position: "fixed", bottom: "var(--space-4)", left: "var(--space-4)", zIndex: 100 }}
    >
      {children}
    </div>,
    host,
  );
}

export interface ChipRange extends NonNullable<ReturnType<typeof chipQuery>> {
  /** The list was asked for from a menu, so it opens even where an "@" was dismissed. */
  asked?: boolean;
}
export interface ChipEditorAdapter {
  query(): ChipRange | null;
  subscribe(listener: () => void): () => void;
  focus(): void;
  insert(range: ChipRange, ref: ChipRef): void;
  /** Where the words being completed are on the screen, so that the picker opens beside them. */
  place?(range: ChipRange): DOMRect | undefined;
}
/** Editor-specific transaction access stays in the caller's small adapter. */
export function ChipEditorTools({
  editor,
  search,
}: {
  editor: ChipEditorAdapter | null;
  search: ChipSearch;
}) {
  const [range, setRange] = useState<ChipRange | null>(null);
  const dismissed = useRef<number | null>(null);
  useEffect(() => {
    setRange(null);
    if (!editor) return;
    return editor.subscribe(() => {
      const query = editor.query();
      if (!query) {
        dismissed.current = null;
        return;
      }
      if (query.asked || dismissed.current !== query.from) setRange(query);
    });
  }, [editor]);
  if (!range || !editor) return null;
  return (
    <ChipPickerAnchor beside={editor.place && (() => editor.place?.(range))}>
      <ChipPicker
        initialQuery={range.query}
        search={search}
        onClose={(restoreFocus) => {
          dismissed.current = range.from;
          setRange(null);
          if (restoreFocus) editor.focus();
        }}
        onChoose={(ref) => {
          setRange(null);
          editor.insert(range, ref);
        }}
      />
    </ChipPickerAnchor>
  );
}

/** Adds mentions while preserving the caller's controlled field and blur/save contract. */
export function ChipTextarea({
  value = "",
  onChange,
  onBlur,
  ref: forwardedRef,
  search,
  ...props
}: ComponentProps<"textarea"> & { search: ChipSearch }) {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const dismissed = useRef<number | null>(null);
  const [range, setRange] = useState<ReturnType<typeof chipQuery>>(null);
  const current = String(value);
  return (
    <>
      <Textarea
        {...props}
        value={value}
        ref={(node) => {
          field.current = node;
          if (typeof forwardedRef === "function") forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }}
        onChange={(event) => {
          onChange?.(event);
          const query = chipQuery(event.target.value, event.target.selectionStart);
          if (!query) dismissed.current = null;
          setRange(query && dismissed.current !== query.from ? query : null);
        }}
        onBlur={onBlur}
      />
      {range && (
        <ChipPickerAnchor
          beside={() => (field.current ? caretRect(field.current, range.from) : undefined)}
        >
          <ChipPicker
            initialQuery={range.query}
            search={search}
            onClose={(restoreFocus) => {
              dismissed.current = range.from;
              setRange(null);
              if (restoreFocus) field.current?.focus();
            }}
            onChoose={(reference) => {
              const node = field.current;
              setRange(null);
              if (!node || node.disabled || node.readOnly) return;
              const next = `${current.slice(0, range.from)}${chipText(reference)} ${current.slice(range.to)}`;
              Object.getOwnPropertyDescriptor(
                window.HTMLTextAreaElement.prototype,
                "value",
              )?.set?.call(node, next);
              node.dispatchEvent(new Event("input", { bubbles: true }));
              node.dispatchEvent(new Event("change", { bubbles: true }));
              node.focus();
            }}
          />
        </ChipPickerAnchor>
      )}
    </>
  );
}

/** Render plain composers' structured links without duplicating their parsing in applications. */
export function ChipText({
  text,
  plain = (value: string) => value,
  renderChip = (reference: ChipRef) => <Chip reference={reference} />,
}: {
  text: string;
  plain?: ((value: string) => ReactNode) | undefined;
  renderChip?: (reference: ChipRef) => ReactNode;
}) {
  let cursor = 0;
  return (
    <>
      {textChips(text).map(({ ref, from, to }) => {
        const before = text.slice(cursor, from);
        cursor = to;
        return (
          <Fragment key={`${from}:${ref.iri}`}>
            {plain(before)}
            {renderChip(ref)}
          </Fragment>
        );
      })}
      {plain(text.slice(cursor))}
    </>
  );
}
