// AUTHORED-BY Claude Opus 5.6
// Other people's spreadsheets and presentations: opened in their own apps, or shown by Drive.
import { buildDocument, serializeTurtle } from "@jeswr/solid-docs";
import { buildAlbum, buildPhoto, serializePhotos } from "@jeswr/solid-photos";
import { newDeck, serializeDeck } from "@jeswr/solid-slides";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DriveError } from "../src/apps/drive/lib/client/client";
import { foreignPreviewFetch, foreignSecondaryFetch } from "../src/apps/drive/lib/preview/foreign";
import { isTitledAddress } from "../src/apps/drive/lib/preview/titled";
import { isWorkbookAddress, readWorkbook } from "../src/apps/drive/lib/preview/workbook";
import { workbookLayout } from "../src/apps/sheets/lib/model";
import { workbookHref } from "../src/apps/sheets/lib/routes";
import { deckHref, isDeckAddress } from "../src/apps/slides/lib/deck-link";
import { seedFriendsPod } from "../src/lib/demo-pod/seed-friends";
import { encodeRef } from "../src/lib/refs";
import { h, mount } from "./drive-ui-dom";

const FRIENDS = "https://friends.demo.pod/";
const BOOK = `${FRIENDS}sheets/trip-budget/`;
const layout = workbookLayout(BOOK);
let files: Map<string, string>;
const client = {
  read: vi.fn(async (url: string) => {
    const body = files.get(url);
    if (body === undefined) throw new Error("Not found");
    return new Blob([body], { type: url.endsWith(".ttl") ? "text/turtle" : "" });
  }),
};
const recordOpen = vi.hoisted(() => vi.fn());
const mocks = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
const solid = () => ({
  mode: "solid",
  storageUrl: "https://alice.example/",
  webId: "https://alice.example/me",
  fetch: vi.fn<typeof fetch>(),
  grantResource: vi.fn(),
});
const drive = { client, session: solid() };
vi.mock("../src/apps/drive/state/drive-context", () => ({ useDrive: () => drive }));
vi.mock("../src/apps/drive/state/shared", () => ({ useRecordSharedOpen: () => recordOpen }));

import { ForeignDocument } from "../src/apps/drive/components/foreign-document";

beforeEach(async () => {
  recordOpen.mockClear();
  client.read.mockClear();
  files = new Map(
    (await seedFriendsPod(Date.now())).map(({ path, body }) => [`${FRIENDS}${path}`, String(body)]),
  );
});
const snapshot = (value: unknown) => files.set(layout.snapshot, JSON.stringify(value));

it("recognises only a folder directly inside sheets/", () => {
  expect(isWorkbookAddress(BOOK)).toBe(true);
  expect(isWorkbookAddress(`${FRIENDS}sheets/`)).toBe(false);
  expect(isWorkbookAddress(`${BOOK}history/`)).toBe(false);
  expect(isWorkbookAddress(`${FRIENDS}photos/trip/`)).toBe(false);
});

it("reads the title and the cells of every sheet, bounded", async () => {
  expect(await readWorkbook(client, BOOK)).toEqual({
    title: "Trip budget",
    tables: [
      {
        name: "Budget",
        rows: [
          ["Item", "Cost"],
          ["Train", "45"],
          ["Lunch", "20"],
        ],
        truncated: false,
      },
    ],
  });
  snapshot({
    sheets: {
      a: {
        name: " ",
        cellData: { "2": { "1": { v: true }, "0": { v: { rich: 1 } } }, "0": {}, meta: {} },
      },
      b: { name: "Empty" },
      c: { name: "Long", cellData: { "500": { "0": { v: 1 } } } },
      d: { name: "Wide", cellData: { "0": { "40": { v: 1 }, "0": { v: "x" } } } },
      e: null,
    },
  });
  const { tables } = await readWorkbook(client, BOOK);
  expect(tables[0]).toEqual({
    name: "Sheet",
    rows: [
      ["", ""],
      ["", ""],
      ["", "true"],
    ],
    truncated: false,
  });
  expect(tables[1]).toEqual({ name: "Empty", rows: [], truncated: false });
  expect([tables[2]?.rows.length, tables[2]?.truncated]).toEqual([200, true]);
  expect([tables[3]?.rows[0]?.length, tables[3]?.truncated]).toEqual([26, true]);
  expect(tables[4]?.rows).toEqual([]);
});

