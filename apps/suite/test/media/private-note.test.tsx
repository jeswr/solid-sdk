// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { type MediaEntry, type MediaListItem, serializeMediaCsv } from "@jeswr/solid-media-log";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@/shell/lib/back-layer", () => ({ useBackLayer: () => {} }));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
}));

import { AddDialog } from "../../src/apps/media/components/dialogs";
import { ItemView } from "../../src/apps/media/components/item-view";
import { UnsavedReviews } from "../../src/apps/media/components/unsaved-reviews";
import { listItemOf, listText, viewList } from "../../src/apps/media/lib/lists";
import { filterMedia, readFilters } from "../../src/apps/media/lib/view";
import { mediaContext, record, savedRecord, within } from "./kit";

afterEach(cleanup);
const noop = () => {};
const page = (item: ReturnType<typeof record>) => (
  <ItemView record={item} onEdit={noop} onCover={noop} onAgain={noop} onRemove={noop} />
);

it("is out of the way until it is asked for, and is saved apart from the review", async () => {
  const item = record({ status: "finished", review: "Lovely." });
  const context = mediaContext({ records: [item] });
  render(within(context, page(item)));
  expect(screen.queryByLabelText("Private note")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add a private note" }));
  const note = screen.getByLabelText<HTMLTextAreaElement>("Private note");
  expect(document.activeElement).toBe(note);
  fireEvent.change(note, { target: { value: "Sam's birthday present" } });
  fireEvent.blur(note);
  await waitFor(() =>
    expect(context.change).toHaveBeenCalledExactlyOnceWith(item, {
      privateNote: "Sam's birthday present",
    }),
  );
  expect(screen.getByLabelText<HTMLTextAreaElement>("Review").value).toBe("Lovely.");
});
it("shows the one there is, and says which text could not be saved", async () => {
  const item = record({ privateNote: "Lent to Sam" });
  const context = mediaContext({
    records: [item],
    change: vi.fn(async () => {
      throw new Error("No");
    }),
  });
  render(
    within(
      context,
      <>
        {page(item)}
        <UnsavedReviews drafts={context.noteDrafts} offline={false} except={undefined} />
      </>,
    ),
  );
  const note = screen.getByLabelText<HTMLTextAreaElement>("Private note");
  expect(note.value).toBe("Lent to Sam");
  fireEvent.focus(note);
  fireEvent.change(note, { target: { value: "Back again" } });
  fireEvent.blur(note);
  expect(
    await screen.findByText("Couldn't save your private note. It is still here."),
  ).toBeTruthy();
  expect(
    screen.getByText("Couldn't save your private note about 'The Copper Shore'. It is still here."),
  ).toBeTruthy();
});
it("is found by its owner's search on the shelf and kept by the export, and shown nowhere else", () => {
  const item = record({ title: "Tide", privateNote: "zebra", review: "Good" });
  const filters = readFilters(new URLSearchParams("q=zebra"));
  expect(filterMedia([item], filters)).toEqual([item]);
  expect(serializeMediaCsv([item.data])).toContain("zebra");
  const data = { title: "To watch", purpose: "collection" as const, items: [] as MediaListItem[] };
  data.items.push(listItemOf("https://pod.example/media/lists/1", item));
  expect(listText(data, viewList(data, [item]))).toContain("Tide");
  expect(listText(data, viewList(data, [item]))).not.toContain("zebra");
});
it("is shown to be changed when a title is added again", async () => {
  const item = record({ title: "Tide", status: "want", privateNote: "From Sam", review: "One" });
  const context = mediaContext({ records: [item] });
  const save = vi.fn(savedRecord);
  render(
    within(
      context,
      <AddDialog initialKind="film" initialTitle="Tide" onClose={noop} onSave={save} />,
    ),
  );
  const note = screen.getByLabelText<HTMLTextAreaElement>("Private note");
  expect(note.value).toBe("From Sam");
  fireEvent.change(note, { target: { value: "From Sam. Ask for it back" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(context.change).toHaveBeenCalledOnce());
  expect(vi.mocked(context.change).mock.calls[0]?.[1]).toEqual({
    status: "want",
    privateNote: "From Sam. Ask for it back",
  });
});
