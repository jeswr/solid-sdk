// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";

import { WatchAction } from "@jeswr/pod-connectors/core/vocab";
import { type MediaEntry, mediaRepository } from "@jeswr/solid-media-log";
import { StorageError, toStorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { DataFactory, Store } from "n3";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  lists: {},
  undo: vi.fn(),
  amend: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  connection: "online",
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
  createMediaRepository: async () => ({
    load: mocks.load,
    save: mocks.save,
    remove: mocks.remove,
    ...mocks.lists,
  }),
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
vi.mock("@/shell/undo/provider", () => ({
  useOptionalUndo: () => ({ push: mocks.undo, amend: mocks.amend }),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => mocks.connection }));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  PodSessionGate: ({ children }: { children: (session: typeof mocks.session) => ReactNode }) =>
    children(mocks.session),
}));

import { MediaApp } from "../../src/apps/media/components/media-app";
import { itemHref } from "../../src/apps/media/lib/links";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { address } from "./address";

beforeEach(() => {
  mocks.session.mode = "solid";
  mocks.session.fetch = vi.fn();
  mocks.load.mockReset().mockResolvedValue({ records: [], incomplete: false, skipped: [] });
  mocks.save.mockReset();
  mocks.remove.mockReset();
  mocks.lists = {};
  mocks.undo.mockReset();
  mocks.undo.mockReturnValue("undo-1");
  mocks.amend.mockReset();
  address.current = "/media";
  mocks.connection = "online";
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
it.each([
  "forbidden",
  "unauthenticated",
] as const)("explains %s on the whole shelf and offers Retry", async (code) => {
  mocks.load.mockRejectedValueOnce(
    new StorageError(code, { url: "https://pod.example/media/", method: "GET" }),
  );
  render(<MediaApp />);
  const warning = await screen.findByRole("alert");
  expect(warning.getAttribute("data-category")).toBe(code === "forbidden" ? "forbidden" : "reauth");
  expect(warning.textContent).not.toContain("Check your connection");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
});
it("also keeps a demo draft until the device is back online", async () => {
  mocks.session.mode = "demo";
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  mocks.load.mockResolvedValue({
    records: [
      {
        id: "one",
        url: "https://pod.example/media/one",
        etag: '"1"',
        data: { kind: "film", title: "Glacier", status: "want", source: "Demo" },
      },
    ],
    skipped: [],
    incomplete: false,
  });
  const pod = createDemoPod({ root: mocks.session.storageUrl });
  mocks.session.fetch = vi.fn(pod.fetch);
  const ui = render(<MediaApp />);
  await screen.findAllByText("Glacier");
  const add = screen.getAllByRole("button", { name: "Add item" })[0] as HTMLElement;
  fireEvent.click(add);
  const name = await screen.findByLabelText("Title");
  fireEvent.change(name, { target: { value: "Seaside" } });
  mocks.connection = "offline";
  ui.rerender(<MediaApp />);
  expect(await screen.findByText("You're offline. Reconnect to save this.")).toBeTruthy();
  const submit = screen.getByRole("button", { name: "Add" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.click(submit);
  expect(mocks.save).not.toHaveBeenCalled();
  mocks.connection = "online";
  ui.rerender(<MediaApp />);
  await waitFor(() => expect(submit.hasAttribute("disabled")).toBe(false));
  expect((name as HTMLInputElement).value).toBe("Seaside");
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
    await screen.findByText("1 file in your media folder couldn't be read as an item or a list."),
  ).toBeTruthy();
  expect(screen.getAllByRole("link", { name: "The Copper Shore" })[0]).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Everything", level: 2 })).toBeTruthy();
  expect(screen.queryByText(/Some of your library couldn't be read yet/)).toBeNull();
});
it.each([
  [375, 1],
  [1000, 1],
  [1280, 0],
])("has the round Add item button wherever the sidebar is closed (%i px)", async (width, round) => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0),
    addEventListener() {},
    removeEventListener() {},
  }));
  mocks.load.mockResolvedValue({ records: [], incomplete: false, skipped: [] });
  render(<MediaApp />);
  await screen.findByRole("button", { name: "Add your first item" });
  expect(document.querySelectorAll(".media-add")).toHaveLength(round);
});
async function importCsv(text = "Name,Year\nA New Film,2025") {
  act(() => address.push("/media?do=import"));
  const file = new File([], "diary.csv", { type: "text/csv" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new TextEncoder().encode(text).buffer,
  });
  fireEvent.change(screen.getByLabelText("Export files"), {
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
it("says when it has kept a different rating and review while finishing a work", async () => {
  const existing = {
    id: "https://pod.example/media/work",
    url: "https://pod.example/media/work",
    etag: '"1"',
    data: {
      title: "A New Film",
      year: 2025,
      kind: "film",
      status: "want",
      rating: 5,
      review: "My review",
    },
  };
  mocks.load.mockResolvedValue({ records: [existing], lists: [], incomplete: false });
  mocks.save.mockImplementation(async (data) => ({ ...existing, data, etag: '"2"' }));
  render(<MediaApp />);
  await screen.findByRole("heading", { name: "Everything", level: 2 });
  await importCsv(
    "Name,Year,Watched Date,Rating,Review\nA New Film,2025,2026-01-02,2,A different review",
  );
  await waitFor(() =>
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Added 1 item. Kept your existing reviews, ratings or notes on 1 item.",
    ),
  );
  expect(mocks.save.mock.calls[0]?.[0]).toMatchObject({
    review: "My review",
    rating: 5,
    status: "finished",
  });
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
    await screen.findByText("2 files in your media folder couldn't be read as an item or a list."),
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
  const draft = await screen.findByLabelText<HTMLTextAreaElement>("Review");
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
  expect(label).toBe("Deleted 'Paper Moons'");
  await act(undo);
  expect((await repo.load()).records).toMatchObject([
    { url: original.url, data: { title: "Paper Moons" } },
  ]);
  // The address of its page works again.
  act(() => address.push(itemHref(original)));
  expect(await screen.findByRole("heading", { level: 1, name: "Paper Moons" })).toBeTruthy();
});
// Ctrl+Z used to undo the change before it while a deletion was still on its way.
it("can undo a deletion as soon as the item is gone, also when it then fails", async () => {
  const item = {
    id: "https://pod.example/media/1",
    url: "https://pod.example/media/1",
    etag: '"1"',
    data: { title: "Paper Moons", kind: "film", status: "want" },
  };
  mocks.load.mockResolvedValue({ records: [item], incomplete: false, skipped: [] });
  mocks.save.mockResolvedValue(item);
  const removing: { resolve: () => void; reject: (error: Error) => void }[] = [];
  mocks.remove.mockImplementation(
    () => new Promise<void>((resolve, reject) => removing.push({ resolve, reject })),
  );
  address.current = itemHref(item);
  render(<MediaApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  expect(mocks.undo).toHaveBeenCalledOnce();
  await waitFor(() => expect(removing).toHaveLength(1));
  const undoing = mocks.undo.mock.lastCall?.[0].undo() as Promise<void>;
  await act(async () => {});
  expect(mocks.save).not.toHaveBeenCalled();
  removing[0]?.resolve();
  await act(() => undoing);
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(mocks.amend).not.toHaveBeenCalled();

  act(() => address.push(itemHref(item)));
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  await waitFor(() => expect(removing).toHaveLength(2));
  removing[1]?.reject(new Error("Server error"));
  await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce());
  // It is on the shelf still, so there is nothing to put back, and "Deleted" is no longer said.
  expect(mocks.amend).toHaveBeenCalledExactlyOnceWith("undo-1", undefined);
  await act(mocks.undo.mock.lastCall?.[0].undo);
  expect(mocks.save).toHaveBeenCalledOnce();
});
it("offers to undo what adding a title changed in an item", async () => {
  // The frame, which has the button on wide screens, isn't part of this test.
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const { stored } = await openItem("Glass Orchard", {
    status: "in-progress",
    review: "Notes",
    finished: undefined,
  });
  act(() => address.push("/media"));
  fireEvent.click(screen.getAllByRole("button", { name: "Add item" })[0] as HTMLElement);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "glass orchard" } });
  fireEvent.click(screen.getByRole("radio", { name: "Finished" }));
  fireEvent.input(screen.getByLabelText("Review"), { target: { value: "Loved it" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledOnce());
  expect(await stored()).toMatchObject([{ status: "finished", review: "Loved it" }]);
  expect(mocks.undo.mock.lastCall?.[0].label).toBe("Updated Glass Orchard");
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
  await act(mocks.undo.mock.lastCall?.[0].undo);
  const [back] = await stored();
  expect(back).toMatchObject({ status: "in-progress", review: "Notes" });
  expect(back?.finished).toBeUndefined();
});
describe("adding from a list", () => {
  async function openList(entries: MediaEntry[]) {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView ??= () => {};
    vi.stubGlobal("Blob", NodeBlob);
    const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
    const repo = mediaRepository(storage, undefined, async () => true);
    const records = [];
    for (const entry of entries) records.push(await repo.save(entry));
    const { url } = await repo.createList(() => ({
      title: "Flight",
      purpose: "collection",
      items: [],
    }));
    for (const name of ["load", "save", "remove"] as const)
      mocks[name].mockImplementation(repo[name] as never);
    const editList = vi.fn(repo.editList);
    mocks.lists = { createList: repo.createList, editList };
    // The repository holds the shelf. The live check reads the list's sharing folder separately.
    const pod = createDemoPod({ root: mocks.session.storageUrl });
    mocks.session.fetch.mockImplementation(pod.fetch);
    address.current = `/media/list?${new URLSearchParams({ ref: url })}`;
    render(<MediaApp />);
    await screen.findByRole("heading", { name: "Flight" });
    const listed = async () =>
      (await repo.load()).lists?.[0]?.data.items.map(({ item }) => item.replace("#work", ""));
    const begin = (title: string) => {
      const box = screen.getByRole("combobox", { name: "Add a title to this list" });
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: title } });
      fireEvent.click(screen.getByRole("option", { name: /^Add “/ }));
    };
    return { repo, records, listed, begin, pod, editList };
  }
  it("keeps the typed title without saving to either place until sharing can be checked", async () => {
    const { listed, begin, pod } = await openList([]);
    mocks.session.fetch.mockImplementation(async (input, init) =>
      String(input).includes("/media/shared/")
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init),
    );
    begin("Slow tide");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByText(/Couldn't check who can open/);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(await listed()).toEqual([]);
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Slow tide");
    mocks.session.fetch.mockImplementation(pod.fetch);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(async () => expect(await listed()).toHaveLength(1));
    expect(mocks.save).toHaveBeenCalledOnce();
  });
  it.each([
    "Add",
    "Add another",
  ])("can retry just the list after %s already saved the title to the shelf", async (submit) => {
    const { repo, listed, begin, editList, pod } = await openList([]);
    editList.mockRejectedValueOnce(new Error("403"));
    begin("Late train");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await screen.findByRole("dialog", { name: "Saved to your shelf" });
    const tryAgain = () => fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText(/Late train.*Flight/)).toBeTruthy();
    expect((await repo.load()).records).toHaveLength(1);
    expect(await listed()).toEqual([]);
    mocks.session.fetch.mockImplementation(async (input, init) =>
      String(input).includes("/media/shared/")
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init),
    );
    tryAgain();
    await screen.findByText(/Couldn't check who can open/);
    expect(editList).toHaveBeenCalledOnce();
    mocks.session.fetch.mockImplementation(pod.fetch);
    editList.mockRejectedValueOnce(new Error("Still refused"));
    tryAgain();
    await screen.findByText(/Couldn't save/);
    expect(await listed()).toEqual([]);
    tryAgain();
    await waitFor(async () => expect(await listed()).toHaveLength(1));
    expect(mocks.save).toHaveBeenCalledOnce();
    expect((await repo.load()).records).toHaveLength(1);
    if (submit === "Add another") {
      expect((await screen.findByLabelText<HTMLInputElement>("Title")).value).toBe("");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Early train" } });
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      await waitFor(async () => expect(await listed()).toHaveLength(2));
      expect(mocks.save).toHaveBeenCalledTimes(2);
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("checks again between the shelf save and publishing a title", async () => {
    const { repo, pod, begin, listed, editList } = await openList([]);
    mocks.save.mockImplementationOnce(async (entry: MediaEntry) => {
      const saved = await repo.save(entry);
      mocks.session.fetch.mockImplementation(async (input, init) =>
        String(input).includes("/media/shared/")
          ? new Response(null, { status: 403 })
          : pod.fetch(input, init),
      );
      return saved;
    });
    begin("Last tide");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByRole("dialog", { name: "Saved to your shelf" });
    expect(editList).not.toHaveBeenCalled();
    expect(await listed()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((await repo.load()).records[0]?.data.title).toBe("Last tide");
    expect(mocks.save).toHaveBeenCalledOnce();
  });
  it("keeps an existing item ready for a retry when only the list could not be changed", async () => {
    const { begin, listed, editList, records } = await openList([
      { title: "Emma", kind: "film", status: "finished" },
    ]);
    editList.mockRejectedValueOnce(new Error("403"));
    begin("Emma");
    fireEvent.click(screen.getByRole("button", { name: "Put that one on the list" }));
    await screen.findByRole("dialog", { name: "Saved to your shelf" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await listed()).toEqual([records[0]?.url]));
    expect(mocks.save).not.toHaveBeenCalled();
  });
  // It was looked up by its name, and the other book of that name went on the list.
  it("puts the entry that was saved on the list, not another work of its name", async () => {
    const { repo, records, listed, begin } = await openList([
      { title: "Emma", kind: "film", status: "want", year: 1996 },
      { title: "Emma", kind: "film", status: "want", year: 2009 },
    ]);
    begin("Emma");
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "1996" } });
    fireEvent.click(screen.getByRole("radio", { name: "Watching" }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(async () => expect(await listed()).toEqual([records[0]?.url]));
    expect((await repo.load()).records).toHaveLength(2);
  });
  // Only the last one, which closed the form, went on the list.
  it("puts each one on the list while the form stays open for another", async () => {
    const { repo, listed, begin } = await openList([]);
    begin("Tide");
    fireEvent.click(screen.getByRole("button", { name: "Add another" }));
    await screen.findByText("Added Tide.");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Ebb" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(async () => expect(await listed()).toHaveLength(2));
    const { records } = await repo.load();
    const named = (title: string) => records.find(({ data }) => data.title === title)?.url;
    expect(await listed()).toEqual([named("Tide"), named("Ebb")]);
  });
  it("puts what is on the shelf already on the list, unchanged", async () => {
    const { listed, records, begin } = await openList([
      { title: "Tide", kind: "film", status: "in-progress" },
    ]);
    begin("tide");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(async () => expect(await listed()).toEqual([records[0]?.url]));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.undo).not.toHaveBeenCalled();
  });
});
// Every page but one item's list opened as the shelf in the phone app.
it.each([
  ["diary", /^Diary/],
  ["year", /year|20\d\d/i],
  ["lists", "Lists"],
])("opens %s at the phone app's address, which ends in a slash", async (page, name) => {
  address.current = `/media/${page}/`;
  render(<MediaApp />);
  expect(await screen.findByRole("heading", { level: 1, name })).toBeTruthy();
});
it("says when an address names nothing on the shelf", async () => {
  address.current = "/media/item?ref=https%3A%2F%2Fpod.example%2Fmedia%2Fgone";
  render(<MediaApp />);
  expect(await screen.findByText("This isn't on your shelf")).toBeTruthy();
});
/** A library with one finished film, open on that film's page. */
async function openItem(title: string, data: Partial<MediaEntry> = {}) {
  vi.stubGlobal("Blob", NodeBlob);
  const storage = createMemoryStorage({ root: mocks.session.storageUrl, protocol: "solid" });
  const repo = mediaRepository(storage, undefined, async () => true);
  const original = await repo.save({ title, kind: "film", status: "finished", ...data });
  mocks.load.mockImplementation(repo.load);
  mocks.save.mockImplementation(repo.save);
  mocks.remove.mockImplementation(repo.remove);
  address.current = itemHref(original);
  const view = render(<MediaApp />);
  const box = await screen.findByLabelText<HTMLTextAreaElement>("Review");
  const stored = async () => (await repo.load()).records.map(({ data }) => data);
  return { repo, original, box, stored, ...view };
}
const quiet = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
it("keeps the details being typed if that item disappears on refresh", async () => {
  const { repo, original, rerender } = await openItem("Nice day");
  fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
  fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Unfinished thoughts" } });
  await repo.remove(original);
  mocks.connection = "offline";
  rerender(<MediaApp />);
  mocks.connection = "online";
  rerender(<MediaApp />);
  await screen.findByText("This isn't on your shelf");
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Unfinished thoughts");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/no longer|deleted/);
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Unfinished thoughts");
  expect(mocks.save).not.toHaveBeenCalled();
});
it("keeps a late add from announcing another account's title", async () => {
  const writing = Promise.withResolvers<void>();
  mocks.save.mockImplementation(async (data) => {
    await writing.promise;
    return { id: "saved", url: "https://pod.example/media/saved", etag: '"1"', data };
  });
  const { unmount } = render(<MediaApp />);
  fireEvent.click(await screen.findByRole("button", { name: "Add your first item" }));
  fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Private first title" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  unmount();
  writing.resolve();
  await quiet();
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
});
// Pressing the button blurs the box, which used to save the version that was being given up.
it("uses the other version of a review without writing this one over it", async () => {
  const { repo, original, box, stored } = await openItem("Two Tides");
  fireEvent.focus(box);
  const other = await repo.save({ ...original.data, review: "From my phone" }, original);
  fireEvent.change(box, { target: { value: "From my laptop" } });
  fireEvent.blur(box);
  await screen.findByRole("alert");
  mocks.save.mockClear();
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: "From my laptop, again" } });
  await act(() => new Promise((resolve) => setTimeout(resolve, 1400)));
  fireEvent.blur(box);
  fireEvent.click(screen.getByRole("button", { name: "Use the other one" }));
  await quiet();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(box.value).toBe("From my phone");
  expect(await stored()).toMatchObject([{ review: other.data.review }]);
});
// The failure used to be noted on the page that had just gone, and the text went with it.
it("says that a review wasn't saved after its page was left, and saves it on Retry", async () => {
  const { box, stored } = await openItem("Salt Road");
  mocks.save.mockRejectedValueOnce(new Error("Server error"));
  fireEvent.change(box, { target: { value: "Worth every hour" } });
  act(() => address.push("/media"));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Couldn't save your review of 'Salt Road'");
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(await stored()).toMatchObject([{ review: "Worth every hour" }]);
});
it("keeps a review written offline on every page, and saves it on reconnecting", async () => {
  const { box, stored, rerender } = await openItem("Low Season");
  mocks.connection = "offline";
  rerender(<MediaApp />);
  fireEvent.change(box, { target: { value: "Written on the train" } });
  expect(screen.getByText("Not saved while you're offline")).toBeTruthy();
  act(() => address.push("/media"));
  expect((await screen.findByRole("alert")).textContent).toContain("when you're back online");
  mocks.connection = "online";
  rerender(<MediaApp />);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  await waitFor(async () =>
    expect(await stored()).toMatchObject([{ review: "Written on the train" }]),
  );
});
it("says so when Media itself was left, and saves the review once it is opened again", async () => {
  const { box, stored, unmount, original } = await openItem("Far Harbour");
  mocks.save.mockRejectedValueOnce(new Error("Server error"));
  fireEvent.change(box, { target: { value: "Better than the book" } });
  unmount();
  await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
  const [message, { action }] = mocks.toastError.mock.lastCall as [
    string,
    { action: { onClick: () => void } },
  ];
  expect(message).toContain("isn't saved yet");
  address.current = "/calendar";
  action.onClick();
  expect(address.current).toBe(itemHref(original));
  render(<MediaApp />);
  await waitFor(async () =>
    expect(await stored()).toMatchObject([{ review: "Better than the book" }]),
  );
});
it("brings an unsaved review back with its item", async () => {
  const { box, stored } = await openItem("Second Winter");
  mocks.save.mockRejectedValueOnce(new Error("Server error"));
  fireEvent.change(box, { target: { value: "Not yet saved" } });
  fireEvent.blur(box);
  await screen.findByText(/Couldn't save your review/);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledOnce());
  expect(screen.queryByRole("alert")).toBeNull();
  await act(mocks.undo.mock.lastCall?.[0].undo);
  await waitFor(async () => expect(await stored()).toMatchObject([{ review: "Not yet saved" }]));
});
it.each([
  true,
  false,
])("keeps the words for copying on failed Undo and respects discard (%s) on retry", async (discard) => {
  const { box, stored } = await openItem("Missing Spring");
  mocks.save.mockRejectedValueOnce(new Error("Unable to save"));
  fireEvent.change(box, { target: { value: "The words I need" } });
  fireEvent.blur(box);
  await screen.findByText(/Couldn't save your review/);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(async () => expect(await stored()).toEqual([]));
  mocks.save.mockRejectedValueOnce(new Error("No space to restore"));
  await act(async () => {
    await expect(mocks.undo.mock.lastCall?.[0].undo()).rejects.toThrow("No space to restore");
  });
  fireEvent.click(await screen.findByRole("button", { name: "Copy review" }));
  expect(await screen.findByText("The words I need")).toBeTruthy();
  if (discard) fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(await stored()).toEqual([]);
  await act(mocks.undo.mock.lastCall?.[0].undo);
  await waitFor(async () => {
    const [item] = await stored();
    expect(item?.title).toBe("Missing Spring");
    expect(item?.review).toBe(discard ? undefined : "The words I need");
  });
  expect(screen.queryByRole("button", { name: "Copy review" })).toBeNull();
});

it("doesn't undo a status over a different date since loaded from another device", async () => {
  const { repo, stored, rerender } = await openItem("Another Year", { finished: "2024-02-01" });
  fireEvent.click(screen.getByRole("radio", { name: "Want to watch" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledOnce());
  const [current] = (await repo.load()).records;
  if (!current) throw new Error("Item missing");
  await repo.save({ ...current.data, status: "finished", finished: "2025-12-31" }, current);
  mocks.connection = "offline";
  rerender(<MediaApp />);
  mocks.connection = "online";
  rerender(<MediaApp />);
  await waitFor(() =>
    expect((screen.getByRole("radio", { name: "Finished" }) as HTMLInputElement).checked).toBe(
      true,
    ),
  );
  const undo = mocks.undo.mock.lastCall?.[0].undo as () => Promise<void>;
  const outcome = await act(() => Promise.allSettled([undo()]));
  expect(await stored()).toMatchObject([{ status: "finished", finished: "2025-12-31" }]);
  expect(outcome[0].status).toBe("rejected");
});

it("offers to undo a status, with the dates that it cleared", async () => {
  const { stored } = await openItem("Glass Orchard", { finished: "2026-02-03" });
  fireEvent.click(screen.getByRole("radio", { name: "Want to watch" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledOnce());
  expect((await stored())[0]).toMatchObject({ status: "want" });
  expect((await stored())[0]?.finished).toBeUndefined();
  const [{ label, undo }] = mocks.undo.mock.lastCall as [
    { label: string; undo: () => Promise<void> },
  ];
  expect(label).toBe("'Glass Orchard': Want to watch");
  await act(undo);
  expect(await stored()).toMatchObject([{ status: "finished", finished: "2026-02-03" }]);
});
