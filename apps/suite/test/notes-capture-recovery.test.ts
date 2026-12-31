// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const webId = "https://pod.example/profile/card#me";
const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
let clock = 1_000;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.toast.error.mockClear();
  mocks.toast.success.mockClear();
  vi.useFakeTimers();
  clock = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  mocks.context = {
    active: {},
    archived: {},
    trashed: {},
    session: { webId },
    labels: [],
    create: vi.fn().mockResolvedValue({} as StoredNote),
  };
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function page() {
  vi.resetModules();
  const { CaptureBar } = await import("../src/apps/notes/components/capture-bar");
  const { getPendingDrafts } = await import("../src/apps/notes/state/draft-registry");
  const id = getPendingDrafts(webId).tabId;
  return { CaptureBar, id, key: `notes-capture-draft:${id}` };
}
async function enter(host: HTMLElement, text: string) {
  await act(() => host.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click());
  const textarea = host.querySelector<HTMLTextAreaElement>("textarea");
  expect(textarea).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      textarea,
      text,
    );
    textarea?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function close(host: HTMLElement) {
  const button = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Close",
  );
  expect(button).toBeDefined();
  return click(button as HTMLButtonElement);
}

it("recovers both different captures after two duplicated tabs close, clearing each only after success", async () => {
  sessionStorage.setItem("suite.notes.tab-id", "copied-id");
  const failed = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = failed;
  const a = await page();
  const first = await mount(h(a.CaptureBar));
  await enter(first.host, "A's unique <capture>");
  clock++;
  // The duplicate opens while A is live, so it takes a fresh id.
  const b = await page();
  const second = await mount(h(b.CaptureBar));
  await enter(second.host, "B's different capture");
  await act(() => window.dispatchEvent(new Event("pagehide")));
  await first.unmount();
  clock++;
  await second.unmount();
  expect(a.id).not.toBe(b.id);
  expect(JSON.parse(localStorage.getItem(a.key) as string).body).toBe("A's unique <capture>");
  expect(JSON.parse(localStorage.getItem(b.key) as string).body).toBe("B's different capture");
  clock = 31_004;
  const writing = deferred<StoredNote>();
  const create = vi
    .fn()
    .mockReturnValueOnce(writing.promise)
    .mockResolvedValue({} as StoredNote);
  mocks.context.create = create;
  const receiver = await page();
  const reopened = await mount(h(receiver.CaptureBar));
  expect(reopened.host.querySelector("textarea")?.value).toBe("B's different capture");
  expect(create).toHaveBeenCalledExactlyOnceWith(
    {
      title: "A's unique <capture>",
      body: "",
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
  );
  expect(localStorage.getItem(a.key)).not.toBeNull();
  expect(JSON.parse(localStorage.getItem(receiver.key) as string).body).toBe(
    "B's different capture",
  );
  await act(() => writing.resolve({} as StoredNote));
  expect(localStorage.getItem(a.key)).toBeNull();
  await close(reopened.host);
  expect(create).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(receiver.key)).toBeNull();
  await reopened.unmount();
  expect(create).toHaveBeenCalledTimes(2);
});

it.each([
  "success",
  "failure",
])("does not restore or resubmit an in-flight capture after label navigation (%s)", async (outcome) => {
  const writing = deferred<StoredNote>();
  const create = vi
    .fn()
    .mockReturnValueOnce(writing.promise)
    .mockResolvedValue({} as StoredNote);
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const original = await mount(h(CaptureBar));
  await enter(original.host, "Exactly one capture");
  await close(original.host);
  expect(JSON.parse(localStorage.getItem(key) as string).submitting).toBe(true);
  await original.unmount();
  const replacement = await mount(h(CaptureBar, { label: "A" }));
  expect(replacement.host.querySelector("textarea")).toBeNull();
  expect(
    replacement.host.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.disabled,
  ).toBe(true);
  if (outcome === "success") {
    await act(() => writing.resolve({} as StoredNote));
    expect(replacement.host.querySelector("textarea")).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    // Open the replacement and press Close: completed text must not reappear.
    await act(() =>
      replacement.host.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click(),
    );
    await close(replacement.host);
    expect(create).toHaveBeenCalledTimes(1);
  } else {
    await act(() => writing.reject(new Error("Offline")));
    expect(replacement.host.querySelector("textarea")?.value).toBe("Exactly one capture");
    expect(replacement.host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't create",
    );
    const textarea = replacement.host.querySelector("textarea");
    await act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Edited after navigation",
      );
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => mocks.toast.error.mock.lastCall?.[1].action.onClick());
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]?.[4]).not.toBe(create.mock.calls[0]?.[4]);
    expect(create).toHaveBeenLastCalledWith(
      {
        title: "Edited after navigation",
        body: "",
        labels: [],
      },
      false,
      "default",
      [],
      expect.any(String),
      "first",
    );
    expect(localStorage.getItem(key)).toBeNull();
  }
  await replacement.unmount();
  expect(create).toHaveBeenCalledTimes(outcome === "success" ? 1 : 2);
});

