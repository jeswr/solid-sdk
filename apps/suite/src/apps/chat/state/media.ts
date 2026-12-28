// AUTHORED-BY Claude Opus 5.6
"use client";
import { mediaBlobUrl, rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useCallback, useEffect, useRef, useState } from "react";
import { boundedBlob } from "@/apps/drive/lib/preview/image-resolver";
import type { ChatClient } from "../lib/client";
import { useChat } from "./chat-context";

/** The largest image shown inside a message; a bigger one is a file to open. */
export const MAX_INLINE_IMAGE_BYTES = 15 * 1024 * 1024;
/** The largest recording or video played inside a message: it is held in memory while it shows. */
export const MAX_PLAYED_BYTES = 100 * 1024 * 1024;
/** How long a file just uploaded stays at hand, so its sender never downloads it again to see it. */
export const UPLOAD_KEPT_MS = 60_000;

const VIDEO = ["video/mp4", "video/webm", "video/ogg", "video/quicktime", "video/x-m4v"];
/**
 * What may be shown or played, by the server's type and never by the file's name: a page or an SVG
 * behind a `.png` is never drawn. Raster types a browser only ever draws; SVG stays a file.
 */
const KINDS = {
  picture: {
    types: ["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"],
    max: MAX_INLINE_IMAGE_BYTES,
  },
  sound: {
    types: [
      ...["aac", "flac", "m4a", "mp3", "mp4", "mpeg", "ogg", "opus", "wav", "wave", "webm"],
      ...["x-flac", "x-m4a", "x-wav"],
    ]
      .map((type) => `audio/${type}`)
      // Some servers go by the ending alone, and call a sound in a video's container a video.
      .concat("application/ogg", VIDEO),
    max: MAX_PLAYED_BYTES,
  },
  video: { types: VIDEO, max: MAX_PLAYED_BYTES },
} as const satisfies Record<string, { types: readonly string[]; max: number }>;
export type MediaKind = keyof typeof KINDS;

export type Media =
  | { status: "shown"; src: string }
  | {
      status: /** Being read, or not asked for yet. */
        | "loading"
        /** Not something to show here: another type, or too large. */
        | "file"
        /** Deleted. */
        | "gone"
        /** The pod did not answer. */
        | "failed";
    };
const LOADING: Media = { status: "loading" };

const accepts = (kind: MediaKind, type: string, size: number) =>
  (KINDS[kind].types as readonly string[]).includes(type) && size <= KINDS[kind].max;
const publish = (kind: MediaKind, blob: Blob) =>
  kind === "picture" ? rasterBlobUrl(blob) : mediaBlobUrl(blob);

interface Held {
  users: number;
  now: Media;
  loaded: Promise<Media>;
  stop: AbortController;
}
/**
 * The room files on screen, read with the session (only in this pod, or a room the person opened).
 * One file is read once however many places show it, and let go of when none does.
 */
export class MediaStore {
  private readonly items = new Map<string, Held>();
  constructor(private readonly client: Pick<ChatClient, "openFile">) {}
  hold(url: string, kind: MediaKind) {
    const key = `${kind} ${url}`;
    const held = this.items.get(key) ?? this.begin(key, url, kind);
    held.users++;
    return { now: held.now, loaded: held.loaded, release: this.releaser(key, held) };
  }
  /** Keep the bytes of a file that was just uploaded to `url` at hand for a while. */
  keep(url: string, file: Blob): void {
    const type = file.type.split(";")[0]?.toLowerCase() ?? "";
    for (const kind of ["picture", "sound", "video"] as const) {
      const key = `${kind} ${url}`;
      if (!accepts(kind, type, file.size) || this.items.has(key)) continue;
      const now: Media = { status: "shown", src: publish(kind, new Blob([file], { type })) };
      const held = { users: 1, now, loaded: Promise.resolve(now), stop: new AbortController() };
      this.items.set(key, held);
      setTimeout(this.releaser(key, held), UPLOAD_KEPT_MS);
      return;
    }
  }
  private releaser(key: string, held: Held) {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--held.users) return;
      if (this.items.get(key) === held) this.items.delete(key);
      held.stop.abort();
      if (held.now.status === "shown") URL.revokeObjectURL(held.now.src);
    };
  }
  private begin(key: string, url: string, kind: MediaKind): Held {
    const stop = new AbortController();
    const held: Held = {
      users: 0,
      now: LOADING,
      stop,
      loaded: this.read(url, kind, stop.signal)
        .catch((): Media => ({ status: "failed" }))
        .then((media) => {
          if (stop.signal.aborted) {
            if (media.status === "shown") URL.revokeObjectURL(media.src);
            return LOADING;
          }
          held.now = media;
          // Whoever asks next asks again.
          if (media.status === "failed" && this.items.get(key) === held) this.items.delete(key);
          return media;
        }),
    };
    this.items.set(key, held);
    return held;
  }
  private async read(url: string, kind: MediaKind, signal: AbortSignal): Promise<Media> {
    const response = await this.client.openFile(url, {
      signal,
      ...(kind === "picture" ? { headers: { accept: KINDS.picture.types.join(", ") } } : {}),
    });
    if (response.status === 404 || response.status === 410) return { status: "gone" };
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (!response.ok || type === undefined || !accepts(kind, type, 0)) {
      void response.body?.cancel().catch(() => undefined);
      return { status: response.status >= 500 ? "failed" : "file" };
    }
    const blob = await boundedBlob(response, KINDS[kind].max, signal);
    if (!blob || signal.aborted) return { status: "file" };
    return { status: "shown", src: publish(kind, new Blob([blob], { type })) };
  }
}
const stores = new WeakMap<ChatClient, MediaStore>();
export function mediaOf(client: ChatClient): MediaStore {
  let store = stores.get(client);
  if (!store) {
    store = new MediaStore(client);
    stores.set(client, store);
  }
  return store;
}

/** A room's file to show or play. It is read once `wanted`, and let go of when it no longer shows. */
export function useMedia(url: string | undefined, kind: MediaKind, wanted = true): Media {
  const { client } = useChat();
  const [state, setState] = useState<{ url?: string; media: Media }>({ media: LOADING });
  useEffect(() => {
    if (!wanted || url === undefined) return;
    const held = mediaOf(client).hold(url, kind);
    let live = true;
    setState({ url, media: held.now });
    if (held.now.status === "loading")
      void held.loaded.then((media) => live && setState({ url, media }));
    return () => {
      live = false;
      held.release();
      setState({ media: LOADING });
    };
  }, [client, url, kind, wanted]);
  return state.url === url ? state.media : LOADING;
}

/** Whether an element has come near the screen; it stays so. */
export function useNear<T extends Element>() {
  const holder = useRef<T>(null);
  const [near, setNear] = useState(false);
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
  return { holder, near };
}

/** After an upload: `keep(address, file)`, so the draft and the sent message show it at once. */
export function useKeepUploaded() {
  const { client } = useChat();
  return useCallback((url: string, file: Blob) => mediaOf(client).keep(url, file), [client]);
}
