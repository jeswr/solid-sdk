// AUTHORED-BY Codex GPT-6.1-Sol
import { createRequire } from "node:module";
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, render, fireEvent, screen } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const state = vi.hoisted(() => ({
  pathname: "/tasks/today",
  account: { id: "alice", webId: "https://alice.example/me" } as {
    id: string;
    webId: string;
  } | null,
  status: "ready",
  live: true,
  version: 1,
  notify: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({
    active: state.account,
    status: state.status,
    sessionVersion: state.version,
    isActiveAccount: (id: string, version?: number) =>
      state.live &&
      id === state.account?.id &&
      state.status === "ready" &&
      (version === undefined || version === state.version),
  }),
}));
vi.mock("@jeswr/suite-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/suite-ui")>()),
  toast: state.notify,
}));

import { ShortcutsProvider, useRegisteredShortcuts } from "../src/shell/shortcuts/provider";
import { UndoProvider, undoScope, useUndo } from "../src/shell/undo/provider";
import { UndoShortcuts } from "../src/shell/undo/shortcuts";

let actions: ReturnType<typeof useUndo>;
let registered: ReturnType<typeof useRegisteredShortcuts>;
function Probe() {
  actions = useUndo();
  registered = useRegisteredShortcuts();
  const [draft, setDraft] = useState("");
  return h("input", {
    "aria-label": "draft",
    value: draft,
    onChange: (e) => setDraft(e.currentTarget.value),
  });
}
const tree = (platform = "Linux") =>
  h(UndoProvider, {
    children: h(ShortcutsProvider, {
      platform,
      children: [h(UndoShortcuts, { key: "keys" }), h(Probe, { key: "probe" })],
    }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  state.pathname = "/tasks/today";
  state.account = { id: "alice", webId: "https://alice.example/me" };
  state.status = "ready";
  state.live = true;
  state.version = 1;
  let id = 0;
  state.notify.mockImplementation(() => ++id);
  state.notify.success.mockImplementation(() => ++id);
  state.notify.error.mockImplementation(() => ++id);
});
afterEach(cleanup);
const keyboard = async (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", {
    key: "z",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
};
it.each([
  [null, "home"],
  ["/", "home"],
  ["/tasks/today", "tasks"],
  ["/drive/my/folder", "drive"],
  ["/notifications", "notifications"],
])("derives scope for %s", (path, scope) => {
  expect(undoScope(path)).toBe(scope);
});
it("corrects the message of a change that ended differently, and takes back one that failed", async () => {
  render(tree());
  const undo = vi.fn(async () => {});
  const partly = actions.push({ label: "Deleted 3 photos", undo });
  const shown = state.notify.mock.results[0]?.value;
  actions.amend(partly, "Deleted 2 of 3 photos");
  expect(state.notify).toHaveBeenLastCalledWith(
    "Deleted 2 of 3 photos",
    expect.objectContaining({ id: shown, action: expect.objectContaining({ label: "Undo" }) }),
  );
  const failed = actions.push({ label: "Deleted a photo", undo });
  const last = state.notify.mock.results.at(-1)?.value;
  actions.amend(failed, undefined);
  expect(state.notify.dismiss).toHaveBeenCalledExactlyOnceWith(last);
  await act(async () => {
    await actions.undo();
  });
  expect(undo).toHaveBeenCalledOnce();
  expect(state.notify.success).toHaveBeenCalledWith(
    "Undone: Deleted 2 of 3 photos",
    expect.any(Object),
  );
  // Undone already, so there is nothing left to correct.
  const calls = state.notify.mock.calls.length;
  actions.amend(partly, "Late");
  expect(state.notify).toHaveBeenCalledTimes(calls);
});
it("leaves a message that has gone by itself", () => {
  render(tree());
  const id = actions.push({ label: "Deleted 3 photos", undo: async () => {} });
  state.notify.mock.calls[0]?.[1].onAutoClose();
  actions.amend(id, "Deleted 2 of 3 photos");
  expect(state.notify).toHaveBeenCalledOnce();
  expect(actions.canUndo()).toBe(true);
});
it("scopes actions by route, targets toast IDs, and registers settings commands", async () => {
  const view = render(tree());
  const first = vi.fn(async () => {}),
    second = vi.fn(async () => {}),
    redo = vi.fn(async () => {});
  actions.push({ label: "Task completed", undo: first, redo });
  actions.push({ label: "Another task", undo: second });
  expect(state.notify).toHaveBeenCalledWith(
    "Task completed",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  const action = state.notify.mock.calls[0]?.[1].action;
  state.pathname = "/drive/my";
  view.rerender(tree());
  expect(await actions.undo()).toEqual({ status: "nothing" });
  await act(async () => {
    action.onClick();
  });
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  expect(state.notify.success).toHaveBeenCalledWith("Undone: Task completed", expect.any(Object));
  state.pathname = "/tasks/inbox";
  view.rerender(tree());
  await actions.redo();
  expect(redo).toHaveBeenCalledOnce();
  expect(registered).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "global.undo", keys: "Cmd/Ctrl+Z" }),
      expect.objectContaining({ id: "global.redo", keys: "Cmd/Ctrl+Shift+Z" }),
    ]),
  );
});
it.each([
  "Linux",
  "MacIntel",
])("handles undo/redo on %s with native text undo preserved", async (platform) => {
  render(tree(platform));
  const undo = vi.fn(async () => {}),
    redo = vi.fn(async () => {});
  actions.push({ label: "Changed", undo, redo });
  const modifier = platform === "Linux" ? { ctrlKey: true } : { metaKey: true };
  for (const tag of ["input", "textarea", "select", "div"]) {
    const element = document.createElement(tag);
    if (tag === "div") element.setAttribute("contenteditable", "true");
    const target = tag === "div" ? element.appendChild(document.createElement("span")) : element;
    document.body.appendChild(element);
    expect((await keyboard(target, modifier)).defaultPrevented).toBe(false);
    expect((await keyboard(target, { ...modifier, shiftKey: true })).defaultPrevented).toBe(false);
    element.remove();
  }
  expect(undo).not.toHaveBeenCalled();
  expect((await keyboard(document.body, modifier)).defaultPrevented).toBe(true);
  expect(undo).toHaveBeenCalledOnce();
  await keyboard(document.body, { ...modifier, shiftKey: true });
  expect(redo).toHaveBeenCalledOnce();
  await keyboard(document.body, { ...modifier, altKey: true });
  await keyboard(document.body, { ...modifier, repeat: true });
  await keyboard(document.body, { ...modifier, isComposing: true });
  expect(undo).toHaveBeenCalledOnce();
});
it.each([
  "switch",
  "sign-out",
  "expiry",
  "webid",
])("clears history, aborts pending work, retires toast actions and preserves children on %s", async (change) => {
  const view = render(tree());
  const wait = deferred<void>();
  const undo = vi.fn((_signal: AbortSignal) => wait.promise);
  actions.push({ label: "Private change", undo, redo: async () => {} });
  const retained = actions;
  const toastAction = state.notify.mock.calls[0]?.[1].action;
  const pending = actions.undo();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "unsaved" } });
  if (change === "switch") state.account = { id: "bob", webId: "https://bob.example/me" };
  if (change === "sign-out") {
    state.account = null;
    state.status = "signed-out";
  }
  if (change === "expiry") state.status = "expired";
  if (change === "webid") state.account = { id: "alice", webId: "https://changed.example/me" };
  view.rerender(tree());
  expect(undo.mock.calls[0]?.[0].aborted).toBe(true);
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("unsaved");
  expect(state.notify.dismiss).toHaveBeenCalled();
  expect(retained.push({ label: "stale", undo: async () => {} })).toBe("");
  await act(async () => {
    toastAction.onClick();
    wait.resolve();
    await pending;
  });
  expect(undo).toHaveBeenCalledOnce();
  expect(state.notify.success).not.toHaveBeenCalled();
  state.account = { id: "alice", webId: "https://alice.example/me" };
  state.status = "ready";
  view.rerender(tree());
  expect(await actions.undo()).toEqual({ status: "nothing" });
  expect(await retained.undo()).toEqual({ status: "nothing" });
});
it("fences a live account change before render and reports short failures", async () => {
  render(tree());
  const undo = vi.fn(async () => {
    throw new Error("secret transport details");
  });
  actions.push({ label: "Changed", undo });
  state.live = false;
  expect(await actions.undo()).toEqual({ status: "nothing" });
  expect(undo).not.toHaveBeenCalled();
  state.live = true;
  expect((await actions.undo()).status).toBe("failed");
  expect(state.notify.error).toHaveBeenCalledWith("Couldn't undo this change.", expect.any(Object));
  actions.push({ label: "Expired", expiresAt: 0, undo });
  await act(async () => {
    state.notify.mock.calls.at(-1)?.[1].action.onClick();
  });
  expect(undo).toHaveBeenCalledOnce();
});
it("requires the shell provider", () => {
  expect(() => render(h(Probe))).toThrow("useUndo requires UndoProvider");
});