it("migrates the legacy capture once and ignores live, damaged and foreign drafts", async () => {
  const draft = {
    webId,
    title: "Old title",
    body: "Old capture",
    labels: [],
    pinned: false,
    colour: "default",
  };
  localStorage.setItem("notes-capture-draft", JSON.stringify(draft));
  localStorage.setItem(
    "notes-capture-draft:live",
    JSON.stringify({ ...draft, tabId: "live", body: "Still editing", updatedAt: 2_000 }),
  );
  localStorage.setItem("suite.notes.heartbeat:live", String(clock));
  localStorage.setItem(
    "notes-capture-draft:foreign",
    JSON.stringify({ ...draft, tabId: "foreign", webId: "https://other.example/#me" }),
  );
  localStorage.setItem("notes-capture-draft:damaged", "{");
  const create = mocks.context.create as ReturnType<typeof vi.fn>;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  expect(localStorage.getItem("notes-capture-draft")).toBeNull();
  expect(ui.host.querySelector("textarea")?.value).toBe("Old capture");
  expect(JSON.parse(localStorage.getItem(key) as string).body).toBe("Old capture");
  expect(create).not.toHaveBeenCalled();
  await close(ui.host);
  await ui.unmount();
  const reopened = await mount(h(CaptureBar));
  expect(reopened.host.querySelector("textarea")).toBeNull();
  expect(create).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("notes-capture-draft:live")).toContain("Still editing");
  expect(localStorage.getItem("notes-capture-draft:foreign")).not.toBeNull();
});

it("keeps failed extra orphan recovery durable for a later mount, including literal checklist text", async () => {
  const draft = {
    webId,
    title: "",
    body: "[X] Keep <this>\nand <that>",
    labels: [],
    pinned: false,
    colour: "default",
    tabId: "older",
    updatedAt: 1,
  };
  localStorage.setItem("notes-capture-draft:older", JSON.stringify(draft));
  localStorage.setItem(
    "notes-capture-draft:newer",
    JSON.stringify({ ...draft, tabId: "newer", body: "Newest", updatedAt: 2 }),
  );
  localStorage.setItem("notes-capture-draft", "{");
  const create = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue({} as StoredNote);
  mocks.context.create = create;
  const { CaptureBar } = await page();
  const first = await mount(h(CaptureBar));
  expect(first.host.querySelector("textarea")?.value).toBe("Newest");
  expect(create).toHaveBeenCalledExactlyOnceWith(
    { title: "[X] Keep <this>", body: "<p>and &lt;that&gt;</p>", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
  );
  expect(localStorage.getItem("notes-capture-draft:older")).not.toBeNull();
  expect(JSON.parse(localStorage.getItem("notes-capture-draft:older") as string).noteId).toBe(
    create.mock.calls[0]?.[4],
  );
  await close(first.host);
  // Once the bar is free, the orphan whose recovery failed is offered in it,
  // and the reset after the successful capture does not wipe it.
  expect(first.host.querySelector("textarea")?.value).toBe("[X] Keep <this>\nand <that>");
  // Navigation's plain-text fallback saves unsupported syntax.
  await first.unmount();
  expect(create.mock.lastCall?.[4]).toBe(create.mock.calls[0]?.[4]);
  expect(create).toHaveBeenLastCalledWith(
    { title: "[X] Keep <this>", body: "<p>and &lt;that&gt;</p>", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
  );
  expect(localStorage.getItem("notes-capture-draft:older")).toBeNull();
  const reopened = await mount(h(CaptureBar));
  expect(reopened.host.querySelector("textarea")).toBeNull();
  await reopened.unmount();
});

it("retains an older draft from this tab when a newer orphan replaces the bar and extra recovery fails", async () => {
  const { CaptureBar, id, key } = await page();
  const draft = {
    webId,
    title: "",
    body: "This tab's unique older capture",
    labels: [],
    pinned: false,
    colour: "default",
    tabId: id,
    updatedAt: 1,
  };
  localStorage.setItem(key, JSON.stringify(draft));
  localStorage.setItem(
    "notes-capture-draft:newer",
    JSON.stringify({ ...draft, tabId: "newer", body: "Other tab's newer capture", updatedAt: 2 }),
  );
  const create = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = create;
  const ui = await mount(h(CaptureBar));
  expect(ui.host.querySelector("textarea")?.value).toBe("Other tab's newer capture");
  expect(create).toHaveBeenCalledTimes(1);
  const storedBodies = () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("notes-capture-draft:"))
      .map((key) => JSON.parse(localStorage.getItem(key) as string).body);
  expect(storedBodies()).toContain("This tab's unique older capture");
  expect(storedBodies()).toContain("Other tab's newer capture");
  await ui.unmount();
  expect(storedBodies()).toContain("This tab's unique older capture");
});

it("restores this tab's own unfinished capture right after a reload", async () => {
  // The reload cancels the unmount's create request, so it never settles.
  mocks.context.create = vi.fn(() => new Promise<StoredNote>(() => {}));
  const before = await page();
  const ui = await mount(h(before.CaptureBar));
  await enter(ui.host, "Typed before reload");
  // A reload fires pagehide (flush + heartbeat release) and then unmounts.
  await act(() => window.dispatchEvent(new Event("pagehide")));
  await ui.unmount();
  clock += 2_000;
  const after = await page();
  expect(after.id).toBe(before.id);
  const reloaded = await mount(h(after.CaptureBar));
  expect(reloaded.host.querySelector("textarea")?.value).toBe("Typed before reload");
  expect(reloaded.host.querySelector('[role="alert"]')?.textContent).toContain(
    "may already have been saved",
  );
  await reloaded.unmount();
});

it("retries from the toast even when no capture bar is mounted", async () => {
  const create = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "Retry me later");
  await close(ui.host);
  const onClick = mocks.toast.error.mock.lastCall?.[1].action.onClick;
  await ui.unmount();
  expect(create).toHaveBeenCalledTimes(2);
  create.mockResolvedValue({} as StoredNote);
  await act(() => onClick());
  expect(create).toHaveBeenCalledTimes(3);
  expect(new Set(create.mock.calls.map((call) => call[4])).size).toBe(1);
  expect(create).toHaveBeenLastCalledWith(
    { title: "Retry me later", body: "", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
  );
  expect(localStorage.getItem(key)).toBeNull();
});

it("keeps the first account's text without offering a retry to the next account", async () => {
  let active = true;
  mocks.context.session = { webId, active: () => active };
  const writing = deferred<StoredNote>();
  const create = vi.fn().mockReturnValueOnce(writing.promise);
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "First account's words");
  await close(ui.host);
  expect(create).toHaveBeenCalledOnce();
  active = false;
  await ui.unmount();
  await act(() => writing.reject({ status: 403 }));
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({
    webId,
    body: "First account's words",
    submitting: false,
  });
});

