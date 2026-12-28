// AUTHORED-BY Claude Opus 5.5
// PR #810 review finding 5: the ShareDialog save guard survives a content reload (Retry or a
// group save), covers group saves, and a hung confirming reload cannot pin the dialog open.
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, deferred, h } from "./drive-ui-dom";

let groupRelease: (() => void) | undefined;
vi.mock("../src/shell/groups/group-sharing", () => ({
  // A stand-in exposing the two hooks the dialog gives GroupSharing.
  GroupSharing: (props: { hold?(): () => void; onSaved?(): void }) =>
    h(
      "div",
      {},
      h(
        "button",
        {
          type: "button",
          onClick: () => {
            groupRelease = props.hold?.();
          },
        },
        "Start group save",
      ),
      h(
        "button",
        {
          type: "button",
          onClick: () => {
            props.onSaved?.();
            groupRelease?.();
            groupRelease?.();
          },
        },
        "Finish group save",
      ),
      h("button", { type: "button", onClick: () => props.onSaved?.() }, "Group saved"),
    ),
}));

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor, within } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");

import type { GroupsSession } from "../src/shell/groups/client";
import { SAVE_RELOAD_TIMEOUT_MS, SAVE_WRITE_TIMEOUT_MS } from "../src/shell/share/bounded";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { ShareDialog, type ShareDialogProps } from "../src/shell/share/share-dialog";
import type { ShareCapabilities, SharingState } from "../src/shell/share/types";

const caps: ShareCapabilities = {
  publicLinks: true,
  authenticatedAgentGrants: true,
  grantExpiry: false,
  grantPurpose: false,
  notifyAgents: false,
  accessRequests: false,
  managerRole: true,
};
const initial: SharingState = {
  people: [
    { webId: "https://example.org/rowan#me", name: "Rowan Vale", role: "owner" },
    { webId: "https://example.org/ash#me", name: "Ash Reed", role: "viewer" },
    { webId: "https://example.org/kit#me", name: "Kit Lane", role: "viewer" },
  ],
  general: { mode: "restricted" },
  canManage: true,
};
const url = "https://example.org/storage/notes";
const props = (adapter: MemorySharingAdapter, extra: Partial<ShareDialogProps> = {}) => ({
  open: true,
  onOpenChange: vi.fn(),
  adapter,
  caps,
  url,
  name: "Project notes",
  kind: "document" as const,
  suiteHref: "https://suite.example/docs/d/notes",
  groupSession: {} as GroupsSession,
  ...extra,
});
beforeEach(() => {
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "SVGElement",
    "DocumentFragment",
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.releasePointerCapture = () => {};
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});
const loaded = () => screen.findByRole("heading", { name: "People with access" });
const done = () => screen.getByRole("button", { name: "Done" }) as HTMLButtonElement;
function chooseRole(row: string, option: string) {
  const select = within(screen.getByRole("listitem", { name: row })).getByRole("combobox");
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: option }));
}
function tryToClose() {
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(done());
}

