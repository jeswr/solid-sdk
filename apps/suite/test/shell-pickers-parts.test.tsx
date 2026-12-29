// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import type { DriveClient, DriveItem } from "../src/apps/drive/lib/client/client";
import type { PodSession } from "../src/lib/session/types";
import {
  accepts,
  type Choice,
  ChoiceError,
  driveChoice,
  linkOf,
  matches,
  officeChoice,
  onlyPictures,
  photoChoice,
  readChoice,
  takesOffice,
  takesPhotos,
} from "../src/shell/pickers/choices";
import { moveFocus, useOneStop } from "../src/shell/pickers/list-keys";
import { officeFile } from "../src/shell/pickers/office-file";
import { chooseFiles, openPicker, setPickerHost } from "../src/shell/pickers/pick";
import { PickerHost } from "../src/shell/pickers/picker-host";
import { allDriveFiles, allPhotos, folderView } from "../src/shell/pickers/sources";

const dialog = vi.hoisted(() => ({ load: (): object => ({}) }));
vi.mock("../src/shell/pickers/picker-dialog", () => dialog.load());

const photos = vi.hoisted(() => ({ sample: vi.fn(), storage: vi.fn(), library: vi.fn() }));
vi.mock("../src/apps/photos/demo/sample", () => ({ ensureSample: photos.sample }));
vi.mock("../src/apps/photos/lib/data/storage", () => ({ photoDataStorage: photos.storage }));
vi.mock("../src/apps/photos/lib/data/library", () => ({ listLibrary: photos.library }));

const made = vi.hoisted(() => ({
  docx: vi.fn(),
  json: vi.fn(async () => ({ json: {}, page: {} })),
  workbook: vi.fn(),
  xlsx: vi.fn(),
  deck: vi.fn(),
  pptx: vi.fn(),
}));
vi.mock("../src/apps/docs/editor/export-document", () => ({
  makeDocx: made.docx,
  rowExport: made.json,
}));
vi.mock("../src/apps/drive/state/document-work", () => ({
  sheetsService: async () => ({ open: made.workbook }),
}));
vi.mock("../src/apps/sheets/lib/download", () => ({ makeXlsx: made.xlsx }));
vi.mock("../src/apps/slides/lib/data/connect", () => ({
  connectSlides: async () => ({ read: made.deck }),
}));
vi.mock("../src/apps/slides/lib/export", () => ({ makePptx: made.pptx }));

const ROOT = "https://alice.example/";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("takes what the file input would take", () => {
  expect(accepts("", "a.exe", undefined)).toBe(true);
  expect(accepts("*/*", "a.exe", "application/x-msdownload")).toBe(true);
  expect(accepts("image/*, .PDF", "a.png", "image/png")).toBe(true);
  expect(accepts("image/*, .PDF", "Plan.pdf", undefined)).toBe(true);
  expect(accepts("image/*, .PDF", "a.csv", "text/csv")).toBe(false);
  expect(accepts("image/png", "a.jpg", "image/jpeg")).toBe(false);
  expect(accepts("image/png", "no-ending", undefined)).toBe(true);
});

it("knows when Photos is the place to start, and when it is of no use", () => {
  expect(["image/png,.jpg", "image/*"].every(onlyPictures)).toBe(true);
  expect(["", "image/*,.pdf"].some(onlyPictures)).toBe(false);
  expect(["", "*/*", "video/mp4", ".pdf,image/*"].every(takesPhotos)).toBe(true);
  expect(takesPhotos(".pdf,text/csv")).toBe(false);
});

it("finds words in any order and any of the texts", () => {
  expect(matches("wall gull", "Two gulls.jpg", undefined, "On the wall")).toBe(true);
  expect(matches("gull boat", "Two gulls.jpg")).toBe(false);
});

const photo = (details: object) =>
  ({
    url: `${ROOT}photos/items/a.ttl`,
    ref: `${ROOT}photos/items/a.ttl#it`,
    contentUrl: `${ROOT}photos/originals/a.jpg`,
    name: "Gulls",
    keywords: [],
    exif: {},
    etag: null,
    readOnly: false,
    ...details,
  }) as Parameters<typeof photoChoice>[0];