it("does not retry another session's capture from a retained action", async () => {
  let active = true;
  mocks.context.session = { webId, active: () => active };
  const create = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = create;
  const { CaptureBar } = await page();
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "First account's words");
  await close(ui.host);
  const retry = mocks.toast.error.mock.lastCall?.[1].action;
  expect(retry.label).toBe("Retry");
  active = false;
  await act(() => retry.onClick());
  expect(create).toHaveBeenCalledOnce();
});

it("never auto-creates a capture that was in flight when its page closed, and warns when offering it", async () => {
  const base = { webId, title: "", labels: [], pinned: false, colour: "default" };
  localStorage.setItem(
    "notes-capture-draft:gone-1",
    JSON.stringify({
      ...base,
      body: "Maybe saved",
      tabId: "gone-1",
      updatedAt: 1,
      submitting: true,
    }),
  );
  localStorage.setItem(
    "notes-capture-draft:gone-2",
    JSON.stringify({ ...base, body: "Newest", tabId: "gone-2", updatedAt: 2 }),
  );
  const create = mocks.context.create as ReturnType<typeof vi.fn>;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  expect(ui.host.querySelector("textarea")?.value).toBe("Newest");
  expect(create).not.toHaveBeenCalled();
  expect(localStorage.getItem("notes-capture-draft:gone-1")).not.toBeNull();
  await close(ui.host);
  expect(ui.host.querySelector("textarea")?.value).toBe("Maybe saved");
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain(
    "may already have been saved",
  );
  expect(create).toHaveBeenCalledTimes(1);
  // Close, an outside click, Escape and unmount keep it stored and the bar
  // open instead of creating it; a collapsed bar never holds its text.
  await close(ui.host);
  expect(ui.host.querySelector("textarea")?.value).toBe("Maybe saved");
  await act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  await act(() => document.body.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(ui.host.querySelector("textarea")?.value).toBe("Maybe saved");
  await act(() =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
  );
  expect(ui.host.querySelector("textarea")?.value).toBe("Maybe saved");
  expect(ui.host.querySelector('[aria-label="New list"]')).toBeNull();
  await ui.unmount();
  expect(create).toHaveBeenCalledTimes(1);
  const stored = JSON.parse(localStorage.getItem(key) as string);
  expect(stored).toMatchObject({ body: "Maybe saved", maybeSaved: true });
  // A flagged record is never auto-created as an orphan either.
  localStorage.setItem(
    "notes-capture-draft:gone-3",
    JSON.stringify({ ...base, body: "Newer", tabId: "gone-3", updatedAt: 3 }),
  );
  localStorage.setItem(
    "notes-capture-draft:gone-4",
    JSON.stringify({ ...stored, tabId: "gone-4", updatedAt: 1 }),
  );
  localStorage.removeItem(key);
  const { CaptureBar: Again } = await page();
  const again = await mount(h(Again));
  expect(again.host.querySelector("textarea")?.value).toBe("Newer");
  expect(create).toHaveBeenCalledTimes(1);
  await again.unmount();
});

it("offers Save anyway and Discard for a capture that may already have been saved", async () => {
  const base = { webId, title: "", labels: [], pinned: false, colour: "default" };
  const record = { ...base, body: "Check me", tabId: "gone", updatedAt: 1, maybeSaved: true };
  localStorage.setItem("notes-capture-draft:gone", JSON.stringify(record));
  const create = mocks.context.create as ReturnType<typeof vi.fn>;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  const button = (name: string) =>
    [...ui.host.querySelectorAll("button")].find(
      (b) => b.textContent === name,
    ) as HTMLButtonElement;
  expect(ui.host.querySelector("textarea")?.value).toBe("Check me");
  await click(button("Discard"));
  expect(ui.host.querySelector("textarea")).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
  expect(create).not.toHaveBeenCalled();
  await ui.unmount();
  expect(create).not.toHaveBeenCalled();
  localStorage.setItem("notes-capture-draft:gone", JSON.stringify(record));
  const second = await mount(h(CaptureBar));
  await click(
    [...second.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Save anyway",
    ) as HTMLButtonElement,
  );
  expect(create).toHaveBeenCalledExactlyOnceWith(
    { title: "Check me", body: "", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  expect(localStorage.getItem(key)).toBeNull();
  expect(second.host.querySelector("textarea")).toBeNull();
  await second.unmount();
  expect(create).toHaveBeenCalledTimes(1);
  // Save anyway on emptied text removes the flagged record instead of keeping it.
  localStorage.setItem("notes-capture-draft:gone", JSON.stringify(record));
  const third = await mount(h(CaptureBar));
  const textarea = third.host.querySelector("textarea");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      textarea,
      "",
    );
    textarea?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(
    [...third.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Save anyway",
    ) as HTMLButtonElement,
  );
  expect(localStorage.getItem(key)).toBeNull();
  expect(create).toHaveBeenCalledTimes(1);
  await third.unmount();
});

it("retries a failed Save anyway from the toast after the bar unmounts", async () => {
  const base = { webId, title: "", labels: [], pinned: false, colour: "default" };
  localStorage.setItem(
    "notes-capture-draft:gone",
    JSON.stringify({ ...base, body: "Flagged", tabId: "gone", updatedAt: 1, maybeSaved: true }),
  );
  const create = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  const writing = deferred<StoredNote>();
  create.mockReturnValueOnce(writing.promise);
  await click(
    [...ui.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Save anyway",
    ) as HTMLButtonElement,
  );
  await ui.unmount();
  await act(() => writing.reject(new Error("Offline")));
  create.mockResolvedValue({} as StoredNote);
  const retry = mocks.toast.error.mock.lastCall?.[1].action.onClick;
  await act(() => retry());
  expect(create).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenLastCalledWith(
    { title: "Flagged", body: "", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
  );
  expect(localStorage.getItem(key)).toBeNull();
  // A late second click finds nothing kept and creates nothing more.
  await act(() => retry());
  expect(create).toHaveBeenCalledTimes(2);
});

it("does not re-create from an old toast after a later bar saved the draft", async () => {
  const create = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const first = await mount(h(CaptureBar));
  await enter(first.host, "Kept");
  const writing = deferred<StoredNote>();
  create.mockReturnValueOnce(writing.promise);
  await close(first.host);
  await first.unmount();
  await act(() => writing.reject(new Error("Offline")));
  const retry = mocks.toast.error.mock.lastCall?.[1].action.onClick;
  expect(localStorage.getItem(key)).not.toBeNull();
  // A second bar in this tab restores the kept draft and saves it.
  create.mockResolvedValue({} as StoredNote);
  const second = await mount(h(CaptureBar));
  await close(second.host);
  expect(create).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(key)).toBeNull();
  await second.unmount();
  // The first failure's toast must not create the note a second time.
  await act(() => retry());
  expect(create).toHaveBeenCalledTimes(2);
});

function refuseDraftWrites() {
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const original = storage.setItem;
  return vi.spyOn(storage, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.startsWith("notes-capture-draft:"))
      throw new DOMException("Full", "QuotaExceededError");
    original.call(this, key, value);
  });
}

