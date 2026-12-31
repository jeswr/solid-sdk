// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// Lane 8 adoption gaps in the shell ShareDialog: dismissal guard, save announcement and focus,
// onSaved, "(you)", and the Account ID display preference (also in the notifications tray).
import { createRequire } from "node:module";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, deferred, h } from "./drive-ui-dom";

const display = vi.hoisted(() => ({ technicalDetails: false, accountIds: false }));
vi.mock("../src/shell/settings/display", () => ({ useDisplayPreferences: () => display }));

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor, within } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");

import { BackLayerProvider } from "@jeswr/suite-ui";
import { CapabilityProvider } from "@jeswr/suite-ui/sync";
import { openSharedLayer, watchLayers } from "../src/shell/lib/back-layer";
import { UNDATED } from "../src/shell/lib/notifications-model";
import { NotificationItem } from "../src/shell/notifications/notification-item";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { ShareDialog, type ShareDialogProps } from "../src/shell/share/share-dialog";
import type { ShareCapabilities, SharingState } from "../src/shell/share/types";

const caps: ShareCapabilities = {
  publicLinks: true,
  authenticatedAgentGrants: true,
  grantExpiry: true,
  grantPurpose: true,
  notifyAgents: false,
  accessRequests: true,
  managerRole: true,
};
const ROWAN = "https://example.org/rowan#me";
const ASH = "https://example.org/ash#me";
const initial: SharingState = {
  people: [
    { webId: ROWAN, name: "Rowan Vale", role: "owner" },
    { webId: ASH, name: "Ash Reed", role: "viewer" },
    { webId: "https://example.org/nameless#me", role: "viewer" },
  ],
  general: { mode: "restricted" },
  canManage: true,
};
const url = "https://example.org/storage/notes";
const defaults = (adapter = new MemorySharingAdapter(initial, 0)): ShareDialogProps => ({
  open: true,
  onOpenChange: vi.fn(),
  adapter,
  caps,
  url,
  name: "Project notes",
  kind: "document",
  suiteHref: "https://suite.example/docs/d/notes",
});
beforeEach(() => {
  display.accountIds = false;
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
  cleanup();
  vi.restoreAllMocks();
});
async function loaded() {
  await screen.findByRole("heading", { name: "People with access" });
  return screen.getByRole("dialog");
}
function chooseRole(row: string, option: string) {
  const select = within(screen.getByRole("listitem", { name: row })).getByRole("combobox");
  select.focus();
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: option }));
}

it("holds the dialog open while a save is in flight, then lets Done close it", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  const write = adapter.setPerson.bind(adapter);
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(async (...args) => {
    await pending.promise;
    return write(...args);
  });
  const onOpenChange = vi.fn();
  render(h(ShareDialog, { ...defaults(adapter), onOpenChange }));
  await loaded();
  chooseRole("Ash Reed", "Editor");
  const done = screen.getByRole("button", { name: "Done" }) as HTMLButtonElement;
  await waitFor(() => expect(done.disabled).toBe(true));
  // Escape (and an outside click) reach onOpenChange(false) through Radix: both are ignored.
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(done);
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(() => pending.resolve());
  await waitFor(() => expect(done.disabled).toBe(false));
  fireEvent.click(done);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("announces Saved politely, reports every grant change and keeps focus in the dialog", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const onSaved = vi.fn();
  render(h(ShareDialog, { ...defaults(adapter), onSaved }));
  await loaded();
  const status = () =>
    screen.getAllByRole("status").find((element) => element.textContent === "Saved");
  expect(status()).toBeUndefined();

  chooseRole("Ash Reed", "Editor");
  await waitFor(() => expect(status()).toBeTruthy());
  expect(status()?.getAttribute("role")).toBe("status");
  expect(onSaved).toHaveBeenLastCalledWith({ url, change: "people" });

  // Removing the row removes the focused control: focus lands on the list heading.
  chooseRole("Ash Reed", "Remove access");
  await waitFor(() => expect(screen.queryByRole("listitem", { name: "Ash Reed" })).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "People with access" }),
    ),
  );
  expect(onSaved).toHaveBeenCalledTimes(2);

  fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), {
    key: "ArrowDown",
  });
  fireEvent.click(screen.getByRole("option", { name: "Anyone with the link" }));
  await waitFor(() => expect(onSaved).toHaveBeenLastCalledWith({ url, change: "general" }));
});

