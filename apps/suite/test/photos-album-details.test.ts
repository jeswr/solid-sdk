// AUTHORED-BY Codex GPT-6
import { expect, it, vi } from "vitest";
import { createAlbum, type StoredAlbum } from "../src/apps/photos/lib/data/albums";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/types";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("../src/apps/photos/demo/sample", () => ({ ensureSample: async () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/photos/albums",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const { AlbumDetailsDialog, AlbumDialog } = await import(
  "../src/apps/photos/components/album-dialogs"
);
const { PhotosProvider, usePhotos } = await import("../src/apps/photos/state/photos-context");

const root = "https://photos.demo.pod/";

async function fixture(creating = false) {
  const pod = createDemoPod({ root });
  const refused = { enabled: creating, attempts: 0 };
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile#me`,
    storageUrl: root,
    displayName: "Alice",
    fetch: async (input, init) => {
      if (refused.enabled && init?.method === "PUT" && String(input).includes("/albums/walks")) {
        if (++refused.attempts > 12) throw new Error("Kept retrying");
        return new Response(null, { status: 412 });
      }
      return pod.fetch(input, init);
    },
    subscribe: () => () => {},
    reset: async () => {},
  };
  const io = photoDataStorage(session.fetch, root, { verifyDestination: async () => true });
  const album = await createAlbum(io, "Trip", "2026-06-05T18:00:00Z");
  const load = () => io.loadAlbum(album.url);
  const change = async (fields: Partial<StoredAlbum>) => {
    const current = await load();
    if (!current.album || !current.etag) throw new Error("Missing album");
    await io.saveAlbum(album.url, { ...current.album, ...fields }, { etag: current.etag });
  };
  const onClose = vi.fn();
  function Editor() {
    const current = usePhotos().albums[0];
    if (creating) return h(AlbumDialog, { refs: [], open: true, createOnly: true, onClose });
    return current ? h(AlbumDetailsDialog, { album: current, onClose }) : null;
  }
  await mount(h(PhotosProvider, { session, keep: false, children: h(Editor) }));
  const field = (id: string) =>
    document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  const title = creating ? "pho-album-name" : "pho-edit-album";
  await vi.waitFor(() => expect(field(title)?.value).toBe(creating ? "" : "Trip"));
  const type = (id: string, value: string) =>
    act(() => {
      const input = field(id);
      const prototype = Object.getPrototypeOf(input);
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === label,
    );
    if (!button) throw new Error(`Missing button ${label}`);
    await click(button);
    await vi.waitFor(() => expect(field(title).readOnly).toBe(false));
  };
  return { change, load, field, type, press, onClose, refused };
}

it("returns to the typed album name after repeated creation conflicts and lets the person retry", async () => {
  const f = await fixture(true);
  await f.type("pho-album-name", "Walks");
  await f.press("Create album");
  expect(f.refused.attempts).toBe(8);
  expect(f.field("pho-album-name").value).toBe("Walks");
  expect(f.onClose).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("new address");
  f.refused.enabled = false;
  await f.press("Create album");
  expect(f.onClose).toHaveBeenCalledOnce();
});

it.each([
  "name",
  "description",
])("saving just the %s preserves a concurrent edit to the other field", async (edited) => {
  const f = await fixture();
  if (edited === "name") {
    await f.type("pho-edit-album", "North coast");
    await f.change({ description: "A new caption" });
  } else {
    await f.type("pho-edit-description", "A new caption");
    await f.change({ name: "North coast" });
  }
  await f.press("Save");
  expect(f.onClose).toHaveBeenCalledOnce();
  expect((await f.load()).album).toMatchObject({
    name: "North coast",
    description: "A new caption",
  });
});

it.each([
  "name",
  "description",
] as const)("asks again if a competing %s changes after the warning", async (field) => {
  const f = await fixture();
  const id = field === "name" ? "pho-edit-album" : "pho-edit-description";
  await f.type(id, "My draft");
  await f.change({ [field]: "First edit" });
  await f.press("Save");
  expect((await f.load()).album?.[field]).toBe("First edit");
  expect(f.onClose).not.toHaveBeenCalled();
  expect(f.field(id).value).toBe("My draft");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("First edit");
  await f.change({ [field]: "Second edit" });
  await f.press("Save my changes instead");
  expect((await f.load()).album?.[field]).toBe("Second edit");
  expect(f.field(id).value).toBe("My draft");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Second edit");
  await f.press("Save my changes instead");
  expect((await f.load()).album?.[field]).toBe("My draft");
  expect(f.onClose).toHaveBeenCalledOnce();
});

it("keeps both album fields when Escape or Cancel was a mistake", async () => {
  const f = await fixture();
  await f.type("pho-edit-album", "Walking home");
  await f.type("pho-edit-description", "In the rain");
  await key(f.field("pho-edit-description"), "Escape");
  expect(f.onClose).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Discard");
  await f.press("Keep editing");
  expect(f.field("pho-edit-album").value).toBe("Walking home");
  expect(f.field("pho-edit-description").value).toBe("In the rain");
  await f.press("Cancel");
  expect(f.onClose).not.toHaveBeenCalled();
  await f.press("Discard");
  expect(f.onClose).toHaveBeenCalledOnce();
  expect((await f.load()).album?.name).toBe("Trip");
});
