// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PATIENCE_MS, VIDEO_START_MS } from "../src/apps/photos/lib/browser/video-stream";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";

const state = vi.hoisted(() => ({ usePhotos: vi.fn() }));
vi.mock("../src/apps/photos/state/photos-context", () => state);
vi.mock("../src/apps/photos/components/photos-app", () => ({
  useRequestUpload: () => vi.fn(),
  useUploadChoice: () => ({ choose: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/photos",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// Radix checks for a document at import time. Install the DOM harness first.
const { formatBytes } = await import("@jeswr/suite-ui");
const { VideoPlayer } = await import("../src/apps/photos/components/video-player");
const { PhotoSlide } = await import("../src/apps/photos/components/zoom-stage");
const { PhotoEditor } = await import("../src/apps/photos/components/photo-editor");
const { usePhotoUrl, VIDEO_PLAYBACK_LIMIT } = await import(
  "../src/apps/photos/components/photo-image"
);
const { PhotoGrid } = await import("../src/apps/photos/components/photo-grid");
const { StorageScreen } = await import("../src/apps/photos/components/storage");
const { AlbumsScreen } = await import("../src/apps/photos/components/albums-screen");
const { getByRole } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)("@testing-library/dom") as {
  getByRole(container: HTMLElement, role: string, options: { name: string }): HTMLElement;
};
const ROOT = "https://video.demo.pod/";
const photo: LibraryPhoto = {
  url: `${ROOT}photos/items/clip.ttl`,
  ref: `${ROOT}photos/items/clip.ttl#it`,
  etag: '"1"',
  readOnly: false,
  name: "Lake clip",
  kind: "video",
  durationSeconds: 62.5,
  contentUrl: `${ROOT}photos/originals/clip.mp4`,
  thumbnailUrl: `${ROOT}photos/thumbs/clip.webp`,
  keywords: [],
  exif: {},
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
async function setup(type = "video/mp4") {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(photo.contentUrl, {
    method: "PUT",
    headers: { "content-type": type, "if-none-match": "*" },
    body: "fixture",
  });
  await pod.fetch(photo.thumbnailUrl as string, {
    method: "PUT",
    headers: { "content-type": "image/webp", "if-none-match": "*" },
    body: "thumbnail",
  });
  const fetch = vi.fn(pod.fetch);
  const library = {
    status: "ready",
    photos: [photo],
    favourites: [],
    trash: [],
    albums: [],
    albumFailures: [],
    io: { root: ROOT },
    session: { fetch, storageUrl: ROOT, active: vi.fn(() => true) },
  };
  state.usePhotos.mockReturnValue(library);
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => `blob:${(blob as Blob).type}`);
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const pause = vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  return { revoke, pause, fetch, library };
}

it("loads an authenticated video and poster, retries network failure and pauses on navigation", async () => {
  const { revoke, pause } = await setup();
  const view = await mount(h(VideoPlayer, { photo }));
  const node = view.host.querySelector("video") as HTMLVideoElement;
  expect(node).not.toBeNull();
  expect(node.src).toBe("blob:video/mp4");
  expect(node.poster).toBe("blob:image/webp");
  expect(node.controls).toBe(true);
  expect(node.playsInline).toBe(true);
  Object.defineProperty(node, "error", { value: { code: 2 } });
  await act(() => node.dispatchEvent(new window.Event("error")));
  await click(getByRole(view.host, "button", { name: "Retry" }));
  expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
  const current = view.host.querySelector("video");
  pause.mockClear();
  await view.unmount();
  expect(pause.mock.contexts).toContain(current);
  expect(revoke).toHaveBeenCalledWith("blob:video/mp4");
  // Pictures are kept for the visit, so going back shows them at once; the provider clears them.
  expect(revoke).not.toHaveBeenCalledWith("blob:image/webp");
});

it("pauses and hides a video before a new session can read the same address", async () => {
  const { library, pause, revoke } = await setup();
  const view = await mount(h(VideoPlayer, { photo }));
  const playing = view.host.querySelector("video") as HTMLVideoElement;
  await act(() => playing.dispatchEvent(new window.Event("loadedmetadata")));
  const pending = Promise.withResolvers<Response>();
  const session = {
    storageUrl: ROOT,
    fetch: async (input: RequestInfo | URL) =>
      String(input) === photo.contentUrl ? pending.promise : new Response(null, { status: 403 }),
  };
  state.usePhotos.mockReturnValue({ ...library, session });
  await view.render(h(VideoPlayer, { photo }));
  expect(revoke).toHaveBeenCalledWith("blob:video/mp4");
  expect(view.host.querySelector("video")).toBeNull();
  expect(pause.mock.contexts).toContain(playing);
  await act(async () => pending.resolve(new Response(null, { status: 403 })));
  expect(view.host.textContent).toContain("You don't have access");
});

it.each([
  3, 4,
])("offers a download without re-fetching after media decode/format error %s", async (code) => {
  const { fetch } = await setup();
  const view = await mount(h(VideoPlayer, { photo }));
  const node = view.host.querySelector("video") as HTMLVideoElement;
  Object.defineProperty(node, "error", { value: { code } });
  const requests = fetch.mock.calls.length;
  await act(() => node.dispatchEvent(new window.Event("error")));
  expect(view.host.textContent).toContain("This browser can't play this video");
  const download = getByRole(view.host, "link", { name: "Download video" });
  expect(download.getAttribute("href")).toBe("blob:video/mp4");
  expect(download.getAttribute("download")).toBe(photo.name);
  expect(view.host.textContent).toContain("Open in another app");
  expect(view.host.querySelector("button")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(requests);
});

it("explains a rejected slideshow play even without an element error", async () => {
  const { fetch } = await setup();
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockRejectedValue(
    new DOMException("No usable decoder", "NotSupportedError"),
  );
  const view = await mount(h(VideoPlayer, { photo, autoPlay: true }));
  expect(getByRole(view.host, "link", { name: "Download video" }).getAttribute("href")).toBe(
    "blob:video/mp4",
  );
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
    "This browser can't play this video.",
  );
  expect(fetch.mock.calls.filter(([url]) => url === photo.contentUrl)).toHaveLength(1);
});

it("stops a video that only plays its sound and offers the same bytes to a player", async () => {
  const { fetch } = await setup();
  const share = vi.fn(async (_data: ShareData) => {});
  Object.defineProperties(navigator, {
    canShare: { value: () => true, configurable: true },
    share: { value: share, configurable: true },
  });
  try {
    const view = await mount(h(VideoPlayer, { photo }));
    const node = view.host.querySelector("video") as HTMLVideoElement;
    await act(() => node.dispatchEvent(new Event("loadedmetadata")));
    await act(() => node.dispatchEvent(new Event("loadeddata")));
    expect(view.host.querySelector("video")).toBeNull();
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
      "can't play this video",
    );
    expect(share).not.toHaveBeenCalled();
    await click(getByRole(view.host, "button", { name: "Open in another app" }));
    const data = share.mock.calls[0]?.[0];
    expect(Object.keys(data ?? {})).toEqual(["files"]);
    expect(data?.files?.[0]?.name).toBe("Lake clip.mp4");
    expect(data?.files?.[0]?.type).toBe("video/mp4");
    expect(await data?.files?.[0]?.text()).toBe("fixture");
    expect(fetch.mock.calls.filter(([url]) => url === photo.contentUrl)).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(navigator, "canShare");
    Reflect.deleteProperty(navigator, "share");
  }
});

it("offers a download in the phone app without referring to a browser", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  await setup();
  const view = await mount(h(VideoPlayer, { photo }));
  const node = view.host.querySelector("video") as HTMLVideoElement;
  Object.defineProperty(node, "error", { value: { code: 4 } });
  await act(() => node.dispatchEvent(new window.Event("error")));
  expect(view.host.textContent).toContain("Photos can't play this video.");
  expect(view.host.textContent).not.toMatch(/browser|\btab\b/i);
  expect(getByRole(view.host, "link", { name: "Download video" }).getAttribute("download")).toBe(
    photo.name,
  );
});

it("treats a downloaded blob's metadata timeout as decode failure and retries the same URL", async () => {
  const { fetch, revoke } = await setup();
  vi.useFakeTimers();
  try {
    const view = await mount(h(VideoPlayer, { photo }));
    const requests = fetch.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(view.host.textContent).toContain("This browser can't play this video");
    expect(getByRole(view.host, "link", { name: "Download video" }).getAttribute("href")).toBe(
      "blob:video/mp4",
    );
    await click(getByRole(view.host, "button", { name: "Retry" }));
    const node = view.host.querySelector("video") as HTMLVideoElement;
    expect(node.src).toBe("blob:video/mp4");
    expect(fetch).toHaveBeenCalledTimes(requests);
    expect(revoke).not.toHaveBeenCalled();
    await act(() => node.dispatchEvent(new window.Event("loadedmetadata")));
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(view.host.querySelector("video")).toBe(node);
    await view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  "grid",
  "storage",
  "albums",
])("never downloads a thumbnail-less video's original in the %s tiles", async (surface) => {
  const { fetch } = await setup();
  const withoutThumbnail = { ...photo };
  delete withoutThumbnail.thumbnailUrl;
  state.usePhotos.mockReturnValue({
    ...state.usePhotos(),
    photos: [withoutThumbnail],
    albums: [{ name: "Clips", url: `${ROOT}photos/albums/clips.ttl`, members: [photo.ref] }],
  });
  const view = await mount(
    surface === "grid"
      ? h(PhotoGrid, {
          photos: [withoutThumbnail],
          from: "/photos",
          selecting: false,
          selected: new Set<string>(),
          onSelection: vi.fn(),
        })
      : surface === "storage"
        ? h(StorageScreen)
        : h(AlbumsScreen),
  );
  expect(view.host.querySelector(".pho-video-badge")).not.toBeNull();
  expect(view.host.querySelector(".pho-image-placeholder")).not.toBeNull();
  expect(view.host.querySelector("img, video")).toBeNull();
  expect(fetch.mock.calls.filter(([, init]) => !init?.method || init.method === "GET")).toEqual([]);
  if (surface !== "albums")
    expect(
      getByRole(view.host, "img", { name: `${photo.name}: preview unavailable` }),
    ).toBeTruthy();
});

function ImageProbe() {
  const image = usePhotoUrl(photo.contentUrl);
  return h("p", null, image.error ? "Rejected" : image.url ? "Loaded" : "Loading");
}
it("keeps image MIME validation for photos and video MIME validation for the player", async () => {
  await setup();
  const image = await mount(h(ImageProbe));
  expect(image.host.textContent).toBe("Rejected");
  await image.unmount();
  await setup("image/jpeg");
  const video = await mount(h(VideoPlayer, { photo }));
  expect(getByRole(video.host, "button", { name: "Retry" })).toBeTruthy();
  expect(video.host.querySelector("video")).toBeNull();
});

it.each([
  "photo",
  "video",
  "editor",
  "storage",
  "albums",
])("shows a refusal in the %s view without blaming the connection", async (surface) => {
  const { fetch, library } = await setup();
  const refresh = vi.fn();
  const picture = { ...photo };
  delete picture.kind;
  fetch.mockImplementation(async () => new Response(null, { status: 403 }));
  if (surface === "storage")
    state.usePhotos.mockReturnValue({
      ...library,
      status: "error",
      failure: "forbidden",
      refresh,
    });
  if (surface === "albums")
    state.usePhotos.mockReturnValue({
      ...library,
      refresh,
      albumFailures: [{ url: `${ROOT}photos/albums/a.ttl`, error: { status: 403 } }],
    });
  const view = await mount(
    surface === "storage"
      ? h(StorageScreen)
      : surface === "albums"
        ? h(AlbumsScreen)
        : surface === "editor"
          ? h(PhotoEditor, { photo: picture, onClose: vi.fn(), onSaved: vi.fn() })
          : surface === "photo"
            ? h(PhotoSlide, { photo: picture, active: true })
            : h(VideoPlayer, { photo }),
  );
  const scope = surface === "editor" ? document.body : view.host;
  expect(scope.querySelector('[role="alert"][data-category="forbidden"]')?.textContent).toContain(
    "You don't have access",
  );
  expect(scope.textContent).not.toContain("Can't reach your storage");
  const requests = fetch.mock.calls.length;
  await click(getByRole(scope, "button", { name: "Retry" }));
  if (surface === "storage" || surface === "albums") expect(refresh).toHaveBeenCalledOnce();
  else expect(fetch.mock.calls.length).toBeGreaterThan(requests);
});

describe("the playback limit for large videos (sst-cs81 F5)", () => {
  it.each([
    "headers",
    "body",
    "cancellation",
  ])("offers a way out of a whole video that stalls during %s", async (where) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { fetch } = await setup();
      const real = fetch.getMockImplementation() as typeof globalThis.fetch;
      let request: AbortSignal | undefined;
      const cancel = vi.fn(() =>
        where === "cancellation" ? new Promise<void>(() => {}) : Promise.resolve(),
      );
      fetch.mockImplementation(async (input, init) => {
        if (String(input) !== photo.contentUrl || init?.method) return real(input, init);
        request = init?.signal ?? undefined;
        if (where === "headers") return new Promise<Response>(() => {});
        const response = new Response(new ReadableStream({ cancel }), {
          headers: { "content-type": "video/mp4" },
        });
        if (where === "cancellation")
          Object.defineProperty(response.body, "getReader", {
            value: () => ({
              read: async () => ({ done: false, value: { byteLength: VIDEO_PLAYBACK_LIMIT + 1 } }),
              cancel,
              releaseLock() {},
            }),
          });
        return response;
      });
      const view = await mount(h(VideoPlayer, { photo }));
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      const over = where === "cancellation";
      if (!over) expect(view.host.textContent).toContain("Can't reach your storage");
      if (where !== "headers") expect(cancel).toHaveBeenCalledOnce();
      expect(request?.aborted).toBe(true);
      fetch.mockImplementation(real);
      await click(getByRole(view.host, "button", { name: over ? "Load it anyway" : "Retry" }));
      expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  /** A response whose body reports `sizes` chunks without allocating them. */
  function large(sizes: number[], headers: Record<string, string>) {
    const cancel = vi.fn(async () => {});
    let next = 0;
    const reader = {
      read: async () =>
        next < sizes.length
          ? { done: false, value: { byteLength: sizes[next++] } }
          : { done: true, value: undefined },
      cancel,
      releaseLock: vi.fn(),
    };
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "video/mp4", ...headers }),
      body: { getReader: () => reader, cancel },
    } as unknown as Response;
    return { response, cancel };
  }
  async function override(response: Response) {
    const context = await setup();
    const real = context.fetch.getMockImplementation() as typeof globalThis.fetch;
    context.fetch.mockImplementation(async (input, init) =>
      String(input) === photo.contentUrl && !init?.method ? response : real(input, init),
    );
    return { ...context, real };
  }
  it.each(["headers", "body"])("can retry a stalled whole video (%s)", async (when) => {
    const cancel = vi.fn();
    const late = Promise.withResolvers<Response>();
    const response = new Response(new ReadableStream({ cancel }));
    const { fetch, real } = await override(response);
    if (when === "headers")
      fetch.mockImplementation((input, init) =>
        String(input) === photo.contentUrl ? late.promise : real(input, init),
      );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const view = await mount(h(VideoPlayer, { photo }));
      await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS));
      expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
        "Can't reach your storage",
      );
      expect(
        fetch.mock.calls.find(([url]) => String(url) === photo.contentUrl)?.[1]?.signal?.aborted,
      ).toBe(true);
      fetch.mockImplementation(real);
      await click(getByRole(view.host, "button", { name: "Retry" }));
      await act(async () => late.resolve(response));
      expect(cancel).toHaveBeenCalledOnce();
      expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps a slow whole video while bytes are arriving", async () => {
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const writer = stream.writable.getWriter();
    await override(new Response(stream.readable, { headers: { "content-type": "video/mp4" } }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const view = await mount(h(VideoPlayer, { photo }));
      await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS - 1));
      await act(() => writer.write(Uint8Array.of(7)));
      await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS - 1));
      await act(() => writer.close());
      expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("stops a whole video when sign-in expires during the download", async () => {
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const writer = stream.writable.getWriter();
    const { library } = await override(new Response(stream.readable));
    const view = await mount(h(VideoPlayer, { photo }));
    library.session.active.mockReturnValue(false);
    await act(() => writer.write(Uint8Array.of(1)));
    expect(stream.readable.locked).toBe(false);
    expect(view.host.querySelector("video")).toBeNull();
  });
  it("doesn't offer a partial response as the whole video", async () => {
    await override(
      new Response("short", {
        status: 206,
        headers: { "content-type": "video/mp4", "content-range": "bytes 0-4/42" },
      }),
    );
    const view = await mount(h(VideoPlayer, { photo }));
    expect(view.host.querySelector("video")).toBeNull();
    expect(getByRole(view.host, "button", { name: "Retry" })).toBeTruthy();
  });
  it.each([
    "leaving",
    "too large",
    "refused",
    "after opting in",
  ])("cancels the whole-file body when the transport ignores abort (%s)", async (when) => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), {
      status: when === "refused" ? 403 : 200,
      headers: {
        "content-type": "video/mp4",
        ...(when === "too large" ? { "content-length": String(VIDEO_PLAYBACK_LIMIT + 1) } : {}),
      },
    });
    const initial =
      when === "after opting in"
        ? new Response(null, { headers: { "content-length": String(VIDEO_PLAYBACK_LIMIT + 1) } })
        : response;
    const { fetch } = await override(initial);
    const view = await mount(h(VideoPlayer, { photo }));
    if (when === "after opting in") {
      fetch.mockResolvedValueOnce(response);
      await click(getByRole(view.host, "button", { name: "Load it anyway" }));
    }
    if (when === "leaving" || when === "after opting in") {
      expect(response.body?.locked).toBe(true);
      expect(cancel).not.toHaveBeenCalled();
    } else {
      expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
      expect(cancel).toHaveBeenCalledOnce();
    }
    await view.unmount();
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  });
  it("discards a whole-file response whose headers arrive after leaving", async () => {
    const cancel = vi.fn();
    const late = Promise.withResolvers<Response>();
    const { fetch } = await setup();
    const send = fetch.getMockImplementation() as typeof globalThis.fetch;
    fetch.mockImplementation((input, init) =>
      String(input) === photo.contentUrl ? late.promise : send(input, init),
    );
    const view = await mount(h(VideoPlayer, { photo }));
    await view.unmount();
    await act(async () => late.resolve(new Response(new ReadableStream({ cancel }))));
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("does not read a video whose declared size is over the limit until asked", async () => {
    const { response } = large([], { "content-length": String(VIDEO_PLAYBACK_LIMIT + 1) });
    const { fetch, real } = await override(response);
    const view = await mount(h(VideoPlayer, { photo }));
    expect(view.host.querySelector("video")).toBeNull();
    expect(view.host.textContent).toContain(
      `This video is over ${formatBytes(VIDEO_PLAYBACK_LIMIT)}`,
    );
    expect(view.host.textContent).toContain(
      `Its size is ${formatBytes(VIDEO_PLAYBACK_LIMIT + 1)}.`,
    );
    fetch.mockImplementation(real);
    await click(getByRole(view.host, "button", { name: "Load it anyway" }));
    expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
  });
  it("asks separately before loading a replacement file under the same photo", async () => {
    const { response } = large([], { "content-length": String(VIDEO_PLAYBACK_LIMIT + 1) });
    const { fetch, real } = await override(response);
    const view = await mount(h(VideoPlayer, { photo }));
    fetch.mockImplementation(real);
    await click(getByRole(view.host, "button", { name: "Load it anyway" }));
    expect(view.host.querySelector("video")).not.toBeNull();
    const other = { ...photo, contentUrl: `${ROOT}photos/originals/changed.mp4` };
    const replacement = large([], { "content-length": String(VIDEO_PLAYBACK_LIMIT * 3) });
    fetch.mockImplementation(async (input, init) =>
      String(input) === other.contentUrl ? replacement.response : real(input, init),
    );
    await view.render(h(VideoPlayer, { photo: other }));
    expect(view.host.querySelector("video")).toBeNull();
    expect(view.host.textContent).toContain("Load it anyway");
  });
  it("warns about the app on a phone before reading a large file", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    const { response } = large([], { "content-length": String(VIDEO_PLAYBACK_LIMIT + 1) });
    await override(response);
    const view = await mount(h(VideoPlayer, { photo }));
    expect(view.host.textContent).toContain("may slow down or stop the app.");
    expect(view.host.textContent).not.toMatch(/browser|\btab\b/i);
    expect(getByRole(view.host, "button", { name: "Load it anyway" })).toBeTruthy();
  });
  it("cancels a body that grows past the limit without a declared size", async () => {
    const { response, cancel } = large([VIDEO_PLAYBACK_LIMIT, 1], {});
    await override(response);
    const view = await mount(h(VideoPlayer, { photo }));
    expect(cancel).toHaveBeenCalled();
    expect(view.host.querySelector("video")).toBeNull();
    expect(view.host.textContent).toContain(
      `This video is over ${formatBytes(VIDEO_PLAYBACK_LIMIT)}`,
    );
    expect(getByRole(view.host, "button", { name: "Load it anyway" })).toBeTruthy();
  });
});