it("returns focus to the row's control when the save leaves focus nowhere", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  const write = adapter.setPerson.bind(adapter);
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(async (...args) => {
    await pending.promise;
    return write(...args);
  });
  render(h(ShareDialog, defaults(adapter)));
  await loaded();
  chooseRole("Ash Reed", "Editor");
  // A browser drops focus from a control that becomes disabled.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Done" })).toHaveProperty("disabled", true),
  );
  (document.activeElement as HTMLElement | null)?.blur();
  await act(() => pending.resolve());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(screen.getByRole("listitem", { name: "Ash Reed" })).getByRole("combobox"),
    ),
  );
});

it("reports a partial add and a failed write without a reload as changed", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const onSaved = vi.fn();
  const load = adapter.load.bind(adapter);
  render(h(ShareDialog, { ...defaults(adapter), onSaved }));
  await loaded();
  // The write lands, the confirming reload fails: listings must still refresh.
  vi.spyOn(adapter, "load").mockRejectedValueOnce(new Error("offline")).mockImplementation(load);
  chooseRole("Ash Reed", "Editor");
  await screen.findByRole("alert");
  expect(onSaved).toHaveBeenCalledWith({ url, change: "people" });
  expect(screen.getAllByRole("status").some((element) => element.textContent === "Saved")).toBe(
    false,
  );
});

it("does not report a rejected write", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const onSaved = vi.fn();
  render(h(ShareDialog, { ...defaults(adapter), onSaved }));
  await loaded();
  adapter.failNext("network");
  chooseRole("Ash Reed", "Editor");
  await screen.findByRole("alert");
  expect(onSaved).not.toHaveBeenCalled();
});

it("marks the signed-in account's row as (you)", async () => {
  render(h(ShareDialog, { ...defaults(), selfWebId: ROWAN }));
  await loaded();
  const row = screen.getByRole("listitem", { name: "Rowan Vale (you)" });
  expect(within(row).getByText(/Rowan Vale/).textContent).toBe("Rowan Vale (you)");
  expect(screen.getByRole("listitem", { name: "Ash Reed" })).toBeTruthy();
});

it("shows the full Account ID only when the preference is on, a short address otherwise", async () => {
  function Harness() {
    const [open, onOpenChange] = useState(true);
    return h(ShareDialog, { ...defaults(), open, onOpenChange });
  }
  const view = render(h(Harness));
  await loaded();
  expect(screen.queryByText(`Account ID: ${ASH}`)).toBeNull();
  // Named rows keep a secondary line (02 §6) so same-named people stay distinguishable.
  expect(screen.getAllByText("example.org/ash").length).toBeGreaterThan(0);
  // A nameless row still shows its WebID, as its name.
  expect(screen.getByRole("listitem", { name: "https://example.org/nameless#me" })).toBeTruthy();
  expect(screen.queryByText("Account ID: https://example.org/nameless#me")).toBeNull();
  // Hover still reveals the identifier.
  expect(screen.getByText("Ash Reed").getAttribute("title")).toBe(ASH);
  view.unmount();
  display.accountIds = true;
  render(h(Harness));
  await loaded();
  expect(screen.getByText(`Account ID: ${ASH}`)).toBeTruthy();
});

it("shows an actor's Account ID in the notifications tray only when the preference is on", () => {
  const item = {
    id: "n1",
    kind: "shared" as const,
    title: "Rowan Vale shared Budget",
    read: false,
    createdAt: new Date(UNDATED),
    actor: { name: "Rowan Vale", webId: ROWAN },
  };
  const props = {
    item,
    onMarkRead: vi.fn(),
    onDismiss: vi.fn(),
    onDecide: vi.fn(),
    onOpenSync: vi.fn(),
  };
  const tree = () =>
    h(CapabilityProvider, {
      capabilities: { grantExpiry: true, liveUpdates: true },
      children: h("ul", {}, h(NotificationItem, props as never)),
    });
  const view = render(tree());
  expect(document.body.textContent).not.toContain(ROWAN);
  display.accountIds = true;
  view.rerender(tree());
  expect(document.body.textContent).toContain(`Rowan Vale, Account ID: ${ROWAN}`);
});

