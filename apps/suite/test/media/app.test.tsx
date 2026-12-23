// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";

import { WatchAction } from "@jeswr/pod-connectors/core/vocab";
import { mediaRepository } from "@jeswr/solid-media-log";
import { StorageError, toStorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { DataFactory, Store } from "n3";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  undo: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  session: {
    mode: "solid",
    webId: "https://pod.example/profile#me",
    storageUrl: "https://pod.example/",
    fetch: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("@jeswr/solid-media-log", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-media-log")>()),
  createMediaRepository: async () => ({ load: mocks.load, save: mocks.save, remove: mocks.remove }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  Toaster: () => null,
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const { address } = await import("./address");
  const useAddress = () =>
    useSyncExternalStore(
      address.subscribe,
      () => address.current,
      () => address.current,
    );
  return {
    usePathname: () => useAddress().split("?")[0],
    useSearchParams: () => new URLSearchParams(useAddress().split("?")[1]),
    useRouter: () => address,
  };
});
vi.mock("@/shell/undo/provider", () => ({ useOptionalUndo: () => ({ push: mocks.undo }) }));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  PodSessionGate: ({ children }: { children: (session: typeof mocks.session) => ReactNode }) =>
    children(mocks.session),
}));

import { MediaApp } from "../../src/apps/media/components/media-app";
import { itemHref } from "../../src/apps/media/lib/links";
import { address } from "./address";

