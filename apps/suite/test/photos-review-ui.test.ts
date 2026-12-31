// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { click, h, mount } from "./drive-ui-dom";

const state = vi.hoisted(() => ({ usePhotos: vi.fn() }));
vi.mock("../src/apps/photos/state/photos-context", () => state);
vi.mock("../src/apps/photos/components/photos-app", () => ({
  useRequestUpload: () => vi.fn(),
  useUploadChoice: () => ({ choose: vi.fn() }),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/photos/albums",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// Radix must load after the DOM harness installs browser globals.
const { AlbumsScreen } = await import("../src/apps/photos/components/albums-screen");
const { CollectionScreen } = await import("../src/apps/photos/components/collections");
const { TrashScreen } = await import("../src/apps/photos/components/trash-screen");
const { PhotoGrid } = await import("../src/apps/photos/components/photo-grid");
const { getByRole } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)("@testing-library/dom") as {
  getByRole(container: HTMLElement, role: string, options: { name: string | RegExp }): HTMLElement;
};
const ROOT = "https://ui.demo.pod/";
const photo: LibraryPhoto = {
  url: `${ROOT}photos/items/one.ttl`,
  ref: `${ROOT}photos/items/one.ttl#it`,
  etag: '"one"',
  readOnly: false,
  name: "Garden",
  created: "2026-10-29T12:00:00Z",
  contentUrl: `${ROOT}photos/originals/one.png`,
  keywords: [],
  exif: {},
};
afterEach(() => vi.restoreAllMocks());
async function setup() {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(photo.contentUrl, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: new Uint8Array([1, 2, 3]),
  });
  state.usePhotos.mockReturnValue({
    status: "ready",
    photos: [photo],
    favourites: [],
    trash: [],
    warnings: 0,
    unrestored: new Set(),
    albumFailures: [],
    albums: [
      {
        name: "Weekend",
        url: `${ROOT}photos/albums/weekend.ttl`,
        coverUrl: photo.ref,
        members: [photo.ref, `${ROOT}photos/items/two.ttl#it`],
      },
    ],
    session: { storageUrl: ROOT, fetch: pod.fetch },
  });
}
it("keeps an album card's accessible name unchanged when its decorative cover loads", async () => {
  await setup();
  const view = await mount(h(AlbumsScreen));
  const card = getByRole(view.host, "link", { name: /^Weekend 1 photo .*2026$/ });
  const image = card.querySelector("img");
  expect(image).not.toBeNull();
  expect(image?.getAttribute("alt")).toBe("");
  expect(image?.closest('[aria-hidden="true"]')).not.toBeNull();
});
it.each([0, 1])("shows album-specific failures with Retry when %s albums loaded", async (count) => {
  await setup();
  const snapshot = state.usePhotos();
  const refresh = vi.fn().mockResolvedValue(undefined);
  state.usePhotos.mockReturnValue({
    ...snapshot,
    albums: snapshot.albums.slice(0, count),
    albumFailures: [{ url: `${ROOT}photos/albums/broken.ttl`, error: new Error("Bad RDF") }],
    warnings: 1,
    refresh,
  });
  const view = await mount(h(AlbumsScreen));
  expect(view.host.textContent).toContain("1 album couldn't be read.");
  expect(view.host.textContent).not.toContain("A home for every story");
  expect(view.host.querySelectorAll(".pho-album-card")).toHaveLength(count);
  if (count === 0) expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
  await click(getByRole(view.host, "button", { name: "Retry" }));
  expect(refresh).toHaveBeenCalledOnce();
  state.usePhotos.mockReturnValue({ ...snapshot, refresh });
  await view.render(h(AlbumsScreen));
  expect(view.host.textContent).not.toContain("couldn't be read");
});
it("gives incomplete trash moves their own Resume action and excludes them from normal bulk actions", async () => {
  await setup();
  const snapshot = state.usePhotos();
  const resume = vi.fn().mockResolvedValue(true);
  const restore = vi.fn().mockResolvedValue(true);
  const recoveryUrl = `${ROOT}photos/.trash/recovery.ttl`;
  const trashedUrl = `${ROOT}photos/.trash/complete.ttl`;
  const recovery = {
    url: recoveryUrl,
    photo,
    etag: '"recovery"',
    record: { originalUrl: photo.url },
    status: "needs-recovery",
  };
  state.usePhotos.mockReturnValue({ ...snapshot, resume, restore, trash: [recovery] });
  const view = await mount(h(TrashScreen));
  const card = view.host.querySelector(".pho-trash-card") as HTMLElement;
  expect(card.textContent).toContain("Partly deleted");
  expect(card.textContent).not.toContain("Restore");
  expect(card.textContent).not.toContain("Delete forever");
  expect(getByRole(view.host, "button", { name: "Empty trash" }).hasAttribute("disabled")).toBe(
    true,
  );
  await click(getByRole(card, "button", { name: "Resume" }));
  expect(resume).toHaveBeenLastCalledWith([recoveryUrl]);
  await click(getByRole(card, "checkbox", { name: "Select Garden" }));
  const selection = view.host.querySelector(".pho-selection") as HTMLElement;
  expect(selection.textContent).not.toContain("Restore");
  expect(selection.textContent).not.toContain("Delete forever");
  await click(getByRole(selection, "button", { name: "Resume" }));
  expect(resume).toHaveBeenLastCalledWith([recoveryUrl]);
  // A mixed selection can only restore fully moved photos.
  state.usePhotos.mockReturnValue({
    ...snapshot,
    resume,
    restore,
    trash: [recovery, { ...recovery, url: trashedUrl, status: "trashed" }],
  });
  await view.render(h(TrashScreen));
  for (const item of view.host.querySelectorAll<HTMLElement>(".pho-trash-card"))
    await click(getByRole(item, "checkbox", { name: "Select Garden" }));
  await click(
    getByRole(view.host.querySelector(".pho-selection") as HTMLElement, "button", {
      name: "Restore",
    }),
  );
  expect(restore).toHaveBeenLastCalledWith([trashedUrl]);
});
it("keeps an older unfinished deletion out of Empty trash until its remaining files are reviewed", async () => {
  await setup();
  const snapshot = state.usePhotos();
  const purge = vi.fn().mockResolvedValue(true);
  const old = {
    url: `${ROOT}photos/.trash/older.ttl`,
    photo,
    etag: '"older"',
    reviewFiles: new Map([[photo.contentUrl, '"first"']]),
    record: { originalUrl: photo.url, state: "purging" },
  };
  const other = { url: `${ROOT}photos/.trash/two.ttl`, photo, etag: '"two"', record: {} };
  state.usePhotos.mockReturnValue({ ...snapshot, purge, trash: [old, other] });
  const view = await mount(h(TrashScreen));
  await click(getByRole(view.host, "button", { name: "Empty trash" }));
  const empty = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(empty.textContent).toContain("need review");
  await click(getByRole(empty, "button", { name: "Empty trash" }));
  expect(purge).toHaveBeenCalledWith([other.url]);
  await click(getByRole(view.host, "button", { name: "Review files" }));
  const review = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(review.textContent).toContain("originals/one.png");
  expect(review.textContent).toContain("may have changed");
  const newer = { ...old, reviewFiles: new Map([[photo.contentUrl, '"changed"']]) };
  state.usePhotos.mockReturnValue({ ...snapshot, purge, trash: [newer] });
  await view.render(h(TrashScreen));
  await click(getByRole(review, "button", { name: "Delete forever" }));
  expect(purge).toHaveBeenLastCalledWith([old.url], old.reviewFiles);
  expect(getByRole(view.host, "button", { name: "Empty trash" }).hasAttribute("disabled")).toBe(true);
});
it("selects trash records independently when two records describe the same original subject", async () => {
  await setup();
  const snapshot = state.usePhotos();
  const urls = [`${ROOT}photos/.trash/first.ttl`, `${ROOT}photos/.trash/second.ttl`];
  const restore = vi.fn().mockResolvedValue(true);
  const purge = vi.fn().mockResolvedValue(true);
  state.usePhotos.mockReturnValue({
    ...snapshot,
    restore,
    purge,
    trash: urls.map((url) => ({
      url,
      photo,
      etag: '"trash"',
      record: { originalUrl: photo.url },
    })),
  });
  const errors = vi.spyOn(console, "error");
  const view = await mount(h(TrashScreen));
  const cards = view.host.querySelectorAll<HTMLElement>(".pho-trash-card");
  expect(cards).toHaveLength(2);
  expect(
    [...view.host.querySelectorAll("[data-photo-ref]")].map((node) =>
      node.getAttribute("data-photo-ref"),
    ),
  ).toEqual(urls);
  const first = cards[0] as HTMLElement;
  const second = cards[1] as HTMLElement;
  await click(getByRole(first, "checkbox", { name: "Select Garden" }));
  expect(first.querySelector("input")?.checked).toBe(true);
  expect(second.querySelector("input")?.checked).toBe(false);
  expect(view.host.textContent).toContain("1 selected");
  await click(
    getByRole(view.host.querySelector(".pho-selection") as HTMLElement, "button", {
      name: "Restore",
    }),
  );
  expect(restore).toHaveBeenLastCalledWith([urls[0]]);
  await click(getByRole(second, "button", { name: "Restore" }));
  expect(restore).toHaveBeenLastCalledWith([urls[1]]);
  // A finished bulk action ends the selection.
  expect(view.host.querySelector(".pho-selection")).toBeNull();
  await click(getByRole(first, "checkbox", { name: "Select Garden" }));
  expect(first.querySelector("input")?.checked).toBe(true);
  expect(second.querySelector("input")?.checked).toBe(false);
  await click(
    getByRole(view.host.querySelector(".pho-selection") as HTMLElement, "button", {
      name: "Delete forever",
    }),
  );
  await click(
    getByRole(document.querySelector('[role="dialog"]') as HTMLElement, "button", {
      name: "Delete forever",
    }),
  );
  expect(purge).toHaveBeenCalledWith([urls[0]]);
  expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key|unique.*key/);
  expect(view.host.textContent).toContain("Photos stay here until you delete them forever.");
});
it.each([
  "Delete forever",
  "Empty trash",
])("does not confirm %s for a different photo that took the same address while the dialog was open", async (name) => {
  await setup();
  const snapshot = state.usePhotos();
  const purge = vi.fn().mockResolvedValue(true);
  const selected = {
    url: `${ROOT}photos/.trash/first.ttl`,
    photo,
    etag: '"first"',
    record: { originalUrl: photo.url },
  };
  state.usePhotos.mockReturnValue({ ...snapshot, purge, trash: [selected] });
  const view = await mount(h(TrashScreen));
  await click(getByRole(view.host, "button", { name }));
  const replacement = {
    ...selected,
    etag: '"next"',
    photo: { ...photo, name: "A different photo" },
  };
  state.usePhotos.mockReturnValue({ ...snapshot, purge, trash: [replacement] });
  await view.render(h(TrashScreen));
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  await click(getByRole(dialog, "button", { name }));
  expect(purge).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("A different photo");
  expect(view.host.textContent).toContain("Trash changed");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it.each([
  "purging",
  "restoring",
])("offers only the possible next action for a photo already %s", async (step) => {
  await setup();
  const snapshot = state.usePhotos();
  const item = {
    url: `${ROOT}photos/.trash/first.ttl`,
    photo,
    etag: '"first"',
    record: { originalUrl: photo.url, state: step },
  };
  state.usePhotos.mockReturnValue({ ...snapshot, trash: [item] });
  const view = await mount(h(TrashScreen));
  const card = view.host.querySelector(".pho-trash-card") as HTMLElement;
  const can = step === "purging" ? "Delete forever" : "Restore";
  const cannot = step === "purging" ? "Restore" : "Delete forever";
  expect(card.textContent).toContain(can);
  expect(card.textContent).not.toContain(cannot);
  expect(getByRole(view.host, "button", { name: "Empty trash" }).hasAttribute("disabled")).toBe(
    step === "restoring",
  );
  await click(getByRole(card, "checkbox", { name: "Select Garden" }));
  const bar = view.host.querySelector(".pho-selection") as HTMLElement;
  expect(bar.textContent).toContain(can);
  expect(bar.textContent).not.toContain(cannot);
});
it("shows Favourites under its own heading", async () => {
  await setup();
  const view = await mount(h(CollectionScreen, { kind: "favourites" }));
  expect(getByRole(view.host, "heading", { name: "Favourites" })).toBeDefined();
});
it("uses the default browser locale for day headings and labels connector photos", async () => {
  await setup();
  // jsdom has no layout, and a phone's grid has no day headings.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  const formatter = Intl.DateTimeFormat;
  const requested: Intl.LocalesArgument[] = [];
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function DateTimeFormat(locale, options) {
    requested.push(locale);
    return new formatter(locale ?? "en-GB", options);
  });
  const view = await mount(
    h(PhotoGrid, {
      photos: [{ ...photo, source: "google-photos", readOnly: true }],
      from: "/photos",
      selecting: false,
      selected: new Set<string>(),
      onSelection: vi.fn(),
    }),
  );
  expect(getByRole(view.host, "heading", { name: "Thursday, 29 October 2026" })).toBeDefined();
  expect(requested.every((locale) => locale === undefined)).toBe(true);
  expect(view.host.querySelector('[data-source="google-photos"]')?.textContent).toContain(
    "From Google Photos",
  );
});