it("notification actions register their label and inverse with the shared shell stack", async () => {
  const { NotificationSessionProvider, useNotifications } = await import(
    "../src/shell/notifications/provider"
  );
  const { createDemoNotificationSource } = await import("../src/shell/notifications/demo-source");
  let notifications!: ReturnType<typeof useNotifications>;
  function NotificationsProbe() {
    notifications = useNotifications();
    actions = useUndo();
    return null;
  }
  render(
    h(UndoProvider, {
      children: h(NotificationSessionProvider, {
        accountId: "alice",
        sources: [createDemoNotificationSource()],
        children: h(NotificationsProbe),
      }),
    }),
  );
  await act(async () => {
    await notifications.refresh();
  });
  const previous = notifications.items;
  const first = previous[0];
  if (!first) throw new Error("Expected a notification");
  await act(async () => {
    notifications.dismiss(first.id);
  });
  expect(state.notify).toHaveBeenLastCalledWith("Notification dismissed", expect.any(Object));
  expect(notifications.items).toHaveLength(previous.length - 1);
  await act(async () => {
    await actions.undo();
  });
  expect(notifications.items).toEqual(previous);
  await act(async () => {
    await notifications.markAllRead();
  });
  expect(state.notify).toHaveBeenLastCalledWith(
    "Marked 4 notifications as read",
    expect.any(Object),
  );
  await act(async () => {
    await actions.undo();
  });
  expect(notifications.items).toEqual(previous);
});