it("keeps the guard through a content reload until the owning save settles", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  const write = adapter.setPerson.bind(adapter);
  const setPerson = vi.spyOn(adapter, "setPerson").mockImplementationOnce(async (...args) => {
    await pending.promise;
    return write(...args);
  });
  const onOpenChange = vi.fn();
  render(h(ShareDialog, props(adapter, { onOpenChange })));
  await loaded();
  chooseRole("Ash Reed", "Editor");
  await waitFor(() => expect(done().disabled).toBe(true));
  // A group save finishing reloads the content (the same path as Retry).
  fireEvent.click(screen.getByRole("button", { name: "Group saved" }));
  await loaded();
  expect(done().disabled).toBe(true);
  tryToClose();
  expect(onOpenChange).not.toHaveBeenCalled();
  // No second concurrent write starts while the first is in flight.
  expect(
    (
      within(screen.getByRole("listitem", { name: "Kit Lane" })).getByRole(
        "combobox",
      ) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(setPerson).toHaveBeenCalledTimes(1);

  await act(() => pending.resolve());
  await waitFor(() => expect(done().disabled).toBe(false));
  fireEvent.click(done());
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("holds the dialog open while a group save is in flight", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const setPerson = vi.spyOn(adapter, "setPerson");
  const onOpenChange = vi.fn();
  render(h(ShareDialog, props(adapter, { onOpenChange })));
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Start group save" }));
  await waitFor(() => expect(done().disabled).toBe(true));
  tryToClose();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(
    (
      within(screen.getByRole("listitem", { name: "Ash Reed" })).getByRole(
        "combobox",
      ) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(setPerson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Finish group save" }));
  await loaded();
  await waitFor(() => expect(done().disabled).toBe(false));
  fireEvent.click(done());
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("undoes link sharing once the save that was running has ended", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  const write = adapter.setPerson.bind(adapter);
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(async (...args) => {
    await pending.promise;
    return write(...args);
  });
  const setGeneral = vi.spyOn(adapter, "setGeneral");
  render(h(ShareDialog, props(adapter)));
  await loaded();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Anyone with the link" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  await waitFor(() => expect(done().disabled).toBe(false));
  chooseRole("Ash Reed", "Editor");
  await waitFor(() => expect(done().disabled).toBe(true));
  fireEvent.click(undo);
  expect(setGeneral).toHaveBeenCalledOnce();
  await act(async () => pending.resolve());
  await waitFor(() =>
    expect(setGeneral).toHaveBeenLastCalledWith(url, { mode: "restricted" }, expect.anything()),
  );
});

it("gives a removed person back once a group save has ended and the list is there again", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const setPerson = vi.spyOn(adapter, "setPerson");
  render(h(ShareDialog, props(adapter)));
  await loaded();
  chooseRole("Kit Lane", "Remove access");
  const undo = await screen.findByRole("button", { name: "Undo" });
  await waitFor(() => expect(done().disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Start group save" }));
  await waitFor(() => expect(done().disabled).toBe(true));
  fireEvent.click(undo);
  expect(setPerson).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Finish group save" }));
  await waitFor(() =>
    expect(setPerson).toHaveBeenLastCalledWith(
      url,
      "https://example.org/kit#me",
      "viewer",
      expect.anything(),
    ),
  );
  await screen.findByText("Shared with 2 people");
});

it("gives up on a hung confirming reload so the dialog can close", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const onSaved = vi.fn();
  const onOpenChange = vi.fn();
  render(h(ShareDialog, props(adapter, { onSaved, onOpenChange })));
  await loaded();
  const load = adapter.load.bind(adapter);
  let signal: AbortSignal | undefined;
  vi.spyOn(adapter, "load").mockImplementationOnce((_url, given) => {
    signal = given;
    return new Promise(() => {});
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  chooseRole("Ash Reed", "Editor");
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(done().disabled).toBe(true);
  expect(adapter.load).toHaveBeenCalledTimes(1);
  // The fallback reload after the timeout answers normally.
  vi.mocked(adapter.load).mockImplementation(load);
  await act(() => vi.advanceTimersByTimeAsync(SAVE_RELOAD_TIMEOUT_MS));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(signal?.aborted).toBe(true);
  expect(screen.getByRole("alert").textContent).toBe(
    "Access was saved, but the latest sharing couldn't be loaded. Try again.",
  );
  expect(onSaved).toHaveBeenCalledWith({ url, change: "people" });
  expect(done().disabled).toBe(false);
  fireEvent.click(done());
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("gives up on a hung write, aborts it and releases the dialog (sst-5a2f)", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const onSaved = vi.fn();
  const onOpenChange = vi.fn();
  render(h(ShareDialog, props(adapter, { onSaved, onOpenChange })));
  await loaded();
  let signal: AbortSignal | undefined;
  vi.spyOn(adapter, "setPerson").mockImplementationOnce((_url, _webId, _role, opts) => {
    signal = opts?.signal;
    return new Promise(() => {});
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  chooseRole("Ash Reed", "Editor");
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(done().disabled).toBe(true);
  expect(signal?.aborted).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(SAVE_WRITE_TIMEOUT_MS));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(signal?.aborted).toBe(true);
  expect(screen.getByRole("alert").textContent).toBe(
    "Saving is taking too long. Check who has access before trying again.",
  );
  // The write may still land: callers refresh as after a save.
  expect(onSaved).toHaveBeenCalledWith({ url, change: "people" });
  expect(done().disabled).toBe(false);
  fireEvent.click(done());
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("aborts a write in flight when the dialog closes and holds until it settles", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const signals: AbortSignal[] = [];
  vi.spyOn(adapter, "setGeneral").mockImplementationOnce(
    (_url, _general, opts) =>
      new Promise((_, reject) => {
        const signal = opts?.signal as AbortSignal;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  const view = render(h(ShareDialog, props(adapter)));
  await loaded();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), {
    key: "ArrowDown",
  });
  fireEvent.click(await screen.findByRole("option", { name: "Anyone with the link" }));
  await waitFor(() => expect(signals).toHaveLength(1));
  view.rerender(h(ShareDialog, props(adapter, { open: false })));
  expect(signals[0]?.aborted).toBe(true);
  // The aborted write settled: reopening finds the dialog free again.
  view.rerender(h(ShareDialog, props(adapter)));
  await loaded();
  await waitFor(() => expect(done().disabled).toBe(false));
});

it("releases a group hold once, only when its owner calls release", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  render(h(ShareDialog, props(adapter)));
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Start group save" }));
  await waitFor(() => expect(done().disabled).toBe(true));
  // A content reload (Retry, another group's save) keeps the hold.
  fireEvent.click(screen.getByRole("button", { name: "Group saved" }));
  await loaded();
  expect(done().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Finish group save" }));
  await waitFor(() => expect(done().disabled).toBe(false));
});

it("lets a revocation in flight finish when the dialog closes (M4)", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const onSaved = vi.fn();
  const write = deferred<void>();
  const calls: { role: unknown; signal?: AbortSignal | undefined }[] = [];
  const setPerson = adapter.setPerson.bind(adapter);
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(async (target, webId, role, opts) => {
    calls.push({ role, signal: opts?.signal });
    await write.promise;
    opts?.signal?.throwIfAborted();
    await setPerson(target, webId, role, opts);
  });
  const view = render(h(ShareDialog, props(adapter, { onSaved })));
  await loaded();
  chooseRole("Ash Reed", "Remove access");
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]?.role).toBeNull();
  view.rerender(h(ShareDialog, props(adapter, { open: false })));
  expect(calls[0]?.signal?.aborted).toBe(false);
  await act(async () => write.resolve());
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ url, change: "people" }));
  expect(
    (await adapter.load(url, new AbortController().signal)).people.map((person) => person.webId),
  ).not.toContain("https://example.org/ash#me");
});

it("lets narrowing role and general-access writes finish when the dialog closes (M4)", async () => {
  const adapter = new MemorySharingAdapter(
    {
      ...initial,
      people: initial.people.map((person) =>
        person.name === "Kit Lane" ? { ...person, role: "editor" as const } : person,
      ),
      general: { mode: "link", role: "editor" },
    },
    0,
  );
  const signals: (AbortSignal | undefined)[] = [];
  const hold = (signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      signals.push(signal);
      signal?.addEventListener("abort", () => resolve());
      setTimeout(resolve, 50);
    });
  vi.spyOn(adapter, "setPerson").mockImplementation((_u, _w, _r, opts) => hold(opts?.signal));
  vi.spyOn(adapter, "setGeneral").mockImplementation((_u, _g, opts) => hold(opts?.signal));
  const closeAndCheck = async (start: () => void) => {
    const view = render(h(ShareDialog, props(adapter)));
    await loaded();
    signals.length = 0;
    start();
    await waitFor(() => expect(signals).toHaveLength(1));
    view.rerender(h(ShareDialog, props(adapter, { open: false })));
    expect(signals[0]?.aborted).toBe(false);
    view.unmount();
  };
  // A lower role for a person.
  await closeAndCheck(() => chooseRole("Kit Lane", "Viewer"));
  // A lower general-access role.
  await closeAndCheck(() => {
    const select = screen.getByRole("combobox", { name: "General access role" });
    fireEvent.keyDown(select, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Viewer" }));
  });
  // General access made restricted.
  await closeAndCheck(() => {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), {
      key: "ArrowDown",
    });
    fireEvent.click(screen.getByRole("option", { name: "Restricted" }));
  });
});
