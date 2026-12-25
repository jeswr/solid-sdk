// AUTHORED-BY Claude Opus 5.6
// What the person sees and keeps in Photos: the viewer's place, unsaved text and the focus.
import { createRequire } from "node:module";
import { useEffect, useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openedFrom, photoOpened, returnTo } from "../src/apps/photos/lib/browser/last-viewed";
import type { StoredAlbum } from "../src/apps/photos/lib/data/albums";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

const state = vi.hoisted(() => ({ usePhotos: vi.fn(), PhotosProvider: vi.fn() }));
const route = vi.hoisted(() => ({ pathname: "/photos", search: "", back: vi.fn(), go: vi.fn() }));
const who = vi.hoisted(() => ({ sharedFromHere: vi.fn() }));
const others = vi.hoisted(() => ({ readSharedPhotos: vi.fn() }));
const messages = vi.hoisted(() => ({ toast: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
const account = vi.hoisted(() => ({ session: {} as object }));
vi.mock("../src/apps/photos/state/photos-context", () => state);
vi.mock("../src/apps/photos/lib/data/access", async (original) => ({
  ...(await original<object>()),
  ...who,
}));
vi.mock("../src/apps/photos/lib/data/shared-library", async (original) => ({
  ...(await original<object>()),
  ...others,
  opensAtOnce: () => true,
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<object>()),
  toast: Object.assign(messages.toast, messages),
}));
vi.mock("@/shell/app-frame", async (original) => ({
  ...(await original<object>()),
  AppSessionGuard: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/session/pod-session", async (original) => ({
  ...(await original<object>()),
  PodSessionProvider: ({ children }: { children: unknown }) => children,
  usePodSessionState: () => ({ status: "ready", session: account.session }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ push: route.go, replace: route.go, back: route.back }),
  useSearchParams: () => new URLSearchParams(route.search),
}));
const { Viewer } = await import("../src/apps/photos/components/viewer");
const { LightboxScreen } = await import("../src/apps/photos/components/lightbox");
const { CollectionScreen, PhotoCollection } = await import(
  "../src/apps/photos/components/collections"
);
const { PhotoGrid } = await import("../src/apps/photos/components/photo-grid");
const { PickPhotosDialog } = await import("../src/apps/photos/components/album-dialogs");
const { PhotoInfo } = await import("../src/apps/photos/components/photo-info");
const { PhotosApp } = await import("../src/apps/photos/components/photos-app");
const { SharedAlbumScreen } = await import("../src/apps/photos/components/shared-screens");
const { plainFileHref } = await import("../src/apps/drive/lib/files/urls");
const { SharedLinkError } = await import("../src/apps/photos/lib/data/shared-library");
const { getByRole, queryByRole } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)("@testing-library/dom") as Record<
  "getByRole" | "queryByRole",
  (container: HTMLElement, role: string, options?: { name: string | RegExp }) => HTMLElement
>;

