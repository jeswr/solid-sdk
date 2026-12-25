// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { MediaEntry } from "@jeswr/solid-media-log";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {} }) }));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
}));

import { AddDialog, DetailsDialog } from "../../src/apps/media/components/dialogs";
import { Front } from "../../src/apps/media/components/front";
import { PosterFact } from "../../src/apps/media/components/poster";
import { Progress } from "../../src/apps/media/components/progress";
import {
  atEnd,
  nextSeason,
  progressLabel,
  progressPercent,
  progressStep,
  progressUnitFor,
  progressWords,
  stepped,
  typedCount,
} from "../../src/apps/media/lib/progress";
import { againEntry, readFilters } from "../../src/apps/media/lib/view";
import { mediaContext, record, within } from "./kit";

afterEach(cleanup);
const noop = () => {};
const book = (data: Partial<MediaEntry> = {}): MediaEntry => ({
  title: "Tide",
  kind: "book",
  status: "in-progress",
  progressUnit: "page",
  ...data,
});
const series = (data: Partial<MediaEntry> = {}): MediaEntry => ({
  title: "Signal",
  kind: "tv",
  status: "in-progress",
  progressUnit: "episode",
  ...data,
});

describe("how far someone is", () => {
  it("is counted in pages for books and in episodes for series", () => {
    expect((["book", "tv", "episode", "film", "game"] as const).map(progressUnitFor)).toEqual([
      "page",
      "episode",
      "episode",
      undefined,
      undefined,
    ]);
    expect([progressStep("book"), progressStep("tv")]).toEqual([10, 1]);
  });
  it.each([
    [book(), undefined, undefined],
    [book({ progress: 12 }), "Page 12", "page 12"],
    [book({ progress: 106, progressTotal: 312 }), "Page 106 of 312", "page 106 of 312"],
    [{ ...book({ progress: 3 }), progressUnit: undefined }, "Progress 3", "progress 3"],
    [series({ progress: 4 }), "Episode 4", "episode 4"],
    [series({ season: 2 }), "Season 2", "season 2"],
    [series({ season: 2, progress: 0, progressTotal: 8 }), "Season 2", "season 2"],
    [
      series({ season: 2, progress: 5, progressTotal: 8 }),
      "S2 E5 of 8",
      "season 2, episode 5 of 8",
    ],
  ])("is said in short and in words (%#)", (entry, label, words) => {
    expect(progressLabel(entry)).toBe(label);
    expect(progressWords(entry)).toBe(words);
  });
  it("is a percentage once the length is known, and 100 only at the end", () => {
    const at = (progress?: number, progressTotal?: number) =>
      progressPercent(book({ progress, progressTotal }));
    expect([at(5), at(undefined, 10), at(311, 312), at(312, 312), at(400, 312)]).toEqual([
      undefined,
      0,
      99,
      100,
      100,
    ]);
    expect([atEnd(book({ progress: 9 })), atEnd(book({ progress: 9, progressTotal: 9 }))]).toEqual([
      false,
      true,
    ]);
  });
  it("steps on to the end and no further, and back to the start", () => {
    expect(stepped(book(), 1)).toBe(10);
    expect(stepped(book({ progress: 305, progressTotal: 312 }), 1)).toBe(312);
    // Already past it, as an older entry can be: a step on doesn't take it back.
    expect(stepped(book({ progress: 400, progressTotal: 312 }), 1)).toBe(400);
    expect(stepped(book({ progress: 4 }), -1)).toBe(0);
    expect(stepped(series({ progress: 4 }), -1)).toBe(3);
  });
  it("begins the next season without the length of the last", () => {
    expect(nextSeason(series({ season: 2, progress: 8, progressTotal: 8 }))).toEqual({
      season: 3,
      progress: 0,
      progressTotal: undefined,
      progressUnit: "episode",
    });
    expect(nextSeason(series()).season).toBe(2);
  });
  it("goes with a book to its next reading, but not with a series", () => {
    expect(
      againEntry(record({ ...book({ progress: 312, progressTotal: 312 }), status: "finished" })),
    ).toMatchObject({ progressTotal: 312, progressUnit: "page" });
    expect(
      againEntry(record(series({ season: 3, progressTotal: 8 }))).progressTotal,
    ).toBeUndefined();
  });
});
describe("a typed count", () => {
  const long = book({ progress: 100, progressTotal: 312 });
  it("becomes a change, unless nothing is different", () => {
    expect(typedCount(long, "progress", " 214 ")).toEqual({ progress: 214, progressUnit: "page" });
    expect(typedCount(long, "progress", "100")).toBeUndefined();
    expect(typedCount(long, "progress", "")).toBeUndefined();
    expect(typedCount(long, "percent", "")).toBeUndefined();
    expect(typedCount(long, "progressTotal", "")).toEqual({
      progressTotal: undefined,
      progressUnit: "page",
    });
    expect(typedCount(series(), "season", "2")).toEqual({ season: 2, progressUnit: "episode" });
  });
  it("can be a percentage, which gives the page", () => {
    expect(typedCount(long, "progress", "50%")).toEqual({ progress: 156, progressUnit: "page" });
    expect(typedCount(long, "percent", "100")).toEqual({ progress: 312, progressUnit: "page" });
    // 100 of 312 is 32%: leaving the box as it was doesn't move the bookmark.
    expect(typedCount(long, "percent", "32")).toBeUndefined();
    for (let percent = 0; percent <= 100; percent++) {
      const patch = typedCount(long, "percent", String(percent));
      expect(progressPercent({ ...long, ...patch })).toBe(percent);
    }
  });
  it.each([
    [long, "progress", "many", "Enter a whole number."],
    [long, "percent", "101", "up to 100"],
    [book(), "progress", "40%", "how many pages"],
    [series(), "progress", "40%", "how many episodes"],
    [long, "progress", "313", "Page 313 is past the last one, 312"],
    [long, "progressTotal", "80", "Page 100 is past the last one, 80"],
    [long, "progressTotal", "0", "above zero"],
  ] as const)("says why it can't be kept (%#)", (entry, count, typed, message) => {
    expect(() => typedCount(entry, count, typed)).toThrow(message);
  });
});

