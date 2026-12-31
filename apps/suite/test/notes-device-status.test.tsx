// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { CHECK_COPIES } from "../src/apps/notes/lib/model/errors";
import { act, click, h, mount } from "./drive-ui-dom";

const { NotesDeviceStatus } = await import("../src/apps/notes/components/notes-states");

afterEach(() => vi.restoreAllMocks());

it("renders nothing when nothing is kept on this device", async () => {
  const ui = await mount(
    h(NotesDeviceStatus, { queued: [], onRetry: vi.fn(), onDiscard: vi.fn() }),
  );
  expect(ui.host.textContent).toBe("");
});

it("says how many older notes this device has no copy of", async () => {
  const status = (missing: number) =>
    h(NotesDeviceStatus, {
      savedAt: "2026-12-10T08:00:00Z",
      missing,
      queued: [],
      onRetry: vi.fn(),
      onDiscard: vi.fn(),
    });
  const ui = await mount(status(0));
  expect(ui.host.textContent).not.toContain("older");
  await ui.render(status(1));
  expect(ui.host.textContent).toContain("1 older note isn't on this device. It shows again");
  await ui.render(status(700));
  expect(ui.host.textContent).toContain("700 older notes aren't on this device. They show again");
});

it("says when it shows the device copy and how many captures wait", async () => {
  const ui = await mount(
    h(NotesDeviceStatus, {
      savedAt: "2026-12-10T08:00:00Z",
      queued: [{ id: "a", input: { title: "One" } }],
      onRetry: vi.fn(),
      onDiscard: vi.fn(),
    }),
  );
  const status = ui.host.querySelector('[role="status"]');
  expect(status?.textContent).toContain("Showing the copy saved on this device on");
  expect(status?.textContent).toContain("1 note is saved on this device");
  // A waiting capture can be sent again without waiting for a reconnect.
  expect([...ui.host.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    "Try again",
  ]);
  await ui.render(
    h(NotesDeviceStatus, {
      queued: [
        { id: "a", input: { title: "One" } },
        { id: "b", input: { title: "Two" } },
      ],
      onRetry: vi.fn(),
      onDiscard: vi.fn(),
    }),
  );
  expect(ui.host.textContent).toContain("2 notes are saved on this device");
  expect(ui.host.textContent).not.toContain("Showing the copy");
});

it("distinguishes refused notes and changes without showing raw errors", async () => {
  const error = "You don't have access.";
  const ui = await mount(
    h(NotesDeviceStatus, {
      queued: [
        { id: "new", input: { title: "New note" }, error },
        { id: "other", input: { title: "Plan" }, error: "raw" },
      ],
      changes: [{ id: "old", title: "Old note", error }],
      onRetry: vi.fn(),
      onDiscard: vi.fn(),
    }),
  );
  expect(ui.host.textContent).toContain(`New note ${error}`);
  expect(ui.host.textContent).toContain(`Old note ${error}`);
  expect(ui.host.textContent).not.toContain("raw");
});

it("names all three folders when a replay may have left a second copy", async () => {
  const ui = await mount(
    h(NotesDeviceStatus, {
      queued: [{ id: "a", input: { title: "Visit" }, error: CHECK_COPIES }],
      onRetry: vi.fn(),
      onDiscard: vi.fn(),
    }),
  );
  expect(ui.host.textContent).toContain(
    "Visit This note may be in two places. Check Notes, Archive and Trash",
  );
});

it("shows both the refusal and where to look when a check after saving was denied", async () => {
  const message = `You don't have access. ${CHECK_COPIES}`;
  const ui = await mount(
    h(NotesDeviceStatus, {
      queued: [{ id: "b", input: { title: "Ferry" }, error: message }],
      onRetry: vi.fn(),
      onDiscard: vi.fn(),
    }),
  );
  expect(ui.host.textContent).toContain(`Ferry ${message}`);
});

it("offers to retry or discard captures that couldn't be added", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const onRetry = vi.fn();
  const onDiscard = vi.fn();
  const failed = { id: "a", input: { title: "" }, error: "refused" };
  const ui = await mount(h(NotesDeviceStatus, { queued: [failed], onRetry, onDiscard }));
  expect(ui.host.textContent).toContain("A note saved on this device couldn't be added");
  expect(ui.host.textContent).toContain("Untitled note");
  await click(ui.host.querySelector('[aria-label="Discard Untitled note"]') as HTMLButtonElement);
  expect(onDiscard).toHaveBeenCalledWith(failed);
  const retry = [...ui.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Try again",
  ) as HTMLButtonElement;
  await click(retry);
  expect(onRetry).toHaveBeenCalledOnce();
  await ui.render(
    h(NotesDeviceStatus, {
      queued: [failed, { ...failed, id: "b", input: { title: "Plan" } }],
      onRetry,
      onDiscard,
    }),
  );
  expect(ui.host.textContent).toContain("2 notes saved on this device couldn't be added");
  expect(ui.host.querySelector('[aria-label="Discard Plan"]')).not.toBeNull();
  online.mockReturnValue(false);
  await act(() => window.dispatchEvent(new Event("offline")));
  expect(([...ui.host.querySelectorAll("button")].at(-1) as HTMLButtonElement).disabled).toBe(true);
});

it("disables retry and discard while captures are being sent", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const failed = { id: "a", input: { title: "Plan" }, error: "refused" };
  const ui = await mount(
    h(NotesDeviceStatus, { queued: [failed], sending: true, onRetry: vi.fn(), onDiscard: vi.fn() }),
  );
  const buttons = [...ui.host.querySelectorAll("button")];
  expect(buttons.map((button) => [button.textContent, button.disabled])).toEqual([
    ["Discard", true],
    ["Adding…", true],
  ]);
});

it("says how many notes have changes waiting and offers to discard ones that couldn't be made", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const onRetry = vi.fn();
  const onDiscardChange = vi.fn();
  const ui = await mount(
    h(NotesDeviceStatus, {
      queued: [],
      changes: [{ id: "a", title: "One" }],
      onRetry,
      onDiscard: vi.fn(),
      onDiscardChange,
    }),
  );
  expect(ui.host.textContent).toContain("Changes to 1 note are saved on this device");
  await click([...ui.host.querySelectorAll("button")].at(-1) as HTMLButtonElement);
  expect(onRetry).toHaveBeenCalledOnce();
  const failed = { id: "b", title: "", error: "refused" };
  await ui.render(
    h(NotesDeviceStatus, {
      queued: [],
      changes: [{ id: "a", title: "One" }, { id: "c", title: "Two" }, failed],
      onRetry,
      onDiscard: vi.fn(),
      onDiscardChange,
    }),
  );
  expect(ui.host.textContent).toContain("Changes to 2 notes are saved on this device");
  expect(ui.host.textContent).toContain("Changes to a note couldn't be made in your notes.");
  await click(
    ui.host.querySelector('[aria-label="Discard changes to Untitled note"]') as HTMLButtonElement,
  );
  expect(onDiscardChange).toHaveBeenCalledWith(failed);
  await ui.render(
    h(NotesDeviceStatus, {
      queued: [],
      changes: [failed, { ...failed, id: "d", title: "Plan" }],
      onRetry,
      onDiscard: vi.fn(),
    }),
  );
  expect(ui.host.textContent).toContain("Changes to 2 notes couldn't be made");
  // Without a handler, Discard does nothing.
  await click(ui.host.querySelector('[aria-label="Discard changes to Plan"]') as HTMLButtonElement);
  expect(onDiscardChange).toHaveBeenCalledOnce();
});
