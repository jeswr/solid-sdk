// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileTypeIcon,
  toast,
} from "@jeswr/suite-ui";
import { downloadBlobUrl, rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { boundedBlob } from "@/apps/drive/lib/preview/image-resolver";
import { encodeRef } from "@/lib/refs";
import { attachmentLabel, isImageAttachment } from "../lib/text";
import { useChat } from "../state/chat-context";

/** The largest image shown inside a message; a bigger one is a file to open. */
export const MAX_INLINE_IMAGE_BYTES = 15 * 1024 * 1024;
/** Raster types a browser only ever draws. SVG and anything else stays a file. */
const IMAGE_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]);

/** The largest file fetched from another pod in one go; it is held in memory until it is saved. */
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
/**
 * A file in a room kept in another pod. Drive would ask for permission again, so it is saved from
 * here, under the room's. Its bytes are only ever saved, never shown: that pod chose them.
 */
function RemoteFile({ url, name }: { url: string; name: string }) {
  const { client } = useChat();
  const [state, setState] = useState<"ready" | "busy" | "gone">("ready");
  const download = async () => {
    setState("busy");
    try {
      const response = await client.openFile(url);
      if (response.status === 404 || response.status === 410) return setState("gone");
      if (!response.ok) throw new Error("Refused");
      const blob = await boundedBlob(response, MAX_DOWNLOAD_BYTES, new AbortController().signal);
      if (!blob) {
        toast.error(`${name} is too large to download here.`);
        return setState("ready");
      }
      const src = downloadBlobUrl(new Blob([blob]));
      const link = document.createElement("a");
      link.href = src;
      link.download = name;
      link.click();
      // The browser has started to save it by then.
      setTimeout(() => URL.revokeObjectURL(src), 60_000);
    } catch {
      toast.error(`Couldn't download ${name}. Try again.`);
    }
    setState("ready");
  };
  if (state === "gone") return <FileRow url={url} gone />;
  return (
    <button
      type="button"
      className="chat-file"
      aria-label={`Download ${name}`}
      aria-disabled={state === "busy" || undefined}
      onClick={() => state === "ready" && void download()}
    >
      <FileTypeIcon name={name} size={24} decorative />
      <span className="chat-file-name">{name}</span>
      <span className="chat-hint">{state === "busy" ? "Downloading…" : "Download"}</span>
    </button>
  );
}
/** A file shared in the room, by name; one in this pod opens in Drive's preview. */
export function FileRow({ url, gone = false }: { url: string; gone?: boolean }) {
  const { client } = useChat();
  const name = attachmentLabel(url);
  if (!gone && !client.canOpen(url)) return <RemoteFile url={url} name={name} />;
  const content = (
    <>
      <FileTypeIcon name={name} size={24} decorative />
      <span className="chat-file-name">{name}</span>
    </>
  );
  // A deleted file has nothing to open.
  return gone ? (
    <span className="chat-file" data-gone="">
      {content}
      <span className="chat-hint">No longer available</span>
    </span>
  ) : (
    <Link href={`/drive/p/${encodeRef(url)}`} className="chat-file">
      {content}
    </Link>
  );
}

type Loaded = { src: string } | "loading" | "file" | "gone";
/**
 * Reads an image with the session (only in this pod, or a room the person opened) once it nears the screen. The
 * server's type decides, not the file's name: a page or an SVG behind a `.png` is never drawn.
 */
function useInlineImage(url: string) {
  const { client } = useChat();
  const holder = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<Loaded>("loading");
  useEffect(() => {
    const node = holder.current;
    if (near || !node) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    const controller = new AbortController();
    let src: string | undefined;
    const read = async (): Promise<Loaded> => {
      const response = await client.openFile(url, {
        signal: controller.signal,
        headers: { accept: [...IMAGE_TYPES].join(", ") },
      });
      if (response.status === 404 || response.status === 410) return "gone";
      const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
      if (!response.ok || type === undefined || !IMAGE_TYPES.has(type)) {
        void response.body?.cancel().catch(() => undefined);
        return "file";
      }
      const blob = await boundedBlob(response, MAX_INLINE_IMAGE_BYTES, controller.signal);
      if (!blob || controller.signal.aborted) return "file";
      src = rasterBlobUrl(new Blob([blob], { type }));
      return { src };
    };
    void read()
      .catch((): Loaded => "file")
      .then((loaded) => {
        if (controller.signal.aborted) {
          if (src) URL.revokeObjectURL(src);
        } else setState(loaded);
      });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [client, near, url]);
  return { holder, state, failed: () => setState("file") };
}

/** An image as a thumbnail that opens larger. Its height is fixed, so loading moves nothing. */
function ImageAttachment({ url }: { url: string }) {
  const { client } = useChat();
  const { holder, state, failed } = useInlineImage(url);
  const [open, setOpen] = useState(false);
  const name = attachmentLabel(url);
  if (state === "file" || state === "gone") return <FileRow url={url} gone={state === "gone"} />;
  const src = state === "loading" ? undefined : state.src;
  return (
    <>
      <button
        ref={holder}
        type="button"
        className="chat-image"
        aria-label={src ? `Open image ${name}` : `Loading image ${name}`}
        aria-disabled={!src || undefined}
        onClick={() => src && setOpen(true)}
      >
        {/* biome-ignore lint/performance/noImgElement: the pod's bytes are a local object URL */}
        {src && <img src={src} alt="" onError={failed} />}
      </button>
      {src && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            className="chat-image-dialog"
            onOpenAutoFocus={(event) => {
              // On the picture's dialog, not its Close button: that would open the button's
              // tooltip, and the first Escape would then close only the tooltip.
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              holder.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>{name}</DialogTitle>
              <DialogDescription className="sr-only">Image shared in this chat</DialogDescription>
            </DialogHeader>
            {/* biome-ignore lint/performance/noImgElement: the pod's bytes are a local object URL */}
            <img src={src} alt={name} />
            <DialogFooter>
              <a href={src} download={name}>
                Download
              </a>
              {client.canOpen(url) && (
                <Link href={`/drive/p/${encodeRef(url)}`}>Open in Drive</Link>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** The files a message carries, below its words. */
export function MessageFiles({ files }: { files: readonly string[] }) {
  if (!files.length) return null;
  return (
    <div className="chat-files">
      {[...new Set(files)].map((url) =>
        isImageAttachment(url) ? (
          <ImageAttachment key={url} url={url} />
        ) : (
          <FileRow key={url} url={url} />
        ),
      )}
    </div>
  );
}