beforeEach(() => {
  mocks.session.fetch = vi.fn();
  mocks.load.mockReset().mockResolvedValue({ records: [], incomplete: false, skipped: [] });
  mocks.save.mockReset();
  mocks.remove.mockReset();
  mocks.undo.mockReset();
  address.current = "/media";
  mocks.toastError.mockReset();
  mocks.toastSuccess.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("describes a first-load failure without claiming that any items are already available", async () => {
  mocks.load.mockRejectedValue(new Error("Offline"));
  render(<MediaApp />);
  expect(
    await screen.findByText("Couldn't load your shelf. Check your connection and try again."),
  ).toBeTruthy();
  expect(screen.queryByText(/how it looked last time/)).toBeNull();
});
it("shows a quiet unreadable-items notice while keeping the readable library", async () => {
  mocks.load.mockResolvedValue({
    records: [
      {
        id: "https://pod.example/media/good",
        url: "https://pod.example/media/good",
        etag: '"1"',
        data: { title: "The Copper Shore", kind: "film", status: "want" },
      },
    ],
    incomplete: false,
    skipped: [{ url: "https://pod.example/media/bad", reason: "not-rdf" }],
  });
  render(<MediaApp />);
  expect(
    await screen.findByText("1 file in your media folder couldn't be read as an item."),
  ).toBeTruthy();
  expect(screen.getAllByRole("link", { name: "The Copper Shore" })[0]).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Everything", level: 2 })).toBeTruthy();
  expect(screen.queryByText(/Some of your library couldn't be read yet/)).toBeNull();
});
async function importCsv() {
  act(() => address.push("/media?do=import"));
  const file = new File([], "diary.csv", { type: "text/csv" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new TextEncoder().encode("Name,Year\nA New Film,2025").buffer,
  });
  fireEvent.change(screen.getByLabelText("CSV files"), {
    target: { files: [file] },
  });
  await screen.findByText(/1 to add from/);
  fireEvent.click(screen.getByRole("button", { name: "Import 1 item" }));
}
it("explains why nothing was imported when the duplicate scan leaves a source unscanned", async () => {
  mocks.load.mockImplementation(async (options) => ({
    records: [],
    incomplete: !!options?.complete,
    skipped: options?.complete ? [{ url: "https://pod.example/source/", reason: "network" }] : [],
  }));
  render(<MediaApp />);
  await screen.findByText("What are you in the middle of?");
  await importCsv();
  await waitFor(() =>
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Couldn't check your whole library for duplicates, so nothing was imported. Refresh and try again.",
    ),
  );
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
});
it("refuses an import with the explanatory toast when an entry returns 429 during duplicate checking", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
  const repo = mediaRepository(
    storage,
    {
      find: async () => [],
      findAll: async () => new Map(),
      findRegistrations: async () => [],
      findAllRegistrations: async () => new Map(),
      register: async () => undefined,
      unregister: async () => {},
      listClasses: async () => [],
    },
    async () => true,
  );
  const existing = await repo.save({
    title: "A New Film",
    kind: "film",
    status: "want",
    year: 2025,
  });
  const read = storage.readRdf.bind(storage);
  let checking = false;
  vi.spyOn(storage, "readRdf").mockImplementation((url, options) =>
    checking && url === existing.url
      ? Promise.reject(toStorageError("GET", url, new Response(null, { status: 429 })))
      : read(url, options),
  );
  mocks.load.mockImplementation((options) => {
    checking = !!options?.complete;
    return repo.load(options);
  });
  mocks.save.mockImplementation(repo.save);
  render(<MediaApp />);
  await screen.findAllByRole("link", { name: "A New Film" });
  await importCsv();
  await waitFor(() =>
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Couldn't check your whole library for duplicates, so nothing was imported. Refresh and try again.",
    ),
  );
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
  expect((await read(existing.url as string)).etag).toBe(existing.etag);
});
it("loads a connector WatchAction, non-RDF file and 403 item as a complete scan, reports two rejections and imports", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
  const repo = mediaRepository(
    storage,
    {
      find: async () => [],
      findAll: async () => new Map(),
      findRegistrations: async () => [],
      findAllRegistrations: async () => new Map(),
      register: async () => undefined,
      unregister: async () => {},
      listClasses: async () => [],
    },
    async () => true,
  );
  const forbidden = await repo.save({ title: "Private", kind: "film", status: "want" });
  await storage.create(`${storage.root}media/`, "notes", { contentType: "text/plain" });
  const dataset = new Store();
  const watch = new WatchAction(`${storage.root}takeout#watch`, dataset, DataFactory).mark();
  watch.name = "A fictional stream";
  const connector = await storage.create(`${storage.root}media/`, null, {
    contentType: "text/turtle",
  });
  await storage.writeRdf(connector.url, dataset, {
    contentType: "text/turtle",
    ifMatch: connector.etag as string,
  });
  const read = storage.readRdf.bind(storage);
  vi.spyOn(storage, "readRdf").mockImplementation((url, options) =>
    url === forbidden.url
      ? Promise.reject(new StorageError("forbidden", { url, method: "GET", status: 403 }))
      : read(url, options),
  );
  mocks.load.mockImplementation(repo.load);
  mocks.save.mockImplementation(repo.save);
  render(<MediaApp />);
  expect(
    await screen.findByText("2 files in your media folder couldn't be read as an item."),
  ).toBeTruthy();
  expect(screen.queryByText(/Some of your library couldn't be read yet/)).toBeNull();
  await importCsv();
  await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Added 1 item."));
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(mocks.toastError).not.toHaveBeenCalled();
  expect(screen.queryByText(/Some of your library couldn't be read yet/)).toBeNull();
});
it("leaves the first-load skeleton and shows the existing error copy when initialisation times out", async () => {
  const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.spyOn(storage, "head").mockImplementation(() => {
    started();
    return new Promise(() => {});
  });
  const repo = mediaRepository(
    storage,
    {
      find: async () => [],
      findAll: async () => new Map(),
      findRegistrations: async () => [],
      findAllRegistrations: async () => new Map(),
      register: async () => undefined,
      unregister: async () => {},
      listClasses: async () => [],
    },
    async () => true,
  );
  mocks.load.mockImplementation(repo.load);
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  try {
    render(<MediaApp />);
    await waiting;
    controller.abort(new DOMException("Timed out", "TimeoutError"));
    expect(
      await screen.findByText("Couldn't load your shelf. Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.queryByText(/how it looked last time/)).toBeNull();
  } finally {
    timeout.mockRestore();
  }
});

it("keeps a stale review draft visible and retries it over the refreshed record", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
  const repo = mediaRepository(storage, undefined, async () => true);
  const original = await repo.save({ title: "Paper Moons", kind: "film", status: "want" });
  mocks.load.mockImplementation(repo.load);
  mocks.save.mockImplementation(repo.save);
  address.current = itemHref(original);
  render(<MediaApp />);
  const draft = await screen.findByLabelText<HTMLTextAreaElement>("Review and notes");
  // The same field, changed on another device since this page was opened.
  const other = await repo.save({ ...original.data, review: "Hm." }, original);
  fireEvent.change(draft, { target: { value: "Loved the ending" } });
  fireEvent.blur(draft);
  expect((await screen.findByRole("alert")).textContent).toContain("changed somewhere else");
  expect(draft.value).toBe("Loved the ending");
  await repo.save({ ...other.data, creator: "Another client added this" }, other);
  fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));

  // A change to another field is no conflict: both are kept.
  await waitFor(async () =>
    expect((await repo.load()).records.map(({ data }) => data)).toMatchObject([
      { review: "Loved the ending", creator: "Another client added this" },
    ]),
  );
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});
it("deletes an item, goes back to the shelf and puts it back on undo", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
  const repo = mediaRepository(storage, undefined, async () => true);
  const original = await repo.save({ title: "Paper Moons", kind: "film", status: "want" });
  mocks.load.mockImplementation(repo.load);
  mocks.save.mockImplementation(repo.save);
  mocks.remove.mockImplementation(repo.remove);
  address.current = "/media?kind=film";
  render(<MediaApp />);
  await screen.findAllByRole("link", { name: "Paper Moons" });
  act(() => address.push(itemHref(original)));
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  expect(address.current).toBe("/media?kind=film");
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledOnce());
  expect((await repo.load()).records).toEqual([]);
  const [[{ label, undo }]] = mocks.undo.mock.calls as [
    [{ label: string; undo: () => Promise<void> }],
  ];
  expect(label).toBe("Deleted Paper Moons");
  await act(undo);
  expect((await repo.load()).records).toMatchObject([
    { url: original.url, data: { title: "Paper Moons" } },
  ]);
  // The address of its page works again.
  act(() => address.push(itemHref(original)));
  expect(await screen.findByRole("heading", { level: 1, name: "Paper Moons" })).toBeTruthy();
});
it("says when an address names nothing on the shelf", async () => {
  address.current = "/media/item?ref=https%3A%2F%2Fpod.example%2Fmedia%2Fgone";
  render(<MediaApp />);
  expect(await screen.findByText("This isn't on your shelf")).toBeTruthy();
});