/** Every request that reached the network, and whether it could have carried the account. */
let sent: { url: string; method: string; credentials: string | undefined }[];
beforeEach(() => {
  sent = [];
  mocks.replace.mockClear();
  mocks.search = "";
  drive.session = solid();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    sent.push({ url: String(input), method, credentials: init?.credentials });
    return new Response(null, { status: 401 });
  });
});
const network = globalThis.fetch;
afterEach(() => vi.stubGlobal("fetch", network));
const show = (url = BOOK) => mount(h(ForeignDocument, { url, fallback: h("p", null, "Folder") }));

it("opens in Sheets once its title is read, and records the open", async () => {
  const view = await show();
  await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(workbookHref(BOOK)));
  expect(view.host.querySelector("a")?.getAttribute("href")).toBe(workbookHref(BOOK));
  expect(view.host.querySelector("table")).toBeNull();
  expect(recordOpen).toHaveBeenCalledExactlyOnceWith({
    url: BOOK,
    name: "Trip budget",
    kind: "folder",
  });
  // Drive reads the title alone, and asks only that pod what it is, never as the reader.
  expect(client.read.mock.calls.map(([url]) => url)).toEqual([layout.index]);
  expect(sent).toEqual([{ url: FRIENDS, method: "HEAD", credentials: "omit" }]);
  expect(drive.session.fetch).not.toHaveBeenCalled();
  await view.unmount();
});

it("shows the cells here for an address that Sheets refuses", async () => {
  // Two folders down in a pod that doesn't say it is a storage: Sheets can't tell what it is.
  const deep = `${FRIENDS}people/maya/sheets/trip-budget/`;
  for (const [url, body] of [...files])
    files.set(url.replace(BOOK, deep), body.replaceAll(BOOK, deep));
  const view = await show(deep);
  await vi.waitFor(() => expect(view.host.querySelector("caption")?.textContent).toBe("Budget"));
  expect([...view.host.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual([
    "Item",
    "Cost",
    "Train",
    "45",
    "Lunch",
    "20",
  ]);
  // Sheets would refuse it, so there is no link there.
  expect(view.host.querySelector("a")).toBeNull();
  expect(mocks.replace).not.toHaveBeenCalled();
  expect(recordOpen).toHaveBeenCalledWith({ url: deep, name: "Trip budget", kind: "folder" });
  expect(drive.session.fetch).not.toHaveBeenCalled();
  await view.unmount();
});

it("leaves a private one to Sheets, which asks before it uses the account", async () => {
  const refused = (status: number) => new DriveError("forbidden", status, layout.index);
  client.read.mockRejectedValueOnce(refused(401));
  const view = await show();
  await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(workbookHref(BOOK)));
  expect(recordOpen).not.toHaveBeenCalled();
  expect(drive.session.fetch).not.toHaveBeenCalled();
  await view.unmount();
  mocks.replace.mockClear();
  // No account to open it with: Drive says why it can't be opened.
  client.read.mockRejectedValueOnce(refused(403));
  const denied = await show();
  await vi.waitFor(() => expect(denied.host.textContent).toBe("Folder"));
  expect(mocks.replace).not.toHaveBeenCalled();
  await denied.unmount();
});

it("falls back to the folder when there is no workbook to read", async () => {
  files.delete(layout.index);
  const view = await show();
  await vi.waitFor(() => expect(view.host.textContent).toBe("Folder"));
  expect(recordOpen).not.toHaveBeenCalled();
  expect(sent).toEqual([]);
  await view.unmount();
});

const DECK = `${FRIENDS}slides/seed-library.ttl`;

it("recognises only a Turtle file directly inside slides/", () => {
  expect(isDeckAddress(DECK)).toBe(true);
  expect(isDeckAddress(`${FRIENDS}slides/`)).toBe(false);
  expect(isDeckAddress(`${FRIENDS}slides/plot.png`)).toBe(false);
  expect(isDeckAddress(`${FRIENDS}slides/old/a.ttl`)).toBe(false);
  expect(isDeckAddress(`${FRIENDS}notes/a.ttl`)).toBe(false);
  expect(isDeckAddress(`${DECK}?x=1`)).toBe(false);
  expect(isDeckAddress(`${DECK}#it`)).toBe(false);
  // Slides would open its own list for this one.
  expect(isDeckAddress(`${FRIENDS}slides/a|b.ttl`)).toBe(false);
});

it("opens a presentation in Slides once its title is read, and records the open", async () => {
  const view = await show(DECK);
  await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(deckHref(DECK)));
  const link = view.host.querySelector("a");
  expect(link?.getAttribute("href")).toBe(deckHref(DECK));
  expect(link?.textContent).toBe("Open presentation in Slides");
  expect(recordOpen).toHaveBeenCalledExactlyOnceWith({
    url: DECK,
    name: "A seed library for Little Lantern",
    kind: "file",
    contentType: "text/turtle",
  });
  expect(client.read.mock.calls.map(([url]) => url)).toEqual([DECK]);
  expect(sent).toEqual([]);
  expect(drive.session.fetch).not.toHaveBeenCalled();
  await view.unmount();
});