const ROOT = "https://fixes.demo.pod/";
const photoOf = (id: string, more: Partial<LibraryPhoto> = {}): LibraryPhoto => ({
  url: `${ROOT}photos/items/${id}.ttl`,
  ref: `${ROOT}photos/items/${id}.ttl#it`,
  etag: `"${id}"`,
  readOnly: false,
  name: id,
  created: "2026-10-29T12:00:00Z",
  contentUrl: `${ROOT}photos/originals/${id}.png`,
  keywords: [],
  exif: {},
  ...more,
});
const [a, b, c] = ["a", "b", "c"].map((id) => photoOf(id)) as [
  LibraryPhoto,
  LibraryPhoto,
  LibraryPhoto,
];
let library: Record<string, unknown>;
function use(more: Record<string, unknown> = {}) {
  library = {
    status: "ready",
    photos: [a, b, c],
    favourites: [],
    trash: [],
    albums: [],
    albumFailures: [],
    warnings: 0,
    uploads: [],
    io: { root: `${ROOT}photos/` },
    session: {
      mode: "demo",
      webId: `${ROOT}profile/card#me`,
      storageUrl: ROOT,
      // No picture loads: what is tested here doesn't wait for one.
      fetch: async () => new Response(null, { status: 503 }),
    },
    ...more,
  };
  state.usePhotos.mockImplementation(() => library);
}
beforeEach(() => {
  use();
  Object.assign(route, { pathname: "/photos", search: "" });
  who.sharedFromHere.mockResolvedValue([]);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
});
afterEach(() => {
  returnTo("/photos");
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const mock of [route.back, route.go, who.sharedFromHere, others.readSharedPhotos])
    mock.mockReset();
  for (const mock of Object.values(messages)) mock.mockReset();
});
const field = (element: HTMLElement, value: string) =>
  act(async () => {
    const prototype =
      element.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("keeps the viewer's place when its photo leaves the collection", async () => {
  const onNavigate = vi.fn();
  const props = { photo: b, onNavigate, onClose: vi.fn(), info: null };
  const view = await mount(h(Viewer, { ...props, photos: [a, b, c] }));
  await view.render(h(Viewer, { ...props, photos: [a, c] }));
  expect(document.querySelector(".pho-position")?.textContent).toBe("Photo 2 / 3");
  await click(getByRole(document.body, "button", { name: "Next photo" }));
  expect(onNavigate).toHaveBeenCalledWith(c);
});

it("moves a slideshow on from a photo that can't be loaded", async () => {
  vi.useFakeTimers();
  const onNavigate = vi.fn();
  await mount(
    h(Viewer, {
      photos: [a, b],
      photo: a,
      onNavigate,
      onClose: vi.fn(),
      info: null,
      play: true,
    }),
  );
  for (let second = 0; second < 6 && !onNavigate.mock.calls.length; second += 1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
  expect(onNavigate).toHaveBeenCalledWith(b);
});

it("closes the viewer at once when the only photo is deleted", async () => {
  use({ photos: [a], moveToTrash: vi.fn(() => new Promise(() => {})) });
  route.pathname = `/photos/p/${encodeRef(a.ref)}`;
  await mount(h(LightboxScreen));
  await click(getByRole(document.body, "button", { name: "Delete" }));
  expect(route.go).toHaveBeenCalledWith("/photos", { scroll: false });
  // The photo goes once the viewer has left it, so that it never shows as missing.
  // Undo is there at once: Ctrl+Z used to undo the change before it until then.
  expect(library.moveToTrash).toHaveBeenCalledExactlyOnceWith([a], expect.any(Promise));
  await vi.mocked(library.moveToTrash as (photos: unknown, left: Promise<void>) => void).mock
    .calls[0]?.[1];
});

it("puts the focus on the next photo after a bulk delete, and on the heading when none is left", async () => {
  const moveToTrash = vi.fn(async (gone: LibraryPhoto[]) => {
    library = {
      ...library,
      photos: (library.photos as LibraryPhoto[]).filter((photo) => !gone.includes(photo)),
    };
    await draw();
    return true;
  });
  use({ moveToTrash });
  const collection = () =>
    h(PhotoCollection, {
      photos: library.photos as LibraryPhoto[],
      from: "/photos",
      title: "Photos",
      empty: "Nothing",
    });
  const view = await mount(collection());
  const draw = () => view.render(collection());
  const remove = async (...names: string[]) => {
    await click(getByRole(view.host, "button", { name: "Select photos" }));
    for (const name of names)
      await click(getByRole(view.host, "checkbox", { name: `Select ${name}` }));
    await click(
      getByRole(view.host.querySelector(".pho-selection") as HTMLElement, "button", {
        name: "Delete",
      }),
    );
  };
  await remove("b");
  expect(document.activeElement?.getAttribute("data-photo-ref")).toBe(c.ref);
  await remove("a");
  expect(document.activeElement?.getAttribute("data-photo-ref")).toBe(c.ref);
  await remove("c");
  expect(document.activeElement?.textContent).toBe("Photos");
});

it("returns from an On this day photo to its link", async () => {
  const link = document.createElement("a");
  link.href = "/photos";
  link.dataset.memory = a.ref;
  document.body.append(link);
  photoOpened("/photos", a.ref, 0, true);
  await mount(
    h(PhotoGrid, {
      photos: [a, b],
      from: "/photos",
      selecting: false,
      selected: new Set<string>(),
    }),
  );
  expect(document.activeElement).toBe(link);
  link.remove();
});

it("doesn't use up the library's place when photos are picked for an album", async () => {
  photoOpened("/photos", b.ref, 0);
  const album: StoredAlbum = {
    url: `${ROOT}photos/albums/trip.ttl`,
    name: "Trip",
    etag: null,
    members: [],
  };
  await mount(h(PickPhotosDialog, { album, open: true, onClose: vi.fn() }));
  expect(document.querySelectorAll(".pho-picker [data-photo-ref]")).toHaveLength(3);
  expect(openedFrom("/photos")).toBe(true);
});

it("keeps a caption that couldn't be saved, also after the photo is closed", async () => {
  const editPhoto = vi.fn().mockResolvedValue(false);
  use({ editPhoto });
  const view = await mount(h(PhotoInfo, { photo: a }));
  const caption = () => getByRole(document.body, "textbox", { name: "Caption" });
  await field(caption(), "The old pier");
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  // Closing saves; the failure is told where the person is by then.
  await view.unmount();
  await vi.waitFor(() => expect(messages.error).toHaveBeenCalled());
  expect(messages.error.mock.calls[0]?.[0]).toContain("The caption of “a” isn't saved.");
  const again = await mount(h(PhotoInfo, { photo: a }));
  expect((caption() as HTMLTextAreaElement).value).toBe("The old pier");
  expect(getByRole(again.host, "alert").textContent).toContain("Couldn't save the caption");
  editPhoto.mockResolvedValue(true);
  await click(getByRole(again.host, "button", { name: "Try again" }));
  expect(editPhoto).toHaveBeenLastCalledWith(a, { description: "The old pier" });
  expect(queryByRole(again.host, "alert")).toBeNull();
  const saved = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(saved);
  expect(saved.defaultPrevented).toBe(false);
});

it("offers a keyword again when it couldn't be saved", async () => {
  use({ editPhoto: vi.fn().mockResolvedValue(false) });
  const view = await mount(h(PhotoInfo, { photo: a }));
  const input = view.host.querySelector<HTMLInputElement>('[aria-label="New keyword"]');
  if (!input) throw new Error("Missing field");
  await field(input, "harbour");
  await click(getByRole(view.host, "button", { name: "Add" }));
  expect(input.value).toBe("harbour");
});

it("moves Today on to the next day while Photos stays open", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-29T23:58:30") });
  const today = photoOf("late", { created: "2026-10-29T22:00:00Z" });
  const view = await mount(
    h(PhotoGrid, {
      photos: [today],
      from: "/photos",
      selecting: false,
      selected: new Set<string>(),
    }),
  );
  const day = () => view.host.querySelector(".pho-day-header [aria-hidden]")?.textContent;
  const before = day();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3 * 60_000);
  });
  expect(before).toBe("Today");
  expect(day()).toBe("Yesterday");
});