function promptOnLeaving() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

it("keeps newer words over a stale device copy when both storage and the save fail", async () => {
  const create = vi.fn().mockRejectedValueOnce({ status: 403 }).mockResolvedValue({});
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "Older words");
  await act(() => vi.advanceTimersByTime(210));
  expect(JSON.parse(localStorage.getItem(key) as string).body).toBe("Older words");
  const full = refuseDraftWrites();
  await enter(ui.host, "Older words and today's changes");
  await act(() => vi.advanceTimersByTime(210));
  expect(ui.host.textContent).toContain("Keep this tab open");
  expect(promptOnLeaving()).toBe(true);
  await close(ui.host);
  expect(ui.host.querySelector("textarea")?.value).toBe("Older words and today's changes");
  expect(ui.host.textContent).toContain("You don't have access");
  expect(JSON.parse(localStorage.getItem(key) as string).body).toBe("Older words");
  full.mockRestore();
  await close(ui.host);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1]?.[0].title).toBe("Older words and today's changes");
  expect(create.mock.calls[1]?.[4]).toBe(create.mock.calls[0]?.[4]);
  expect(localStorage.getItem(key)).toBeNull();
  expect(promptOnLeaving()).toBe(false);
  await ui.unmount();
});

it("brings the only copy back after navigation when the device refuses the draft", async () => {
  const writing = deferred<StoredNote>();
  const create = vi.fn().mockReturnValueOnce(writing.promise).mockResolvedValue({});
  mocks.context.create = create;
  const { CaptureBar, key } = await page();
  const full = refuseDraftWrites();
  const first = await mount(h(CaptureBar));
  await enter(first.host, "First line\nThese are the only words");
  // No time for the delayed draft write before leaving.
  expect(promptOnLeaving()).toBe(true);
  await first.unmount();
  await act(() => writing.reject(new Error("Offline")));
  expect(promptOnLeaving()).toBe(true);
  expect(localStorage.getItem(key)).toBeNull();
  const second = await mount(h(CaptureBar, { label: "Shopping" }));
  expect(second.host.querySelector("textarea")?.value).toBe("First line\nThese are the only words");
  expect(second.host.textContent).toContain("Keep this tab open");
  full.mockRestore();
  await act(() => vi.advanceTimersByTime(210));
  expect(second.host.textContent).not.toContain("Keep this tab open");
  expect(JSON.parse(localStorage.getItem(key) as string).body).toBe(
    "First line\nThese are the only words",
  );
  expect(promptOnLeaving()).toBe(false);
  await close(second.host);
  expect(create.mock.calls[1]?.[4]).toBe(create.mock.calls[0]?.[4]);
  expect(localStorage.getItem(key)).toBeNull();
  await second.unmount();
});

