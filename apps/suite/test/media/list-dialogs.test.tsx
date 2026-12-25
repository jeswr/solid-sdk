// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { type MediaList, MediaListChangedError } from "@jeswr/solid-media-log";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/shell/lib/back-layer", () => ({ useBackLayer: () => {} }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: toastError },
}));

import { listActions } from "../../src/apps/media/components/list-actions";
import { ListDetailsDialog, ListNoteDialog } from "../../src/apps/media/components/list-dialogs";
import { listItemOf } from "../../src/apps/media/lib/lists";
import type { ListStore } from "../../src/apps/media/state/list-store";
import { mediaContext, record, within } from "./kit";

afterEach(() => {
  cleanup();
  toastError.mockReset();
});
const list: MediaList = {
  url: "https://pod.example/media/lists/1",
  etag: null,
  data: { title: "Sundays", description: "Quiet ones", purpose: "collection", items: [] },
};
const type = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
const save = (name = "Save") => fireEvent.click(screen.getByRole("button", { name }));

// The whole form was sent, over a description that another device had just written.
it("saves only what was changed, and nothing when nothing was", async () => {
  const value = mediaContext();
  const close = vi.fn();
  const show = () =>
    render(within(value, <ListDetailsDialog list={list} onClose={close} onCreated={() => {}} />));
  show();
  save();
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(value.listActions.edit).not.toHaveBeenCalled();
  cleanup();
  show();
  type("Name", "Rainy Sundays");
  save();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(2));
  expect(value.listActions.edit).toHaveBeenCalledExactlyOnceWith(list, [
    {
      kind: "details",
      title: "Rainy Sundays",
      before: { title: "Sundays", description: "Quiet ones" },
    },
  ]);
});
it("says that a text was changed elsewhere, and replaces it when saved again", async () => {
  const value = mediaContext();
  const item = { ...listItemOf(list.url, record()), note: "Mine" };
  const theirs = { ...list.data, items: [{ ...item, note: "Theirs" }] };
  vi.mocked(value.listActions.edit).mockRejectedValueOnce(new MediaListChangedError(theirs));
  const close = vi.fn();
  render(within(value, <ListNoteDialog list={list} item={item} title="Tide" onClose={close} />));
  type("Why is it on this list?", "Ours");
  save();
  expect((await screen.findByRole("alert")).textContent).toContain("changed somewhere else");
  expect(close).not.toHaveBeenCalled();
  save();
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(value.listActions.edit).toHaveBeenLastCalledWith(list, [
    { kind: "note", id: item.id, note: "Ours", before: { note: "Theirs" } },
  ]);
});
// The text that was never touched here went out as well, over what the other device had written.
it("still saves only what was changed here when it is saved again", async () => {
  const value = mediaContext();
  const theirs = { ...list.data, title: "Theirs", description: "Written on the laptop" };
  vi.mocked(value.listActions.edit).mockRejectedValueOnce(new MediaListChangedError(theirs));
  const close = vi.fn();
  render(within(value, <ListDetailsDialog list={list} onClose={close} onCreated={() => {}} />));
  type("Name", "Mine");
  save();
  await screen.findByRole("alert");
  save();
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(value.listActions.edit).toHaveBeenLastCalledWith(list, [
    {
      kind: "details",
      title: "Mine",
      before: { title: "Theirs", description: "Written on the laptop" },
    },
  ]);
});
it("puts the former name back over another one when that is typed", async () => {
  const value = mediaContext();
  const theirs = { ...list.data, title: "Theirs" };
  vi.mocked(value.listActions.edit).mockRejectedValueOnce(new MediaListChangedError(theirs));
  const close = vi.fn();
  render(within(value, <ListDetailsDialog list={list} onClose={close} onCreated={() => {}} />));
  type("Name", "Mine");
  save();
  await screen.findByRole("alert");
  type("Name", "Sundays");
  save();
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(value.listActions.edit).toHaveBeenLastCalledWith(list, [
    { kind: "details", title: "Sundays", before: { title: "Theirs", description: "Quiet ones" } },
  ]);
});
it("tries again to make the same list, not a second one", async () => {
  const value = mediaContext();
  vi.mocked(value.listActions.create).mockRejectedValueOnce(new Error("Offline"));
  render(within(value, <ListDetailsDialog onClose={() => {}} onCreated={() => {}} />));
  type("Name", "Flight");
  save("Create");
  await screen.findByRole("alert");
  save("Create");
  await waitFor(() => expect(value.listActions.create).toHaveBeenCalledTimes(2));
  const [first, second] = vi.mocked(value.listActions.create).mock.calls;
  expect(first?.[2]).toBeTruthy();
  expect(second?.[2]).toBe(first?.[2]);
});
it("says why something can't be put in order, and leaves it where it is", () => {
  const editUpNext = vi.fn(async () => {});
  const many = Array.from({ length: 2001 }, (_, index) =>
    record({ title: `T${String(index).padStart(4, "0")}`, year: index + 1 }, String(index)),
  );
  const saving = { ...record({ title: "Tide" }), id: "new:1", url: null };
  const actions = (records: typeof many) =>
    listActions(
      { getSnapshot: () => ({ lists: [] }), editUpNext } as unknown as ListStore,
      () => records,
      vi.fn(),
    );
  expect(actions([saving, ...many]).moveNext([saving, ...many], 0, 5)).toBe(false);
  expect(toastError).toHaveBeenLastCalledWith(
    "Tide is still being saved. Move it once that's done.",
  );
  expect(actions(many).moveNext(many, 0, 2000)).toBe(false);
  expect(toastError).toHaveBeenLastCalledWith(
    "Your order holds the first 2,000 titles. Move this one higher up.",
  );
  expect(editUpNext).not.toHaveBeenCalled();
  expect(actions(many).moveNext(many, 5, 0)).toBe(true);
  expect(editUpNext).toHaveBeenCalledOnce();
});