const sharedAlbum = (title: string) => ({
  title,
  photos: [a, b],
  hidden: 0,
  source: {
    storageUrl: ROOT,
    fetch: async (url: string) =>
      url.endsWith("a.png")
        ? new Response("x", { headers: { "content-type": "image/png" } })
        : new Response(null, { status: 500 }),
  },
});
it("never shows one shared album under another's address", async () => {
  const [one, two] = ["one", "two"].map((id) => `https://bob.example/photos/albums/${id}.ttl`) as [
    string,
    string,
  ];
  others.readSharedPhotos.mockImplementation((url: string) =>
    url === one ? Promise.resolve(sharedAlbum("First trip")) : new Promise(() => {}),
  );
  // What is on the screen as soon as each address is drawn, before anything loads.
  const drawn: (string | null)[] = [];
  const Watch = () => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: once for each address
    useLayoutEffect(() => {
      drawn.push(document.body.textContent);
    }, [route.pathname]);
    return null;
  };
  const page = () => h("div", null, h(CollectionScreen, { kind: "album" }), h(Watch));
  route.pathname = `/photos/a/${encodeRef(one)}`;
  const view = await mount(page());
  expect(view.host.textContent).toContain("First trip");
  route.pathname = `/photos/a/${encodeRef(two)}`;
  await view.render(page());
  expect(drawn).toHaveLength(2);
  expect(drawn[1]).not.toContain("First trip");
});

