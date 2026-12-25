// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createRequire } from "node:module";
import { serialize } from "@jeswr/rdf-serialize";
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { buildPhoto, type Photo } from "@jeswr/solid-photos";
import { buildDeck, newDeck, newSlide } from "@jeswr/solid-slides";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { createDemoPod, type DemoSeedFile } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/types";
import { chooseFiles, openPicker, type PickedLink, setPickerHost } from "../src/shell/pickers/pick";
import { PickerHost } from "../src/shell/pickers/picker-host";

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };

const ROOT = "https://alice.example/";
const DAY = 86_400_000;
const now = Date.now();
const file = (path: string, body = "x", contentType = "text/plain", age = 0): DemoSeedFile => ({
  path,
  body,
  contentType,
  modified: now - age * DAY,
});
const profile = file("profile/card", '<#me> <http://schema.org/name> "Alice".', "text/turtle");
async function photo(id: string, details: Partial<Photo>): Promise<DemoSeedFile[]> {
  const url = `${ROOT}photos/items/${id}.ttl`;
  const original = `photos/originals/${id}.${details.kind === "video" ? "webm" : "jpg"}`;
  const record = buildPhoto(url, {
    name: id,
    contentUrl: `${ROOT}${original}`,
    keywords: [],
    exif: {},
    ...details,
  });
  return [
    file(
      `photos/items/${id}.ttl`,
      await serialize([...record], { format: "text/turtle" }),
      "text/turtle",
    ),
    file(original, `bytes of ${id}`, details.kind === "video" ? "video/webm" : "image/jpeg"),
  ];
}
const drive = () => [
  file("drive/notes.md", "# Notes", "text/markdown", 3),
  file("drive/plan.pdf", "plan", "application/pdf", 1),
  file("drive/.hidden", "secret"),
  file("drive/Work/budget.csv", "a,b", "text/csv", 2),
  file("drive/Work/Old/hills.png", "hills", "image/png", 9),
  file("slides/party.ttl", "", "text/turtle", 4),
];
function open(
  files: readonly DemoSeedFile[],
  fetch?: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch,
) {
  const pod = createDemoPod({ root: ROOT, seed: [profile, ...files] });
  const session: PodSession = {
    mode: "solid",
    webId: `${ROOT}profile/card#me`,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: fetch ? fetch(pod.fetch) : pod.fetch,
    publicFetch: pod.fetch,
    subscribe: () => () => {},
  };
  return render(<PickerHost session={session} />);
}
const pick = (request: Parameters<typeof openPicker>[0]) => act(() => void openPicker(request));
const button = (name: string | RegExp) => screen.findByRole("button", { name });

// Loaded before anything is timed: Drive and Photos come with it.
beforeAll(() => import("../src/shell/pickers/picker-dialog"), 60_000);
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  // Drive keeps a record of private folders in the browser's database, which jsdom lacks.
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  // jsdom has neither.
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("opens this device's own window where there is no account", () => {
  const input = document.createElement("input");
  const click = vi.spyOn(input, "click").mockImplementation(() => {});
  chooseFiles(null);
  chooseFiles(input);
  expect(click).toHaveBeenCalledOnce();
});

it("asks the page that opened last, and only while it is there", () => {
  const first = vi.fn();
  const second = vi.fn();
  const releaseFirst = setPickerHost(first);
  const releaseSecond = setPickerHost(second);
  releaseFirst();
  const request = { give: "links", onPick() {} } as const;
  expect(openPicker(request)).toBe(true);
  expect(second).toHaveBeenCalledWith(request);
  releaseSecond();
  expect(openPicker(request)).toBe(false);
  expect(first).not.toHaveBeenCalled();
});