it.each([
  "full",
  "available",
])("never replaces a different storage's draft when space to move it aside is %s on Close", async (space) => {
  const firstPod = "https://first.example/";
  mocks.context.session = { webId, storageUrl: "https://second.example/" };
  const { CaptureBar, key, id } = await page();
  const other = JSON.stringify({
    webId,
    podRoot: firstPod,
    tabId: id,
    title: "",
    body: "That other private note",
    pinned: false,
    labels: [],
    colour: "default",
    updatedAt: 1,
  });
  localStorage.setItem(key, other);
  const full = refuseDraftWrites();
  const second = await mount(h(CaptureBar));
  expect(second.host.querySelector("textarea")).toBeNull();
  full.mockRestore();
  await enter(second.host, "My new note");
  await act(() => vi.advanceTimersByTime(210));
  expect(second.host.textContent).toContain("Keep this tab open");
  expect(localStorage.getItem(key)).toBe(other);
  const blocked = space === "full" ? refuseDraftWrites() : undefined;
  await close(second.host);
  if (space === "full") expect(localStorage.getItem(key)).toBe(other);
  else {
    // Close makes the slot available. The other draft can now move aside,
    // under a new tab ID, before the next capture takes this tab's slot.
    expect(localStorage.getItem(key)).toBeNull();
    const keys = Object.keys(localStorage).filter((key) => key.startsWith("notes-capture-draft:"));
    expect(keys).toHaveLength(1);
    const moved = keys[0] as string;
    expect(JSON.parse(localStorage.getItem(moved) as string)).toEqual({
      ...JSON.parse(other),
      tabId: moved.slice("notes-capture-draft:".length),
    });
  }
  blocked?.mockRestore();
  expect(mocks.context.create).toHaveBeenCalledTimes(1);
  await second.unmount();
  mocks.context.session = { webId, storageUrl: firstPod };
  const first = await mount(h(CaptureBar));
  expect(first.host.querySelector("textarea")?.value).toBe("That other private note");
  await close(first.host);
  expect(mocks.context.create).toHaveBeenLastCalledWith(
    { title: "That other private note", body: "", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  expect(localStorage.getItem(key)).toBeNull();
  await first.unmount();
});

it("keeps an uncertain capture for review through a partial list refresh and navigation", async () => {
  const { CaptureBar, key } = await page();
  const { CHECK_COPIES, NoteCaptureUncertainError } = await import(
    "../src/apps/notes/lib/model/errors"
  );
  const create = vi
    .fn()
    .mockRejectedValueOnce(new NoteCaptureUncertainError({ cause: { status: 403 } }))
    .mockResolvedValue({});
  mocks.context.create = create;
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "Ferry\nCheck the tide");
  await close(ui.host);
  const warning = `You don't have access. ${CHECK_COPIES}`;
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toBe(warning);
  expect(mocks.toast.error).toHaveBeenLastCalledWith(warning);
  await ui.unmount();
  expect(create).toHaveBeenCalledTimes(1);
  const id = create.mock.calls[0]?.[4];
  expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({
    noteId: id,
    maybeSaved: true,
    body: "Ferry\nCheck the tide",
  });
  mocks.context.active = { data: [{ instanceId: id }] };
  mocks.context.archived = { loading: true };
  const next = await mount(h(CaptureBar));
  expect(next.host.querySelector("textarea")?.value).toBe("Ferry\nCheck the tide");
  expect(next.host.querySelector('[role="alert"]')?.textContent).toBe(warning);
  expect(create).toHaveBeenCalledTimes(1);
  const confirm = [...next.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Save anyway",
  );
  await click(confirm as HTMLButtonElement);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1]).toEqual([
    { title: "Ferry", body: "<p>Check the tide</p>", labels: [] },
    false,
    "default",
    [],
    id,
  ]);
  expect(localStorage.getItem(key)).toBeNull();
  await next.unmount();
});