it("leaves a private presentation to Slides, which asks before it uses the account", async () => {
  client.read.mockRejectedValueOnce(new DriveError("forbidden", 401, DECK));
  const view = await show(DECK);
  await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(deckHref(DECK)));
  expect(recordOpen).not.toHaveBeenCalled();
  expect(drive.session.fetch).not.toHaveBeenCalled();
  await view.unmount();
});

it("keeps other files in a slides folder, and presentations Slides refuses, in Drive", async () => {
  files.set(DECK, '<#it> <https://schema.org/name> "Shopping" .');
  // Slides follows a link to another server only where it is public.
  const local = "http://192.168.1.5/slides/a.ttl";
  files.set(local, await serializeDeck(local, newDeck("Local")));
  for (const url of [DECK, local]) {
    const view = await show(url);
    await vi.waitFor(() => expect(view.host.textContent).toBe("Folder"));
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(recordOpen).not.toHaveBeenCalled();
    await view.unmount();
  }
  // An address on the reader's own network isn't asked for a title.
  expect(client.read.mock.calls.map(([url]) => url)).toEqual([DECK]);
});

it("names a presentation that has no title, and shows a file that Slides sent back", async () => {
  files.set(DECK, await serializeDeck(DECK, { ...newDeck(), name: " " }));
  const view = await show(DECK);
  await vi.waitFor(() =>
    expect(recordOpen).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Untitled presentation" }),
    ),
  );
  await view.unmount();
  client.read.mockClear();
  mocks.search = "as=file";
  const file = await show(DECK);
  expect(file.host.textContent).toBe("Folder");
  expect(client.read).not.toHaveBeenCalled();
  await file.unmount();
});

const text = (url: string, title: string) =>
  serializeTurtle(buildDocument(url, { title, body: "Hello" }));
const album = (url: string, name: string) =>
  serializePhotos(buildAlbum(url, { name, members: [] }));
const photo = (url: string, name: string) =>
  serializePhotos(
    buildPhoto(url, {
      name,
      contentUrl: `${FRIENDS}photos/originals/a.jpg`,
      keywords: [],
      exif: {},
    }),
  );
const TITLED = [
  ["document", "docs/plan.ttl", text, "/docs/d/", "Open document in Docs"],
  ["note", "notes/plan.ttl", text, "/notes/n/", "Open note in Notes"],
  ["album", "photos/albums/plan.ttl", album, "/photos/a/", "Open album in Photos"],
  ["photo", "photos/items/plan.ttl", photo, "/photos/p/", "Open photo in Photos"],
] as const;