describe("a video that plays while it loads", () => {
  const length = 3 * 2 ** 20;
  let pass: (message: unknown) => void = () => {};
  const worker = {
    controller: {},
    addEventListener: (_type: string, listener: typeof pass) => {
      pass = listener;
    },
  };
  const apple = "Apple Computer, Inc.";
  async function streaming(vendor = "Google Inc.") {
    const context = await setup();
    Object.defineProperty(navigator, "serviceWorker", { value: worker, configurable: true });
    vi.spyOn(navigator, "vendor", "get").mockReturnValue(vendor);
    await context.fetch(photo.contentUrl, {
      method: "PUT",
      headers: { "content-type": "video/mp4" },
      body: new Uint8Array(length),
    });
    const view = await mount(h(VideoPlayer, { photo }));
    const player = () => view.host.querySelector("video") as HTMLVideoElement;
    expect(player().src).toContain("/media-part/");
    const reads = () =>
      context.fetch.mock.calls
        .filter(([url, init]) => String(url) === photo.contentUrl && !init?.method)
        .map(([, init]) => new Headers(init?.headers).get("range"));
    return { ...context, view, player, reads };
  }
  /** The player's question, as the worker passes it on. */
  async function ask(node: HTMLVideoElement, start: number, end?: number) {
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise((resolve) => {
      port1.onmessage = ({ data }) => resolve(data);
    });
    const data = { type: "media-part", id: node.src.split("/").at(-1), start, end };
    pass({ data, ports: [port2] });
    const given = await answer;
    port1.close();
    return given;
  }
  const fail = (node: HTMLVideoElement, code: number) => {
    Object.defineProperty(node, "error", { value: { code }, configurable: true });
    return act(() => node.dispatchEvent(new window.Event("error")));
  };
  afterEach(() => Reflect.deleteProperty(navigator, "serviceWorker"));

  it("reads only the first part before it plays", async () => {
    const { reads, player, view } = await streaming();
    expect(reads()).toEqual(["bytes=0-1048575"]);
    expect(await ask(player(), 0)).toMatchObject({ size: length });
    await view.unmount();
  });
  it("falls back once if Safari stops after the two-byte probe", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { player, reads, view } = await streaming(apple);
      expect(await ask(player(), 0, 1)).toMatchObject({ body: new ArrayBuffer(2), size: length });
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_START_MS - 1));
      expect(reads()).toEqual(["bytes=0-1048575"]);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(player().src).toBe("blob:video/mp4");
      expect(reads()).toEqual(["bytes=0-1048575", null]);
      await fail(player(), 4);
      expect(view.host.textContent).toContain("This browser can't play this video");
      expect(reads()).toHaveLength(2);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("falls back at once if Safari rejects the stream before metadata", async () => {
    const { player, reads, view } = await streaming(apple);
    expect(await ask(player(), 0, 1)).toMatchObject({ body: new ArrayBuffer(2) });
    expect(await ask(player(), 2, 10)).toMatchObject({ body: new ArrayBuffer(9) });
    await fail(player(), 4);
    expect(player().src).toBe("blob:video/mp4");
    expect(reads()).toEqual(["bytes=0-1048575", null]);
    await view.unmount();
  });
  it("retries once as a whole file if play rejects during Safari's probe without an element error", async () => {
    const { player, reads, view } = await streaming(apple);
    await ask(player(), 0, 1);
    const play = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockRejectedValueOnce(new DOMException("Bad probe", "NotSupportedError"))
      .mockResolvedValue(undefined);
    await view.render(h(VideoPlayer, { photo, autoPlay: true }));
    expect(player().src).toBe("blob:video/mp4");
    expect(reads()).toEqual(["bytes=0-1048575", null]);
    expect(play).toHaveBeenCalledTimes(2);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    await view.unmount();
  });
  it("honours an early Play through fallback and reports a rejected restart", async () => {
    const { player, reads, view } = await streaming(apple);
    Object.defineProperty(player(), "paused", { value: false });
    const play = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockRejectedValue(new DOMException("Decoder unavailable", "NotSupportedError"));
    await ask(player(), 0, 1);
    await fail(player(), 4);
    expect(player().src).toBe("blob:video/mp4");
    await act(() => player().dispatchEvent(new Event("loadedmetadata")));
    expect(play).toHaveBeenCalledOnce();
    expect(view.host.textContent).toContain("This browser can't play this video.");
    expect(getByRole(view.host, "link", { name: "Download video" })).toBeTruthy();
    expect(reads()).toEqual(["bytes=0-1048575", null]);
  });
  it.each([
    3, 4,
  ])("reports Safari's codec error %s after the full range started, before metadata", async (code) => {
    const { player, reads, view } = await streaming(apple);
    await ask(player(), 0, 1);
    await ask(player(), 0, length - 1);
    await fail(player(), code);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe(
      "This browser can't play this video.",
    );
    expect(view.host.textContent).toContain("Open in another app");
    expect(getByRole(view.host, "button", { name: "Download video" })).toBeTruthy();
    expect(reads()).toEqual(["bytes=0-1048575"]);
  });
  it.each([
    "waiting",
    "play",
  ])("recovers from a silent %s after metadata without interrupting a resumed player", async (event) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { player, reads, view } = await streaming(apple);
      const send = (event: string) => act(() => player().dispatchEvent(new Event(event)));
      await ask(player(), 0, 1);
      await ask(player(), 0, length - 1);
      await send("loadedmetadata");
      Object.defineProperties(player(), {
        videoWidth: { value: 640 },
        videoHeight: { value: 480 },
      });
      await send("loadeddata");
      await send("waiting");
      await send("canplay");
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_START_MS * 2));
      expect(player().src).toContain("/media-part/");
      await send("waiting");
      await send("playing");
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_START_MS * 2));
      expect(player().src).toContain("/media-part/");
      await send("play");
      await send("pause");
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_START_MS * 2));
      expect(player().src).toContain("/media-part/");
      player().currentTime = 36;
      Object.defineProperty(player(), "paused", { value: false });
      const play = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
      await send(event);
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_START_MS));
      expect(player().src).toBe("blob:video/mp4");
      await send("loadedmetadata");
      expect(player().currentTime).toBe(36);
      expect(play).toHaveBeenCalledOnce();
      // If even the local decoder never plays, leave a usable file and a way to try again.
      await send(event);
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(getByRole(view.host, "link", { name: "Download video" })).toBeTruthy();
      await click(getByRole(view.host, "button", { name: "Retry" }));
      expect(player().src).toBe("blob:video/mp4");
      expect(reads()).toEqual(["bytes=0-1048575", null]);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    [apple, false],
    [apple, true],
    ["Google Inc.", true],
    ["", true],
  ] as const)("falls back once if a part is missing without an element error (vendor=%s, metadata=%s)", async (vendor, loaded) => {
    const { player, reads, view, fetch } = await streaming(vendor);
    const previous = player();
    await ask(previous, 0, 1);
    await ask(previous, 0, 15);
    if (loaded) {
      await act(() => previous.dispatchEvent(new window.Event("loadedmetadata")));
      previous.currentTime = 21;
    }
    fetch.mockResolvedValueOnce(new Response(null, { status: 416 }));
    await act(async () => {
      expect(await ask(previous, 2 ** 20, length - 1)).toBeNull();
    });
    expect(player().src).toBe("blob:video/mp4");
    expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151", null]);
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(player().currentTime).toBe(loaded ? 21 : 0);
    await fail(player(), 4);
    expect(view.host.textContent).toContain("This browser can't play this video");
    expect(reads()).toHaveLength(3);
    await view.unmount();
  });

  it("starts only one fallback when parallel seeks fail together", async () => {
    const { player, fetch, reads } = await streaming(apple);
    const previous = player();
    await ask(previous, 0, length - 1);
    await act(() => previous.dispatchEvent(new Event("loadedmetadata")));
    fetch
      .mockResolvedValueOnce(new Response(null, { status: 416 }))
      .mockResolvedValueOnce(new Response(null, { status: 416 }));
    await act(async () => {
      expect(await Promise.all([ask(previous, 2 ** 20), ask(previous, 2 ** 21)])).toEqual([
        null,
        null,
      ]);
    });
    expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151", "bytes=2097152-", null]);
    expect(player().src).toBe("blob:video/mp4");
  });
  it.each([
    apple,
    "Google Inc.",
    "",
  ])("keeps the original play intent when a part failure is also reported by the player (%s)", async (vendor) => {
    const { player, fetch, reads } = await streaming(vendor);
    const previous = player();
    await ask(previous, 0, length - 1);
    await act(() => previous.dispatchEvent(new Event("loadedmetadata")));
    previous.currentTime = 27;
    Object.defineProperty(previous, "paused", { value: false, configurable: true });
    const play = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    fetch.mockResolvedValueOnce(new Response(null, { status: 416 }));
    await act(async () => {
      expect(await ask(previous, 2 ** 20)).toBeNull();
      // The media element stops and reports the same network error before the remount.
      Object.defineProperties(previous, { paused: { value: true }, error: { value: { code: 2 } } });
      previous.currentTime = 0;
      previous.dispatchEvent(new Event("loadedmetadata"));
      previous.dispatchEvent(new Event("loadeddata"));
      previous.dispatchEvent(new Event("error"));
    });
    expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151", null]);
    expect(player()?.src).toBe("blob:video/mp4");
    await act(() => player().dispatchEvent(new Event("loadedmetadata")));
    expect(player().currentTime).toBe(27);
    expect(play).toHaveBeenCalledOnce();
  });
  it("cancels a stalled part after Safari has metadata and carries on from that position", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { player, reads, view, fetch } = await streaming(apple);
      const previous = player();
      await act(() => previous.dispatchEvent(new window.Event("loadedmetadata")));
      previous.currentTime = 38;
      let signal: AbortSignal | null | undefined;
      fetch.mockImplementationOnce(async (_, init) => {
        signal = init?.signal;
        return new Promise(() => {});
      });
      await act(async () => {
        const waiting = ask(previous, 2 ** 20);
        await vi.advanceTimersByTimeAsync(VIDEO_START_MS);
        expect(signal?.aborted).toBe(true);
        expect(await waiting).toBeNull();
      });
      expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151", null]);
      expect(player().src).toBe("blob:video/mp4");
      await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
      expect(player().currentTime).toBe(38);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("never retries the whole file automatically on a refused part", async () => {
    const { player, reads, view, fetch } = await streaming(apple);
    const starting = player();
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await act(async () => {
      expect(await ask(starting, 2 ** 20)).toBeNull();
    });
    expect(view.host.textContent).toContain("You don't have access");
    await fail(starting, 2);
    expect(view.host.textContent).toContain("You don't have access");
    expect(view.host.textContent).not.toContain("Can't reach your storage");
    expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151"]);
    await click(getByRole(view.host, "button", { name: "Retry" }));
    expect(player().src).toContain("/media-part/");
    expect(reads().at(-1)).toBe("bytes=0-1048575");
    await view.unmount();
  });
  it("keeps a refusal ahead of a simultaneous play rejection, timeout and media error", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { player, reads, view, fetch } = await streaming(apple);
      const starting = player();
      const play = Promise.withResolvers<void>();
      vi.spyOn(window.HTMLMediaElement.prototype, "play").mockReturnValue(play.promise);
      await view.render(h(VideoPlayer, { photo, autoPlay: true }));
      fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
      await act(async () => {
        expect(await ask(starting, 2 ** 20)).toBeNull();
        play.reject(new DOMException("No media", "NotSupportedError"));
        await Promise.resolve();
        vi.advanceTimersByTime(VIDEO_START_MS);
        Object.defineProperty(starting, "error", { value: { code: 4 } });
        starting.dispatchEvent(new Event("error"));
      });
      expect(view.host.textContent).toContain("You don't have access");
      expect(view.host.textContent).not.toContain("Download video");
      expect(view.host.querySelector("video")).toBeNull();
      expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151"]);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("shows a refusal even when Safari stalls without a media error", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { player, reads, view, fetch } = await streaming(apple);
      expect(await ask(player(), 0, 1)).toMatchObject({ body: new ArrayBuffer(2) });
      fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
      await act(async () => {
        expect(await ask(player(), 2 ** 20)).toBeNull();
      });
      await act(() => vi.advanceTimersByTimeAsync(VIDEO_START_MS));
      expect(view.host.textContent).toContain("You don't have access");
      expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151"]);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("stops a loaded video if a later part is refused without an element error", async () => {
    const { player, reads, view, fetch } = await streaming(apple);
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    player().currentTime = 1.5;
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await act(async () => {
      expect(await ask(player(), 2 ** 20)).toBeNull();
    });
    expect(view.host.textContent).toContain("You don't have access");
    expect(reads()).toEqual(["bytes=0-1048575", "bytes=1048576-2097151"]);
    await click(getByRole(view.host, "button", { name: "Retry" }));
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(player().currentTime).toBe(1.5);
    await view.unmount();
  });
  it("keeps the controls available if the browser blocks slideshow autoplay", async () => {
    await setup();
    const play = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockRejectedValue(new DOMException("Play requires a tap", "NotAllowedError"));
    const view = await mount(h(VideoPlayer, { photo, autoPlay: true }));
    expect(play).toHaveBeenCalledOnce();
    expect(view.host.querySelector("video")?.controls).toBe(true);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    await view.unmount();
  });

  it.each([
    401, 403,
  ])("never falls back to a whole video on a thrown %i opening it", async (status) => {
    const { fetch } = await setup();
    Object.defineProperty(navigator, "serviceWorker", { value: worker, configurable: true });
    const send = fetch.getMockImplementation() as typeof globalThis.fetch;
    fetch.mockImplementation(async (input, init) => {
      if (String(input) === photo.contentUrl && new Headers(init?.headers).has("range"))
        throw Object.assign(new Error("Refused"), { status });
      return send(input, init);
    });
    const view = await mount(h(VideoPlayer, { photo }));
    expect(fetch.mock.calls.filter(([url]) => String(url) === photo.contentUrl)).toHaveLength(1);
    expect(view.host.querySelector("video")).toBeNull();
    expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("stops giving even cached bytes to the player as soon as the session ends", async () => {
    const { player, reads, library, view } = await streaming();
    const previous = player();
    expect(await ask(previous, 0, 1)).toBeTruthy();
    library.session.active.mockReturnValue(false);
    await act(async () => {
      expect(await ask(previous, 0, 1)).toBeNull();
      expect(await ask(previous, 2 ** 20)).toBeNull();
    });
    expect(view.host.querySelector("video")).toBeNull();
    expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
    expect(reads()).toHaveLength(1);
  });

  it("does not display an old video during a change of media source at the same URL", async () => {
    const { library, view } = await streaming();
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    state.usePhotos.mockReturnValue({ ...library, session: { ...library.session, fetch } });
    await view.render(h(VideoPlayer, { photo }));
    expect(fetch).toHaveBeenCalled();
    expect(view.host.querySelector("video")).toBeNull();
  });
  it("drops the previous player's decode error when the session changes at the same URL", async () => {
    const { library, view, player } = await streaming();
    await ask(player(), 0, 31);
    await fail(player(), 4);
    expect(view.host.textContent).toContain("can't play this video");
    state.usePhotos.mockReturnValue({ ...library, session: { ...library.session } });
    await view.render(h(VideoPlayer, { photo }));
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    expect(player().src).toContain("/media-part/");
  });
  it("requires fresh metadata and starts from zero after a change of session", async () => {
    const { library, view, player } = await streaming();
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    player().currentTime = 19;
    await fail(player(), 2);
    state.usePhotos.mockReturnValue({ ...library, session: { ...library.session } });
    await view.render(h(VideoPlayer, { photo }));
    expect(view.host.querySelector('[role="status"]')?.textContent).toContain("Loading");
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(player().currentTime).toBe(0);
  });
  it("keeps streaming after Safari gets metadata", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { player, reads, view } = await streaming(apple);
      await ask(player(), 0, 1);
      await ask(player(), 0, 31);
      await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(player().src).toContain("/media-part/");
      expect(reads()).toEqual(["bytes=0-1048575"]);
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("asks first when Safari needs a whole file known to be too large", async () => {
    const context = await setup();
    Object.defineProperty(navigator, "serviceWorker", { value: worker, configurable: true });
    vi.spyOn(navigator, "vendor", "get").mockReturnValue(apple);
    const plain = context.fetch.getMockImplementation() as typeof fetch;
    const reads: (string | null)[] = [];
    context.fetch.mockImplementation(async (input, init) => {
      if (String(input) !== photo.contentUrl) return plain(input, init);
      const range = new Headers(init?.headers).get("range");
      reads.push(range);
      if (!range) return plain(input, init);
      return new Response("test", {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "content-range": `bytes 0-3/${VIDEO_PLAYBACK_LIMIT + 5}`,
          etag: '"1"',
        },
      });
    });
    const view = await mount(h(VideoPlayer, { photo }));
    await fail(view.host.querySelector("video") as HTMLVideoElement, 4);
    expect(reads).toEqual(["bytes=0-1048575"]);
    expect(view.host.textContent).toContain("slow down or stop this tab.");
    await click(getByRole(view.host, "button", { name: "Load it anyway" }));
    expect(reads).toEqual(["bytes=0-1048575", null]);
    expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
    await view.unmount();
  });
  it("reads the file whole when the player never got a part", async () => {
    const { reads, player, view } = await streaming();
    await fail(player(), 4);
    expect(player().src).toBe("blob:video/mp4");
    expect(reads()).toEqual(["bytes=0-1048575", null]);
    await view.unmount();
  });
  it("says so when the browser got the video and can't play it, with a way to download it", async () => {
    const { reads, player, view } = await streaming();
    await ask(player(), 0);
    await fail(player(), 4);
    expect(view.host.textContent).toContain("This browser can't play this video");
    const saved = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockReturnValue();
    await click(getByRole(view.host, "button", { name: "Download video" }));
    await vi.waitFor(() => expect(saved).toHaveBeenCalled());
    expect(reads()).toEqual(["bytes=0-1048575", null]);
    await view.unmount();
  });
  it("plays on when it was started before its length was known", async () => {
    // The player used to pause as soon as the length arrived.
    const { pause, player, view } = await streaming();
    pause.mockClear();
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(pause).not.toHaveBeenCalled();
    await view.unmount();
    expect(pause).toHaveBeenCalled();
  });
  it("goes on where it stopped after a part couldn't be read", async () => {
    const { fetch, player, view } = await streaming();
    await ask(player(), 0);
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(player().currentTime).toBe(0);
    // Someone replaced the file: its parts don't belong to what was shown so far.
    await fetch(photo.contentUrl, {
      method: "PUT",
      headers: { "content-type": "video/mp4" },
      body: new Uint8Array(length),
    });
    expect(await ask(player(), 2 ** 20)).toBeNull();
    const before = player().src;
    player().currentTime = 41;
    await fail(player(), 2);
    await click(getByRole(view.host, "button", { name: "Retry" }));
    expect(player().src).not.toBe(before);
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(player().currentTime).toBe(41);
    await view.unmount();
  });
  it("reads the file whole after stopping twice at the same place", async () => {
    const { player, reads, view } = await streaming();
    for (const last of [false, true]) {
      await ask(player(), 0);
      await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
      player().currentTime = 41;
      expect(await ask(player(), length)).toBeNull();
      await fail(player(), 2);
      await click(getByRole(view.host, "button", { name: "Retry" }));
      expect(player().src.startsWith("blob:")).toBe(last);
    }
    expect(reads().at(-1)).toBeNull();
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(player().currentTime).toBe(41);
    await view.unmount();
  });
  it("tries part by part again after an outage in which the whole file failed too", async () => {
    const { fetch, player, view } = await streaming();
    const plain = fetch.getMockImplementation() as typeof globalThis.fetch;
    fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await fail(player(), 4);
    expect(player()).toBeNull();
    fetch.mockImplementation(plain);
    await click(getByRole(view.host, "button", { name: "Retry" }));
    expect(player().src).toContain("/media-part/");
    await view.unmount();
  });
  it("says that it can be played again once Retry is pressed", async () => {
    // A slideshow used to leave a video four seconds after it failed, although it played again.
    const { view: other } = await streaming();
    await other.unmount();
    const onUnplayable = vi.fn();
    const view = await mount(h(VideoPlayer, { photo, onUnplayable }));
    const player = () => view.host.querySelector("video") as HTMLVideoElement;
    expect(onUnplayable).toHaveBeenLastCalledWith(false);
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    await fail(player(), 2);
    expect(onUnplayable).toHaveBeenLastCalledWith(true);
    await click(getByRole(view.host, "button", { name: "Retry" }));
    expect(onUnplayable).toHaveBeenLastCalledWith(false);
    await view.unmount();
  });
  it("keeps playing part by part when it stopped at two different places", async () => {
    const { player, view } = await streaming();
    for (const place of [500, 100]) {
      await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
      player().currentTime = place;
      await fail(player(), 2);
      await click(getByRole(view.host, "button", { name: "Retry" }));
      expect(player().src).toContain("/media-part/");
    }
    await view.unmount();
  });
  it("reads the file whole when the server refuses the question for a part", async () => {
    const context = await setup();
    Object.defineProperty(navigator, "serviceWorker", { value: worker, configurable: true });
    vi.spyOn(navigator, "vendor", "get").mockReturnValue("Google Inc.");
    const plain = context.fetch.getMockImplementation() as typeof fetch;
    context.fetch.mockImplementation(async (input, init) => {
      if (new Headers(init?.headers).has("range")) throw new TypeError("Failed to fetch");
      return plain(input, init);
    });
    const view = await mount(h(VideoPlayer, { photo }));
    expect(view.host.querySelector("video")?.src).toBe("blob:video/mp4");
    await view.unmount();
  });
  it("says that it is loading until its length is known", async () => {
    const { player, view } = await streaming();
    expect(view.host.querySelector("[role=status]")?.textContent).toBe("Loading Lake clip…");
    await act(() => player().dispatchEvent(new window.Event("loadedmetadata")));
    expect(view.host.querySelector("[role=status]")).toBeNull();
    await view.unmount();
  });
  it("gives a slow connection longer before it offers to try again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { view, player } = await streaming();
      await act(() => vi.advanceTimersByTimeAsync(44_000));
      expect(player()).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(player()).toBeNull();
      expect(getByRole(view.host, "button", { name: "Retry" })).toBeTruthy();
      await view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
