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
import { Heart, MoreHorizontal } from "lucide-react";
import {
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type PointerEvent,
  type RefObject,
} from "react";
import { encodeRef } from "@/lib/refs";
import type { LibraryPhoto } from "../lib/data/library";
import { type dateLabels, dayOf } from "../lib/library/dates";
import type { FlowTile } from "../lib/library/flow";
import { PhotoImage } from "./photo-image";
import { mediaLabel, VideoBadge } from "./video-badge";

/** The collection to browse and return to travels with the photo's link. */
export function photoHref(ref: string, from: string) {
  return `/photos/p/${encodeRef(ref)}?from=${encodeURIComponent(from)}`;
}

/** What the grid does for a tile. */
export interface TileActions {
  focus(ref: string): void;
  key(event: KeyboardEvent<HTMLAnchorElement>, photo: LibraryPhoto): void;
  toggle(photo: LibraryPhoto, range?: boolean): void;
  reorder(ref: string, delta: number): void;
  press(event: PointerEvent, photo: LibraryPhoto): void;
  /** The press lasted long enough to choose the photo. */
  hold(photo: LibraryPhoto): void;
  release(): void;
  menu(event: MouseEvent): void;
  click(event: MouseEvent<HTMLAnchorElement>, photo: LibraryPhoto): void;
  dragStart(event: DragEvent, photo: LibraryPhoto): void;
  dragOver(event: DragEvent): void;
  drop(event: DragEvent, photo: LibraryPhoto): void;
  dragEnd(): void;
  cover(photo: LibraryPhoto): void;
  remove(photo: LibraryPhoto): void;
}

/** One photo of a grid. Scrolling draws the grid again and again, but not the tiles it keeps. */
export const PhotoTile = memo(function PhotoTile({
  photo,
  from,
  place,
  position,
  count,
  labels,
  actions,
  phone,
  tabStop,
  selectable,
  selecting,
  chosen,
  favourite,
  inAlbum,
  cover,
  last,
}: {
  photo: LibraryPhoto;
  from: string;
  place: FlowTile;
  position: number;
  count: number;
  labels: ReturnType<typeof dateLabels>;
  actions: RefObject<TileActions>;
  phone: boolean;
  tabStop: boolean;
  selectable: boolean;
  selecting: boolean;
  chosen: boolean;
  favourite: boolean;
  /** In an album of the person's own, whose order and cover can be changed here. */
  inAlbum: boolean;
  cover: boolean;
  last: boolean;
}) {
  const day = dayOf(photo);
  return (
    <li
      style={{
        transform: `translate(${place.left}px, ${place.top}px)`,
        width: place.width,
        height: place.height,
      }}
      className="pho-tile"
      data-selected={chosen}
      aria-setsize={count}
      aria-posinset={position}
      draggable={inAlbum && !phone}
      onDragStart={(event) => actions.current.dragStart(event, photo)}
      onDragOver={(event) => actions.current.dragOver(event)}
      onDrop={(event) => actions.current.drop(event, photo)}
      onDragEnd={() => actions.current.dragEnd()}
    >
      {/* The viewer opens over this page. Modified clicks follow the link directly. */}
      <a
        href={photoHref(photo.ref, from)}
        data-photo-ref={photo.ref}
        // Dragging on after a long press chooses more photos, rather than carrying the link away.
        {...((selectable && !inAlbum) || phone ? { draggable: false } : {})}
        aria-label={`Open ${mediaLabel(photo)}${day === "undated" ? "" : `, ${labels.fullDay(day)}`}`}
        tabIndex={tabStop ? 0 : -1}
        onFocus={() => actions.current.focus(photo.ref)}
        onKeyDown={(event) => actions.current.key(event, photo)}
        onContextMenu={(event) => actions.current.menu(event)}
        onPointerDown={(event) => actions.current.press(event, photo)}
        onPointerUp={() => actions.current.release()}
        onPointerCancel={() => actions.current.release()}
        onPointerMove={(event) => {
          if (Math.hypot(event.movementX, event.movementY) > 3) actions.current.release();
        }}
        onClick={(event) => actions.current.click(event, photo)}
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
      </a>
      {selectable && (
        <label className="pho-select" data-visible={selecting || chosen}>
          <input
            type="checkbox"
            aria-label={`Select ${photo.name}`}
            checked={chosen}
            tabIndex={tabStop && selecting ? 0 : -1}
            onChange={(event) =>
              actions.current.toggle(photo, (event.nativeEvent as globalThis.MouseEvent).shiftKey)
            }
          />
        </label>
      )}
      {favourite && (
        <span className="pho-favourite-mark" title="Favourite">
          <Heart size={16} fill="currentColor" aria-label="Favourite" />
        </span>
      )}
      {inAlbum && !selecting && (
        <div className="pho-tile-menu">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={`Actions for ${photo.name}`}
                tabIndex={tabStop ? 0 : -1}
                variant="secondary"
              >
                <MoreHorizontal size={18} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={cover} onSelect={() => actions.current.cover(photo)}>
                Set as cover
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={place.index === 0}
                onSelect={() => actions.current.reorder(photo.ref, -1)}
              >
                Move earlier
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={last}
                onSelect={() => actions.current.reorder(photo.ref, 1)}
              >
                Move later
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => actions.current.remove(photo)}>
                Remove from album
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
  );
});
