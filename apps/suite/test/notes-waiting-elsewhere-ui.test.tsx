// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import type { WaitingItem } from "../src/apps/notes/state/waiting-elsewhere";
import { act, click, h, mount } from "./drive-ui-dom";

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => ({}) }));
// After the DOM is there, which dialogs look for when they load.
const { WaitingElsewhere } = await import("../src/apps/notes/components/waiting-elsewhere");
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
  ) as HTMLButtonElement;
const item = (value: Partial<WaitingItem>): WaitingItem => ({
  id: "one",
  title: "Plan",
  kind: "note",
  storage: "https://other.example/",
  pictures: false,
  saveHere: vi.fn(async () => {}),
  discard: vi.fn(async () => {}),
  ...value,
});
beforeEach(() => vi.clearAllMocks());

it("shows nothing when nothing waits", async () => {
  const { host } = await mount(h(WaitingElsewhere, { waiting: [] }));
  expect(host.textContent).toBe("");
});

it("says which storage each thing waits for, and saves one here when asked", async () => {
  const saveHere = vi.fn(async () => {
    throw new Error("offline");
  });
  const { saveHere: _none, ...change } = item({ id: "two", title: "", kind: "change" });
  const { host } = await mount(
    h(WaitingElsewhere, {
      waiting: [
        item({ saveHere, pictures: true }),
        change,
        item({ id: "three", title: "Old", storage: undefined }),
      ],
    }),
  );
  expect(host.textContent).toContain("3 items are kept on this device and not saved here.");
  expect(host.textContent).toContain("New note, for https://other.example/. Its pictures stay");
  expect(host.textContent).toContain("didn't record which storage");
  // A move of a note that is in the other storage means nothing here.
  expect(button("Save Untitled note here")).toBeUndefined();
  await click(button("Save Plan here"));
  expect(saveHere).toHaveBeenCalledOnce();
  expect(toast.error).toHaveBeenCalledWith("Couldn't save this here. It is still kept.");
});

it("asks before it discards", async () => {
  const discard = vi.fn(async () => {});
  await mount(h(WaitingElsewhere, { waiting: [item({ discard })] }));
  await click(button("Discard Plan"));
  expect(discard).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(
    '"Plan" is only on this device.',
  );
  await click(button("Cancel"));
  expect(discard).not.toHaveBeenCalled();
  await click(button("Discard Plan"));
  await act(async () => button("Discard").click());
  await vi.waitFor(() => expect(discard).toHaveBeenCalledOnce());
});
