// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { CheckCircle2, Heart, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { encodeRef } from "@/lib/refs";
import { returnTo } from "../lib/browser/last-viewed";
import type { StoredAlbum } from "../lib/data/albums";
import { changeMembers, coverAlbum, orderAlbum } from "../lib/data/albums";
import type { LibraryPhoto } from "../lib/data/library";
import { dayOf } from "../lib/library/dates";
import {
  DAY_HEADER,
  type FlowDay,
  type FlowSection,
  type FlowTile,
  flowBoxes,
  layoutFlow,
  SECTION_HEADER,
  verticalNeighbour,
} from "../lib/library/flow";
import { getOrientationTransform } from "../lib/library/orientation";
import { usePhotos } from "../state/photos-context";
import { openPhoto, useViewing } from "./address";
import { DateScrubber } from "./date-scrubber";
import { PhotoImage } from "./photo-image";
import { useDateLabels } from "./use-date-labels";
import { type Sweep, useSweep } from "./use-sweep";
import { useViewport } from "./use-viewport";
import { mediaLabel, VideoBadge } from "./video-badge";

export type Density = "comfortable" | "compact";

/** The address of a photo's page; `from` is the collection to browse and return to. */
export function photoHref(ref: string, from: string) {
  return `/photos/p/${encodeRef(ref)}?from=${encodeURIComponent(from)}`;
}
export function photoRatio({ exif }: LibraryPhoto): number {
  try {
    return getOrientationTransform(
      exif.pixelWidth ?? 3,
      exif.pixelHeight ?? 2,
      exif.orientation ?? 1,
    ).aspectRatio;
  } catch {
    return 1.5;
  }
}
function spacing(width: number, density: Density) {
  const compact = density === "compact";
  if (width < 620) return { rowHeight: 120, gap: 2, columns: compact ? 5 : 3 };
  return compact
    ? { rowHeight: Math.min(160, Math.max(112, width / 11)), gap: 4 }
    : { rowHeight: Math.min(300, Math.max(176, width / 5.6)), gap: 6 };
}

