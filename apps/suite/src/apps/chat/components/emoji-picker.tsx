// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/**
 * Every emoji, by category, with a search box. The search box keeps the focus: the arrow keys move
 * a mark through the grid and Enter chooses, so nobody has to leave the keyboard to find one.
 * Loaded on demand by `emoji.tsx`: the list of emoji is large.
 */
import {
  Apple,
  Clock3,
  Dumbbell,
  Flag,
  Hand,
  Heart,
  Leaf,
  Lightbulb,
  type LucideIcon,
  Plane,
  Search,
  Smile,
} from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TOUCH, useMedia } from "@/apps/drive/state/media";
import { useHorizontalStep } from "@/lib/horizontal-step";
import {
  applyTone,
  type Emoji,
  type EmojiGroup,
  emojiGroups,
  SKIN_TONES,
  type SkinTone,
  searchEmoji,
} from "../lib/emoji";
import { useChat } from "../state/chat-context";
import { rememberEmoji, useEmojiChoice } from "../state/emoji-choice";

const ICONS: Readonly<Record<string, LucideIcon>> = {
  "Recently used": Clock3,
  Smileys: Smile,
  People: Hand,
  Nature: Leaf,
  Food: Apple,
  Travel: Plane,
  Activities: Dumbbell,
  Objects: Lightbulb,
  Symbols: Heart,
  Flags: Flag,
};
/** The width of one emoji: big enough for a mouse, or for a finger. */
const CELL = { mouse: 40, touch: 44 };
/** Before the picker has been measured. */
const COLUMNS = 8;
/** Found emoji shown at most: past these, another word is quicker than reading on. */
const MAX_FOUND = 200;