it.each(
  TITLED,
)("opens a %s in its own app under its title", async (kind, path, write, to, label) => {
  const url = `${FRIENDS}${path}`;
  files.set(url, await write(url, " Plan "));
  const href = `${to}${encodeRef(kind === "photo" ? `${url}#it` : url)}`;
  const view = await show(url);
  await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(href));
  expect(view.host.querySelector("a")?.textContent).toBe(label);
  expect(recordOpen).toHaveBeenCalledExactlyOnceWith({
    url,
    name: "Plan",
    kind: "file",
    contentType: "text/turtle",
  });
  expect(drive.session.fetch).not.toHaveBeenCalled();
  await view.unmount();

  // A private one: its app asks before it uses the account.
  mocks.replace.mockClear();
  recordOpen.mockClear();
  client.read.mockRejectedValueOnce(new DriveError("forbidden", 401, url));
  const refused = await show(url);
  await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(href));
  expect(recordOpen).not.toHaveBeenCalled();
  await refused.unmount();

  // Another file that only has the address of one stays in Drive.
  mocks.replace.mockClear();
  files.set(url, '<#it> <https://schema.org/name> "Shopping" .');
  const other = await show(url);
  await vi.waitFor(() => expect(other.host.textContent).toBe("Folder"));
  expect(mocks.replace).not.toHaveBeenCalled();
  await other.unmount();
});

it("names a document without a title by its kind", async () => {
  const url = `${FRIENDS}docs/plan.ttl`;
  files.set(url, await text(url, ""));
  const view = await show(url);
  await vi.waitFor(() =>
    expect(recordOpen).toHaveBeenCalledWith(expect.objectContaining({ name: "Untitled document" })),
  );
  await view.unmount();
});

it("knows each kind only by the address its app gives it", () => {
  for (const [kind, path] of TITLED) {
    expect(isTitledAddress(`${FRIENDS}${path}`, kind)).toBe(true);
    for (const other of TITLED)
      if (other[0] !== kind) expect(isTitledAddress(`${FRIENDS}${path}`, other[0])).toBe(false);
    for (const url of [`${path}?a=1`, `${path}#it`, `${path}.acl`, path.replace("plan", "a|b")])
      expect(isTitledAddress(`${FRIENDS}${url}`, kind)).toBe(false);
  }
  expect(isTitledAddress(`${FRIENDS}notes/archive/a.ttl`, "note")).toBe(true);
  expect(isTitledAddress(`${FRIENDS}notes/.settings.ttl`, "note")).toBe(false);
});

it("never looks into the reader's own files or other people's plain ones", async () => {
  for (const url of ["https://alice.example/slides/a.ttl", `${FRIENDS}photos/a.jpg`]) {
    const view = await show(url);
    await vi.waitFor(() => expect(view.host.textContent).toBe("Folder"));
    await view.unmount();
  }
  expect(client.read).not.toHaveBeenCalled();
});

it("reads the demo's fictional pods through the demo session, and nothing else that way", async () => {
  const network = vi.fn<typeof fetch>(async () => new Response("network"));
  vi.stubGlobal("fetch", network);
  const demo = vi.fn<typeof fetch>(async () => new Response("demo"));
  const session = { storageUrl: "https://alice.demo.pod/", fetch: demo, mode: "demo" };
  const doc = `${FRIENDS}docs/launch.ttl`;
  await foreignPreviewFetch(session)(doc);
  await foreignPreviewFetch(session)(new Request(doc));
  await foreignSecondaryFetch(session, doc)(`${FRIENDS}pic.png`);
  expect(demo).toHaveBeenCalledTimes(3);
  expect(network).not.toHaveBeenCalled();
  await foreignPreviewFetch(session)("https://bob.example/x");
  expect(network).toHaveBeenCalledTimes(1);
  // A signed-in session never answers for another pod, whatever its address.
  await foreignPreviewFetch({ ...session, mode: "solid" })(doc);
  expect(demo).toHaveBeenCalledTimes(3);
  expect(network).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