it("names a photo so that its file opens elsewhere", () => {
  expect(photoChoice(photo({}), 5)).toMatchObject({
    name: "Gulls.jpg",
    type: "image/jpeg",
    size: 5,
  });
  expect(photoChoice(photo({ name: " " }), undefined).name).toBe("a.jpg");
  expect(photoChoice(photo({ name: "IMG_1.JPG" }), undefined).name).toBe("IMG_1.JPG");
  const unknown = photoChoice(photo({ contentUrl: `${ROOT}photos/originals/a` }), undefined);
  expect(unknown).toEqual({
    url: `${ROOT}photos/originals/a`,
    item: `${ROOT}photos/items/a.ttl#it`,
    name: "Gulls",
    kind: "photo",
  });
});

it("reads a choice no further than the caller's limit", async () => {
  const { signal } = new AbortController();
  const read = (choice: Partial<Choice>, body: Blob | undefined, accept = "") =>
    readChoice(
      { readLimited: async () => body },
      { url: `${ROOT}a`, name: "a", kind: "file", ...choice },
      { accept, limit: 10, signal },
    );
  await expect(read({}, undefined)).rejects.toMatchObject({ reason: "large" });
  await expect(read({}, new Blob(["x"]), "image/png")).rejects.toBeInstanceOf(ChoiceError);
  await expect(read({}, new Blob(["x"], { type: "text/csv" }), "image/*")).rejects.toMatchObject({
    reason: "type",
  });
  // The storage's type fills in for a name that says nothing.
  expect((await read({}, new Blob(["x"], { type: "image/png" }), "image/*")).type).toBe(
    "image/png",
  );
  expect((await read({}, new Blob(["x"]))).type).toBe("");
});

it("lists a folder by name, with other apps' documents only for a caller that wants links", () => {
  const items: DriveItem[] = [
    { url: `${ROOT}slides/party.ttl`, name: "party.ttl", kind: "file" },
    { url: `${ROOT}sheets/budget/`, name: "Budget", kind: "folder", workbook: true },
    { url: `${ROOT}drive/b.txt`, name: "b.txt", kind: "file", size: 0 },
    { url: `${ROOT}drive/Zoo/`, name: "Zoo", kind: "folder" },
    { url: `${ROOT}drive/Art/`, name: "Art", kind: "folder" },
    { url: `${ROOT}drive/.trash/`, name: ".trash", kind: "folder" },
  ];
  const names = (documents: boolean) => {
    const { folders, files } = folderView(items, ROOT, documents);
    return [folders.map(({ name }) => name), files.map(({ choice }) => choice.name)];
  };
  expect(names(false)).toEqual([["Art", "Zoo"], ["b.txt"]]);
  expect(names(true)).toEqual([
    ["Art", "Zoo"],
    ["b.txt", "Budget", "Party"],
  ]);
  const unknown = driveChoice({ url: `${ROOT}drive/x`, name: "x", kind: "file" });
  expect(linkOf(unknown)).toEqual({ url: `${ROOT}drive/x`, title: "x", kind: "file" });
});

it("uses the app name when the document title has no usable filename characters", () => {
  const file = { url: `${ROOT}docs/a.ttl`, name: "... /?", kind: "file", app: "docs" } as const;
  expect(officeChoice(file)?.name).toBe("docs.docx");
});

it("offers documents as Office files to a caller that takes those, and never notes", () => {
  expect(["", "*/*", ".docx,.pdf"].every(takesOffice)).toBe(true);
  expect(["image/*", ".pdf,text/csv"].some(takesOffice)).toBe(false);
  const item = (url: string, name: string, size = 5): DriveItem => ({
    url: `${ROOT}${url}`,
    name,
    kind: "file",
    size,
  });
  const items = [
    item("docs/plan.ttl", "plan.ttl"),
    item("notes/idea.ttl", "idea.ttl"),
    item("slides/party.ttl", "party.ttl"),
    { url: `${ROOT}sheets/budget/`, name: "Costs: a/b", kind: "folder", workbook: true } as const,
  ];
  const { files } = folderView(items, ROOT, "office");
  expect(files.map(({ choice }) => [choice.name, choice.app, choice.size])).toEqual([
    ["Costs a b.xlsx", "sheets", undefined],
    ["Party.pptx", "slides", undefined],
    ["Plan.docx", "docs", undefined],
  ]);
  expect(files.every(({ choice }) => accepts(".xlsx,.docx,.pptx", choice.name, "x/y"))).toBe(true);
  expect(officeChoice(item("drive/a.txt", "a.txt"))).toBeUndefined();
});