/** Where an emoji is: its section, and its place in it. */
interface Place {
  section: number;
  index: number;
}
const Section = memo(function Section({
  id,
  number,
  group: { label, emoji },
  columns,
  tone,
  active,
}: {
  id: string;
  number: number;
  group: EmojiGroup;
  columns: number;
  tone: SkinTone;
  /** The marked emoji, when it is in this section. */
  active: number | undefined;
}) {
  const rows: Emoji[][] = [];
  for (let start = 0; start < emoji.length; start += columns)
    rows.push(emoji.slice(start, start + columns) as Emoji[]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a grid of buttons, not a table of data
    <div role="rowgroup" aria-label={label} className="chat-emoji-section" data-section={number}>
      <div className="chat-emoji-heading" aria-hidden="true">
        {label}
      </div>
      {rows.map((row, line) => (
        // biome-ignore lint/a11y/useSemanticElements: a grid of buttons, not a table of data
        // biome-ignore lint/a11y/useFocusableInteractive: the search box keeps the focus and points here
        <div
          role="row"
          // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place in the list
          key={line}
          className="chat-emoji-row"
          style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}
        >
          {row.map((item, column) => {
            const index = line * columns + column;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a grid of buttons, not a table of data
              <button
                type="button"
                role="gridcell"
                key={item.emoji}
                id={`${id}-${number}-${index}`}
                tabIndex={-1}
                className="chat-emoji-cell"
                aria-label={item.name}
                aria-selected={active === index}
                data-index={index}
              >
                {item.toned ? applyTone(item.emoji, tone) : item.emoji}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
});

export default function EmojiPicker({
  onPick,
}: {
  /** Called with the emoji chosen, in the person's skin tone. The caller closes the picker. */
  onPick: (emoji: string) => void;
}) {
  const { session } = useChat();
  const horizontal = useHorizontalStep();
  const { recent, tone: savedTone, setTone } = useEmojiChoice(session.webId);
  const tone = savedTone as SkinTone;
  const touch = useMedia(TOUCH);
  const id = useId();
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<Place>();
  const [columns, setColumns] = useState(COLUMNS);
  const [current, setCurrent] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  // The emoji used last as they were on opening: choosing one must not move the others.
  const [lately] = useState(recent);
  const every = useMemo(() => {
    const groups = emojiGroups();
    const known = new Map(groups.flatMap(({ emoji }) => emoji).map((item) => [item.emoji, item]));
    const used = lately.flatMap((emoji) => known.get(emoji) ?? []);
    return used.length ? [{ label: "Recently used", emoji: used }, ...groups] : groups;
  }, [lately]);
  // The first emoji are there at once, the others a moment later.
  const browsed = useDeferredValue(every, every.slice(0, 2));
  const searching = query.trim() !== "";
  const found = useMemo(() => searchEmoji(query).slice(0, MAX_FOUND), [query]);
  const sections: readonly EmojiGroup[] = searching
    ? found.length
      ? [{ label: "Found", emoji: found }]
      : []
    : browsed;
  // Enter chooses the closest match, so the first one found is marked from the start.
  const active = place ?? (searching && found.length ? { section: 0, index: 0 } : undefined);
  const marked = active && sections[active.section]?.emoji[active.index];

  useEffect(() => {
    // On a phone the keyboard would cover the emoji: it opens when the search box is tapped.
    if (!touch) search.current?.focus();
  }, [touch]);
  useLayoutEffect(() => {
    const node = grid.current;
    if (!node) return;
    const measure = () => {
      const cell = touch ? CELL.touch : CELL.mouse;
      if (node.clientWidth) setColumns(Math.max(4, Math.floor(node.clientWidth / cell)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [touch]);
  const cell = ({ section, index }: Place) => document.getElementById(`${id}-${section}-${index}`);

  const go = (next: Place) => {
    setPlace(next);
    cell(next)?.scrollIntoView?.({ block: "nearest" });
  };
  const choose = (item: Emoji) => {
    rememberEmoji(session.webId, item.emoji);
    onPick(item.toned ? applyTone(item.emoji, tone) : item.emoji);
  };
  const vertical = (from: Place, step: 1 | -1): Place | undefined => {
    const size = sections[from.section]?.emoji.length ?? 0;
    const column = from.index % columns;
    const next = from.index + step * columns;
    if (next >= 0 && next < size) return { section: from.section, index: next };
    // The last row may be shorter: its last emoji is the one below.
    if (step === 1 && Math.floor(next / columns) <= Math.floor((size - 1) / columns))
      return { section: from.section, index: size - 1 };
    const section = from.section + step;
    const other = sections[section]?.emoji.length;
    if (!other) return undefined;
    const start = step === 1 ? 0 : Math.floor((other - 1) / columns) * columns;
    return { section, index: Math.min(other - 1, start + column) };
  };
  const sideways = (from: Place, step: 1 | -1): Place | undefined => {
    const next = from.index + step;
    if (next >= 0 && next < (sections[from.section]?.emoji.length ?? 0))
      return { section: from.section, index: next };
    const other = sections[from.section + step]?.emoji.length;
    return other ? { section: from.section + step, index: step === 1 ? 0 : other - 1 } : undefined;
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const first = sections.length ? { section: 0, index: 0 } : undefined;
    let next: Place | undefined;
    if (event.key === "Enter") {
      event.preventDefault();
      if (marked) choose(marked);
      return;
    }
    if (event.key === "ArrowDown") next = active ? vertical(active, 1) : first;
    else if (event.key === "ArrowUp") {
      if (!active) return;
      next = vertical(active, -1);
      // Up from the first row goes back to the words typed.
      if (!next) setPlace(undefined);
    } else {
      // While there are words to edit, the sideways arrows are theirs until Down has been pressed.
      const step = horizontal(event.key);
      if (!step || (query && !place)) return;
      next = active ? sideways(active, step) : step === 1 ? first : undefined;
    }
    event.preventDefault();
    if (next) go(next);
  };
  const jump = (section: number) => {
    setQuery("");
    setCurrent(section);
    setPlace(touch ? undefined : { section, index: 0 });
    if (!touch) search.current?.focus();
    requestAnimationFrame(() => {
      const node = grid.current;
      const target = node?.querySelector<HTMLElement>(`[data-section="${section}"]`);
      if (node && target) node.scrollTop = target.offsetTop;
    });
  };
  const at = (target: EventTarget): Place | undefined => {
    const button = target instanceof Element && target.closest<HTMLElement>("[data-index]");
    return button
      ? {
          section: Number(button.closest<HTMLElement>("[data-section]")?.dataset.section),
          index: Number(button.dataset.index),
        }
      : undefined;
  };
  return (
    <div className="chat-emoji-picker">
      <div className="chat-emoji-search">
        <Search size={16} aria-hidden="true" />
        <input
          ref={search}
          type="text"
          role="combobox"
          aria-label="Search emoji"
          aria-expanded="true"
          aria-haspopup="grid"
          aria-controls={`${id}-grid`}
          aria-autocomplete="list"
          aria-activedescendant={
            marked && active ? `${id}-${active.section}-${active.index}` : undefined
          }
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="done"
          maxLength={50}
          placeholder="Search emoji"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPlace(undefined);
            if (grid.current) grid.current.scrollTop = 0;
          }}
          onKeyDown={keys}
        />
      </div>
      {!searching && (
        <div
          className="chat-emoji-tabs"
          role="toolbar"
          aria-label="Emoji categories"
          onKeyDown={(event) => {
            const step = horizontal(event.key);
            if (!step) return;
            event.preventDefault();
            const buttons = [...event.currentTarget.querySelectorAll("button")];
            const from = buttons.indexOf(event.target as HTMLButtonElement);
            buttons[(from + step + buttons.length) % buttons.length]?.focus();
          }}
        >
          {every.map(({ label }, section) => {
            const Icon = ICONS[label] as LucideIcon;
            return (
              <button
                type="button"
                key={label}
                aria-label={label}
                title={label}
                aria-current={current === section || undefined}
                tabIndex={current === section ? 0 : -1}
                onClick={() => jump(section)}
              >
                <Icon size={18} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a grid of buttons, not a table of data */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the search box has the keys */}
      <div
        ref={grid}
        id={`${id}-grid`}
        role="grid"
        aria-label="Emoji"
        className="chat-emoji-grid"
        // A click must not take the focus from the search box, nor close a phone's keyboard.
        onMouseDown={(event) => event.preventDefault()}
        // Not when the list moves under a mouse that rests, as it does for the arrow keys.
        onMouseMove={(event) => {
          if (touch || !(event.movementX || event.movementY)) return;
          const over = at(event.target);
          if (over && (over.section !== place?.section || over.index !== place.index))
            setPlace(over);
        }}
        onClick={(event) => {
          const { section, index } = at(event.target) ?? {};
          const item = section !== undefined && sections[section]?.emoji[index as number];
          if (item) choose(item);
        }}
        onScroll={(event) => {
          if (searching) return;
          const { scrollTop, children } = event.currentTarget;
          const above = [...children].findLastIndex(
            (node) => (node as HTMLElement).offsetTop <= scrollTop + 8,
          );
          setCurrent(Math.max(0, above));
        }}
      >
        {sections.map((group, number) => (
          <Section
            key={group.label}
            id={id}
            number={number}
            group={group}
            columns={columns}
            tone={tone}
            active={active?.section === number ? active.index : undefined}
          />
        ))}
      </div>
      <p className={searching && !found.length ? "chat-emoji-none" : "sr-only"} role="status">
        {!searching
          ? ""
          : found.length
            ? `${found.length} emoji found`
            : "No emoji found. Try another word."}
      </p>
      <div className="chat-emoji-foot">
        <span className="chat-emoji-name" aria-hidden="true">
          {marked ? (
            <>
              <span>{marked.toned ? applyTone(marked.emoji, tone) : marked.emoji}</span>
              {marked.name}
            </>
          ) : (
            "Choose an emoji"
          )}
        </span>
        <fieldset className="chat-emoji-tones">
          <legend className="sr-only">Skin tone</legend>
          {SKIN_TONES.map(({ tone: value, name }) => (
            <label key={value} title={`${name} skin tone`}>
              <input
                type="radio"
                name={`${id}-tone`}
                checked={tone === value}
                onChange={() => setTone(value)}
                aria-label={name}
              />
              <span aria-hidden="true">{applyTone("✋", value)}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </div>
  );
}