it("leaves an extra draft waiting when there is no space to save its first identity", async () => {
  const { CaptureBar, id, key } = await page();
  const draft = {
    webId,
    tabId: "earlier",
    title: "",
    labels: [],
    pinned: false,
    colour: "default",
    body: "Only copy",
    updatedAt: 1,
  };
  const earlier = "notes-capture-draft:earlier";
  localStorage.setItem(earlier, JSON.stringify(draft));
  localStorage.setItem(key, JSON.stringify({ ...draft, tabId: id, body: "Newer", updatedAt: 2 }));
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const original = storage.setItem;
  const full = vi.spyOn(storage, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === earlier) throw new DOMException("Full", "QuotaExceededError");
    original.call(this, key, value);
  });
  const ui = await mount(h(CaptureBar));
  expect(ui.host.querySelector("textarea")?.value).toBe("Newer");
  expect(mocks.context.create).not.toHaveBeenCalled();
  expect(localStorage.getItem(earlier)).toBe(JSON.stringify(draft));
  full.mockRestore();
  await close(ui.host);
  expect(mocks.context.create).toHaveBeenCalledTimes(1);
  expect(ui.host.querySelector("textarea")?.value).toBe("Only copy");
  expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({ body: "Only copy" });
  await close(ui.host);
  expect(mocks.context.create).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(key)).toBeNull();
  await ui.unmount();
});

it("still retries from the toast when browser storage cannot be read", async () => {
  const create = vi.fn().mockRejectedValue(new Error("Offline"));
  mocks.context.create = create;
  const { CaptureBar } = await page();
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "Only copy");
  const writing = deferred<StoredNote>();
  create.mockReturnValueOnce(writing.promise);
  await close(ui.host);
  await ui.unmount();
  await act(() => writing.reject(new Error("Offline")));
  const retry = mocks.toast.error.mock.lastCall?.[1].action.onClick;
  create.mockResolvedValue({} as StoredNote);
  // A blocked store throws on every access (the jsdom Storage methods live on
  // its prototype; spying on the instance would only store an item).
  const store = Object.getPrototypeOf(localStorage) as Storage;
  const blocked = (["getItem", "setItem", "removeItem"] as const).map((method) =>
    vi.spyOn(store, method).mockImplementation(() => {
      throw new Error("blocked");
    }),
  );
  try {
    await act(() => retry());
    expect(blocked[0]).toHaveBeenCalled();
  } finally {
    for (const spy of blocked) spy.mockRestore();
  }
  expect(create).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenLastCalledWith(
    { title: "Only copy", body: "", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
  );
});

/** A page load after a create was cut off: the box as it comes back, before the pod answers. */
async function cutOff(draft: Record<string, unknown> = {}) {
  localStorage.setItem(
    "notes-capture-draft:gone",
    JSON.stringify({
      ...{ webId, title: "", body: "Milk <2 pints>\nBread", labels: ["Shop"], pinned: false },
      ...{ colour: "default", tabId: "gone", updatedAt: 1, submitting: true, ...draft },
    }),
  );
  mocks.context.active = { loading: true };
  mocks.context.updatePrefs = vi.fn();
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  expect(ui.host.querySelector("textarea")?.value).toBe("Milk <2 pints>\nBread");
  // Nobody is asked to look for a note that this device is about to find itself.
  expect(ui.host.querySelector('[role="alert"]')).toBeNull();
  expect(ui.host.textContent).toContain("Checking whether this note was already saved");
  const answer = async (...notes: Partial<StoredNote>[]) => {
    mocks.context.active = { data: notes };
    await ui.render(h(CaptureBar));
  };
  return { ui, key, answer, open: () => !!ui.host.querySelector("textarea") };
}
const stored = {
  url: "https://pod.example/notes/milk.ttl",
  title: "Milk <2 pints>",
  body: "<p>Bread</p>",
  labels: ["Shop"],
  location: "active",
} satisfies Partial<StoredNote>;

