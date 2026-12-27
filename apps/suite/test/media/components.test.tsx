// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { MAX_IMPORT_CHARS, type MediaRecord, serializeMediaCsv } from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
import { DirectionProvider } from "@jeswr/suite-ui";
import { strToU8, zipSync } from "fflate";
import { type ReactNode, Suspense, startTransition, useLayoutEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({ saveBlob: vi.fn(async () => {}), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/lib/native/save-file", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
}));

import { Arrange } from "../../src/apps/media/components/arrange";
import { MediaCover } from "../../src/apps/media/components/cover";
import { AddDialog, FinishDialog } from "../../src/apps/media/components/dialogs";
import { Front } from "../../src/apps/media/components/front";
import { ItemView } from "../../src/apps/media/components/item-view";
import { MediaImportDialog } from "../../src/apps/media/components/media-import";
import { StarInput } from "../../src/apps/media/components/stars";
import { YearView } from "../../src/apps/media/components/year-view";
import { GoalChanged, UnreadableGoals } from "../../src/apps/media/lib/pod-files";
import { readFilters } from "../../src/apps/media/lib/view";
import { useMediaApp } from "../../src/apps/media/state/media-context";
import { mediaContext, record, savedRecord, within } from "./kit";

afterEach(() => {
  cleanup();
  mocks.replace.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const noop = () => {};
const filters = readFilters(new URLSearchParams());

it("only works inside an open library", () => {
  const Part = () => <p>{useMediaApp().storageUrl}</p>;
  const quiet = vi.spyOn(console, "error").mockImplementation(noop);
  expect(() => render(<Part />)).toThrow("open library");
  quiet.mockRestore();
});

describe("the front page", () => {
  it("keeps the previous choice when changing the shelf again before navigation catches up", async () => {
    const context = mediaContext({
      records: [
        record({ title: "This year", status: "finished", finished: "2024-03-04" }),
        record({ title: "Last year", status: "finished", finished: "2023-04-05" }, "2"),
      ],
    });
    const opened = readFilters(new URLSearchParams("status=finished&finished=2024"));
    const waiting = Promise.withResolvers<void>();
    let ready = false;
    function Navigating() {
      const [current, setCurrent] = useState(opened);
      useLayoutEffect(() => {
        mocks.replace.mockImplementation((href: string) =>
          startTransition(() =>
            setCurrent(readFilters(new URL(href, "https://suite.test/").searchParams)),
          ),
        );
      }, []);
      if (!ready && current !== opened) throw waiting.promise;
      return <Front filters={current} onAdd={noop} />;
    }
    render(
      within(
        context,
        <Suspense>
          <Navigating />
        </Suspense>,
      ),
    );
    expect(screen.queryByRole("link", { name: "Last year" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    const item = screen.getByRole("link", { name: "Last year" }).getAttribute("href");
    expect(item).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show as a list" }));
    expect(mocks.replace).toHaveBeenLastCalledWith("/media?status=finished&view=list", {
      scroll: false,
    });
    expect(screen.getByText("Last year").closest("a")?.getAttribute("href")).toBe(item);
    await act(async () => {
      ready = true;
      waiting.resolve();
    });
    expect(screen.getByRole("button", { name: "Show as covers" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });
  it("moves a book or series on with one tap and asks before finishing", () => {
    const book = record({
      title: "Letters",
      kind: "book",
      status: "in-progress",
      progress: 96,
      progressUnit: "page",
    });
    const series = record({ title: "Signal Station", kind: "tv", status: "in-progress" }, "2");
    const game = record({ title: "Night Ferry", kind: "game", status: "in-progress" }, "3");
    const context = mediaContext({ records: [book, series, game] });
    render(within(context, <Front filters={filters} onAdd={noop} />));
    fireEvent.click(screen.getByRole("button", { name: "Read 10 more pages of Letters" }));
    expect(context.update).toHaveBeenCalledWith(book, { progress: 106, progressUnit: "page" });
    fireEvent.click(screen.getByRole("button", { name: "Watched episode 1 of Signal Station" }));
    expect(context.update).toHaveBeenCalledWith(series, { progress: 1, progressUnit: "episode" });
    fireEvent.click(screen.getByRole("button", { name: "Finished Night Ferry" }));
    expect(context.finish).toHaveBeenCalledWith(game);
  });
  it("changes nothing offline", () => {
    const context = mediaContext({
      offline: true,
      records: [record({ kind: "book", status: "in-progress" })],
    });
    render(within(context, <Front filters={filters} onAdd={noop} />));
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Finished The Copper Shore" }).disabled,
    ).toBe(true);
  });
  it("offers to add what a search did not find", () => {
    const add = vi.fn();
    render(
      within(
        mediaContext({ records: [record()] }),
        <Front filters={{ ...filters, query: "zebra" }} onAdd={add} />,
      ),
    );
    expect(screen.getByText("Nothing matches “zebra”")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Up next" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));
    expect(add).toHaveBeenCalledOnce();
  });
});

describe("an item's page", () => {
  const show = (item: MediaRecord, context = mediaContext({ records: [item] })) => {
    const view = render(
      within(
        context,
        <ItemView record={item} onEdit={noop} onCover={noop} onAgain={noop} onRemove={noop} />,
      ),
    );
    return { context, ...view };
  };
  it("names itself, and says when a save is still to be confirmed", () => {
    show({ ...record(), unconfirmed: true });
    expect(screen.getByRole("heading", { level: 1, name: "The Copper Shore" })).toBeTruthy();
    expect(screen.getByText("Saved, but your pod hasn't confirmed it yet.")).toBeTruthy();
  });
  it("cannot be changed offline", () => {
    const item = record({ status: "in-progress", kind: "book" });
    show(item, mediaContext({ records: [item], offline: true }));
    for (const name of ["Delete", "Edit details", "Change cover", "10 pages on"]) {
      const button = screen.getByRole<HTMLButtonElement>("button", { name });
      expect(button.disabled || button.getAttribute("aria-disabled") === "true").toBe(true);
    }
    expect(screen.getByRole("slider").getAttribute("aria-disabled")).toBe("true");
  });
  it("cannot be deleted when an import owns it", () => {
    show({ ...record({ origin: "https://pod.example/history#1" }), url: null });
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByText(/can only be deleted where it was imported/)).toBeTruthy();
  });
  it("dates a new status, and takes a page number that was typed", () => {
    const item = record({ status: "in-progress", kind: "book", progress: 10 });
    const { context } = show(item);
    const page = screen.getByLabelText("Page");
    fireEvent.change(page, { target: { value: "214" } });
    fireEvent.keyDown(page, { key: "Enter" });
    expect(context.update).toHaveBeenLastCalledWith(item, { progress: 214, progressUnit: "page" });
    fireEvent.change(page, { target: { value: "many" } });
    fireEvent.blur(page);
    expect(context.update).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("radio", { name: "Finished" }));
    expect(context.updateWithUndo).toHaveBeenLastCalledWith(
      item,
      expect.objectContaining({ status: "finished", finished: expect.any(String) }),
      "'The Copper Shore': Finished",
    );
  });
  // Arrow keys used to save every status they passed, which erased the finished date.
  it("makes a status chosen by keys only when the group is left, and brings back its dates", () => {
    const item = record({ status: "finished", finished: "2026-01-05" });
    const { context, rerender } = show(item);
    const radio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });
    fireEvent.keyDown(radio("Finished"), { key: "ArrowLeft" });
    fireEvent.click(radio("Watching"));
    expect(radio("Watching").checked).toBe(true);
    fireEvent.keyDown(radio("Watching"), { key: "ArrowRight" });
    fireEvent.click(radio("Finished"));
    fireEvent.blur(radio("Finished"));
    expect(context.updateWithUndo).not.toHaveBeenCalled();
    fireEvent.keyDown(radio("Finished"), { key: "ArrowLeft" });
    fireEvent.click(radio("Watching"));
    fireEvent.blur(radio("Watching"), { relatedTarget: radio("Finished") });
    expect(context.updateWithUndo).not.toHaveBeenCalled();
    fireEvent.keyDown(radio("Watching"), { key: "Enter" });
    expect(context.updateWithUndo).toHaveBeenCalledOnce();
    const [, patch] = vi.mocked(context.updateWithUndo).mock.calls[0] ?? [];
    expect(patch).toMatchObject({ status: "in-progress", finished: undefined });
    const moved = { ...item, data: { ...item.data, ...patch } };
    rerender(
      within(
        context,
        <ItemView record={moved} onEdit={noop} onCover={noop} onAgain={noop} onRemove={noop} />,
      ),
    );
    fireEvent.pointerDown(radio("Finished"));
    fireEvent.click(radio("Finished"));
    expect(context.updateWithUndo).toHaveBeenLastCalledWith(
      moved,
      { status: "finished", finished: "2026-01-05", started: undefined },
      "'The Copper Shore': Finished",
    );
  });
  it("refuses dates in the wrong order without losing the page", () => {
    const item = record({ status: "finished", started: "2026-02-01", finished: "2026-03-01" });
    const { context } = show(item);
    const finished = screen.getByLabelText("Finished", { selector: "input[type=date]" });
    fireEvent.change(finished, { target: { value: "2026-01-01" } });
    fireEvent.blur(finished);
    expect(screen.getByRole("alert").textContent).toBeTruthy();
    expect(context.update).not.toHaveBeenCalled();
    fireEvent.change(finished, { target: { value: "2026-03-05" } });
    fireEvent.blur(finished);
    expect(context.update).toHaveBeenCalledWith(item, { finished: "2026-03-05" });
    fireEvent.change(finished, { target: { value: "2062-03-05" } });
    fireEvent.blur(finished);
    expect(screen.getByRole("alert").textContent).toBe("Choose today or an earlier day");
    expect(context.update).toHaveBeenCalledOnce();
  });
  it("saves a review when the typing stops, and at once when the page is left", async () => {
    vi.useFakeTimers();
    const item = record({ status: "finished" });
    const { context, unmount } = show(item);
    const review = screen.getByLabelText("Review");
    fireEvent.change(review, { target: { value: "Loved" } });
    expect(context.change).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1300));
    expect(context.change).toHaveBeenCalledExactlyOnceWith(item, { review: "Loved" });
    fireEvent.change(review, { target: { value: "Loved it" } });
    unmount();
    expect(context.change).toHaveBeenLastCalledWith(expect.objectContaining({ id: item.id }), {
      review: "Loved it",
    });
    expect(context.change).toHaveBeenCalledTimes(2);
  });
  // The box used to show the trimmed text after each save, so the next word joined the last.
  it("leaves a trailing space or blank line in the box while it has focus", async () => {
    vi.useFakeTimers();
    const { context } = show(record({ status: "finished" }));
    const review = screen.getByLabelText<HTMLTextAreaElement>("Review");
    fireEvent.focus(review);
    fireEvent.change(review, { target: { value: "I loved it.\n\n" } });
    await act(() => vi.advanceTimersByTimeAsync(1300));
    expect(context.change).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      review: "I loved it.",
    });
    expect(review.value).toBe("I loved it.\n\n");
    fireEvent.blur(review);
    expect(context.drafts.getSnapshot()).toEqual([]);
    expect(context.change).toHaveBeenCalledOnce();
  });
  it("keeps a review that could not be saved and tries again when asked", async () => {
    const item = record({ status: "finished" });
    const context = mediaContext({ records: [item] });
    vi.mocked(context.change).mockRejectedValueOnce(new Error("Offline"));
    show(item, context);
    const review = screen.getByLabelText<HTMLTextAreaElement>("Review");
    fireEvent.change(review, { target: { value: "Loved it" } });
    fireEvent.blur(review);
    expect(await screen.findByText(/Couldn't save your review/)).toBeTruthy();
    expect(review.value).toBe("Loved it");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(context.change).toHaveBeenCalledTimes(2));
  });
});

it.each(["rtl", "ltr"] as const)("moves covers across a %s row by key or by dragging", (dir) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const move = vi.fn();
  render(
    <DirectionProvider dir={dir}>
      <div dir={dir}>
        <Arrange
          label="Books"
          items={["One", "Two", "Three"].map((title) => ({ id: title, title, children: title }))}
          disabled={false}
          direction="across"
          move={move}
        />
      </div>
    </DirectionProvider>,
  );
  const rtl = dir === "rtl";
  const rows = screen.getAllByRole("listitem");
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => new DOMRect((rtl ? 2 - index : index) * 100, 0, 100, 100);
  });
  const handle = screen.getByRole("button", { name: /^Move One/ });
  fireEvent.keyDown(handle, { key: rtl ? "ArrowLeft" : "ArrowRight" });
  expect(move).toHaveBeenCalledExactlyOnceWith(0, 1);
  move.mockClear();
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: rtl ? 250 : 50, clientY: 50 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 150, clientY: 50 });
  fireEvent.pointerUp(window, { pointerId: 1 });
  expect(move).toHaveBeenCalledExactlyOnceWith(0, 1);
});

