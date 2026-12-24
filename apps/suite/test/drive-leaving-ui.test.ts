// AUTHORED-BY Claude Opus 5.6
/**
 * Deleting and moving on a slow server: the row goes when the person asks, not many seconds later
 * when the server has done it, and comes back if it couldn't be done.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DriveClient, DriveItem } from "../src/apps/drive/lib/client/client";
import { act, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ undo: vi.fn(async () => ({ status: "done" })) }));
vi.mock("@/shell/undo/provider", () => ({ useOptionalUndo: () => mocks }));

import { leavingOf, useStaying, useUndoOfLeaving } from "../src/apps/drive/state/leaving";

const item = (name: string, etag = '"v1"'): DriveItem => ({
  url: `https://pod.example/drive/${name}`,
  name,
  kind: "file",
  etag,
  modified: new Date("2026-12-01T10:00:00Z"),
});
const A = item("A");
const B = item("B");
let client: DriveClient;
function List({ items }: { items: readonly DriveItem[] | undefined }) {
  useUndoOfLeaving(client);
  return h(
    "p",
    null,
    useStaying(client, items)
      ?.map(({ name }) => name)
      .join(" ") ?? "Loading",
  );
}
const shown = () => document.querySelector("p")?.textContent;
/** Start a change to `items` that ends when the test says which are gone. */
async function leave(items: readonly DriveItem[], options?: { undoable: boolean }) {
  const end = deferred<readonly DriveItem[]>();
  const done = leavingOf(client).run(
    items,
    () => end.promise,
    (gone) => gone.map(({ url }) => url),
    options,
  );
  await act(async () => {});
  return {
    done,
    end: (gone: readonly DriveItem[]) => act(async () => void (end.resolve(gone), await done)),
    fail: () => act(async () => void (end.reject(new Error("no")), await done.catch(() => {}))),
  };
}
const press = (target: EventTarget, change: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", {
    key: "z",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...change,
  });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  client = {} as DriveClient;
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("takes the row away at once and brings back only what stayed", async () => {
  await mount(h(List, { items: [A, B] }));
  expect(shown()).toBe("A B");
  const change = await leave([A, B]);
  expect(shown()).toBe("");
  await change.end([A]);
  expect(shown()).toBe("B");
});

it("brings every row back when the change fails", async () => {
  await mount(h(List, { items: [A, B] }));
  const change = await leave([A]);
  expect(shown()).toBe("B");
  await change.fail();
  expect(shown()).toBe("A B");
});

// The listing is read again after the change, so for a moment it still has what is gone.
it("does not believe an old listing, but shows a new item with the old name", async () => {
  vi.useFakeTimers();
  const page = await mount(h(List, { items: [A, B] }));
  const change = await leave([A]);
  await change.end([A]);
  expect(shown()).toBe("B");
  await page.render(h(List, { items: [item("A", '"v2"'), B] }));
  expect(shown()).toBe("A B");
  await page.render(h(List, { items: [A, B] }));
  expect(shown()).toBe("B");
  // Something has gone wrong if it is listed for this long: better to show it.
  await act(async () => void vi.advanceTimersByTime(10_000));
  expect(shown()).toBe("A B");
});

it("shows an item again as soon as it is put back", async () => {
  await mount(h(List, { items: [A, B] }));
  const change = await leave([A]);
  await change.end([A]);
  await act(async () => leavingOf(client).back([A.url]));
  expect(shown()).toBe("A B");
});

it("an earlier change that is over does not bring back what is leaving again", async () => {
  vi.useFakeTimers();
  await mount(h(List, { items: [A, B] }));
  await (await leave([A])).end([A]);
  await act(async () => leavingOf(client).back([A.url]));
  const again = await leave([A]);
  await act(async () => void vi.advanceTimersByTime(10_000));
  expect(shown()).toBe("B");
  await again.end([]);
  expect(shown()).toBe("A B");
});

it("keeps one account's listings apart from another's, and a loading one loading", async () => {
  const page = await mount(h(List, { items: [A, B] }));
  await leave([A]);
  await page.render(h(List, { items: undefined }));
  expect(shown()).toBe("Loading");
  client = {} as DriveClient;
  await page.render(h(List, { items: [A, B] }));
  expect(shown()).toBe("A B");
});

// The row is gone at once, so Ctrl+Z comes before the deletion can be undone. It then took back
// whatever the person had done before that.
it("Ctrl+Z during a deletion waits for it, and then takes back that one", async () => {
  await mount(h(List, { items: [A, B] }));
  const change = await leave([A]);
  expect(press(document.body).defaultPrevented).toBe(true);
  press(document.body, { repeat: true });
  expect(mocks.undo).not.toHaveBeenCalled();
  await change.end([A]);
  expect(mocks.undo).toHaveBeenCalledOnce();
  // Afterwards the key is the shell's again.
  expect(press(document.body).defaultPrevented).toBe(false);
});

it("Ctrl+Z takes back nothing when the deletion it was meant for failed", async () => {
  await mount(h(List, { items: [A, B] }));
  const change = await leave([A]);
  press(document.body);
  await change.end([]);
  expect(mocks.undo).not.toHaveBeenCalled();
});

it("leaves other keys, fields, and changes without an undo alone", async () => {
  await mount(h(List, { items: [A, B] }));
  const field = document.body.appendChild(document.createElement("input"));
  const change = await leave([A]);
  for (const event of [
    press(field),
    press(document.body, { shiftKey: true }),
    press(document.body, { ctrlKey: false }),
    press(document.body, { key: "y" }),
  ])
    expect(event.defaultPrevented).toBe(false);
  await change.end([A]);
  await leave([B], { undoable: false });
  expect(press(document.body).defaultPrevented).toBe(false);
  field.remove();
});
