// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MountEngine, SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";
import type { SheetVersion, VersionHistory } from "../src/apps/sheets/lib/versions";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { snapshot } from "./sheets-workbook-helpers";

const mocks = vi.hoisted(() => ({ mount: vi.fn<MountEngine>() }));
vi.mock("../src/apps/sheets/lib/engine", () => ({ loadEngine: async () => mocks.mount }));

const { SheetVersionHistory, VersionPreview } = await import(
  "../src/apps/sheets/components/version-history"
);

function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
function versionButton() {
  const found = document.querySelector<HTMLButtonElement>(
    '[aria-label="Spreadsheet versions"] button',
  );
  if (!found) throw new Error("Missing version");
  return found;
}
async function fillName(name: string) {
  const field = document.querySelector("input");
  if (!field) throw new Error("Missing name field");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      name,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submitName() {
  await act(() =>
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}
function fixture(readOnly = false, namingCurrent = false) {
  const version: SheetVersion = {
    url: "https://pod.example/book/versions/one.meta.json",
    created: "2026-11-01T10:00:00Z",
    author: "https://pod.example/alice#me",
    etag: '"v1"',
  };
  const data = snapshot();
  const history = {
    list: vi.fn(async () => [version]),
    load: vi.fn(async () => data),
    name: vi.fn(async () => {}),
    capture: vi.fn(async () => {}),
  } satisfies VersionHistory;
  const props = {
    history,
    readOnly,
    namingCurrent,
    prepare: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    close: vi.fn(),
  };
  return { version, data, props, history };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.mount.mockImplementation(
    async (_host, { snapshot }) =>
      ({
        dispose: vi.fn(),
        snapshot: () => snapshot,
        onChange: () => () => {},
      }) as unknown as SheetEngine,
  );
});
afterEach(() => vi.restoreAllMocks());

it("lists times, names and authors and previews with a separate read-only engine", async () => {
  const f = fixture();
  const ui = await mount(h(SheetVersionHistory, f.props));
  // The newest is shown without choosing it first.
  expect(f.history.load).toHaveBeenCalledWith(f.version.url);
  expect(versionButton().getAttribute("aria-current")).toBe("true");
  expect(versionButton().querySelector("strong")?.textContent).toMatch(/\d/);
  expect(versionButton().querySelector("time")?.dateTime).toBe(f.version.created);
  expect(versionButton().querySelector("small")?.textContent).toBe("pod.example");
  await click(versionButton());
  expect(f.history.load).toHaveBeenCalledWith(f.version.url);
  expect(mocks.mount).toHaveBeenCalledWith(
    expect.any(HTMLElement),
    expect.objectContaining({ snapshot: f.data, readOnly: true, compact: true }),
  );
  const preview = await mocks.mount.mock.results[0]?.value;
  expect(document.querySelector('[aria-label="Version preview"]')).not.toBeNull();
  await ui.unmount();
  expect(preview?.dispose).toHaveBeenCalledOnce();
});

it("confirms restore, supports cancel, and leaves failures available for retry", async () => {
  const f = fixture();
  f.props.restore.mockRejectedValueOnce(new Error("Conflict"));
  await mount(h(SheetVersionHistory, f.props));
  await click(versionButton());
  await click(button("Restore this version"));
  expect(f.props.restore).not.toHaveBeenCalled();
  expect(document.querySelector("fieldset")?.textContent).toContain(
    "saved in version history first",
  );
  await click(button("Cancel"));
  expect(document.querySelector("fieldset")).toBeNull();
  await click(button("Restore this version"));
  await click(button("Restore"));
  expect(f.props.restore).toHaveBeenCalledWith(f.data);
  expect(f.props.close).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("still available");
  await click(button("Restore"));
  expect(f.props.close).toHaveBeenCalledOnce();
});

it("names a selected version and flushes current changes before naming the current version", async () => {
  const f = fixture();
  const ui = await mount(h(SheetVersionHistory, f.props));
  await click(versionButton());
  await click(button("Name this version"));
  expect(button("Save name").disabled).toBe(true);
  await fillName("Budget milestone");
  f.history.list.mockResolvedValueOnce([{ ...f.version, name: "Budget milestone" }]);
  await submitName();
  expect(f.history.name).toHaveBeenCalledWith(f.version, "Budget milestone");
  expect(versionButton().textContent).toContain("Budget milestone");
  expect(f.props.prepare).not.toHaveBeenCalled();
  await click(button("Name current version"));
  await fillName("Current budget");
  await submitName();
  expect(f.props.prepare).toHaveBeenCalledOnce();
  expect(f.history.capture).toHaveBeenCalledWith("Current budget");
  expect(f.props.prepare.mock.invocationCallOrder[0]).toBeLessThan(
    f.history.capture.mock.invocationCallOrder[0] ?? 0,
  );
  await ui.unmount();
});

it("lets viewers browse and copy while blocking restore and naming, including revoked access", async () => {
  const f = fixture(true);
  const ui = await mount(h(SheetVersionHistory, f.props));
  expect(button("Name current version").disabled).toBe(true);
  await click(versionButton());
  expect(button("Restore this version").disabled).toBe(true);
  expect(button("Name this version").disabled).toBe(true);
  await click(button("Make a copy"));
  expect(f.props.copy).toHaveBeenCalledWith(f.data);
  expect(f.props.restore).not.toHaveBeenCalled();
  expect(f.history.name).not.toHaveBeenCalled();
  await ui.render(h(SheetVersionHistory, { ...f.props, readOnly: false }));
  await click(button("Restore this version"));
  await ui.render(h(SheetVersionHistory, f.props));
  expect(document.querySelector("fieldset")).toBeNull();
  await ui.render(h(SheetVersionHistory, { ...f.props, readOnly: false }));
  await click(button("Name this version"));
  await ui.render(h(SheetVersionHistory, f.props));
  expect(document.querySelector("form")).toBeNull();
});

it("discards stale preview responses and displays load, list and copy failures", async () => {
  const f = fixture();
  const waiting = deferred<Snapshot>();
  f.history.load.mockReturnValueOnce(waiting.promise);
  const ui = await mount(h(SheetVersionHistory, f.props));
  await click(versionButton());
  await click(button("Name current version"));
  await act(() => waiting.resolve(f.data));
  expect(document.querySelector('[aria-label="Version preview"]')).toBeNull();
  f.history.load.mockRejectedValueOnce(new Error("Missing"));
  await click(versionButton());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't load this version",
  );
  await click(versionButton());
  f.props.copy.mockRejectedValueOnce(new Error("No space"));
  await click(button("Make a copy"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("still available");
  const { PrivateContainerError } = await import("../src/lib/private-container-error");
  const access = new PrivateContainerError("Sheets");
  f.props.copy.mockRejectedValueOnce(access);
  await click(button("Make a copy"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(access.message);
  await ui.unmount();
  f.history.list.mockRejectedValueOnce(new Error("Forbidden"));
  await mount(h(SheetVersionHistory, f.props));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't load version history",
  );
});

it("asks for the name at once from the menu, and is done when it is given", async () => {
  const f = fixture(false, true);
  const ui = await mount(h(SheetVersionHistory, f.props));
  expect(document.activeElement?.tagName).toBe("INPUT");
  await fillName("Before the rise");
  await submitName();
  expect(f.history.capture).toHaveBeenCalledWith("Before the rise");
  expect(f.props.close).toHaveBeenCalledOnce();
  await click(button("Cancel"));
  expect(f.props.close).toHaveBeenCalledTimes(2);
  await ui.unmount();
});

it("supports the menu's name-current entry and blocks after permission loss during flush", async () => {
  const f = fixture(false, true);
  const prepared = deferred<void>();
  f.props.prepare.mockReturnValueOnce(prepared.promise);
  const ui = await mount(h(SheetVersionHistory, f.props));
  await fillName("Pending name");
  await submitName();
  await ui.render(h(SheetVersionHistory, { ...f.props, readOnly: true }));
  await act(() => prepared.resolve());
  expect(f.history.capture).not.toHaveBeenCalled();
  expect(f.history.name).not.toHaveBeenCalled();
});

it("disposes a late preview mount and reports engine failure", async () => {
  const waiting = deferred<SheetEngine>();
  mocks.mount.mockReturnValueOnce(waiting.promise);
  const ui = await mount(h(VersionPreview, { snapshot: snapshot() }));
  await ui.unmount();
  const dispose = vi.fn();
  await act(() => waiting.resolve({ dispose } as unknown as SheetEngine));
  expect(dispose).toHaveBeenCalledOnce();
  mocks.mount.mockRejectedValueOnce(new Error("Unavailable"));
  await mount(h(VersionPreview, { snapshot: snapshot() }));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't preview");
});

// AUTHORED-BY Claude Opus 5.5
it("deletes a selected version after confirmation, and only for writers (pr564 F7)", async () => {
  const f = fixture();
  const remove = vi.fn(async (_version: SheetVersion) => {});
  const history = { ...f.history, remove };
  const ui = await mount(h(SheetVersionHistory, { ...f.props, history }));
  await click(versionButton());
  await click(button("Delete this version"));
  expect(document.querySelector('[aria-label="Confirm delete"]')?.textContent).toContain(
    "can't be restored",
  );
  await click(button("Cancel"));
  expect(document.querySelector('[aria-label="Confirm delete"]')).toBeNull();
  // A failure keeps the version listed and the confirmation open for a retry.
  remove.mockRejectedValueOnce(new Error("Precondition failed"));
  await click(button("Delete this version"));
  await click(button("Delete"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("still available");
  f.history.list.mockResolvedValueOnce([]);
  await click(button("Delete"));
  expect(remove).toHaveBeenLastCalledWith(f.version);
  expect(document.querySelector('[aria-label="Spreadsheet versions"] button')).toBeNull();
  expect(document.querySelector('[aria-label="Confirm delete"]')).toBeNull();
  expect(document.querySelector(".sht-version-actions")).toBeNull();
  await ui.unmount();

  const viewer = fixture(true);
  const blocked = await mount(
    h(SheetVersionHistory, { ...viewer.props, history: { ...viewer.history, remove } }),
  );
  await click(versionButton());
  expect(button("Delete this version").disabled).toBe(true);
  await blocked.unmount();

  // Without a remove operation the action is not offered.
  const plain = fixture();
  const none = await mount(h(SheetVersionHistory, plain.props));
  await click(versionButton());
  expect(() => button("Delete this version")).toThrow("Missing button");
  await none.unmount();
});

it("says a deleted version is deleted when only the refresh after it fails", async () => {
  const f = fixture();
  const kept: SheetVersion = {
    ...f.version,
    url: "https://pod.example/book/versions/two.meta.json",
  };
  f.history.list.mockResolvedValueOnce([f.version, kept]);
  const history = { ...f.history, remove: vi.fn(async (_version: SheetVersion) => {}) };
  const ui = await mount(h(SheetVersionHistory, { ...f.props, history }));
  await click(versionButton());
  f.history.list.mockRejectedValueOnce(new Error("Offline"));
  await click(button("Delete this version"));
  await click(button("Delete"));
  const alert = document.querySelector('[role="alert"]')?.textContent;
  expect(alert).toContain("Version deleted");
  expect(alert).not.toContain("still available");
  // The deleted entry is gone locally; the other stays listed.
  expect(document.querySelectorAll('[aria-label="Spreadsheet versions"] button')).toHaveLength(1);
  expect(document.querySelector('[aria-label="Confirm delete"]')).toBeNull();
  await ui.unmount();
});

it("stops quietly when the dialog closes while the list refreshes after a delete", async () => {
  const f = fixture();
  const history = { ...f.history, remove: vi.fn(async (_version: SheetVersion) => {}) };
  const ui = await mount(h(SheetVersionHistory, { ...f.props, history }));
  await click(versionButton());
  const refresh = deferred<SheetVersion[]>();
  f.history.list.mockReturnValueOnce(refresh.promise);
  await click(button("Delete this version"));
  await click(button("Delete"));
  await ui.unmount();
  await act(() => refresh.resolve([]));
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("closes the delete confirmation when restore or naming is chosen, and on permission loss", async () => {
  const f = fixture();
  const history = { ...f.history, remove: vi.fn(async () => {}) };
  const ui = await mount(h(SheetVersionHistory, { ...f.props, history }));
  await click(versionButton());
  await click(button("Delete this version"));
  await click(button("Restore this version"));
  expect(document.querySelector('[aria-label="Confirm delete"]')).toBeNull();
  await click(button("Delete this version"));
  expect(document.querySelector('[aria-label="Confirm restore"]')).toBeNull();
  await click(button("Name this version"));
  expect(document.querySelector('[aria-label="Confirm delete"]')).toBeNull();
  await click(button("Delete this version"));
  expect(document.querySelector("form")).toBeNull();
  await ui.render(h(SheetVersionHistory, { ...f.props, history, readOnly: true }));
  expect(document.querySelector('[aria-label="Confirm delete"]')).toBeNull();
  await ui.unmount();
});

it("shows why version history refused a capture that would be shared more widely (pr564 F4)", async () => {
  const f = fixture();
  const { VersionAccessError } = await import("../src/apps/sheets/lib/versions");
  f.props.restore.mockRejectedValueOnce(new VersionAccessError("wider"));
  await mount(h(SheetVersionHistory, f.props));
  await click(versionButton());
  await click(button("Restore this version"));
  await click(button("Restore"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "shared more widely than this spreadsheet",
  );
  expect(f.props.close).not.toHaveBeenCalled();
});

it("puts versions under the day they were saved, by name or by time", async () => {
  const f = fixture();
  const at = (days: number, hour: number) => {
    const date = new Date();
    date.setDate(date.getDate() - days);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const saved = (url: string, created: string, more: Partial<SheetVersion> = {}) => ({
    ...f.version,
    url: `https://pod.example/book/versions/${url}.meta.json`,
    created,
    ...more,
  });
  const { author: _, ...unsigned } = saved("d", "2020-03-04T10:00:00Z");
  f.history.list.mockResolvedValue([
    saved("a", at(0, 0), { name: "Agreed" }),
    saved("b", at(1, 14)),
    saved("c", at(1, 9)),
    unsigned,
  ]);
  const now = { ...f.data, sheets: {} } as Snapshot;
  const ui = await mount(h(SheetVersionHistory, { ...f.props, current: () => now }));
  expect(document.querySelector(".sht-version-main h3 + p")?.textContent).toMatch(/different now/);
  const list = document.querySelector('[aria-label="Spreadsheet versions"]') as Element;
  const days = [...list.querySelectorAll("h3")];
  expect(days.map((day) => day.textContent)).toEqual([
    "Today",
    "Yesterday",
    expect.stringContaining("2020"),
  ]);
  expect(days.map((day) => day.parentElement?.querySelectorAll("button").length)).toEqual([
    1, 2, 1,
  ]);
  expect(list.querySelector("strong")?.textContent).toBe("Agreed");
  expect(list.textContent).toContain("Unknown author");
  const heading = () => document.querySelector(".sht-version-main h3")?.textContent;
  expect(heading()).toBe("Agreed");
  await click(list.querySelectorAll("button")[1] as HTMLButtonElement);
  expect(heading()).toMatch(/^Yesterday, /);
  await ui.unmount();
});

it("keeps the name being typed when the list of versions arrives", async () => {
  // Showing the newest version closed the form, and what had been typed was gone.
  const f = fixture();
  const listed = deferred<SheetVersion[]>();
  f.history.list.mockReturnValueOnce(listed.promise);
  await mount(h(SheetVersionHistory, f.props));
  await click(button("Name current version"));
  await fillName("Before the audit");
  await act(async () => listed.resolve([f.version]));
  expect(versionButton().getAttribute("aria-current")).toBeNull();
  expect(document.querySelector("input")?.value).toBe("Before the audit");
  expect(f.history.load).not.toHaveBeenCalled();
  await submitName();
  expect(f.history.capture).toHaveBeenCalled();
});