describe("rating", () => {
  it("counts taps and drags from the right in Arabic and fills the matching half", () => {
    const change = vi.fn();
    render(
      <DirectionProvider dir="rtl">
        <StarInput label="Rating" onChange={change} />
      </DirectionProvider>,
    );
    const slider = screen.getByRole("slider");
    slider.getBoundingClientRect = () => new DOMRect(20, 0, 200, 50);
    fireEvent.pointerDown(slider, { button: 0, clientX: 205 });
    expect(slider.getAttribute("aria-valuetext")).toBe("Half a star");
    expect(slider.querySelector("svg")?.classList.contains("suite-rtl-mirror")).toBe(true);
    fireEvent.pointerMove(slider, { buttons: 1, clientX: 80 });
    expect(slider.getAttribute("aria-valuetext")).toBe("3 and a half stars");
    fireEvent.pointerUp(slider, { clientX: 80 });
    expect(change).toHaveBeenCalledExactlyOnceWith(3.5);
  });
  it("follows the stars with horizontal arrows in Arabic and keeps Up for more", () => {
    const change = vi.fn();
    render(
      <DirectionProvider dir="rtl">
        <StarInput label="Rating" value={2} onChange={change} />
      </DirectionProvider>,
    );
    const slider = screen.getByRole("slider");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuenow")).toBe("2.5");
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(slider.getAttribute("aria-valuenow")).toBe("3");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.blur(slider);
    expect(change).toHaveBeenCalledExactlyOnceWith(2.5);
  });
  const show = (value?: number, disabled = false) => {
    const change = vi.fn();
    const view = render(
      <StarInput label="Rating" value={value} disabled={disabled} onChange={change} />,
    );
    const slider = screen.getByRole("slider");
    slider.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
    return { change, slider, ...view };
  };
  it("takes half stars from a tap and settles on where a drag ends", () => {
    const { change, slider } = show();
    fireEvent.pointerDown(slider, { clientX: 15, button: 0 });
    fireEvent.pointerUp(slider, { clientX: 15 });
    expect(change).toHaveBeenLastCalledWith(0.5);
    fireEvent.pointerDown(slider, { clientX: 15, button: 0 });
    fireEvent.pointerMove(slider, { clientX: 140, buttons: 1 });
    expect(slider.getAttribute("aria-valuetext")).toBe("3 and a half stars");
    fireEvent.pointerUp(slider, { clientX: 400 });
    expect(change).toHaveBeenLastCalledWith(5);
    expect(change).toHaveBeenCalledTimes(2);
  });
  it("takes arrows, digits, Home and End, saving once the keys stop or the page is left", () => {
    vi.useFakeTimers();
    const { change, slider, unmount } = show(3);
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft"]) fireEvent.keyDown(slider, { key });
    expect(change).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(800));
    expect(change).toHaveBeenCalledExactlyOnceWith(3.5);
    fireEvent.keyDown(slider, { key: "Home" });
    fireEvent.blur(slider);
    expect(change).toHaveBeenLastCalledWith(undefined);
    fireEvent.keyDown(slider, { key: "x" });
    fireEvent.keyDown(slider, { key: "4" });
    unmount();
    expect(change).toHaveBeenLastCalledWith(4);
    expect(change).toHaveBeenCalledTimes(3);
  });
  it("can be cleared, and does nothing when disabled", () => {
    const { change, unmount } = show(3);
    fireEvent.click(screen.getByRole("button", { name: "Clear rating" }));
    expect(change).toHaveBeenCalledExactlyOnceWith(undefined);
    unmount();
    const off = show(3, true);
    fireEvent.keyDown(off.slider, { key: "5" });
    fireEvent.pointerDown(off.slider, { clientX: 15, button: 0 });
    fireEvent.pointerUp(off.slider, { clientX: 15 });
    fireEvent.blur(off.slider);
    expect(off.change).not.toHaveBeenCalled();
  });
});