it("makes each kind of document into its Office file, named by its title", async () => {
  const session = { storageUrl: ROOT } as PodSession;
  const client = {
    readRdf: async () => undefined,
  } as unknown as DriveClient;
  const make = (app: Choice["app"], limit = 10, signal = new AbortController().signal) =>
    officeFile(
      client,
      session,
      { url: `${ROOT}x`, name: "Shown.end", kind: "document", type: "a/b", ...(app && { app }) },
      { limit, signal },
    );
  made.docx.mockResolvedValue({ blob: new Blob(["word"]), leftOut: 1 });
  made.deck.mockResolvedValue({ deck: { name: "Party / plans" } });
  made.pptx.mockResolvedValue({ blob: new Blob(["point"]), warning: undefined });
  made.workbook.mockResolvedValue({ metadata: { title: "Budget" }, snapshot: { sheets: {} } });
  made.xlsx.mockResolvedValue(new Blob(["excel"]));

  const slides = await make("slides");
  expect([slides.file.name, slides.file.type, await slides.file.text()]).toEqual([
    "Party plans.pptx",
    "a/b",
    "point",
  ]);
  expect(slides.incomplete).toBe(false);
  // No title could be read, so it keeps the name it was listed under.
  expect(await make("docs")).toMatchObject({ file: { name: "Shown.end" }, incomplete: true });
  expect((await make("sheets")).file.name).toBe("Budget.xlsx");
  await expect(make("sheets", 3)).rejects.toMatchObject({ reason: "large" });
  await expect(make("notes")).rejects.toMatchObject({ reason: "type" });
  await expect(make("slides", 10, AbortSignal.abort())).rejects.toThrow();
});

it("shows a shortcut as the document it stands for", () => {
  const shortcut = (name: string, target?: string): DriveItem => ({
    url: `${ROOT}drive/${name}.shortcut.ttl`,
    name,
    kind: "file",
    ...(target ? { target: `${ROOT}${target}` } : {}),
    ...(target ? { app: target.startsWith("sheets") ? "sheets" : "docs" } : {}),
  });
  const items = [
    shortcut("Plan", "docs/plan.ttl"),
    shortcut("Plan again", "docs/plan.ttl"),
    shortcut("Budget", "sheets/budget/"),
    // Not known yet.
    shortcut("later"),
  ];
  expect(folderView(items, ROOT, true).files.map(({ choice }) => linkOf(choice))).toEqual([
    { url: `${ROOT}sheets/budget/`, title: "Budget", kind: "document", app: "sheets" },
    { url: `${ROOT}docs/plan.ttl`, title: "Plan", kind: "document", app: "docs" },
  ]);
  expect(folderView(items, ROOT, false)).toEqual({ folders: [], files: [] });
});

it("puts the newest first, and documents without a date last", async () => {
  const item = (path: string, modified?: Date): DriveItem => ({
    url: `${ROOT}${path}`,
    name: path.slice(path.indexOf("/") + 1),
    kind: "file",
    ...(modified ? { modified } : {}),
  });
  const kept: Record<string, DriveItem[]> = {
    drive: [item("drive/old.txt", new Date(1)), item("drive/new.txt", new Date(9))],
    notes: [item("notes/one.ttl"), item("notes/two.ttl"), item("notes/dated.ttl", new Date(5))],
  };
  const client = {
    storageUrl: ROOT,
    list: async (url: string) => kept[url.slice(ROOT.length, -1)] ?? [],
  } as unknown as DriveClient;
  const found = await allDriveFiles(client, `${ROOT}drive/`, true);
  expect(found.map(({ choice }) => choice.name)).toEqual([
    "new.txt",
    "Dated",
    "old.txt",
    "One",
    "Two",
  ]);
});

it("reads the photo library without writing, once the demo's sample is there", async () => {
  photos.storage.mockReturnValue({ root: `${ROOT}photos/` });
  photos.library.mockImplementation(async () => {
    expect(photos.sample).toHaveBeenCalledOnce();
    return {
      items: [
        photo({ thumbnailUrl: `${ROOT}photos/thumbs/a.jpg`, created: "2026-03-01T10:00:00Z" }),
        photo({ kind: "video", contentUrl: `${ROOT}photos/originals/b.webm` }),
        photo({ contentUrl: `${ROOT}photos/originals/c.jpg`, description: "A wall" }),
        photo({ contentUrl: "https://other.example/d.jpg" }),
      ],
    };
  });
  const list = vi.fn().mockRejectedValue(new Error("Refused"));
  const session = { mode: "demo", storageUrl: ROOT } as PodSession;
  const found = await allPhotos(session, { list });
  expect(list).toHaveBeenCalledWith(`${ROOT}photos/originals/`);
  expect(found.map(({ thumbnail, day, words, size }) => [thumbnail, day, words, size])).toEqual([
    [`${ROOT}photos/thumbs/a.jpg`, "2026-03-01", "", undefined],
    // A video has no picture of its own to draw.
    ["", undefined, "", undefined],
    [`${ROOT}photos/originals/c.jpg`, undefined, "A wall", undefined],
  ]);
  expect(await photos.storage.mock.calls[0]?.[2].verifyDestination()).toBe(false);
});

