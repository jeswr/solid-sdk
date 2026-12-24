// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { type MediaRecord, serializeMediaCsv } from "@jeswr/solid-media-log";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  within as inside,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  search: vi.fn(),
  cover: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: mocks.toastError },
}));
vi.mock("../../src/apps/media/lib/book-lookup", () => ({
  books: { search: mocks.search, cover: mocks.cover },
}));
vi.mock("../../src/apps/media/components/cover-image", () => ({
  coverPicture: async (blob: Blob) => blob,
}));
vi.mock("@jeswr/suite-ui/blob-url", () => ({ rasterBlobUrl: () => "blob:cover" }));

import { AddDialog, DetailsDialog, FinishDialog } from "../../src/apps/media/components/dialogs";
import { Front } from "../../src/apps/media/components/front";
import { MediaImportDialog } from "../../src/apps/media/components/media-import";
import type { MediaFiles } from "../../src/apps/media/lib/pod-files";
import { readFilters } from "../../src/apps/media/lib/view";
import { letLookUpBooks, mayLookUpBooks } from "../../src/apps/media/state/lookup-choice";
import { mediaContext, record, within } from "./kit";

const noop = () => {};
const ME = "https://pod.example/profile#me";
const book = {
  address: "https://openlibrary.org/works/OL1W",
  title: "Winter Kitchen",
  creator: "Greta Holm",
  year: 2017,
  cover: 7,
};
const pod = () => ({
  canStore: true,
  saveCover: vi.fn(async () => "https://pod.example/media/covers/1.webp"),
  removeCover: vi.fn(async () => {}),
});
const context = (files = pod(), value: Parameters<typeof mediaContext>[0] = {}) =>
  mediaContext({ files: async () => files as unknown as MediaFiles, ...value });

beforeEach(() => {
  mocks.replace.mockReset();
  mocks.search.mockReset().mockResolvedValue([book]);
  mocks.cover.mockReset().mockResolvedValue(new Blob(["x"], { type: "image/jpeg" }));
  mocks.toastError.mockReset();
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  letLookUpBooks(ME, false);
});
const type = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label, { exact: true }), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("a form with something in it", () => {
  // A tap beside the form used to throw a half-written review away.
  it("asks before Escape discards it, and closes at once when nothing was entered", () => {
    const close = vi.fn();
    render(
      within(context(), <AddDialog initialKind="film" onClose={close} onSave={async () => {}} />),
    );
    type("Title", "Half a title");
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Discard what you entered?");
    press("Keep editing");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Half a title");
    press("Close");
    press("Discard");
    expect(close).toHaveBeenCalledOnce();
    cleanup();
    render(
      within(context(), <AddDialog initialKind="film" onClose={close} onSave={async () => {}} />),
    );
    press("Close");
    expect(close).toHaveBeenCalledTimes(2);
  });
  it("counts a rating as something entered", () => {
    const close = vi.fn();
    render(within(context(), <FinishDialog record={record()} onClose={close} />));
    fireEvent.keyDown(screen.getByRole("slider"), { key: "4" });
    fireEvent.blur(screen.getByRole("slider"));
    press("Close");
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByText("Discard what you entered?")).toBeTruthy();
  });
});