describe("adding and finishing", () => {
  it("adds from a title alone, then another, and reuses an attempt only for a retry", async () => {
    const save = vi.fn(savedRecord).mockRejectedValueOnce(new Error("Offline"));
    const close = vi.fn();
    render(within(mediaContext(), <AddDialog initialKind="book" onClose={close} onSave={save} />));
    const title = screen.getByLabelText<HTMLInputElement>("Title");
    expect(document.activeElement).toBe(title);
    fireEvent.change(title, { target: { value: " Winter Kitchen " } });
    fireEvent.click(screen.getByRole("button", { name: "Add another" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(title.value).toBe(" Winter Kitchen ");
    fireEvent.click(screen.getByRole("button", { name: "Add another" }));
    expect(await screen.findByText("Added Winter Kitchen.")).toBeTruthy();
    expect(title.value).toBe("");
    fireEvent.change(title, { target: { value: "Letters" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    const calls = save.mock.calls as unknown as [{ title: string; kind: string }, object][];
    expect(calls.map(([entry]) => entry.title)).toEqual([
      "Winter Kitchen",
      "Winter Kitchen",
      "Letters",
    ]);
    expect(calls[2]?.[0].kind).toBe("book");
    expect(calls[0]?.[1]).toBe(calls[1]?.[1]);
    expect(calls[1]?.[1]).not.toBe(calls[2]?.[1]);
  });
  it("asks before typed text is lost, and closes at once without any", async () => {
    const close = vi.fn();
    render(
      within(mediaContext(), <AddDialog initialKind="book" onClose={close} onSave={savedRecord} />),
    );
    const title = screen.getByLabelText<HTMLInputElement>("Title");
    fireEvent.change(title, { target: { value: "Winter Kitchen" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(title.value).toBe("Winter Kitchen");
    fireEvent.change(title, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
  });
  it("asks for a rating and date only when something is finished, and notices repeats", () => {
    render(
      within(
        mediaContext({ records: [record()] }),
        <AddDialog
          initialKind="film"
          initialTitle="the copper shore"
          onClose={noop}
          onSave={savedRecord}
        />,
      ),
    );
    expect(screen.getByRole("link", { name: "The Copper Shore" })).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Finished" }));
    expect(screen.getByRole("slider", { name: "Rating" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Finished on").value).toMatch(/^\d{4}-/);
  });
  it("finishes with a date, rating and review in one save", async () => {
    const item = record({ status: "in-progress", started: "2026-01-01" });
    const context = mediaContext({ records: [item] });
    const close = vi.fn();
    render(within(context, <FinishDialog record={item} onClose={close} />));
    fireEvent.keyDown(screen.getByRole("slider"), { key: "4" });
    fireEvent.blur(screen.getByRole("slider"));
    const today = new Date().toLocaleDateString("sv");
    expect(screen.getByLabelText<HTMLInputElement>("Finished on").max).toBe(today);
    fireEvent.change(screen.getByLabelText("Finished on"), { target: { value: "2026-01-09" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(context.change).toHaveBeenCalledExactlyOnceWith(item, {
      status: "finished",
      finished: "2026-01-09",
      rating: 4,
      review: undefined,
    });
  });
});

describe("the year", () => {
  const items = [
    record({ status: "finished", finished: "2024-02-03", rating: 4 }),
    record({ title: "Older", status: "finished", finished: "2022-02-03", kind: "book" }, "2"),
  ];
  it("shows the year asked for, and its figures as a table", () => {
    render(within(mediaContext({ records: items }), <YearView asked="2024" />));
    expect(screen.getByRole("heading", { level: 1, name: "Your 2024" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Month by month" })).toBeTruthy();
    const row = screen.getByRole("rowheader", { name: "Feb", hidden: true }).closest("tr");
    expect([...(row?.children ?? [])].map((cell) => cell.textContent)).toEqual([
      "Feb",
      "1",
      "0",
      "0",
      "0",
      "1",
    ]);
  });
  it("sets, shows and clears a goal", async () => {
    let goals: Record<string, number> = {};
    const saveGoal = vi.fn(async (year: string, goal?: number) => {
      goals = goal === undefined ? {} : { [year]: goal };
      return goals;
    });
    const files = vi.fn(async () => ({ canStore: true, goals: async () => goals, saveGoal }));
    render(
      within(mediaContext({ records: items, files: files as never }), <YearView asked="2022" />),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Set a goal" }));
    fireEvent.change(screen.getByLabelText("Things to finish"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("3 short of the goal")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
    saveGoal.mockRejectedValueOnce(new Error("Offline"));
    fireEvent.click(screen.getByRole("button", { name: "Change goal" }));
    fireEvent.change(screen.getByLabelText("Things to finish"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save your goal");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: "Set a goal" })).toBeTruthy();
    expect(saveGoal).toHaveBeenLastCalledWith("2022", undefined);
  });
  it("offers a retry on a failed read and compares book goals even for an empty year", async () => {
    const goals = vi
      .fn(async () => ({ "2024-book": 10, "2023-book": 8 }))
      .mockRejectedValueOnce(new Error("offline"));
    const files = async () => ({ canStore: true, goals });
    render(
      within(
        mediaContext({ records: items, files: files as never }),
        <YearView asked="2024" kind="book" />,
      ),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t read your goals");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("progressbar", { name: "Goal for 2024, Books" })).toBeTruthy();
    const comparison = screen.getByRole("region", { name: "Compare years" });
    expect(comparison.textContent).toContain("No finishes logged in either period");
    expect(screen.getByRole("region", { name: "2023" }).textContent).toContain("Year goal8");
    expect(screen.getByRole("region", { name: "2024" }).textContent).toContain("Year goal10");
    expect(comparison.textContent).not.toContain("Films");
  });
  it("keeps a typed goal and explains a blocked read, a refused write and a full pod", async () => {
    const url = "https://pod.example/media/settings/goals.json";
    const goals = vi
      .fn(async () => ({}))
      .mockRejectedValueOnce(new StorageError("forbidden", { url, method: "GET", status: 403 }));
    const saveGoal = vi
      .fn(async () => ({ "2024": 9 }))
      .mockRejectedValueOnce(
        new StorageError("unauthenticated", { url, method: "PUT", status: 401 }),
      )
      .mockRejectedValueOnce(new StorageError("forbidden", { url, method: "PUT", status: 403 }))
      .mockRejectedValueOnce(
        new StorageError("insufficient-storage", { url, method: "PUT", status: 507 }),
      );
    const files = async () => ({ canStore: true, goals, saveGoal });
    render(
      within(mediaContext({ records: items, files: files as never }), <YearView asked="2024" />),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("You don’t have access");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Set a goal" }));
    fireEvent.change(screen.getByLabelText("Things to finish"), { target: { value: "9" } });
    for (const reason of ["Sign in again", "You don’t have access", "Your pod is full"]) {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(reason));
      expect(screen.getByLabelText<HTMLInputElement>("Things to finish").value).toBe("9");
    }
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("progressbar")).getAttribute("aria-valuemax")).toBe("9");
  });
  it("retains the typed goal through a conflict with another device and an unreadable update", async () => {
    const saveGoal = vi
      .fn(async () => ({ "2024": 9 }))
      .mockRejectedValueOnce(new GoalChanged({ "2024": 6 }))
      .mockRejectedValueOnce(new UnreadableGoals());
    const files = async () => ({ canStore: true, goals: async () => ({ "2023": 4 }), saveGoal });
    render(
      within(mediaContext({ records: items, files: files as never }), <YearView asked="2024" />),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Set a goal" }));
    fireEvent.click(screen.getByRole("button", { name: "Use the 2023 goal of 4" }));
    const field = screen.getByLabelText("Things to finish") as HTMLInputElement;
    expect(field.value).toBe("4");
    fireEvent.change(field, { target: { value: "9" } });
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
    save();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Another device set this goal to 6",
    );
    expect(field.value).toBe("9");
    save();
    expect((await screen.findByRole("alert")).textContent).toContain("can’t safely update");
    expect(field.value).toBe("9");
    save();
    expect((await screen.findByRole("progressbar")).getAttribute("aria-valuetext")).toBe(
      "1 of 9. 8 short of the goal.",
    );
    expect(saveGoal).toHaveBeenLastCalledWith("2024", 9);
  });
  it("can switch from matching dates to the full previous year without counting other kinds", async () => {
    const frozen = new Date("2026-06-20T13:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(frozen);
    const books = [
      record({ kind: "book", status: "finished", finished: "2026-06-03" }, "3"),
      record({ kind: "book", status: "finished", finished: "2025-12-15" }, "4"),
      record({ kind: "film", status: "finished", finished: "2025-01-01" }, "5"),
    ];
    const files = async () => ({ canStore: true, goals: async () => ({ "2026-book": 15 }) });
    render(
      within(
        mediaContext({ records: books, files: files as never }),
        <YearView asked="2026" kind="book" />,
      ),
    );
    await screen.findByRole("progressbar");
    expect(screen.getByText("1 more finished in 2026 than in 2025")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Full years" }));
    expect(screen.getByText("The same number finished in both years")).toBeTruthy();
    expect(screen.getByRole("region", { name: "2025" }).textContent).toContain("1 finished");
  });
  it("keeps a typed goal when another device adds or removes the year's only finish", async () => {
    const files = async () => ({ canStore: true, goals: async () => ({ "2024-book": 3 }) });
    const context = mediaContext({ records: [], files: files as never });
    const view = (records: typeof items) =>
      within({ ...context, records }, <YearView asked="2024" />);
    const { rerender } = render(view([]));
    fireEvent.click(await screen.findByRole("button", { name: "Add another goal" }));
    const input = screen.getByLabelText("Things to finish") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "37" } });
    for (const records of [items, []]) {
      rerender(view(records));
      expect(screen.getByLabelText("Things to finish")).toBe(input);
      expect(input.value).toBe("37");
    }
  });
  it("keeps the first goal draft and saves it against the right year after its last finish moves", async () => {
    const saveGoal = vi.fn(async () => ({ 2024: 25 }));
    const files = async () => ({ canStore: true, goals: async () => ({}), saveGoal });
    const view = (records: typeof items) =>
      within(mediaContext({ records, files: files as never }), <YearView asked="2024" />);
    const { rerender } = render(view(items));
    fireEvent.click(await screen.findByRole("button", { name: "Set a goal" }));
    const input = screen.getByLabelText("Things to finish") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "25" } });
    rerender(view([]));
    expect(screen.getByLabelText("Things to finish")).toBe(input);
    expect(input.value).toBe("25");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("progressbar", { name: "Goal for 2024" })).toBeTruthy();
    expect(saveGoal).toHaveBeenCalledWith("2024", 25);
  });
  it("opens on this year with its goal, even before anything is finished in it", async () => {
    const files = vi.fn(async () => ({ canStore: true, goals: async () => ({}) }));
    const future = record({ title: "Typo", status: "finished", finished: "2062-02-03" }, "3");
    const context = mediaContext({ records: [...items, future], files: files as never });
    render(within(context, <YearView asked={null} />));
    const year = new Date().getFullYear();
    expect(screen.getByRole("heading", { level: 1, name: `Your ${year}` })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to your shelf" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Set a goal" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save as a picture" })).toBeNull();
  });
});

function chooseCsv(...files: [name: string, bytes: Uint8Array | string][]) {
  fireEvent.change(screen.getByLabelText("Export files"), {
    target: {
      files: files.map(([name, content]) => {
        const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
        const file = new File([], name, { type: "text/csv" });
        Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
        return file;
      }),
    },
  });
  return screen.findByText(/to add from/);
}
describe("importing and exporting", () => {
  const show = (records: MediaRecord[] = []) => {
    const onImport = vi.fn();
    render(
      <MediaImportDialog
        records={records}
        lists={[]}
        offline={false}
        onClose={noop}
        onImport={onImport}
      />,
    );
    return onImport;
  };
  it("shows the legacy decoding notice and keeps accented titles readable", async () => {
    const onImport = show();
    const utf8 = new TextEncoder().encode("Name,Year\nCaf");
    await chooseCsv([
      "watched.csv",
      new Uint8Array([...utf8, 233, ...new TextEncoder().encode(",2025")]),
    ]);
    expect(screen.getByText(/older text encoding/)).toBeTruthy();
    expect(screen.getByText("Café (2025)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Import 1 item" }));
    expect(onImport).toHaveBeenCalledWith(
      [expect.objectContaining({ title: "Café" })],
      0,
      new Set(),
      [],
    );
  });
  it("previews diary rows as duplicates of existing watched rows despite different URLs", async () => {
    show([record({ status: "finished", origin: "https://letterboxd.com/film/the-copper-shore/" })]);
    await chooseCsv([
      "diary.csv",
      "Name,Year,Watched Date,Letterboxd URI\nThe Copper Shore,2025,2026-11-10,https://letterboxd.com/aster-fiction/film/the-copper-shore/1/",
    ]);
    expect(screen.getByText("0 to add from Letterboxd").parentElement?.textContent).toContain(
      "1 already on your shelf",
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Import items" }).disabled).toBe(
      true,
    );
  });
  it("keeps a diary completion ready to import when the work is still on the watchlist", async () => {
    const onImport = show([record()]);
    await chooseCsv([
      "diary.csv",
      "Name,Year,Watched Date,Rating,Review\nThe Copper Shore,2025,2026-11-10,4.5,A favourite",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Import 1 item" }));
    expect(onImport).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          status: "finished",
          finished: "2026-11-10",
          rating: 4.5,
          review: "A favourite",
        }),
      ],
      0,
      new Set(),
      [],
    );
  });
  // One unknown file used to refuse the whole selection, although Letterboxd's export holds two.
  it("imports the lists of a whole export and names the files it left out", async () => {
    const onImport = show();
    await chooseCsv(
      ["profile.csv", "Date Joined,Username\n2020-01-01,aster"],
      ["watched.csv", "Name,Year\nThe Copper Shore,2025"],
      ["comments.csv", "Date,Content,Comment\n2020-01-01,a,b"],
      ["broken.csv", "Name,Year,Name\nA,2020,B"],
    );
    expect(screen.getByText(/^Left out/).textContent).toContain(
      "profile.csv, comments.csv, broken.csv (The CSV contains duplicate columns)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Import 1 item" }));
    expect(onImport.mock.calls[0]?.[0]).toHaveLength(1);
  });
  it("names a list in a ZIP that is too large, beside the one that is read", async () => {
    show();
    const large = strToU8("Name,Year\n".padEnd(MAX_IMPORT_CHARS + 1, "A,2020\n"));
    const choose = (files: Record<string, Uint8Array>) =>
      fireEvent.change(screen.getByLabelText("Export files"), {
        target: { files: [new File([zipSync(files).slice()], "export.zip")] },
      });
    choose({ "diary.csv": large, "watched.csv": strToU8("Name,Year\nThe Copper Shore,2025") });
    expect((await screen.findByText(/^Left out/)).textContent).toContain(
      "diary.csv (Choose a CSV smaller than 4 MiB)",
    );
    choose({ "diary.csv": large });
    expect((await screen.findByRole("alert")).textContent).toBe("Choose a CSV smaller than 4 MiB");
  });
  it("says what is wrong when none of the files is known", async () => {
    show();
    void chooseCsv(["profile.csv", "Date Joined,Username\n2020-01-01,aster"]).catch(noop);
    expect((await screen.findByRole("alert")).textContent).toMatch(/doesn't look like/);
  });
  it("offers a reread from Media's own export although the first reading is on the shelf", async () => {
    const first = record({ kind: "book", status: "finished", finished: "2024-01-01" });
    const again = { ...first.data, status: "in-progress" as const, finished: undefined };
    const onImport = show([first]);
    await chooseCsv(["media.csv", serializeMediaCsv([first.data, again])]);
    fireEvent.click(screen.getByRole("button", { name: "Import 1 item" }));
    const [entries, already, own] = onImport.mock.calls[0] ?? [];
    expect(entries).toMatchObject([{ status: "in-progress" }]);
    expect(already).toBe(1);
    expect(own.has(entries[0])).toBe(true);
  });
  it("treats a saved Netflix finish in Media's own export as the person's choice", async () => {
    const onImport = show();
    const item = record({
      source: "Netflix",
      kind: "tv",
      status: "finished",
      finished: "2026-01-03",
    });
    await chooseCsv(["media.csv", serializeMediaCsv([item.data])]);
    expect(screen.queryByRole("checkbox", { name: /series as finished/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import 1 item" }));
    const [entries, , own] = onImport.mock.calls[0] ?? [];
    expect(entries).toMatchObject([{ status: "finished", finished: "2026-01-03" }]);
    expect(own.has(entries[0])).toBe(true);
  });
  it("tells a running import apart from offline and labels an incomplete export", async () => {
    const dialog = (busy: boolean, offline: boolean) => (
      <MediaImportDialog
        records={[record()]}
        lists={[]}
        busy={busy}
        partial
        offline={offline}
        onClose={noop}
        onImport={noop}
      />
    );
    const { rerender } = render(dialog(true, false));
    await chooseCsv(["watched.csv", "Name,Year\nRoad North,2012"]);
    const button = screen.getByRole("button", { name: "Import 1 item" });
    expect(screen.getByText(/Another import is running/)).toBeTruthy();
    expect(screen.queryByText(/You're offline/)).toBeNull();
    expect(screen.getByText(/includes only the items shown/)).toBeTruthy();
    expect(button).toHaveProperty("disabled", true);
    rerender(dialog(false, true));
    expect(screen.getByText(/You're offline/)).toBeTruthy();
    expect(button).toHaveProperty("disabled", true);
    rerender(dialog(false, false));
    expect(button).toHaveProperty("disabled", false);
  });
  it("reads several services' files together, and says which rows were skipped and why", async () => {
    const onImport = show();
    await chooseCsv(
      ["watched.csv", "Name,Year\nThe Copper Shore,2025\n,2020"],
      [
        "goodreads_library_export.csv",
        "Book Id,Title,Author,My Rating,Exclusive Shelf\n1,Winter Kitchen,Greta Holm,4,read",
      ],
    );
    expect(screen.getByText("2 to add from Letterboxd and Goodreads")).toBeTruthy();
    expect(screen.getByText(/\(watched\.csv\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Import 2 items" }));
    expect(onImport.mock.calls[0]?.[0]).toHaveLength(2);
  });
  it("exports the whole shelf as a file it can read back", async () => {
    show([record({ rating: 4.5 })]);
    fireEvent.click(screen.getByRole("button", { name: "Export 1 item" }));
    const [blob, name] = mocks.saveBlob.mock.lastCall as unknown as [Blob, string];
    expect(name).toMatch(/^media-\d{4}-\d\d-\d\d\.csv$/);
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    expect(text).toContain("The Copper Shore");
    expect(text).toContain("4.5");
  });
  it("shows an export failure and keeps the file selection for another try", async () => {
    show([record({})]);
    await chooseCsv(["watched.csv", "Name,Year\nRoad North,2012"]);
    mocks.saveBlob.mockRejectedValueOnce(new Error("No space"));
    const save = screen.getByRole("button", { name: "Export 1 item" });
    fireEvent.click(save);
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t save the export");
    fireEvent.click(save);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Import 1 item" })).toBeTruthy();
  });
  it("tells how to read a list that is too large for a ZIP import", async () => {
    show();
    const archive = zipSync({ "lists/long.csv": strToU8("x".repeat(600 * 1024)) });
    fireEvent.change(screen.getByLabelText("Export files"), {
      target: { files: [new File([archive.slice()], "export.zip")] },
    });
    expect((await screen.findByRole("alert")).textContent).toContain("Unzip this list");
  });
});

describe("covers", () => {
  const revoke = vi.fn();
  const stubUrls = () =>
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = () => "blob:https://suite.example/cover";
        static revokeObjectURL = revoke;
      },
    );
  it("waits for cover consent, sends no credentials, and renders only a local blob URL", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } }),
    );
    vi.stubGlobal("fetch", fetch);
    stubUrls();
    const url = "https://93.184.215.14/tagged.png";
    const item = record({ cover: url });
    const context = mediaContext({ records: [item] });
    const page = (value = context) =>
      within(
        value,
        <ItemView record={item} onEdit={noop} onCover={noop} onAgain={noop} onRemove={noop} />,
      );
    const { container, unmount, rerender } = render(page());
    expect(fetch).not.toHaveBeenCalled();
    expect(container.querySelector(".media-cover img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load cover from 93.184.215.14" }));
    expect(context.allowCover).toHaveBeenCalledExactlyOnceWith(url);
    rerender(page({ ...context, allowed: new Set([url]) }));
    await waitFor(() =>
      expect(container.querySelector(".media-cover img")?.getAttribute("src")).toBe(
        "blob:https://suite.example/cover",
      ),
    );
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "manual",
      }),
    );
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:https://suite.example/cover");
  });
  it("refuses cover redirects and private destinations without handing their URLs to an image", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { Location: "https://127.0.0.1/cover" } }),
    );
    vi.stubGlobal("fetch", fetch);
    const show = (cover: string) =>
      within(
        mediaContext({ allowed: new Set([cover]) }),
        <MediaCover data={record({ cover }).data} />,
      );
    const { container, rerender } = render(show("https://127.0.0.1/cover"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetch).not.toHaveBeenCalled();
    rerender(show("https://93.184.215.14/redirect"));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(container.querySelector("img")).toBeNull();
  });
  it("shows a picture from the person's own pod at once, through the pod's own access", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    stubUrls();
    const readImage = vi.fn(async () => new Blob(["x"], { type: "image/webp" }));
    const cover = "https://pod.example/media/covers/a.webp";
    const { container } = render(
      within(
        mediaContext({ files: (async () => ({ readImage })) as never }),
        <MediaCover data={record({ cover }).data} />,
      ),
    );
    await waitFor(() => expect(container.querySelector("img")).toBeTruthy());
    expect(readImage).toHaveBeenCalledExactlyOnceWith(cover);
    expect(fetch).not.toHaveBeenCalled();
  });
});