it("hands files from Drive to the input's own change handler", async () => {
  class Transfer {
    files: File[] = [];
    items = { add: (added: File) => this.files.push(added) };
  }
  vi.stubGlobal("DataTransfer", Transfer);
  open(drive());
  const changed = vi.fn();
  render(
    <>
      <button type="button">Attach</button>
      <input
        type="file"
        multiple
        aria-label="Files"
        onChange={(event) => changed(event.target.files)}
      />
    </>,
  );
  const input = screen.getByLabelText("Files") as HTMLInputElement;
  Object.defineProperty(input, "files", { writable: true, value: null });
  const attach = screen.getByRole("button", { name: "Attach" });
  attach.focus();
  act(() => chooseFiles(input));

  const dialog = await screen.findByRole("dialog", { name: "Add files" });
  const recent = await within(dialog).findByRole("list", { name: "Recent" });
  // The newest first, from every folder, and nothing hidden. A presentation shows as its file.
  expect(
    within(recent)
      .getAllByRole("button")
      .map((item) => item.textContent),
  ).toEqual([
    expect.stringMatching(/^plan\.pdf 4 B/),
    expect.stringMatching(/^budget\.csv 3 B.*Work$/),
    expect.stringMatching(/^notes\.md 7 B/),
    expect.stringMatching(/^Party\.pptx .*slides$/i),
    expect.stringMatching(/^hills\.png 5 B.*Old$/),
  ]);
  fireEvent.click(within(recent).getByRole("button", { name: /plan/ }));
  fireEvent.click(await button("Folder Work"));
  fireEvent.click(await button(/^budget\.csv/));
  // Chosen and taken out again.
  fireEvent.click(await button("Folder Old"));
  fireEvent.click(await button(/^hills\.png/));
  fireEvent.click(await button(/^hills\.png/));
  expect(screen.getByText("2 chosen · 7 B")).toBeTruthy();
  fireEvent.click(await button("Work"));
  expect((await button(/^budget\.csv/)).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(await button("All files"));
  await button("Folder Work");
  fireEvent.click(await button("Add 2 items"));

  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  const files = changed.mock.calls[0]?.[0] as File[];
  expect(files.map(({ name, type }) => [name, type])).toEqual([
    ["plan.pdf", "application/pdf"],
    ["budget.csv", "text/csv"],
  ]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(attach);
});

it("takes one picture with one click, and starts in Photos when only pictures will do", async () => {
  open([
    ...(await photo("cat", { name: "Cat on the bed", created: "2026-03-01T10:00:00Z" })),
    ...(await photo("gulls", {
      name: "Two gulls.jpg",
      created: "2026-04-01T10:00:00Z",
      keywords: ["harbour"],
    })),
    ...(await photo("clip", { kind: "video", created: "2026-05-01T10:00:00Z" })),
    ...(await photo("elsewhere", { contentUrl: "https://other.example/a.jpg" })),
  ]);
  const onPick = vi.fn();
  pick({ give: "files", accept: "image/png,image/jpeg", onPick });
  const dialog = await screen.findByRole("dialog", { name: "Add a picture" });
  const grid = await within(dialog).findByRole("list", { name: "Photos" });
  expect(
    within(grid)
      .getAllByRole("button")
      .map((item) => item.textContent),
  ).toEqual(["Two gulls.jpgApr 1, 2026 · 14\u00a0B", "Cat on the bed.jpgMar 1, 2026 · 12\u00a0B"]);
  expect(within(dialog).getByText("1 file can't be used here.")).toBeTruthy();
  const search = within(dialog).getByRole("searchbox", { name: "Search Photos" });
  fireEvent.change(search, { target: { value: "harbour gull" } });
  expect(within(grid).getAllByRole("button")).toHaveLength(1);
  fireEvent.change(search, { target: { value: "snow" } });
  expect(within(dialog).getByText("Nothing found for “snow”.")).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(await button(/^Cat on the bed/));
  await waitFor(() => expect(onPick).toHaveBeenCalledOnce());
  const [[chosen]] = onPick.mock.calls[0] as [[File]];
  expect([chosen.name, chosen.type, await chosen.text()]).toEqual([
    "Cat on the bed.jpg",
    "image/jpeg",
    "bytes of cat",
  ]);
});

it("finds files anywhere in Drive", async () => {
  open(drive());
  pick({ give: "files", accept: ".png,.csv", onPick() {} });
  const search = await screen.findByRole("searchbox", { name: "Search Drive" });
  // The list is there, and says how many files it leaves out.
  expect(await screen.findByText("2 files can't be used here.")).toBeTruthy();
  fireEvent.change(search, { target: { value: "old hills" } });
  expect(await button(/^hills\.png/)).toBeTruthy();
  expect(screen.getByText("1 result")).toBeTruthy();
  fireEvent.change(search, { target: { value: "plan" } });
  expect(await screen.findByText("Nothing found for “plan”.")).toBeTruthy();
});

it("gives links to files, photos and other apps' documents without reading them", async () => {
  open([...drive(), ...(await photo("cat", {}))]);
  const onPick = vi.fn<(links: PickedLink[]) => void>();
  pick({ give: "links", multiple: true, onPick });
  await screen.findByRole("dialog");
  expect(screen.queryByRole("button", { name: "This device" })).toBeNull();
  const recent = await screen.findByRole("list", { name: "Recent" });
  fireEvent.click(within(recent).getByRole("button", { name: /^Party/ }));
  fireEvent.click(within(recent).getByRole("button", { name: /^plan/ }));
  const photos = screen.getByRole("tab", { name: "Photos" });
  fireEvent.mouseDown(photos, { button: 0 });
  fireEvent.click(await button(/^cat\.jpg/));
  fireEvent.click(await button("Add 3 items"));
  await waitFor(() => expect(onPick).toHaveBeenCalledOnce());
  expect(onPick.mock.calls[0]?.[0]).toEqual([
    { url: `${ROOT}slides/party.ttl`, title: "Party", kind: "document", app: "slides" },
    { url: `${ROOT}drive/plan.pdf`, title: "plan.pdf", kind: "file", type: "application/pdf" },
    { url: `${ROOT}photos/items/cat.ttl#it`, title: "cat.jpg", kind: "photo", type: "image/jpeg" },
  ]);
});

it("gives the document that a shortcut in a folder stands for, and only for links", async () => {
  const deck = `${ROOT}slides/party.ttl`;
  const url = `${ROOT}drive/Work/My party.shortcut.ttl`;
  const body = await serializeBookmark(encodeURI(url), { url: deck, title: "My party" });
  const files = [...drive(), file("drive/Work/My party.shortcut.ttl", body, "text/turtle")];
  const { unmount } = open(files);
  pick({ give: "files", onPick() {} });
  fireEvent.click(await button("Folder Work"));
  await button(/^budget\.csv/);
  expect(screen.queryByRole("button", { name: /party/i })).toBeNull();
  unmount();
  open(files);
  const onPick = vi.fn<(links: PickedLink[]) => void>();
  pick({ give: "links", onPick });
  fireEvent.click(await button("Folder Work"));
  const rows = await screen.findByRole("list", { name: "Work" });
  fireEvent.click(await within(rows).findByRole("button", { name: /^Party/ }));
  await waitFor(() => expect(onPick).toHaveBeenCalledOnce());
  expect(onPick.mock.calls[0]?.[0]).toEqual([
    { url: deck, title: "Party", kind: "document", app: "slides" },
  ]);
});

it("adds a presentation as a PowerPoint file, and says when that can't be done", async () => {
  const url = `${ROOT}slides/k3.ttl`;
  const deck = { ...newDeck("Harbour tour"), slides: [{ ...newSlide("a"), title: "Welcome" }] };
  const body = await serialize([...buildDeck(url, deck)], { format: "text/turtle" });
  let broken = true;
  open(
    [file("drive/a.txt"), file("slides/k3.ttl", body, "text/turtle")],
    (fetch) => async (input, init) => {
      const asked = String(input instanceof Request ? input.url : input);
      return broken && asked === url ? new Response("", { status: 500 }) : fetch(input, init);
    },
  );
  const onPick = vi.fn<(files: File[]) => void>();
  pick({ give: "files", multiple: true, onPick });
  const recent = await screen.findByRole("list", { name: "Recent" });
  fireEvent.click(within(recent).getByRole("button", { name: /\.pptx/ }));
  fireEvent.click(await button("Add 1 item"));
  expect(await screen.findByText(/^Couldn't add .*\.pptx\. Try again\.$/)).toBeTruthy();
  broken = false;
  fireEvent.click(await button("Add 1 item"));
  await waitFor(() => expect(onPick).toHaveBeenCalledOnce(), { timeout: 5000 });
  const made = onPick.mock.calls[0]?.[0][0];
  expect(made?.name).toBe("Harbour tour.pptx");
  expect(made?.type).toContain("presentationml");
  // A zip archive, which is what an Office file is.
  expect((await made?.text())?.slice(0, 2)).toBe("PK");
}, 20_000);

it("says so when a file is too large, and reads no more than that", async () => {
  open([file("drive/long.txt", "0123456789")]);
  const onPick = vi.fn();
  pick({ give: "files", maxBytes: 4, onPick });
  const recent = await screen.findByRole("list", { name: "Recent" });
  const long = within(recent).getByRole("button", { name: /^long/ });
  expect(long.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(long);
  expect(screen.getByRole("alert").textContent).toBe("long.txt is too large. The most is 4 B.");
  expect(onPick).not.toHaveBeenCalled();
});

it("keeps what was chosen when a file can't be read, and tries again", async () => {
  let broken = true;
  open(drive(), (fetch) => async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (broken && url.endsWith("plan.pdf") && init?.method !== "HEAD")
      return new Response("", { status: 500 });
    return fetch(input, init);
  });
  const onPick = vi.fn();
  pick({ give: "files", multiple: true, onPick });
  const recent = await screen.findByRole("list", { name: "Recent" });
  fireEvent.click(within(recent).getByRole("button", { name: /^plan/ }));
  fireEvent.click(await button("Add 1 item"));
  expect(await screen.findByText("Couldn't add plan.pdf. Try again.")).toBeTruthy();
  broken = false;
  fireEvent.click(await button("Add 1 item"));
  await waitFor(() => expect(onPick).toHaveBeenCalledOnce());
});

it("shows a long folder in parts, and reads one again that failed", async () => {
  let broken = true;
  const many = Array.from({ length: 70 }, (_, at) => file(`drive/Many/f${at + 100}.txt`));
  open(many, (fetch) => async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    return broken && url.endsWith("/Many/")
      ? new Response("", { status: 500 })
      : fetch(input, init);
  });
  pick({ give: "files", onPick() {} });
  // The walk for recent files met the same folder, so there are none to show.
  fireEvent.click(await button("Folder Many"));
  expect(await screen.findByText("Couldn't open Many.")).toBeTruthy();
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "f150" } });
  expect(screen.getByText("Couldn't open Drive.")).toBeTruthy();
  broken = false;
  fireEvent.click(await button("Retry"));
  expect(await button(/^f150/)).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(await button("Retry"));
  const rows = await screen.findByRole("list", { name: "Many" });
  expect(within(rows).getAllByRole("button")).toHaveLength(60);
  fireEvent.click(await button("Show more"));
  expect(within(rows).getAllByRole("button")).toHaveLength(70);
});

it("still offers this device when there is no connection", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  open([], () => async () => {
    throw new TypeError("offline");
  });
  const onDevice = vi.fn();
  pick({ give: "files", onDevice, onPick() {} });
  expect(
    await screen.findByText("You're offline. You can still choose from this device."),
  ).toBeTruthy();
  fireEvent.click(await button("This device"));
  expect(onDevice).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("is empty, not broken, for someone who has used neither app", async () => {
  open([]);
  pick({ give: "files", onPick() {} });
  expect(await screen.findByText("No files to show here.")).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Photos" }), { button: 0 });
  expect(await screen.findByText("No photos to show here.")).toBeTruthy();
});

it("leaves Photos out for a caller that takes neither pictures nor videos", async () => {
  open(drive());
  pick({ give: "files", accept: ".pdf", onPick() {} });
  expect(await screen.findByRole("tab", { name: "Drive" })).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Photos" })).toBeNull();
});
