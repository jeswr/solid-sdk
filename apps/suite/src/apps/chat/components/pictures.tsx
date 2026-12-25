// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FileTypeIcon,
  IconButton,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, Download, HardDrive, Play, X } from "lucide-react";
import Link from "next/link";
import {
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { encodeRef } from "@/lib/refs";
import { attachmentLabel } from "../lib/text";
import { useChat } from "../state/chat-context";
import { useMedia, useNear } from "../state/media";
import { FileRow, useDownload } from "./file-row";
import { VideoNote } from "./player";

export interface PictureItem {
  url: string;
  video?: boolean;
  /** Who sent it, and when. */
  about?: ReactNode;
}
/** Pictures shown of one message; the last of them says how many more there are. */
const IN_A_MESSAGE = 4;

/** The pictures of each message on screen, so that one opened leads to those around it. */
const groups = new WeakMap<Element, readonly PictureItem[]>();
/** Every picture of the conversation `node` is in, in the order it shows them. */
function around(node: Element): { items: PictureItem[]; before: number } {
  const conversation = node.closest('[role="log"], .chat-thread, .chat-room');
  const nodes = conversation ? [...conversation.querySelectorAll(".chat-pictures")] : [node];
  const items: PictureItem[] = [];
  let before = 0;
  for (const other of nodes) {
    if (other === node) before = items.length;
    items.push(...(groups.get(other) ?? []));
  }
  return { items, before };
}

/** The pictures of one message: one at its own shape, several as a tidy grid. */
export function Pictures({ urls, about }: { urls: readonly string[]; about?: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ items: PictureItem[]; start: number; from: HTMLElement }>();
  useEffect(() => {
    if (holder.current)
      groups.set(
        holder.current,
        urls.map((url) => ({ url, about })),
      );
  });
  const show = (index: number, from: HTMLElement) => {
    const { items, before } = around(holder.current as HTMLDivElement);
    setOpen({ items, start: before + index, from });
  };
  const shown = urls.slice(0, IN_A_MESSAGE);
  return (
    <div
      ref={holder}
      className="chat-pictures"
      data-count={urls.length > 1 ? shown.length : undefined}
    >
      {shown.map((url, index) => (
        <PictureTile
          key={url}
          url={url}
          alone={urls.length === 1}
          more={index === IN_A_MESSAGE - 1 ? urls.length - IN_A_MESSAGE : 0}
          onOpen={(from) => show(index, from)}
        />
      ))}
      {open && (
        <PictureViewer
          items={open.items}
          start={open.start}
          onClose={() => setOpen(undefined)}
          returnTo={() => open.from}
        />
      )}
    </div>
  );
}

/**
 * A picture as a thumbnail that opens full screen, read once it nears the screen. Its size is
 * fixed, so loading moves nothing. `alone`, one that can't be shown is a file to open.
 */
export function PictureTile({
  url,
  alone = false,
  more = 0,
  onOpen,
}: {
  url: string;
  alone?: boolean;
  /** How many further pictures this one stands for. */
  more?: number;
  onOpen: (from: HTMLElement) => void;
}) {
  const { holder, near } = useNear<HTMLButtonElement>();
  const media = useMedia(url, "picture", near);
  const [broken, setBroken] = useState(false);
  const name = attachmentLabel(url);
  const gone = media.status === "gone";
  const unseen = broken || gone || media.status === "file" || media.status === "failed";
  if (alone && unseen) return <FileRow url={url} gone={gone} />;
  const src = !broken && media.status === "shown" ? media.src : undefined;
  const label = `${name}${more > 0 ? `, and ${more} more` : ""}`;
  return (
    <button
      ref={holder}
      type="button"
      className={alone ? "chat-image" : "chat-image chat-picture"}
      aria-label={src || unseen ? `Open image ${label}` : `Loading image ${label}`}
      aria-disabled={!(src || unseen) || undefined}
      onClick={(event) => (src || unseen) && onOpen(event.currentTarget)}
    >
      {/* biome-ignore lint/performance/noImgElement: the pod's bytes are a local object URL */}
      {src && <img src={src} alt="" onError={() => setBroken(true)} />}
      {unseen && (
        <span className="chat-picture-unseen">
          <FileTypeIcon name={name} size={24} decorative />
          {gone && "No longer available"}
        </span>
      )}
      {more > 0 && (
        <span className="chat-picture-more" aria-hidden="true">
          +{more}
        </span>
      )}
    </button>
  );
}
/** A video among the pictures of the details panel. It is read only when it is opened. */
export function VideoTile({ url, onOpen }: { url: string; onOpen: (from: HTMLElement) => void }) {
  return (
    <button
      type="button"
      className="chat-image chat-picture"
      aria-label={`Play video ${attachmentLabel(url)}`}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className="chat-picture-unseen">
        <Play size={24} aria-hidden="true" />
        <span className="chat-file-name">{attachmentLabel(url)}</span>
      </span>
    </button>
  );
}

const stay = (event: SyntheticEvent) => event.stopPropagation();
/** React passes events on to the message this was opened from, which has gestures of its own. */
const apart = {
  onClick: stay,
  onContextMenu: stay,
  onPointerDown: stay,
  onPointerMove: stay,
  onPointerUp: stay,
  onTouchStart: stay,
  onTouchMove: stay,
  onTouchEnd: stay,
};
/** Pixels a finger moves before it counts as a swipe. */
const SWIPE = 50;
/** Where the picture on screen is now. One deleted from here leaves the next one in its place. */
function placeOf(
  items: readonly PictureItem[],
  { at, url }: { at: number; url: string | undefined },
): number {
  // The same picture can be there twice, sent again.
  if (items[at]?.url === url) return at;
  const now = items.findIndex((item) => item.url === url);
  return now < 0 ? Math.min(at, items.length - 1) : now;
}
/**
 * One picture or video at a time over everything else, with those around it a key, a button or a
 * swipe away. `actions` are what else the reader may do with the one on screen, such as delete it.
 */
export function PictureViewer({
  items,
  start,
  onClose,
  returnTo,
  actions,
}: {
  items: readonly PictureItem[];
  start: number;
  onClose: () => void;
  /** What had the focus before it opened. */
  returnTo: () => HTMLElement | null | undefined;
  actions?: (item: PictureItem) => ReactNode;
}) {
  const { client } = useChat();
  const [wanted, setWanted] = useState({ at: start, url: items[start]?.url });
  // The one on screen stays there while others come, go or change places: Delete is about it.
  const index = placeOf(items, wanted);
  const item = items[index];
  const url = item?.url;
  useEffect(() => {
    setWanted((now) => (now.at === index && now.url === url ? now : { at: index, url }));
  }, [index, url]);
  const content = useRef<HTMLDivElement>(null);
  const empty = !item;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (empty) close.current();
  }, [empty]);
  // Those on either side are read as well, so that the next one is there at once.
  const beside = (by: number) => {
    const other = items[index + by];
    return other && !other.video ? other.url : undefined;
  };
  useMedia(beside(1), "picture");
  useMedia(beside(-1), "picture");
  if (!item) return null;
  const go = (to: number) => {
    const at = Math.min(items.length - 1, Math.max(0, to));
    setWanted({ at, url: items[at]?.url });
  };
  const name = attachmentLabel(item.url);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    // Not from a question asked over this one, whose keys React passes on too.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element).closest("video, input")) return;
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: items.length - 1 }[
      event.key
    ];
    if (to === undefined) return;
    event.preventDefault();
    go(to);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={content}
        className="chat-viewer dark"
        showCloseButton={false}
        {...apart}
        onKeyDown={keys}
        onOpenAutoFocus={(event) => {
          // On the dialog, not its Close button: that would open the button's tooltip, and the
          // first Escape would then close only the tooltip.
          event.preventDefault();
          content.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnTo()?.focus();
        }}
      >
        <div className="chat-viewer-bar">
          <IconButton label="Close" variant="ghost" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </IconButton>
          <div className="chat-viewer-title">
            <DialogTitle>{name}</DialogTitle>
            {item.about && <p dir="auto">{item.about}</p>}
          </div>
          {items.length > 1 && (
            <span className="chat-viewer-place" aria-hidden="true">
              {index + 1} / {items.length}
            </span>
          )}
          <SavePicture key={item.url} item={item} />
          {client.canOpen(item.url) && (
            <Button asChild variant="ghost">
              <Link href={`/drive/p/${encodeRef(item.url)}`}>
                <HardDrive size={18} aria-hidden="true" />
                <span className="chat-viewer-word">Open in Drive</span>
              </Link>
            </Button>
          )}
          {/* A question about one picture goes away with it, and is never about the next. */}
          <Fragment key={`actions ${item.url}`}>{actions?.(item)}</Fragment>
        </div>
        <DialogDescription className="sr-only">
          {item.video ? "Video" : "Image"} shared in this chat
          {items.length > 1 && ". Left and right arrows go to the others"}
        </DialogDescription>
        <span className="sr-only" role="status">
          {items.length > 1 && `${name}, ${index + 1} of ${items.length}`}
        </span>
        <Stage
          onSwipe={(by) => go(index + by)}
          onClose={onClose}
          key={item.url}
          item={item}
          name={name}
        />
        {items.length > 1 && (
          <>
            <IconButton
              label="Previous"
              variant="ghost"
              className="chat-viewer-step"
              data-side="start"
              disabled={index === 0}
              onClick={() => go(index - 1)}
            >
              <ChevronLeft className="suite-rtl-mirror" size={28} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Next"
              variant="ghost"
              className="chat-viewer-step"
              data-side="end"
              disabled={index === items.length - 1}
              onClick={() => go(index + 1)}
            >
              <ChevronRight className="suite-rtl-mirror" size={28} aria-hidden="true" />
            </IconButton>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
function Stage({
  item,
  name,
  onSwipe,
  onClose,
}: {
  item: PictureItem;
  name: string;
  onSwipe: (by: 1 | -1) => void;
  onClose: () => void;
}) {
  const from = useRef<{ x: number; y: number }>(undefined);
  const stage = useRef<HTMLDivElement>(null);
  const media = useMedia(item.url, "picture", !item.video);
  const [broken, setBroken] = useState(false);
  const up = (event: PointerEvent) => {
    const began = from.current;
    from.current = undefined;
    if (!began) return;
    const x = event.clientX - began.x;
    const y = event.clientY - began.y;
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y)) onSwipe(x < 0 ? 1 : -1);
    else if (y > 2 * SWIPE) onClose();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut; the buttons and Escape do the same
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div
      ref={stage}
      className="chat-viewer-stage"
      onPointerDown={(event) => {
        // A second finger is a pinch, which zooms the page.
        from.current =
          event.pointerType !== "mouse" &&
          event.isPrimary &&
          !(event.target as Element).closest("video")
            ? { x: event.clientX, y: event.clientY }
            : undefined;
      }}
      onPointerUp={up}
      onPointerCancel={() => {
        from.current = undefined;
      }}
      onClick={(event) => event.target === stage.current && onClose()}
    >
      {item.video ? (
        <VideoNote url={item.url} now />
      ) : media.status === "shown" && !broken ? (
        // biome-ignore lint/performance/noImgElement: the pod's bytes are a local object URL
        <img src={media.src} alt={name} draggable={false} onError={() => setBroken(true)} />
      ) : media.status === "loading" ? (
        <p role="status">Loading {name}…</p>
      ) : (
        <p role="status">
          {media.status === "gone"
            ? "This picture is no longer available."
            : media.status === "failed"
              ? "Couldn't load this picture. Check your connection, then open it again."
              : "This picture can't be shown here. Download it to open it."}
        </p>
      )}
    </div>
  );
}
/** Download: at once where the picture is already on screen, otherwise it is read first. */
function SavePicture({ item }: { item: PictureItem }) {
  const media = useMedia(item.url, "picture", !item.video);
  const { state, download } = useDownload(item.url);
  const label = (
    <>
      <Download size={18} aria-hidden="true" />
      <span className="chat-viewer-word">{state === "busy" ? "Downloading…" : "Download"}</span>
    </>
  );
  if (media.status === "gone" || state === "gone") return null;
  return media.status === "shown" ? (
    <Button asChild variant="ghost">
      <a href={media.src} download={attachmentLabel(item.url)}>
        {label}
      </a>
    </Button>
  ) : (
    <Button variant="ghost" aria-disabled={state === "busy"} onClick={() => void download()}>
      {label}
    </Button>
  );
}