export function PhotoGrid({
  photos,
  from,
  grouped = true,
  selecting,
  selected,
  onSelection,
  album,
  density = "comfortable",
  onOpen,
  favourites,
  landing,
}: {
  photos: LibraryPhoto[];
  from: string;
  grouped?: boolean;
  selecting: boolean;
  selected: Set<string>;
  onSelection?: ((refs: Set<string>) => void) | undefined;
  /** An album of the person's own, whose order and cover can be changed here. */
  album?: StoredAlbum | undefined;
  density?: Density;
  /** Show a photo here instead of going to its page. */
  onOpen?: (ref: string) => void;
  favourites?: readonly string[];
  /** Moves the focus to this photo, e.g. after the one before it was deleted. */
  landing?: { readonly ref: string | undefined } | undefined;
}) {
  const state = usePhotos();
  const root = useRef<HTMLDivElement>(null);
  const { viewport, scroller } = useViewport(root);
  const [focused, setFocused] = useState<string>();
  /** A photo that the keyboard reached; it takes focus as soon as it is drawn. */
  const claim = useRef<string | undefined>(undefined);
  const anchor = useRef<string | undefined>(undefined);
  const longPress = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const longPressed = useRef(false);
  const drag = useRef<string | null>(null);
  const sweep = useSweep({ root, scroller, onReach: reach });
  useEffect(() => () => clearTimeout(longPress.current), []);

  const labels = useDateLabels();
  const hearts = useMemo(
    () => new Set(favourites ?? state.favourites),
    [favourites, state.favourites],
  );
  const places = useMemo(() => new Map(photos.map((photo, index) => [photo.ref, index])), [photos]);
  const items = useMemo(
    () => photos.map((photo) => ({ ratio: photoRatio(photo), day: grouped ? dayOf(photo) : "" })),
    [photos, grouped],
  );
  const width = viewport?.width;
  const flow = useMemo(
    () =>
      width === undefined
        ? undefined
        : layoutFlow(items, { width, grouped, ...spacing(width, density) }),
    [items, width, grouped, density],
  );
  const boxes = useMemo(() => (flow ? flowBoxes(flow) : []), [flow]);
  const phone = width !== undefined && width < 620;
  const tabStop = places.get(focused ?? "") ?? 0;

  function scrollTo(index: number, align: "nearest" | "center") {
    const box = boxes[index];
    const parent = scroller.current;
    if (!box || !parent || !root.current) return;
    const page = parent === document.scrollingElement;
    const origin =
      root.current.getBoundingClientRect().top -
      (page ? 0 : parent.getBoundingClientRect().top) +
      parent.scrollTop;
    const height = parent.clientHeight;
    const above = SECTION_HEADER + DAY_HEADER;
    const top = origin + box.top;
    if (align === "center") parent.scrollTop = top - (height - box.height) / 2;
    else if (top - above < parent.scrollTop) parent.scrollTop = top - above;
    else if (top + box.height + 24 > parent.scrollTop + height)
      parent.scrollTop = top + box.height + 24 - height;
  }
  // Photos that arrive above the window don't move those in it.
  const drawn = useRef<{ photos: LibraryPhoto[]; boxes: FlowTile[]; width: number | undefined }>(
    undefined,
  );
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = { photos, boxes, width };
    const parent = scroller.current;
    if (!before || !parent || !root.current) return;
    if (before.width !== width || before.photos.length >= photos.length) return;
    const top =
      (parent === document.scrollingElement ? 0 : parent.getBoundingClientRect().top) -
      root.current.getBoundingClientRect().top;
    if (top <= 0) return;
    const index = before.boxes.findIndex((box) => box.top + box.height > top);
    const now = boxes[places.get(before.photos[index]?.ref ?? "") ?? -1];
    if (now) parent.scrollTop += now.top - (before.boxes[index] as FlowTile).top;
  }, [photos, boxes, places, width, scroller]);
  // Closing the viewer returns to the photo that was open, at the place that was on the screen.
  const returned = useRef(false);
  const viewing = useViewing();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the layout is known, and when the viewer over this page closes
  useLayoutEffect(() => {
    if (viewing) returned.current = false;
    if (viewing || !flow || returned.current || !photos.length) return;
    returned.current = true;
    const visit = returnTo(from);
    const index = visit && places.get(visit.ref);
    // It may still be on its way, in a large library.
    if (visit && index === undefined && state.reading) returned.current = false;
    if (!visit || index === undefined || !scroller.current) return;
    scroller.current.scrollTop = visit.scrollTop;
    if (visit.memory === visit.ref) {
      // Opened from "On this day" and closed there: back to that link, not to the photo's own day.
      const memory = document.querySelector<HTMLElement>(
        `a[data-memory="${CSS.escape(visit.ref)}"]`,
      );
      memory?.focus({ preventScroll: true });
      if (memory) return;
    }
    const box = boxes[index] as FlowTile;
    const rect = root.current?.getBoundingClientRect().top ?? 0;
    const top = rect - scroller.current.getBoundingClientRect().top + box.top;
    if (top < 0 || top + box.height > scroller.current.clientHeight) scrollTo(index, "center");
    claim.current = visit.ref;
    setFocused(visit.ref);
  }, [flow, viewing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another landing moves the focus
  useEffect(() => {
    const ref = landing?.ref;
    const index = places.get(ref ?? "");
    if (!ref || index === undefined) return;
    claim.current = ref;
    setFocused(ref);
    scrollTo(index, "nearest");
  }, [landing]);
  useEffect(() => {
    if (!claim.current) return;
    const node = root.current?.querySelector<HTMLElement>(
      `a[data-photo-ref="${CSS.escape(claim.current)}"]`,
    );
    if (!node) return;
    claim.current = undefined;
    node.focus({ preventScroll: true });
  });

  function select(refs: Iterable<string>, on: boolean) {
    const next = new Set(selected);
    for (const ref of refs)
      if (on) next.add(ref);
      else next.delete(ref);
    onSelection?.(next);
  }
  function toggle(photo: LibraryPhoto, range = false) {
    const start = places.get(anchor.current ?? "");
    const end = places.get(photo.ref) as number;
    if (range && start !== undefined)
      select(
        photos.slice(Math.min(start, end), Math.max(start, end) + 1).map(({ ref }) => ref),
        true,
      );
    else {
      anchor.current = photo.ref;
      select([photo.ref], !selected.has(photo.ref));
    }
  }
  /** The finger that chose a photo by a long press went on to another one. */
  function reach(ref: string, { from: start, before, on }: Sweep) {
    const a = places.get(start);
    const b = places.get(ref);
    if (a === undefined || b === undefined) return;
    const next = new Set(before);
    for (const photo of photos.slice(Math.min(a, b), Math.max(a, b) + 1))
      if (on) next.add(photo.ref);
      else next.delete(photo.ref);
    onSelection?.(next);
  }
  function reorder(ref: string, delta: number) {
    if (!album) return;
    void state.editAlbum(
      album.url,
      (current) => {
        const members = [...current.members];
        const index = members.indexOf(ref);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= members.length) return current;
        members.splice(index, 1);
        members.splice(target, 0, ref);
        return orderAlbum(current, members);
      },
      `Photo moved ${delta < 0 ? "earlier" : "later"}`,
    );
  }
  function key(event: KeyboardEvent<HTMLAnchorElement>, photo: LibraryPhoto) {
    const index = places.get(photo.ref) as number;
    if (event.altKey && album && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      reorder(photo.ref, event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (event.key.toLowerCase() === "a" && (event.ctrlKey || event.metaKey) && onSelection) {
      event.preventDefault();
      select(
        photos.map(({ ref }) => ref),
        true,
      );
      return;
    }
    if (event.key === " " && onSelection) {
      event.preventDefault();
      toggle(photo, event.shiftKey);
      return;
    }
    const moves: Record<string, () => number> = {
      ArrowLeft: () => index - 1,
      ArrowRight: () => index + 1,
      ArrowUp: () => verticalNeighbour(boxes, index, -1),
      ArrowDown: () => verticalNeighbour(boxes, index, 1),
      Home: () => 0,
      End: () => photos.length - 1,
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(photos.length - 1, move()));
    const target = photos[next];
    if (!target) return;
    if (event.shiftKey && onSelection) {
      anchor.current ??= photo.ref;
      toggle(target, true);
    }
    claim.current = target.ref;
    setFocused(target.ref);
    scrollTo(next, "nearest");
    if (target.ref === photo.ref) claim.current = undefined;
  }

  function tile(place: FlowTile, position: number, count: number) {
    const photo = photos[place.index] as LibraryPhoto;
    const chosen = selected.has(photo.ref);
    const style: CSSProperties = {
      transform: `translate(${place.left}px, ${place.top}px)`,
      width: place.width,
      height: place.height,
    };
    const day = dayOf(photo);
    return (
      <li
        key={photo.ref}
        style={style}
        className="pho-tile"
        data-selected={chosen}
        aria-setsize={count}
        aria-posinset={position}
        draggable={Boolean(album) && !phone}
        onDragStart={(event) => {
          drag.current = photo.ref;
          event.dataTransfer.setData("text/plain", photo.ref);
        }}
        onDragOver={(event) => {
          if (album && drag.current) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!album || !drag.current) return;
          event.preventDefault();
          event.stopPropagation();
          const ref = drag.current;
          drag.current = null;
          if (ref === photo.ref) return;
          void state.editAlbum(
            album.url,
            (current) => {
              const members = current.members.filter((member) => member !== ref);
              members.splice(Math.max(0, members.indexOf(photo.ref)), 0, ref);
              return orderAlbum(current, members);
            },
            "Photo order updated",
          );
        }}
        onDragEnd={() => {
          drag.current = null;
        }}
      >
        <Link
          href={photoHref(photo.ref, from)}
          prefetch={false}
          scroll={false}
          data-photo-ref={photo.ref}
          // Dragging on after a long press chooses more photos, rather than carrying the link away.
          {...(onSelection && !album ? { draggable: false } : phone ? { draggable: false } : {})}
          aria-label={`Open ${mediaLabel(photo)}${day === "undated" ? "" : `, ${labels.fullDay(day)}`}`}
          tabIndex={place.index === tabStop ? 0 : -1}
          onFocus={() => setFocused(photo.ref)}
          onKeyDown={(event) => key(event, photo)}
          onContextMenu={(event) => {
            // A long press selects; the browser's own menu would cover the photos.
            if (longPressed.current) event.preventDefault();
          }}
          onPointerDown={(event) => {
            longPressed.current = false;
            if (event.pointerType === "touch" && onSelection)
              longPress.current = setTimeout(() => {
                longPressed.current = true;
                // Keeps the photo drawn, however far the page moves under the finger.
                setFocused(photo.ref);
                sweep({ from: photo.ref, before: selected, on: !selected.has(photo.ref) });
                toggle(photo);
              }, 450);
          }}
          onPointerUp={() => clearTimeout(longPress.current)}
          onPointerCancel={() => clearTimeout(longPress.current)}
          onPointerMove={(event) => {
            if (Math.hypot(event.movementX, event.movementY) > 3) clearTimeout(longPress.current);
          }}
          onClick={(event) => {
            if (onSelection && (selecting || event.shiftKey || longPressed.current)) {
              event.preventDefault();
              if (!longPressed.current) toggle(photo, event.shiftKey);
              longPressed.current = false;
              return;
            }
            if (onOpen && !event.metaKey && !event.ctrlKey) {
              event.preventDefault();
              onOpen(photo.ref);
              return;
            }
            openPhoto(event, {
              from,
              ref: photo.ref,
              scrollTop: scroller.current?.scrollTop ?? 0,
            });
          }}
        >
          <PhotoImage
            key={photo.exif.orientation}
            url={photo.thumbnailUrl ?? (photo.kind === "video" ? undefined : photo.contentUrl)}
            name={photo.name}
          />
          <VideoBadge photo={photo} />
          {!phone && (
            <span className="pho-tile-caption" data-source={photo.source} aria-hidden="true">
              <span className="pho-tile-name">{photo.name}</span>
              {photo.source === "google-photos" && <Badge>From Google Photos</Badge>}
            </span>
          )}
        </Link>
        {onSelection && (
          <label className="pho-select" data-visible={selecting || chosen}>
            <input
              type="checkbox"
              aria-label={`Select ${photo.name}`}
              checked={chosen}
              tabIndex={place.index === tabStop && selecting ? 0 : -1}
              onChange={(event) => toggle(photo, (event.nativeEvent as MouseEvent).shiftKey)}
            />
          </label>
        )}
        {hearts.has(photo.ref) && (
          <span className="pho-favourite-mark" title="Favourite">
            <Heart size={16} fill="currentColor" aria-label="Favourite" />
          </span>
        )}
        {album && !selecting && (
          <div className="pho-tile-menu">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  label={`Actions for ${photo.name}`}
                  tabIndex={place.index === tabStop ? 0 : -1}
                  variant="secondary"
                >
                  <MoreHorizontal size={18} />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={(album.coverUrl ?? album.members[0]) === photo.ref}
                  onSelect={() => {
                    void state.editAlbum(
                      album.url,
                      (value) => coverAlbum(value, photo.ref),
                      "Album cover updated",
                    );
                  }}
                >
                  Set as cover
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={place.index === 0}
                  onSelect={() => reorder(photo.ref, -1)}
                >
                  Move earlier
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={place.index === photos.length - 1}
                  onSelect={() => reorder(photo.ref, 1)}
                >
                  Move later
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    void state.editAlbum(
                      album.url,
                      (value) => changeMembers(value, [photo.ref], false),
                      "Photo removed from album",
                    );
                  }}
                >
                  Remove from album
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </li>
    );
  }

  /** A page above and below what is on the screen, and always the photo that has the focus. */
  const near = (top: number, height: number) =>
    viewport !== undefined &&
    top + height > viewport.top - viewport.height &&
    top < viewport.top + viewport.height * 2 + 160;
  function dayGroup(day: FlowDay, sectionTop: number) {
    const drawn = day.tiles.filter(
      (box) => box.index === tabStop || near(sectionTop + box.top, box.height),
    );
    const head = near(sectionTop + day.top, DAY_HEADER);
    if (!drawn.length && !head) return null;
    const refs = () => photos.slice(day.start, day.end).map(({ ref }) => ref);
    const all = selecting && refs().every((ref) => selected.has(ref));
    const name = day.key ? labels.fullDay(day.key) : "Photos";
    return (
      // biome-ignore lint/a11y/useSemanticElements: a day is a group of links, not form fields
      <div role="group" key={day.key} aria-label={name}>
        {day.key && !phone && (
          <div
            className="pho-day-header"
            style={{ transform: `translate(${day.left}px, ${day.top}px)`, width: day.width }}
          >
            <h3>
              <span aria-hidden="true">{labels.day(day.key, day.width < 116)}</span>
              <span className="sr-only">{name}</span>
            </h3>
            {onSelection && day.width >= 116 && (
              <button
                type="button"
                className="pho-day-select"
                data-visible={selecting}
                aria-pressed={all}
                aria-label={`Select all from ${name}`}
                onClick={() => select(refs(), !all)}
              >
                <CheckCircle2 size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <ul>{drawn.map((box) => tile(box, box.index - day.start + 1, day.end - day.start))}</ul>
      </div>
    );
  }
  function monthSelect({ days }: FlowSection, title: string) {
    const refs = photos.slice(days[0]?.start, days.at(-1)?.end).map(({ ref }) => ref);
    const all = refs.every((ref) => selected.has(ref));
    return (
      <button
        type="button"
        className="pho-day-select"
        data-visible
        aria-pressed={all}
        aria-label={`Select all from ${title}`}
        onClick={() => select(refs, !all)}
      >
        <CheckCircle2 size={20} aria-hidden="true" />
      </button>
    );
  }
  return (
    <div
      className="pho-grid"
      data-count={photos.length}
      ref={root}
      data-phone={phone}
      style={{ height: flow?.height }}
    >
      {flow && viewport && grouped && (
        <DateScrubber
          flow={flow}
          viewport={viewport}
          scroller={scroller}
          grid={root}
          label={(section) => labels.months(section.newest, section.oldest)}
        />
      )}
      {flow?.sections.map((section) => {
        const holdsFocus =
          tabStop >= (section.days[0]?.start ?? 0) && tabStop < (section.days.at(-1)?.end ?? 0);
        if (!holdsFocus && !near(section.top, section.height)) return null;
        // A grid without dates has one section, whose key is no month.
        const title = grouped ? labels.months(section.newest, section.oldest) : "Photos";
        return (
          <section
            className="pho-month"
            key={section.newest}
            aria-label={title}
            style={{ top: section.top, height: section.height }}
          >
            {grouped && (
              <div className="pho-month-head">
                <h2>{title}</h2>
                {onSelection && selecting && monthSelect(section, title)}
              </div>
            )}
            {section.days.map((day) => dayGroup(day, section.top))}
          </section>
        );
      })}
    </div>
  );
}