describe("on the front page", () => {
  const show = (...items: MediaEntry[]) => {
    const records = items.map((data, index) => record({ ...data, creator: undefined }, `${index}`));
    const context = mediaContext({ records });
    render(within(context, <Front filters={readFilters(new URLSearchParams())} onAdd={noop} />));
    return { context, records };
  };
  it("shows how much of a book is read and stops at its last page", () => {
    const { context, records } = show(book({ progress: 305, progressTotal: 312 }));
    expect(screen.getByText("of 312")).toBeTruthy();
    const bar = screen.getByRole("progressbar", { name: "Progress in Tide" });
    expect(bar.getAttribute("aria-valuetext")).toBe("97%, page 305 of 312");
    fireEvent.click(screen.getByRole("button", { name: "Read 7 more pages of Tide" }));
    expect(context.update).toHaveBeenCalledWith(records[0], {
      progress: 312,
      progressUnit: "page",
    });
  });
  it("offers only to finish a book that is read to the end, and the next season of a series", () => {
    const { context, records } = show(
      book({ progress: 312, progressTotal: 312 }),
      series({ season: 1, progress: 8, progressTotal: 8 }),
    );
    expect(screen.queryByRole("button", { name: /more page/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Finished Tide" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Watched episode/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start season 2 of Signal" }));
    expect(context.updateWithUndo).toHaveBeenCalledWith(
      records[1],
      expect.objectContaining({ season: 2, progress: 0 }),
      "'Signal': season 2",
    );
  });
  it("keeps a page past the end in the box with the reason", () => {
    const { context } = show(book({ progress: 100, progressTotal: 312 }));
    const page = screen.getByLabelText<HTMLInputElement>("Page reached in Tide");
    fireEvent.change(page, { target: { value: "400" } });
    fireEvent.blur(page);
    expect(screen.getByRole("alert").textContent).toContain("past the last one");
    expect([page.value, page.getAttribute("aria-invalid")]).toEqual(["400", "true"]);
    expect(context.update).not.toHaveBeenCalled();
    fireEvent.keyDown(page, { key: "Escape" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(page.value).toBe("100");
  });
});
it("takes a percentage, a length and a season on the item's page", () => {
  const item = record(book({ progress: 100, progressTotal: 200 }));
  const context = mediaContext({ records: [item] });
  const { rerender } = render(within(context, <Progress record={item} />));
  const enter = (label: string, value: string) => {
    const field = screen.getByLabelText(label);
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
  };
  enter("Percentage read", "75");
  expect(context.update).toHaveBeenLastCalledWith(item, { progress: 150, progressUnit: "page" });
  enter("Number of pages", "220");
  expect(context.update).toHaveBeenLastCalledWith(item, {
    progressTotal: 220,
    progressUnit: "page",
  });
  fireEvent.click(screen.getByRole("button", { name: "10 pages back" }));
  expect(context.update).toHaveBeenLastCalledWith(item, { progress: 90, progressUnit: "page" });
  const show = record(series({ season: 2, progress: 5, progressTotal: 8 }));
  rerender(within(context, <Progress record={show} />));
  enter("Season", "4");
  expect(context.update).toHaveBeenLastCalledWith(show, { season: 4, progressUnit: "episode" });
  fireEvent.click(screen.getByRole("button", { name: "Start season 3" }));
  expect(context.updateWithUndo).toHaveBeenCalledOnce();
  rerender(within(context, <Progress record={record({ kind: "game" })} />));
  expect(screen.queryByRole("textbox")).toBeNull();
});
it("reads a place on a poster in full words", () => {
  const { container } = render(
    <PosterFact record={record(series({ season: 2, progress: 5, progressTotal: 8 }))} times={1} />,
  );
  expect(container.querySelector("[aria-hidden]")?.textContent).toBe("S2 E5 of 8");
  expect(container.querySelector(".sr-only")?.textContent).toBe("season 2, episode 5 of 8");
});

describe("in the forms", () => {
  const type = (label: string, value: string) =>
    fireEvent.input(screen.getByLabelText(label), { target: { value } });
  it("adds a series with its season, episode and how many there are", async () => {
    const save = vi.fn(async (_entry: MediaEntry) => {});
    render(
      within(
        mediaContext(),
        <AddDialog initialKind="tv" initialStatus="in-progress" onClose={noop} onSave={save} />,
      ),
    );
    type("Title", "Signal");
    type("Season", "2");
    type("Last episode watched", "9");
    type("Episodes in the season", "8");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Episode 9 is past the last one, 8. Change one of the two.",
    );
    expect(save).not.toHaveBeenCalled();
    type("Last episode watched", "5");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      season: 2,
      progress: 5,
      progressTotal: 8,
      progressUnit: "episode",
    });
  });
  it("forgets a length in pages when the book turns out to be a series", () => {
    render(
      within(
        mediaContext(),
        <AddDialog initialKind="book" onClose={noop} onSave={async () => {}} />,
      ),
    );
    type("Number of pages", "312");
    fireEvent.click(screen.getByRole("radio", { name: "TV series" }));
    expect(screen.getByLabelText<HTMLInputElement>("Episodes in the season").value).toBe("");
  });
  it("explains a length below the place reached, and takes counts away with a new kind", async () => {
    const item = record(book({ progress: 100, progressTotal: 312 }));
    const context = mediaContext({ records: [item] });
    render(within(context, <DetailsDialog record={item} onClose={noop} />));
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
    type("Number of pages", "80");
    save();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Page 100 is past the last one, 80",
    );
    fireEvent.click(screen.getByRole("radio", { name: "Film" }));
    save();
    await waitFor(() => expect(context.change).toHaveBeenCalledOnce());
    expect(vi.mocked(context.change).mock.calls[0]?.[1]).toMatchObject({
      kind: "film",
      progress: undefined,
      progressTotal: undefined,
      progressUnit: undefined,
    });
  });
  // An entry written before there was such advice may break it, and can still be edited.
  it("saves another detail of an entry that is past its own end", async () => {
    const item = record(book({ progress: 100, progressTotal: 80 }));
    const context = mediaContext({ records: [item] });
    render(within(context, <DetailsDialog record={item} onClose={noop} />));
    type("Year", "2001");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(context.change).toHaveBeenCalledOnce());
  });
});