it.each([
  "same page",
  "reload",
])("keeps an interrupted note when another account writes in the same tab (%s)", async (where) => {
  const { ui, key } = await cutOff({ noteId: "first-account-note" });
  await ui.unmount();
  const first = localStorage.getItem(key);
  if (where === "reload") {
    await act(() => window.dispatchEvent(new Event("pagehide")));
    vi.resetModules();
  }
  const { CaptureBar } = await import("../src/apps/notes/components/capture-bar");
  mocks.context.session = { webId: "https://other.example/#me" };
  const second = await mount(h(CaptureBar));
  expect(second.host.querySelector("textarea")).toBeNull();
  await enter(second.host, "Other account's shopping list");
  await act(() => window.dispatchEvent(new Event("pagehide")));
  expect(localStorage.getItem(key)).toBe(first);
  await second.unmount();
  expect(mocks.context.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: "Other account's shopping list" }),
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  mocks.context.session = { webId };
  const back = await mount(h(CaptureBar));
  expect(back.host.querySelector("textarea")?.value).toBe("Milk <2 pints>\nBread");
  await back.unmount();
  expect(mocks.context.create).toHaveBeenCalledOnce();
});

it("drops a draft that reached the pod before its page closed", async () => {
  // It used to come back as an open box that asked the person to look for the note.
  const { ui, key, answer, open } = await cutOff();
  await answer({ ...stored, labels: ["Shop"] });
  expect(open()).toBe(false);
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem("notes-capture-draft:gone")).toBeNull();
  expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith("Your last note was already saved");
  expect(mocks.context.updatePrefs).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Take a note");
  await ui.unmount();
  expect(mocks.context.create).not.toHaveBeenCalled();
});

it.each([
  ["another word", { body: "<p>Breads</p>" }],
  ["another label", { labels: [] }],
  ["only in Trash", { location: "trashed" }],
  ["another identity", { instanceId: "other" }],
  ["another word and identity", { body: "<p>Breads</p>", instanceId: "other" }],
  ["same words without an identity", {}],
] satisfies [
  string,
  Partial<StoredNote>,
][])("keeps a draft whose note isn't in the pod (%s), and says so", async (_why, other) => {
  const { ui, key, answer, open } = await cutOff({ noteId: "sent-once" });
  await answer({ ...stored, ...other });
  expect(open()).toBe(true);
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain("may already have been");
  expect(JSON.parse(localStorage.getItem(key) as string).body).toBe("Milk <2 pints>\nBread");
  // Saving it all the same names the note as the first time, so there can't be two.
  await click(
    [...ui.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Save anyway",
    ) as HTMLButtonElement,
  );
  expect(mocks.context.create).toHaveBeenCalledExactlyOnceWith(
    { title: "Milk <2 pints>", body: "<p>Bread</p>", labels: ["Shop"] },
    false,
    "default",
    [],
    "sent-once",
  );
  await ui.unmount();
});

it("knows a cut-off note by its identity, and gives it the pin and colour it missed", async () => {
  const kept = { src: "", alt: "Receipt", picture: "kept-1" };
  const { ui, answer, open } = await cutOff({
    ...{ noteId: "sent-once", pinned: true, colour: "yellow", images: [kept] },
  });
  await answer({ ...stored, body: "<p>Edited since</p>", instanceId: "sent-once" });
  expect(open()).toBe(false);
  const change = (mocks.context.updatePrefs as ReturnType<typeof vi.fn>).mock.lastCall?.[0];
  expect(change({ pinned: [], colours: {} })).toEqual({
    pinned: [stored.url],
    colours: { [stored.url]: "yellow" },
  });
  // Chosen on another device meanwhile.
  const chosen = { pinned: [stored.url], colours: { [stored.url]: "green" } };
  expect(change(chosen)).toEqual(chosen);
  await ui.unmount();
});

it.each([
  [false, "default", "yellow"],
  [true, "yellow", "default"],
] as const)("keeps a pin and colour changed during recovery (originally pinned %s)", async (pinned, colour, chosen) => {
  const { ui, key, answer, open } = await cutOff({ noteId: "sent-once", pinned, colour });
  await click(
    ui.host.querySelector(`[aria-label="${pinned ? "Unpin" : "Pin"} note"]`) as HTMLButtonElement,
  );
  await click(ui.host.querySelector('[aria-label="Note colour"]') as HTMLButtonElement);
  await click(document.querySelector(`input[value="${chosen}"]`) as HTMLInputElement);
  await act(() => window.dispatchEvent(new Event("pagehide")));
  expect(JSON.parse(localStorage.getItem(key) as string)).toMatchObject({
    pinned: !pinned,
    colour: chosen,
  });
  await answer({ ...stored, instanceId: "sent-once" });
  expect(open()).toBe(false);
  expect(localStorage.getItem(key)).toBeNull();
  expect(mocks.context.updatePrefs).toHaveBeenCalledOnce();
  const change = (mocks.context.updatePrefs as ReturnType<typeof vi.fn>).mock.lastCall?.[0];
  expect(change({ pinned: pinned ? [stored.url] : [], colours: { [stored.url]: colour } })).toEqual(
    {
      pinned: pinned ? [] : [stored.url],
      colours: { [stored.url]: chosen },
    },
  );
  await ui.unmount();
});