describe("looking up a book", () => {
  const add = (value = context()) => {
    const save = vi.fn(async (_entry: unknown) => {});
    const close = vi.fn();
    render(
      within(
        value,
        <AddDialog initialKind="book" initialTitle="kitchen" onClose={close} onSave={save} />,
      ),
    );
    return { save, close };
  };
  it("asks the site nothing until the person agrees, and can be turned off again", async () => {
    add();
    press("Look up details");
    expect(screen.getByText(/internet address/)).toBeTruthy();
    press("Not now");
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mayLookUpBooks(ME)).toBe(false);
    press("Look up details");
    press("Allow and look up");
    expect(await screen.findByText("Which one? From Open Library.")).toBeTruthy();
    expect(mocks.search).toHaveBeenCalledExactlyOnceWith("kitchen", "");
    expect(mayLookUpBooks(ME)).toBe(true);
    press(/^Turn off/);
    expect(mayLookUpBooks(ME)).toBe(false);
  });
  it("is offered for books alone, and not offline", () => {
    add(context(pod(), { offline: true }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Look up/ }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Film" }));
    expect(screen.queryByRole("button", { name: /^Look up/ })).toBeNull();
  });
  it("fills in the chosen book and keeps its cover in the pod with it", async () => {
    letLookUpBooks(ME, true);
    const files = pod();
    const { save, close } = add(context(files));
    press(/^Look up/);
    fireEvent.click(await screen.findByRole("button", { name: /Winter Kitchen/ }));
    expect(await screen.findByAltText("Cover found")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Author").value).toBe("Greta Holm");
    press("Add");
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      title: "Winter Kitchen",
      creator: "Greta Holm",
      year: 2017,
      origin: book.address,
      cover: "https://pod.example/media/covers/1.webp",
    });
    cleanup();
    expect(files.removeCover).not.toHaveBeenCalled();
  });
  it("adds the book without its cover when that can't be fetched or kept", async () => {
    letLookUpBooks(ME, true);
    mocks.cover.mockRejectedValueOnce(new Error("404"));
    const files = pod();
    files.saveCover.mockRejectedValue(new Error("Full"));
    const { save } = add(context(files));
    const choose = async () => {
      press(/^Look up/);
      fireEvent.click(await screen.findByRole("button", { name: /Winter Kitchen/ }));
    };
    await choose();
    expect(await screen.findByText(/cover couldn't be fetched/)).toBeTruthy();
    press("Add another");
    expect(await screen.findByText("Added Winter Kitchen.")).toBeTruthy();
    type("Title", "kitchen");
    await choose();
    await screen.findByAltText("Cover found");
    press("Add");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(save.mock.calls.map(([entry]) => (entry as { cover?: string }).cover)).toEqual([
      undefined,
      undefined,
    ]);
  });
  it("takes an unused copy of a cover away when the book was never added", async () => {
    letLookUpBooks(ME, true);
    const files = pod();
    const { save } = add(context(files));
    save.mockRejectedValue(new Error("Offline"));
    press(/^Look up/);
    fireEvent.click(await screen.findByRole("button", { name: /Winter Kitchen/ }));
    await screen.findByAltText("Cover found");
    press("Add");
    expect(await screen.findByText(/Couldn't save this/)).toBeTruthy();
    press("Add");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(files.saveCover).toHaveBeenCalledOnce();
    cleanup();
    await waitFor(() => expect(files.removeCover).toHaveBeenCalledOnce());
  });
  it("says when nothing was found, when the site failed, and when there is no title", async () => {
    letLookUpBooks(ME, true);
    mocks.search.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("Couldn't reach it"));
    add();
    press(/^Look up/);
    expect(await screen.findByText(/knows no book like “kitchen”/)).toBeTruthy();
    press(/^Look up/);
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't reach it");
    type("Title", " ");
    press(/^Look up/);
    expect(screen.getByRole("alert").textContent).toMatch(/Type a title first/);
  });
  it("fills in a book that is on the shelf, leaving its own cover and origin", async () => {
    letLookUpBooks(ME, true);
    const item = record({
      kind: "book",
      title: "Kitchen",
      year: undefined,
      origin: "https://www.goodreads.com/book/show/1",
    });
    const value = context(pod(), { records: [item] });
    render(within(value, <DetailsDialog record={item} onClose={noop} />));
    press(/^Look up/);
    fireEvent.click(await screen.findByRole("button", { name: /Winter Kitchen/ }));
    await screen.findByAltText("Cover found");
    press("Save");
    await waitFor(() => expect(value.change).toHaveBeenCalledOnce());
    const patch = vi.mocked(value.change).mock.calls[0]?.[1];
    expect(patch).toMatchObject({ creator: "Greta Holm", year: 2017, cover: expect.any(String) });
    expect(patch).not.toHaveProperty("origin");
  });
});

it("logs another viewing of a film with its own date and rating", async () => {
  const item = record({ status: "finished", finished: "2024-01-01", rating: 3, review: "Fine" });
  const again = vi.fn(async () => {});
  const value = context();
  render(within(value, <FinishDialog record={item} onClose={noop} onAgain={again} />));
  expect(screen.getByRole("dialog", { name: "Watched The Copper Shore again" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("slider"), { key: "5" });
  fireEvent.blur(screen.getByRole("slider"));
  press("Save");
  await waitFor(() => expect(again).toHaveBeenCalledOnce());
  expect((again.mock.calls as unknown[][])[0]?.[0]).toMatchObject({
    title: "The Copper Shore",
    status: "finished",
    finished: new Date().toLocaleDateString("sv"),
    rating: 5,
    review: undefined,
  });
  expect(value.change).not.toHaveBeenCalled();
});

describe("a long shelf", () => {
  const many = Array.from({ length: 45 }, (_, index) =>
    record(
      {
        title: `${index < 20 ? "Amber" : "Tide"} ${index}`,
        status: "finished",
        finished: `202${index % 3}-01-01`,
        rating: index % 2 ? 4 : 2,
      },
      String(index),
    ),
  );
  const show = (search: string, records: MediaRecord[] = many) =>
    render(
      within(
        context(pod(), { records }),
        <Front filters={readFilters(new URLSearchParams(search))} onAdd={noop} />,
      ),
    );
  it("comes in parts with a way to jump to each, and a short one in one piece", () => {
    show("sort=title");
    const jump = screen.getByRole("navigation", { name: "Jump to" });
    fireEvent.click(inside(jump).getByRole("button", { name: "T" }));
    expect(document.activeElement?.textContent).toBe("T 25");
    expect(
      inside(screen.getByRole("list", { name: "Media items, A" })).getAllByRole("listitem"),
    ).toHaveLength(20);
    cleanup();
    show("sort=title", many.slice(0, 5));
    expect(screen.queryByRole("navigation", { name: "Jump to" })).toBeNull();
    expect(screen.getByRole("list", { name: "Media items" })).toBeTruthy();
  });
  it("shows only what was asked for, says how much, and clears the filters", () => {
    show("rating=4&finished=2021");
    expect(screen.queryByRole("heading", { name: "Recently finished" })).toBeNull();
    expect(screen.getByText("8 items")).toBeTruthy();
    press("Clear filters");
    expect(mocks.replace).toHaveBeenLastCalledWith("/media", { scroll: false });
    cleanup();
    show("decade=1920");
    expect(screen.getByText("Nothing on your shelf fits these filters.")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Came out" }).textContent).toBe("1920s");
  });
});

it("says how many rows of an old export match changed items, and skips them unless told not to", async () => {
  const old = record({ status: "finished", finished: "2024-01-01", rating: 3 });
  const other = record({ title: "Letters", kind: "book" }, "2");
  const shelf = [{ ...old, data: { ...old.data, rating: 5 } }];
  const onImport = vi.fn();
  render(<MediaImportDialog records={shelf} offline={false} onClose={noop} onImport={onImport} />);
  const file = new File([], "media.csv");
  const bytes = new TextEncoder().encode(serializeMediaCsv([old.data, other.data]));
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  fireEvent.change(screen.getByLabelText("Export files"), { target: { files: [file] } });
  expect(
    await screen.findByText(/1 row matches an item on your shelf by title and date/),
  ).toBeTruthy();
  const skip = screen.getByRole<HTMLInputElement>("checkbox", { name: "Skip it" });
  expect(skip.checked).toBe(true);
  press("Import 1 item");
  expect(onImport.mock.calls[0]?.[0]).toMatchObject([{ title: "Letters" }]);
  expect(onImport.mock.calls[0]?.[1]).toBe(1);
  fireEvent.click(skip);
  press("Import 2 items");
  expect(onImport.mock.calls[1]?.[0]).toHaveLength(2);
  expect(onImport.mock.calls[1]?.[1]).toBe(0);
});

describe("adding what is on the shelf already", () => {
  const add = (item: Parameters<typeof record>[0]) => {
    const existing = record({ creator: "Rowan Vale", ...item });
    const value = context(pod(), { records: [existing] });
    const save = vi.fn(async (_entry: unknown) => {});
    const added = vi.fn();
    render(
      within(
        value,
        <AddDialog
          initialKind="film"
          initialTitle="the copper shore"
          onClose={noop}
          onSave={save}
          onAdded={added}
        />,
      ),
    );
    return { existing, value, save, added };
  };
  const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  // It used to leave the film on the list, beside a second entry for the evening.
  it("finishes a film that was on the list instead of adding a second one", async () => {
    const { existing, value, save, added } = add({ status: "want" });
    expect(screen.getByText(/want to watch\. This updates it\./)).toBeTruthy();
    choose("Finished");
    press("Add");
    await waitFor(() => expect(added).toHaveBeenCalledOnce());
    expect(value.change).toHaveBeenCalledExactlyOnceWith(
      existing,
      expect.objectContaining({ status: "finished", finished: expect.any(String) }),
    );
    expect(added.mock.calls[0]?.[1]).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
  it("doesn't put something under way back on the list", async () => {
    const { value } = add({ status: "in-progress", started: "2026-01-01" });
    press("Add");
    await waitFor(() => expect(value.change).toHaveBeenCalledOnce());
    expect(vi.mocked(value.change).mock.calls[0]?.[1]).toEqual({ status: "in-progress" });
  });
  it("logs another time with what is known of the work, unless the year says it is another", async () => {
    const { save, added } = add({ status: "finished", finished: "2026-01-01" });
    choose("Finished");
    press("Add another");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      title: "The Copper Shore",
      year: 2025,
      creator: "Rowan Vale",
    });
    expect(added).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "the copper shore" } });
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "1984" } });
    press("Add");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]?.[0]).toMatchObject({ title: "the copper shore", year: 1984 });
    expect(save.mock.calls[1]?.[0]).not.toHaveProperty("creator");
  });
});
it("asks whether a series from Netflix that was left a while ago is finished", async () => {
  const run = vi.fn();
  render(
    within(
      context(),
      <MediaImportDialog records={[]} offline={false} onClose={noop} onImport={run} />,
    ),
  );
  const text = "Title,Date\nTide,12/20/26\nHarbour Days: Season 1: One,3/9/26";
  fireEvent.change(screen.getByLabelText("Export files"), {
    target: { files: [new File([text], "NetflixViewingHistory.csv")] },
  });
  fireEvent.click(await screen.findByRole("checkbox", { name: "Count 1 series as finished" }));
  press("Import 2 items");
  expect(run.mock.calls[0]?.[0]).toMatchObject([
    { title: "Tide", status: "finished" },
    { title: "Harbour Days", status: "in-progress", progress: 1, finished: undefined },
  ]);
});
