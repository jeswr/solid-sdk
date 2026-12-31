// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { type MediaRecord, serializeMediaCsv } from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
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
import { mediaContext, record, savedRecord, within } from "./kit";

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
  it("protects every field while a save is pending and lets me edit again on failure", async () => {
    const write = Promise.withResolvers<void>();
    const change = vi.fn(() => write.promise);
    const close = vi.fn();
    render(within(context(pod(), { change }), <DetailsDialog record={record()} onClose={close} />));
    const times = screen.getByLabelText<HTMLInputElement>("Times finished before");
    fireEvent.input(times, { target: { value: "4" } });
    press("Save");
    await waitFor(() => expect(change).toHaveBeenCalledOnce());
    const protectedWhileSaving = times.readOnly || times.matches(":disabled");
    write.reject(new Error("Offline"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
    expect(times.value).toBe("4");
    expect(times.readOnly || times.matches(":disabled")).toBe(false);
    expect(protectedWhileSaving).toBe(true);
  });
  it("holds a review when the same item changes during Add and asks before replacing it", async () => {
    const opening = record({ status: "in-progress", review: "Shown to me" });
    const fresh = record({ status: "in-progress", review: "From another phone" });
    const value = context(pod(), { records: [opening] });
    const close = vi.fn();
    const add = (
      <AddDialog
        initialKind="film"
        initialTitle={opening.data.title}
        onClose={close}
        onSave={savedRecord}
      />
    );
    const view = render(within(value, add));
    type("Review", "My review");
    view.rerender(within({ ...value, records: [fresh] }, add));
    press("Add");
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("changed somewhere else"),
    );
    expect(value.change).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLTextAreaElement>("Review").value).toBe("My review");
    press("Add");
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(value.change).toHaveBeenCalledWith(
      fresh,
      expect.objectContaining({ review: "My review" }),
    );
  });
  it("does not send a newer date or review unseen when finishing a title", async () => {
    const item = record({ status: "in-progress", review: "First" });
    const fresh = record({ ...item.data, rating: 2, review: "A later view" });
    const value = context();
    const close = vi.fn();
    const form = (current: MediaRecord) =>
      within(value, <FinishDialog record={current} onClose={close} />);
    const view = render(form(item));
    type("Review", "My thoughts");
    view.rerender(form(fresh));
    press("Save");
    expect((await screen.findByRole("alert")).textContent).toContain("changed somewhere else");
    expect(value.change).not.toHaveBeenCalled();
    press("Save");
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    const patch = vi.mocked(value.change).mock.calls[0]?.[1];
    expect(patch).toMatchObject({ review: "My thoughts" });
    expect(patch).not.toHaveProperty("rating");
  });
  it("keeps newer details that were left alone and checks a second change on retry", async () => {
    const item = record({ creator: "First" });
    const value = context();
    const close = vi.fn();
    const form = (current: MediaRecord) =>
      within(value, <DetailsDialog record={current} onClose={close} />);
    const view = render(form(item));
    type("Title", "My title");
    for (const title of ["Updated", "Updated again"]) {
      view.rerender(form(record({ title, creator: "Other" })));
      press("Save");
      expect((await screen.findByRole("alert")).textContent).toContain("changed somewhere else");
      expect(value.change).not.toHaveBeenCalled();
      expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("My title");
    }
    press("Save");
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    const patch = vi.mocked(value.change).mock.calls[0]?.[1];
    expect(patch).toMatchObject({ title: "My title" });
    expect(patch).not.toHaveProperty("creator");
  });
  // A tap beside the form used to throw a half-written review away.
  it("asks before Escape discards it, and closes at once when nothing was entered", () => {
    const close = vi.fn();
    render(
      within(context(), <AddDialog initialKind="film" onClose={close} onSave={savedRecord} />),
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
      within(context(), <AddDialog initialKind="film" onClose={close} onSave={savedRecord} />),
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
    const save = vi.fn(savedRecord);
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
    save.mockRejectedValue(
      new StorageError("insufficient-storage", {
        status: 507,
        url: "https://pod.example/",
        method: "PUT",
      }),
    );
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
  // The item may be in the pod although the answer was lost, and then points to its cover.
  it.each([
    ["the answer to its save was lost", new Error("Failed to fetch")],
    [
      "its save may have gone through",
      new StorageError("forbidden", {
        status: 403,
        url: "https://pod.example/media/",
        method: "HEAD",
        committedUrl: "https://pod.example/media/1",
      }),
    ],
  ])("leaves a cover in the pod when %s", async (_, lost) => {
    letLookUpBooks(ME, true);
    const files = pod();
    const { save } = add(context(files));
    save.mockRejectedValueOnce(lost);
    save.mockRejectedValueOnce(
      new StorageError("conflict", { status: 409, url: "https://pod.example/", method: "PUT" }),
    );
    press(/^Look up/);
    fireEvent.click(await screen.findByRole("button", { name: /Winter Kitchen/ }));
    await screen.findByAltText("Cover found");
    for (const times of [1, 2]) {
      press("Add");
      await waitFor(() => expect(save).toHaveBeenCalledTimes(times));
      expect(await screen.findByText(/Couldn't save this/)).toBeTruthy();
    }
    cleanup();
    await new Promise((done) => setTimeout(done));
    expect(files.removeCover).not.toHaveBeenCalled();
  });
  // Choosing a book without an author used to empty the author that was typed.
  it("keeps the author and year that were typed when the match has none", async () => {
    letLookUpBooks(ME, true);
    mocks.search.mockResolvedValueOnce([{ address: book.address, title: "Winter Kitchen" }]);
    add();
    type("Author", "Greta Holm");
    type("Year", "2017");
    press(/^Look up/);
    fireEvent.click(await screen.findByRole("button", { name: /Winter Kitchen/ }));
    expect(screen.getByLabelText<HTMLInputElement>("Author").value).toBe("Greta Holm");
    expect(screen.getByLabelText<HTMLInputElement>("Year").value).toBe("2017");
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
  render(
    <MediaImportDialog
      lists={[]}
      records={shelf}
      offline={false}
      onClose={noop}
      onImport={onImport}
    />,
  );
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
  const add = (item: Parameters<typeof record>[0], title = "the copper shore") => {
    const existing = record({ creator: "Rowan Vale", ...item });
    const value = context(pod(), { records: [existing] });
    const save = vi.fn(savedRecord);
    const saved = vi.fn();
    const close = vi.fn();
    render(
      within(
        value,
        <AddDialog
          initialKind={existing.data.kind}
          initialTitle={title}
          onClose={close}
          onSave={save}
          onSaved={saved}
        />,
      ),
    );
    return { existing, value, save, saved, close };
  };
  const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  // It used to leave the film on the list, beside a second entry for the evening.
  it("finishes a film that was on the list instead of adding a second one", async () => {
    const { existing, value, save, saved, close } = add({ status: "want" });
    expect(screen.getByText(/want to watch\. This updates it\./)).toBeTruthy();
    choose("Finished");
    press("Add");
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(value.changeWithUndo).toHaveBeenCalledExactlyOnceWith(
      existing,
      expect.objectContaining({ status: "finished", finished: expect.any(String) }),
      "Updated The Copper Shore",
    );
    expect(saved).toHaveBeenCalledExactlyOnceWith(existing, "updated", false);
    expect(save).not.toHaveBeenCalled();
  });
  it("doesn't put something under way back on the list", async () => {
    const { existing, value, saved } = add({ status: "in-progress", started: "2026-01-01" });
    press("Add");
    // It said "Updated", with an Undo, although nothing was.
    await waitFor(() =>
      expect(saved).toHaveBeenCalledExactlyOnceWith(existing, "unchanged", false),
    );
    expect(value.changeWithUndo).not.toHaveBeenCalled();
  });
  const review = () => screen.getByLabelText<HTMLTextAreaElement>("Review");
  const patched = async (value: ReturnType<typeof mediaContext>) => {
    await waitFor(() => expect(value.change).toHaveBeenCalledOnce());
    return vi.mocked(value.change).mock.calls[0]?.[1];
  };
  // They used to be replaced by the new text without having been shown.
  it("shows the notes that are there, to be changed or cleared", async () => {
    const notes = { status: "in-progress", review: "Slow start" } as const;
    const { value } = add(notes);
    choose("Finished");
    expect(review().value).toBe("Slow start");
    type("Review", "Slow start, great end");
    press("Add");
    expect(await patched(value)).toMatchObject({ review: "Slow start, great end" });
    cleanup();
    const { value: cleared } = add(notes);
    type("Review", " ");
    press("Add");
    expect(await patched(cleared)).toEqual({ status: "in-progress", review: undefined });
    cleanup();
    const { value: left } = add(notes);
    choose("Gave up");
    press("Add");
    expect(await patched(left)).toEqual({ status: "abandoned" });
  });
  it("adds a review that was written before the title to the notes that are there", async () => {
    const { value } = add({ status: "in-progress", review: "Slow start" }, "");
    choose("Finished");
    type("Review", "Loved it");
    type("Title", "The Copper Shore");
    expect(review().value).toBe("Loved it");
    expect(screen.getByText("Added after the review that is there.")).toBeTruthy();
    press("Add");
    expect(await patched(value)).toMatchObject({ review: "Slow start\n\nLoved it" });
  });
  it.each([
    "want",
    "finished",
  ] as const)("adds a book of the same name by another author, when the first is %s", async (status) => {
    const cover = "https://pod.example/media/covers/a.webp";
    const { value, save } = add(
      { title: "Emma", kind: "book", creator: "Jane Austen", year: 1815, status, cover },
      "Emma",
    );
    expect(screen.getByText(/Already on your shelf/)).toBeTruthy();
    type("Author", "Alexander McCall Smith");
    expect(screen.queryByText(/Already on your shelf/)).toBeNull();
    press("Add");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(value.change).not.toHaveBeenCalled();
    const entry = save.mock.calls[0]?.[0];
    expect(entry).toMatchObject({ title: "Emma", creator: "Alexander McCall Smith" });
    expect(entry).not.toHaveProperty("year");
    expect(entry).not.toHaveProperty("cover");
  });
  it("keeps the author as the shelf has it, however it was typed", async () => {
    const { value } = add({ title: "Emma", kind: "book", creator: "Jane Austen" }, "Emma");
    type("Author", "austen, jane");
    choose("Reading");
    press("Add");
    expect(await patched(value)).not.toHaveProperty("creator");
  });
  // It said that it would update the film, and then added a second one.
  it("says what the year that was typed leads to", async () => {
    const { value, save } = add({ title: "Dune", year: 2021 }, "Dune");
    expect(screen.getByText(/This updates it\./)).toBeTruthy();
    // Not while the year is still being typed.
    type("Year", "20");
    expect(screen.getByText(/This updates it\./)).toBeTruthy();
    type("Year", "1984");
    expect(screen.queryByText(/This updates it\./)).toBeNull();
    press("Add");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(value.change).not.toHaveBeenCalled();
  });
  it("logs another time with what is known of the work, unless the year says it is another", async () => {
    const { save, saved } = add({ status: "finished", finished: "2026-01-01" });
    choose("Finished");
    press("Add another");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      title: "The Copper Shore",
      year: 2025,
      creator: "Rowan Vale",
    });
    expect(saved).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "https://pod.example/media/new" }),
      "added",
      true,
    );
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "the copper shore" } });
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "1984" } });
    press("Add");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]?.[0]).toMatchObject({ title: "the copper shore", year: 1984 });
    expect(save.mock.calls[1]?.[0]).not.toHaveProperty("creator");
  });
  it("says how far a series is, and starts another season without the old count", async () => {
    const { value } = add({
      kind: "tv",
      status: "in-progress",
      season: 1,
      progress: 5,
      progressTotal: 8,
      progressUnit: "episode",
    });
    expect(screen.getByText(/watching, season 1, episode 5 of 8\. This updates it\./)).toBeTruthy();
    choose("Watching");
    type("Season", "2");
    press("Add");
    expect(await patched(value)).toMatchObject({
      season: 2,
      progress: 0,
      progressTotal: undefined,
    });
  });
  it("offers what is on the shelf for a list, where it would be logged another time", async () => {
    const existing = record({ status: "finished" });
    const use = vi.fn();
    const close = vi.fn();
    const additionAudience = vi.fn(async () => undefined);
    render(
      within(
        context(pod(), { records: [existing], additionAudience }),
        <AddDialog
          initialKind="film"
          initialTitle="the copper shore"
          list={{
            url: "https://pod.example/media/lists/1",
            etag: null,
            data: { title: "For the flight", purpose: "collection", items: [] },
          }}
          onClose={close}
          onSave={savedRecord}
          onUse={use}
        />,
      ),
    );
    expect(screen.getByRole("dialog", { name: "Add to 'For the flight'" })).toBeTruthy();
    press("Put that one on the list");
    expect(additionAudience).toHaveBeenCalledOnce();
    await waitFor(() => expect(use).toHaveBeenCalledExactlyOnceWith(existing));
    expect(close).toHaveBeenCalledOnce();
  });
});
it("leaves a series that is under way alone when Netflix only suggests its end", async () => {
  const run = vi.fn();
  render(
    <MediaImportDialog
      lists={[]}
      records={[
        record({ title: "Harbour Days", kind: "tv", year: undefined, status: "in-progress" }),
      ]}
      offline={false}
      onClose={noop}
      onImport={run}
    />,
  );
  expect(screen.getByText(/Download all/)).toBeTruthy();
  const text = "Title,Date\nTide,12/20/26\nHarbour Days: Season 1: One,3/9/26";
  fireEvent.change(screen.getByLabelText("Export files"), {
    target: { files: [new File([text], "NetflixViewingHistory.csv")] },
  });
  expect(await screen.findByText(/1 already on your shelf/)).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  press("Import 1 item");
  expect(run.mock.calls[0]?.[0]).toMatchObject([{ title: "Tide" }]);
});
it("asks whether a series from Netflix that was left a while ago is finished", async () => {
  const run = vi.fn();
  render(
    within(
      context(),
      <MediaImportDialog records={[]} lists={[]} offline={false} onClose={noop} onImport={run} />,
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

it("does not send a title to someone who gained access while the shelf was saving", async () => {
  let shared = false;
  const additionAudience = vi.fn(async () =>
    shared ? { audience: "Shared with Carol", approval: "Carol" } : undefined,
  );
  const save = vi.fn(async (entry: Parameters<typeof savedRecord>[0]) => {
    shared = true;
    return savedRecord(entry);
  });
  const publish = vi.fn();
  const close = vi.fn();
  render(
    within(
      context(pod(), { additionAudience }),
      <AddDialog
        initialKind="film"
        initialTitle="Private screening"
        onSave={save}
        onClose={close}
        onSaved={publish}
        list={{
          url: "https://pod.example/media/lists/1",
          etag: null,
          data: { title: "Premieres", purpose: "collection", items: [] },
        }}
      />,
    ),
  );
  press("Add");
  const retry = await screen.findByRole("dialog", { name: "Saved to your shelf" });
  expect(retry.textContent).toContain("Sharing changed");
  expect(publish).not.toHaveBeenCalled();
  press("Try again");
  expect((await screen.findByRole("alertdialog")).textContent).toContain("Shared with Carol");
  press("Cancel");
  expect(publish).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  press("Try again");
  await screen.findByRole("alertdialog");
  press("Add and share");
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(close).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledOnce();
});