it("F2: leaves Ctrl/Cmd+Z alone when this scope and the shell scope have nothing to undo or redo", async () => {
  const view = render(tree());
  expect((await keyboard(document.body, { ctrlKey: true })).defaultPrevented).toBe(false);
  expect((await keyboard(document.body, { ctrlKey: true, shiftKey: true })).defaultPrevented).toBe(
    false,
  );
  // Another app's history is not this route's to consume.
  actions.push({ label: "Task", undo: vi.fn(async () => {}) });
  state.pathname = "/drive";
  view.rerender(tree());
  expect((await keyboard(document.body, { ctrlKey: true })).defaultPrevented).toBe(false);
  // Redo is only claimed once something was undone.
  state.pathname = "/tasks";
  view.rerender(tree());
  expect((await keyboard(document.body, { ctrlKey: true, shiftKey: true })).defaultPrevented).toBe(
    false,
  );
});
it("F2: skips events another handler already claimed, so one press is one undo", async () => {
  render(tree());
  const undo = vi.fn(async () => {});
  actions.push({ label: "Changed", undo });
  const claim = (event: KeyboardEvent) => event.preventDefault();
  document.addEventListener("keydown", claim, true);
  try {
    await keyboard(document.body, { ctrlKey: true });
  } finally {
    document.removeEventListener("keydown", claim, true);
  }
  expect(undo).not.toHaveBeenCalled();
  await keyboard(document.body, { ctrlKey: true });
  expect(undo).toHaveBeenCalledOnce();
});
it("F2: surfaces with their own undo keep the key, even with shell history", async () => {
  render(tree());
  const undo = vi.fn(async () => {});
  actions.push({ label: "Changed", undo });
  const surface = document.createElement("div");
  surface.setAttribute("data-undo-scope", "native");
  const button = surface.appendChild(document.createElement("button"));
  document.body.appendChild(surface);
  button.focus();
  expect((await keyboard(button, { ctrlKey: true })).defaultPrevented).toBe(false);
  expect(undo).not.toHaveBeenCalled();
  // B4: with nothing focused, a page that shows such a surface still keeps the key.
  button.blur();
  expect((await keyboard(document.body, { ctrlKey: true })).defaultPrevented).toBe(false);
  expect(undo).not.toHaveBeenCalled();
  // Focus in shell chrome outside the surface is the shell's.
  const chrome = document.body.appendChild(document.createElement("button"));
  chrome.focus();
  expect((await keyboard(chrome, { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(undo).toHaveBeenCalledOnce();
  chrome.remove();
  actions.push({ label: "Changed again", undo });
  surface.remove();
  expect((await keyboard(document.body, { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(undo).toHaveBeenCalledTimes(2);
});
it("F1/F9: shell-scope entries undo from any route, name what was undone, and dismiss their own toast", async () => {
  let shell!: ReturnType<typeof useUndo>;
  function ShellProbe() {
    shell = useUndo();
    return null;
  }
  const view = render(
    h(UndoProvider, {
      children: h(ShortcutsProvider, {
        platform: "Linux",
        children: [h(UndoShortcuts, { key: "keys" }), h(ShellProbe, { key: "probe" })],
      }),
    }),
  );
  const undo = vi.fn(async () => {});
  shell.pushShell({ label: "Notification dismissed", undo, redo: vi.fn(async () => {}) });
  const toastId = state.notify.mock.results.at(-1)?.value;
  state.pathname = "/drive/files";
  view.rerender(
    h(UndoProvider, {
      children: h(ShortcutsProvider, {
        platform: "Linux",
        children: [h(UndoShortcuts, { key: "keys" }), h(ShellProbe, { key: "probe" })],
      }),
    }),
  );
  expect((await keyboard(document.body, { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(undo).toHaveBeenCalledOnce();
  expect(state.notify.success).toHaveBeenCalledWith(
    "Undone: Notification dismissed",
    expect.any(Object),
  );
  expect(state.notify.dismiss).toHaveBeenCalledWith(toastId);
  await keyboard(document.body, { ctrlKey: true, shiftKey: true });
  expect(state.notify.success).toHaveBeenLastCalledWith(
    "Redone: Notification dismissed",
    expect.any(Object),
  );
});
it("F5: a same-account session replacement clears history and retires old actions", async () => {
  const view = render(tree());
  const undo = vi.fn(async () => {});
  actions.push({ label: "Old session", undo });
  const retained = actions;
  state.version = 2;
  view.rerender(tree());
  expect(await retained.undo()).toEqual({ status: "nothing" });
  expect(await actions.undo()).toEqual({ status: "nothing" });
  expect(undo).not.toHaveBeenCalled();
});
it("F3: a retryable failure keeps the entry so the next press can try again", async () => {
  const { RetryableUndoError } = await import("../src/shell/notifications/controller");
  render(tree());
  let attempts = 0;
  const undo = vi.fn(async () => {
    if (++attempts === 1) throw new RetryableUndoError("offline");
  });
  actions.push({ label: "Retry me", undo });
  expect((await actions.undo()).status).toBe("failed");
  expect(state.notify.error).toHaveBeenCalledWith(
    "Couldn't undo this change. Try again.",
    expect.any(Object),
  );
  expect((await actions.undo()).status).toBe("done");
  expect(undo).toHaveBeenCalledTimes(2);
});
it("B1: UndoShortcuts renders nothing without an UndoProvider", () => {
  expect(() =>
    render(h(ShortcutsProvider, { platform: "Linux", children: h(UndoShortcuts) })),
  ).not.toThrow();
});

describe("messages that offer Undo without filing it", () => {
  const message = (label: string, index: number, onUndo: () => void, attributes = "") => {
    const item = document.createElement("li");
    item.innerHTML = `<div data-title>${label}</div><button data-button>Undo</button>`;
    item.dataset.sonnerToast = "";
    item.dataset.index = String(index);
    if (attributes) item.setAttribute(attributes, "true");
    item.querySelector("button")?.addEventListener("click", onUndo);
    document.body.append(item);
    return item;
  };
  afterEach(() => {
    for (const item of document.querySelectorAll("[data-sonner-toast]")) item.remove();
  });
  it("Ctrl+Z presses the newest one and says so", async () => {
    render(tree());
    const [older, newest, leaving] = [vi.fn(), vi.fn(), vi.fn()];
    message("Deleted 'a'", 2, older);
    message("Deleted 'b'", 1, newest);
    message("Deleted 'c'", 0, leaving, "data-removed");
    const event = await keyboard(document.body, { key: "z", ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(newest).toHaveBeenCalledOnce();
    expect(older).not.toHaveBeenCalled();
    expect(leaving).not.toHaveBeenCalled();
    expect(state.notify).toHaveBeenCalledWith("Undoing: Deleted 'b'", { duration: 3_000 });
  });
  it("passes over a message that is older than the last change here, or only for its button", async () => {
    render(tree());
    const [older, access] = [vi.fn(), vi.fn()];
    message("Couldn't change access", 0, access).classList.add("suite-undo-button-only");
    await keyboard(document.body, { key: "z", ctrlKey: true });
    expect(access).not.toHaveBeenCalled();
    const item = message("Deleted 'a'", 1, older);
    const undone = vi.fn();
    act(() => {
      actions.push({ label: "Moved", undo: undone, redo: vi.fn() });
    });
    expect(item.dataset.undoOlder).toBe("");
    await keyboard(document.body, { key: "z", ctrlKey: true });
    expect(undone).toHaveBeenCalledOnce();
    expect(older).not.toHaveBeenCalled();
    // With that undone, the message is the last change left.
    await keyboard(document.body, { key: "z", ctrlKey: true });
    expect(older).toHaveBeenCalledOnce();
  });
  it("leaves the key to a text field", async () => {
    render(tree());
    const undo = vi.fn();
    message("Deleted 'a'", 0, undo);
    await keyboard(screen.getByLabelText("draft"), { key: "z", ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
  });
  it("lets the shell's own history speak for itself", async () => {
    render(tree());
    const undo = vi.fn();
    message("Archived", 0, undo).classList.add("suite-undo-history");
    await keyboard(document.body, { key: "z", ctrlKey: true });
    expect(undo).toHaveBeenCalledOnce();
    expect(state.notify).not.toHaveBeenCalled();
  });
});