it("leaves shared photos that couldn't be copied selected", async () => {
  use({ upload: vi.fn() });
  const url = "https://bob.example/photos/albums/copies.ttl";
  others.readSharedPhotos.mockResolvedValue(sharedAlbum("Copies"));
  route.pathname = `/photos/a/${encodeRef(url)}`;
  const view = await mount(h(CollectionScreen, { kind: "album" }));
  await click(getByRole(view.host, "button", { name: "Select photos" }));
  for (const name of ["a", "b"])
    await click(getByRole(view.host, "checkbox", { name: `Select ${name}` }));
  await click(getByRole(view.host, "button", { name: "Save to my photos" }));
  await vi.waitFor(() =>
    expect(messages.error).toHaveBeenCalledWith("1 photo couldn't be copied."),
  );
  expect(library.upload).toHaveBeenCalledTimes(1);
  const checked = [...view.host.querySelectorAll<HTMLInputElement>("input:checked")];
  expect(checked.map((box) => box.getAttribute("aria-label"))).toEqual(["Select b"]);
});

const album: StoredAlbum = {
  url: `${ROOT}photos/albums/trip.ttl`,
  name: "Trip",
  etag: '"1"',
  members: [a.ref],
};
async function deleteAlbum() {
  const removeAlbum = vi.fn().mockResolvedValue(true);
  const restoreAlbum = vi.fn();
  use({ albums: [album], removeAlbum, restoreAlbum });
  route.pathname = `/photos/a/${encodeRef(album.url)}`;
  const view = await mount(h(CollectionScreen, { kind: "album" }));
  await act(async () => {
    getByRole(view.host, "button", { name: "Album options" }).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await click(getByRole(document.body, "menuitem", { name: "Delete album" }));
  return { removeAlbum, restoreAlbum };
}
it("deletes an album at once with Undo when nobody else can open it", async () => {
  const { removeAlbum, restoreAlbum } = await deleteAlbum();
  await vi.waitFor(() => expect(removeAlbum).toHaveBeenCalledWith(album));
  expect(messages.toast).toHaveBeenCalledWith(
    "Deleted “Trip”",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  messages.toast.mock.calls[0]?.[1].action.onClick();
  expect(restoreAlbum).toHaveBeenCalledWith(album);
});
it("asks before it deletes a shared album, and says who loses it", async () => {
  who.sharedFromHere.mockResolvedValue([{ type: "webid", id: "https://bob.example/#me" }]);
  const { removeAlbum } = await deleteAlbum();
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Shared with 1 person. They lose the album and its photos",
    ),
  );
  expect(removeAlbum).not.toHaveBeenCalled();
});
it("deletes nothing when it can't tell who an album is shared with", async () => {
  who.sharedFromHere.mockRejectedValue(new Error("Offline"));
  const { removeAlbum } = await deleteAlbum();
  await vi.waitFor(() =>
    expect(messages.error).toHaveBeenCalledWith(expect.stringContaining("so it wasn't deleted")),
  );
  expect(removeAlbum).not.toHaveBeenCalled();
});

it("starts Photos afresh when the account changes", async () => {
  const started: string[] = [];
  state.PhotosProvider.mockImplementation(({ session }: { session: { webId: string } }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: records each new start only
    useEffect(() => {
      started.push(session.webId);
    }, []);
    return null;
  });
  const signedIn = (name: string) => ({
    mode: "solid",
    webId: `https://${name}.example/#me`,
    storageUrl: `https://${name}.example/`,
  });
  account.session = signedIn("alice");
  const view = await mount(h(PhotosApp, null, "page"));
  account.session = signedIn("bob");
  await view.render(h(PhotosApp, null, "page again"));
  expect(started).toEqual(["https://alice.example/#me", "https://bob.example/#me"]);
});

it("hands a file that isn't an album back to Drive, and not one that has gone", async () => {
  const url = "https://carol.example/photos/albums/list.ttl";
  route.pathname = `/photos/a/${encodeRef(url)}`;
  for (const [reason, href] of [
    ["other", plainFileHref(url)],
    ["missing", undefined],
  ] as const) {
    others.readSharedPhotos.mockRejectedValue(new SharedLinkError(reason));
    const view = await mount(h(SharedAlbumScreen, { url }));
    await vi.waitFor(() => expect(view.host.textContent).not.toMatch(/Opening shared/));
    const drive = [...view.host.querySelectorAll("a")].find(
      (link) => link.textContent === "Open in Drive",
    );
    expect(drive?.getAttribute("href")).toBe(href);
    await view.unmount();
  }
});