it("passes the caller's own limit on", () => {
  const host = vi.fn();
  const release = setPickerHost(host);
  const input = Object.assign(document.createElement("input"), { accept: "image/*" });
  chooseFiles(input, { maxBytes: 7 });
  chooseFiles(input);
  release();
  expect(host.mock.calls[0]?.[0]).toMatchObject({
    accept: "image/*",
    multiple: false,
    maxBytes: 7,
  });
  expect(host.mock.calls[1]?.[0]).not.toHaveProperty("maxBytes");
});

/** Two rows of three, the second one short, as a grid would draw them. */
function Grid({ dir = "ltr", children }: { dir?: "ltr" | "rtl"; children?: ReactNode }) {
  const ids = ["a", "b", "c", "d", "e"];
  const stop = useOneStop(ids);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pane that holds the lists
    <div onKeyDown={moveFocus} style={{ direction: dir }}>
      <input aria-label="Elsewhere" />
      {ids.map((id) => (
        <button key={id} type="button" {...stop(id)} style={{ direction: dir }}>
          {id}
        </button>
      ))}
      {children}
    </div>
  );
}
function place() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const at = "abcde".indexOf(this.textContent);
    return { left: (at % 3) * 100, top: Math.floor(at / 3) * 100 + (at % 3) * 0.4 } as DOMRect;
  });
}
const focused = () => document.activeElement?.textContent;
const press = (key: string, options = {}) =>
  fireEvent.keyDown(document.activeElement as Element, { key, ...options });

it("moves through a grid with the arrow keys, and has one stop for Tab", () => {
  place();
  render(<Grid />);
  const [a, , c] = screen.getAllByRole("button");
  expect(screen.getAllByRole("button").map(({ tabIndex }) => tabIndex)).toEqual([
    0, -1, -1, -1, -1,
  ]);
  a?.focus();
  const steps: [string, string][] = [
    ["ArrowRight", "b"],
    ["ArrowDown", "e"],
    ["ArrowDown", "e"],
    ["ArrowUp", "b"],
    ["ArrowUp", "b"],
    ["ArrowLeft", "a"],
    ["ArrowLeft", "a"],
    ["End", "e"],
    ["Home", "a"],
    ["x", "a"],
  ];
  for (const [key, to] of steps) {
    press(key);
    expect([key, focused()]).toEqual([key, to]);
  }
  // Below the last column there is nothing: the closest one in that row.
  act(() => c?.focus());
  press("ArrowDown");
  expect(focused()).toBe("e");
  expect(screen.getByRole("button", { name: "e" }).tabIndex).toBe(0);
  press("Home", { ctrlKey: true });
  expect(focused()).toBe("e");
  act(() => screen.getByLabelText("Elsewhere").focus());
  press("ArrowDown");
  expect(document.activeElement).toBe(screen.getByLabelText("Elsewhere"));
});

it("moves the other way round in a language read from the right", () => {
  place();
  render(<Grid dir="rtl" />);
  screen.getAllByRole("button")[0]?.focus();
  press("ArrowLeft");
  expect(focused()).toBe("b");
  press("ArrowRight");
  expect(focused()).toBe("a");
});

it("offers this device with a new press when the picker itself can't be fetched", async () => {
  dialog.load = () => {
    throw new Error("Loading chunk failed");
  };
  render(<PickerHost session={{} as PodSession} />);
  const onDevice = vi.fn();
  act(() => void openPicker({ give: "files", onDevice, onPick() {} }));
  // By itself it would come too late after the press for the browser to allow it.
  const device = await screen.findByRole("button", { name: "This device" });
  expect(screen.getByText("Couldn't open Drive.")).toBeTruthy();
  expect(onDevice).not.toHaveBeenCalled();
  fireEvent.click(device);
  expect(onDevice).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // A caller that wants links has no such way out, but can try again.
  act(() => void openPicker({ give: "links", multiple: true, onPick() {} }));
  await screen.findByRole("dialog", { name: "Add files" });
  expect(screen.queryByRole("button", { name: "This device" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Nor does it answer for a page that has gone.
  act(() => void openPicker({ give: "files", onDevice, onPick() {} }));
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(onDevice).toHaveBeenCalledOnce();
});