it("never drops words typed after the box came back, nor a picture that only this device has", async () => {
  const typed = await cutOff({ noteId: "sent-once" });
  const field = typed.ui.host.querySelector("textarea");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "Milk <2 pints>\nBread and eggs",
    );
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await typed.answer({ ...stored, instanceId: "sent-once" });
  expect(typed.open()).toBe(true);
  await act(() => window.dispatchEvent(new Event("pagehide")));
  const record = JSON.parse(localStorage.getItem(typed.key) as string);
  expect(record.body).toBe("Milk <2 pints>\nBread and eggs");
  // Those words are not in the note with that identity: after a reload they must not look so.
  expect(record.noteId).toBeUndefined();
  await typed.ui.unmount();
  localStorage.clear();
  const pictured = await cutOff({ images: [{ src: "", alt: "", picture: "kept-1" }] });
  await pictured.answer(stored);
  expect(pictured.open()).toBe(true);
  await pictured.ui.unmount();
});

it("asks the pod, not the copy on this device, and leaves another tab's draft alone", async () => {
  const { ui, key, open } = await cutOff();
  const { CaptureBar } = await import("../src/apps/notes/components/capture-bar");
  mocks.context.active = { data: [stored], fromDevice: true };
  await ui.render(h(CaptureBar));
  expect(open()).toBe(true);
  expect(ui.host.querySelector('[role="alert"]')).not.toBeNull();
  // An older draft that waited behind this one is settled as well.
  const older = JSON.parse(localStorage.getItem(key) as string);
  const kept = JSON.stringify({ ...older, tabId: "older", submitting: true });
  localStorage.setItem("notes-capture-draft:older", kept);
  const busy = JSON.stringify({ ...older, tabId: "live", submitting: true });
  localStorage.setItem("notes-capture-draft:live", busy);
  localStorage.setItem("suite.notes.heartbeat:live", String(Date.now()));
  mocks.context.active = { data: [stored] };
  await ui.render(h(CaptureBar));
  expect(open()).toBe(false);
  expect(localStorage.getItem("notes-capture-draft:older")).toBeNull();
  expect(localStorage.getItem("notes-capture-draft:live")).toBe(busy);
  await ui.unmount();
});

it("names a recovered draft before it is sent, so that one cut off again makes no second note", async () => {
  const base = { webId, title: "", labels: [], pinned: false, colour: "default" };
  const put = (tabId: string, updatedAt: number, body: string) =>
    localStorage.setItem(
      `notes-capture-draft:${tabId}`,
      JSON.stringify({ ...base, body, tabId, updatedAt }),
    );
  put("older", 1, "Older");
  put("newer", 2, "Newer");
  const create = mocks.context.create as ReturnType<typeof vi.fn>;
  create.mockReturnValue(new Promise(() => {}));
  const { CaptureBar } = await page();
  const ui = await mount(h(CaptureBar));
  const [, , , , id] = create.mock.lastCall as unknown[];
  const record = JSON.parse(localStorage.getItem("notes-capture-draft:older") as string);
  expect(record).toMatchObject({ body: "Older", noteId: id });
  // The page goes away without an answer, and the next one sends it under the same name.
  await ui.unmount();
  create.mockClear();
  put("newer", 2, "Newer");
  const { CaptureBar: Again } = await page();
  const again = await mount(h(Again));
  expect(create.mock.calls.find(([input]) => input.title === "Older")?.[4]).toBe(id);
  await again.unmount();
});

it("keeps a refused capture readable and saves it once access returns", async () => {
  const create = mocks.context.create as ReturnType<typeof vi.fn>;
  create.mockRejectedValueOnce(Object.assign(new Error("Refused"), { status: 403 }));
  const { CaptureBar, key } = await page();
  const ui = await mount(h(CaptureBar));
  await enter(ui.host, "Peel the apples");
  await close(ui.host);
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  expect(ui.host.querySelector("textarea")?.value).toBe("Peel the apples");
  expect(JSON.parse(localStorage.getItem(key) as string).body).toBe("Peel the apples");
  await close(ui.host);
  expect(create).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(key)).toBeNull();
  await ui.unmount();
});

it("keeps a picture description changed while checking the other copy", async () => {
  const { ui, key, answer, open } = await cutOff({
    noteId: "sent-once",
    images: [{ src: "https://pod.example/notes/media/shop.png", alt: "Shop" }],
  });
  const field = ui.host.querySelector<HTMLInputElement>('[aria-label="Description of image 1"]');
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      "Corner shop",
    );
    field?.dispatchEvent(new Event("input", { bubbles: true }));
    window.dispatchEvent(new Event("pagehide"));
  });
  await answer({ ...stored, instanceId: "sent-once" });
  expect(open()).toBe(true);
  const record = JSON.parse(localStorage.getItem(key) as string);
  expect(record.images[0].alt).toBe("Corner shop");
  expect(record.noteId).toBeUndefined();
  await ui.unmount();
});