// AUTHORED-BY Claude Opus 5.6
it("names people whose related access is behind, and gives it back only when asked", async () => {
  const adapter = new MemorySharingAdapter(
    { ...initial, behind: { people: [ASH], resource: "the project's tasks" } },
    0,
  );
  const matchAccess = vi.fn(async () => {});
  render(h(ShareDialog, defaults(Object.assign(adapter, { matchAccess }))));
  await loaded();
  screen.getByText(/^Ash Reed has less access to the project's tasks than shown here\./);
  expect(matchAccess).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Give the access shown" }));
  await waitFor(() => expect(matchAccess).toHaveBeenCalledExactlyOnceWith(url, [ASH]));
});

it("moves on to the new person after adding them, with the people list closed", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  render(h(ShareDialog, defaults(adapter)));
  await loaded();
  const picker = screen.getByRole("combobox", { name: "Add people" });
  picker.focus();
  fireEvent.change(picker, { target: { value: "https://example.org/sage#me" } });
  fireEvent.keyDown(picker, { key: "Enter" });
  const add = screen.getByRole("button", { name: "Share" });
  add.focus();
  fireEvent.click(add);
  await waitFor(() =>
    expect(
      document.activeElement?.closest("[data-share-row]")?.getAttribute("data-share-row"),
    ).toBe("https://example.org/sage#me"),
  );
  expect(picker.getAttribute("aria-expanded")).toBe("false");
});

it.each([
  true,
  false,
])("opens one phone sheet, keeps the draft and focus, and rechecks the next opening (initially open %s)", async (open) => {
  let phone = open;
  const media = () => ({ matches: phone, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("matchMedia", media);
  vi.spyOn(window, "matchMedia").mockImplementation(media as never);
  const adapter = new MemorySharingAdapter(initial, 0);
  const load = vi.spyOn(adapter, "load");
  const props = defaults(adapter);
  // The outer Sheet or Dialog registers with Back even if its portal hasn't
  // displayed the form yet. A second registration can take focus off the form.
  const closeLayer = vi.fn();
  const openLayer = vi.fn(() => closeLayer);
  const show = (open: boolean) =>
    h(BackLayerProvider, { value: openLayer }, h(ShareDialog, { ...props, open }));
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  try {
    const view = render(show(open));
    if (!open) {
      expect(load).not.toHaveBeenCalled();
      phone = true;
      view.rerender(show(true));
    }
    const dialog = await loaded();
    expect(dialog.getAttribute("data-slot")).toBe("sheet-content");
    expect(openLayer).toHaveBeenCalledTimes(1);
    expect(closeLayer).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(dialog.querySelector("[data-share-title]"));
    const input = within(dialog).getByRole("combobox", { name: "Add people" });
    input.focus();
    fireEvent.change(input, { target: { value: "unfinished name" } });
    phone = false;
    view.rerender(show(true));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(document.activeElement).toBe(input);
    expect(input).toHaveProperty("value", "unfinished name");
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: "" } });
    view.rerender(show(false));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(closeLayer).toHaveBeenCalledTimes(1);
    view.rerender(show(true));
    const desktop = await loaded();
    expect(desktop.getAttribute("data-slot")).toBe("dialog-content");
    expect(openLayer).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(
      within(desktop).getByRole("combobox", { name: "Add people" }),
    );
  } finally {
    opener.remove();
  }
});

it("closes on Back on a phone, but not while a save is under way", async () => {
  const phone = vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("matchMedia", phone);
  vi.spyOn(window, "matchMedia").mockImplementation(phone as never);
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  const write = adapter.setPerson.bind(adapter);
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(async (...args) => {
    await pending.promise;
    return write(...args);
  });
  const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  function Host() {
    const [open, onOpenChange] = useState(true);
    return h(ShareDialog, { ...defaults(adapter), open, onOpenChange });
  }
  // The Share button was pressed on this page.
  watchLayers();
  document.body.click();
  render(h(BackLayerProvider, { value: openSharedLayer }, h(Host)));
  await loaded();
  await wait();
  chooseRole("Ash Reed", "Editor");
  const done = screen.getByRole("button", { name: "Done" }) as HTMLButtonElement;
  await waitFor(() => expect(done.disabled).toBe(true));
  // The menu of roles has left the history too.
  await wait();
  window.history.back();
  await wait();
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(() => pending.resolve());
  await waitFor(() => expect(done.disabled).toBe(false));
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
