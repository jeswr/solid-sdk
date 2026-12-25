// AUTHORED-BY Codex GPT-6.1-Sol
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h } from "./drive-ui-dom";

// The tray links are the shell's, which navigate through the app router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/home",
}));

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor, within } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const axe = requireUi(
  "axe-core",
) as typeof import("../../../packages/suite-ui/node_modules/axe-core");

import { CapabilityProvider } from "@jeswr/suite-ui/sync";
import { UNDATED } from "../src/shell/lib/notifications-model";
import { createDemoNotificationSource } from "../src/shell/notifications/demo-source";
import { NotificationsBell } from "../src/shell/notifications/notifications-bell";
import { NotificationsTray } from "../src/shell/notifications/notifications-tray";
import { NotificationSessionProvider } from "../src/shell/notifications/provider";

// The phone bell is a shell link, which moves between apps through the router.
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn() }),
}));

beforeEach(() => {
  // Dismissals are kept on the device, so each test starts without any.
  localStorage.clear();
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("HTMLSelectElement", window.HTMLSelectElement);
  vi.stubGlobal("HTMLOptionElement", window.HTMLOptionElement);
  vi.stubGlobal("DocumentFragment", window.DocumentFragment);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(cleanup);
async function accessible() {
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    result.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
}
function tray(expiry = true, failDecision = false) {
  const demo = createDemoNotificationSource();
  let failed = false;
  const decider = {
    async decide(...args: Parameters<typeof demo.decide>) {
      if (failDecision && !failed) {
        failed = true;
        throw new Error("Offline");
      }
      await demo.decide(...args);
    },
  };
  render(
    h(CapabilityProvider, {
      capabilities: { grantExpiry: expiry, liveUpdates: true },
      children: h(NotificationSessionProvider, {
        accountId: "ui-fixture",
        sources: [demo],
        decider,
        liveUpdates: true,
        children: h("main", {
          children: [
            h("h1", { key: "title", children: "Notification fixture" }),
            h(NotificationsBell, { key: "bell", mobile: true }),
            h(NotificationsTray, { key: "tray" }),
          ],
        }),
      }),
    }),
  );
}
it("groups, approves Editor with retry, clears the badge, dismisses all and has no serious axe issues", async () => {
  tray(true, true);
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "Notifications, 4 unread" })).toBeTruthy(),
  );
  expect(screen.getByRole("region", { name: "Today" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Earlier" })).toBeTruthy();
  await accessible();
  const request = screen
    .getAllByRole("listitem")
    .find((row) => row.textContent?.includes("Rowan Vale"));
  if (!request) throw new Error("Request row missing");
  const row = within(request);
  fireEvent(
    row.getByRole("combobox", { name: /^Role for / }),
    Object.assign(new MouseEvent("pointerdown", { bubbles: true, button: 0 }), {
      pointerType: "mouse",
    }),
  );
  fireEvent.click(await screen.findByRole("option", { name: "Editor" }));
  fireEvent.click(row.getByRole("radio", { name: "1 day" }));
  fireEvent.click(row.getByRole("button", { name: /^Approve/ }));
  await row.findByRole("alert");
  await accessible();
  fireEvent.click(row.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(row.getByRole("status").textContent).toBe("Approved for Editor"));
  fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
  await screen.findByRole("link", { name: "Notifications, 0 unread" });
  expect(screen.queryByRole("status", { name: /unread$/ })).toBeNull();
  for (const dismiss of screen.getAllByRole("button", { name: /^Dismiss / }))
    fireEvent.click(dismiss);
  await screen.findByText("You're all caught up");
  await accessible();
});
// AUTHORED-BY Claude Opus 5.6
it("leaves the Escape that closes the panel to the panel, and the phone's badge on the screen", async () => {
  tray();
  const [dismiss] = await screen.findAllByRole("button", { name: /^Dismiss / });
  fireEvent.keyDown(document.body, { key: "Tab" });
  await act(() => dismiss?.focus());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(document.activeElement).toBe(dismiss);
  expect(screen.queryByRole("tooltip")).toBeNull();
  const css = readFileSync("src/shell/notifications/notifications.module.css", "utf8");
  expect(css).toMatch(/\.mobileBell \.badge \{\s*inset-block-start: 0;/);
});
it("explains unsupported expiry, disables duration choices and confirms denial inline", async () => {
  tray(false);
  await screen.findByText("Not available on this storage");
  await accessible();
  for (const radio of screen.getAllByRole("radio"))
    expect((radio as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /^Deny/ }));
  await screen.findByText("Denied", { exact: true });
  expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
});
// AUTHORED-BY Claude Opus 5.5
it("shows no time for an undated inbox notification", async () => {
  const at = new Date("2026-11-10T09:30:00Z");
  const source = {
    id: "fixture",
    list: async () => [
      {
        id: "https://pod.example/inbox/a",
        kind: "system" as const,
        title: "Undated",
        createdAt: new Date(UNDATED),
        read: false,
      },
      {
        id: "https://pod.example/inbox/b",
        kind: "system" as const,
        title: "Dated",
        createdAt: at,
        read: false,
      },
    ],
  };
  render(
    h(CapabilityProvider, {
      capabilities: {},
      children: h(NotificationSessionProvider, {
        accountId: "ui-undated",
        sources: [source],
        children: h(NotificationsTray, {}),
      }),
    }),
  );
  const undated = (await screen.findByText("Undated")).closest("li");
  const dated = screen.getByText("Dated").closest("li");
  expect(undated?.querySelector("time")).toBeNull();
  expect(dated?.querySelector("time")?.getAttribute("dateTime")).toBe(at.toISOString());
});

it("offers Open for every notification with a link, and no action for one without", async () => {
  const base = { createdAt: new Date(), read: false };
  const items = [
    {
      ...base,
      id: "legacy",
      kind: "system" as const,
      title: "Your legacy plan needs attention",
      href: "/settings/legacy",
    },
    { ...base, id: "unknown", kind: "system" as const, title: "New inbox notification" },
    { ...base, id: "comment", kind: "comment" as const, title: "A comment" },
  ];
  render(
    h(CapabilityProvider, {
      capabilities: {},
      children: h(NotificationSessionProvider, {
        accountId: "ui-links",
        sources: [{ id: "fixture", list: async () => items }],
        children: h(NotificationsBell, {}),
      }),
    }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Notifications, 3 unread" }));
  // The popover has no size here, so roles inside it count as hidden.
  const open = await screen.findByText("Open", { selector: "a" });
  expect(open.textContent).toBe("Open Your legacy plan needs attention");
  expect(open.getAttribute("href")).toBe("/settings/legacy");
  expect(screen.queryByText("Reload")).toBeNull();
  expect(screen.getAllByRole("link", { hidden: true })).toHaveLength(1);
  // Following it moves inside the suite, so the panel has to close itself.
  open.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(open);
  await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
  expect(screen.getByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();
});

// AUTHORED-BY Claude Opus 5.6
type Source = import("../src/shell/lib/notifications-model").NotificationSource;
function renderSource(source: Source) {
  render(
    h(CapabilityProvider, {
      capabilities: {},
      children: h(NotificationSessionProvider, {
        accountId: "ui-older",
        sources: [source],
        children: h("main", {
          children: [h("h1", { key: "t", children: "T" }), h(NotificationsTray, { key: "tray" })],
        }),
      }),
    }),
  );
}
const row = (index: number) => ({
  id: `n${index}`,
  kind: "comment" as const,
  title: `Comment ${index}`,
  createdAt: new Date(Date.now() - index * 86_400_000),
  read: true,
});
async function openClear() {
  fireEvent.keyDown(await screen.findByRole("button", { name: "Notification options" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Clear old notifications" }));
  return screen.findByRole("alertdialog", { name: "Clear old notifications" });
}

it("says older notifications aren't shown, and shows them (sst-8db7)", async () => {
  let shown = 1;
  renderSource({
    id: "fixture",
    list: async () => [row(1), row(2)].slice(0, shown),
    older: () => (shown < 2 ? { more: true, overflowing: false } : undefined),
    showOlder: () => {
      shown = 2;
    },
  });
  await screen.findByText("Older notifications aren't shown.");
  await accessible();
  expect(screen.queryByRole("button", { name: "Notification options" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show older" }));
  await screen.findByText("Comment 2");
  await screen.findByText("1 older notification added.");
  expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
});

it("clears old notifications only after saying how many go and what stays (sst-7d21)", async () => {
  const clear = vi.fn(async (urls: readonly string[]) => ({
    cleared: urls.slice(1),
    kept: urls.slice(0, 1),
  }));
  let full = true;
  renderSource({
    id: "fixture",
    list: async () => [row(1)],
    older: () => (full ? { more: false, overflowing: true } : undefined),
    cleaner: {
      find: async () => ({ urls: full ? ["a", "b", "c"] : [], truncated: full }),
      clear: async (urls) => {
        full = false;
        return clear(urls);
      },
    },
  });
  await screen.findByText(/^You have too many notifications/);
  const dialog = await openClear();
  await within(dialog).findByText("3 notifications will be deleted. This can't be undone.");
  expect(dialog.textContent).toMatch(/Access requests, invitations and notices .* are kept/);
  await accessible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(clear).not.toHaveBeenCalled();
  const again = await openClear();
  fireEvent.click(await within(again).findByRole("button", { name: "Delete 3 notifications" }));
  await within(again).findByText(
    "2 notifications deleted. 1 notification couldn't be deleted. Try again later. There may be more to clear.",
  );
  fireEvent.click(within(again).getByRole("button", { name: "Look for more" }));
  await within(again).findByText("There are no old notifications to clear.");
  expect(within(again).queryByRole("button", { name: /^Delete/ })).toBeNull();
  fireEvent.click(within(again).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByText(/^You have too many/)).toBeNull());
});

it("says when old notifications can't be looked up or deleted, and tries again", async () => {
  const find = vi
    .fn<NonNullable<Source["cleaner"]>["find"]>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ urls: ["a"], truncated: false });
  renderSource({
    id: "fixture",
    list: async () => [],
    cleaner: { find, clear: vi.fn().mockRejectedValue(new Error("offline")) },
  });
  const dialog = await openClear();
  await within(dialog).findByRole("alert");
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  fireEvent.click(await within(dialog).findByRole("button", { name: "Delete 1 notification" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain("Couldn't reach");
});

it("shows what would be deleted when it was not read on this device", async () => {
  const old = { ...row(100), title: "Alex assigned you 'Book the hall'", read: false };
  let items = [row(1), old];
  renderSource({
    id: "fixture",
    list: async () => items,
    older: () => (items.length > 1 ? { more: false, overflowing: true } : undefined),
    cleaner: {
      find: async (accepts) => ({ urls: [old.id].filter(accepts), truncated: false }),
      clear: async (urls) => {
        items = items.filter(({ id }) => !urls.includes(id));
        return { cleared: [...urls], kept: [] };
      },
    },
  });
  await screen.findByText(/^You have too many notifications/);
  const dialog = await openClear();
  await within(dialog).findByText(
    "You haven't read this notification on this device. Delete it? This can't be undone.",
  );
  const list = within(dialog).getByRole("region", { name: "Notifications to delete" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list.textContent).toContain("Alex assigned you 'Book the hall'");
  await accessible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete 1 notification" }));
  await within(dialog).findByText("1 notification deleted.");
  expect(within(dialog).queryByRole("region")).toBeNull();
  await waitFor(() => expect(screen.queryByText(/^You have too many/)).toBeNull());
});

it("offers to look further when no old notification has turned up yet", async () => {
  let shown = 1;
  const items = [
    ...Array.from({ length: 11 }, (_, index) => ({ ...row(index), id: `r${index}` })),
    { ...row(100), id: "old-1", read: false },
    { ...row(101), id: "old-2", read: false },
  ];
  renderSource({
    id: "fixture",
    list: async () => items.slice(0, shown),
    older: () => (shown < items.length ? { more: true, overflowing: false } : undefined),
    showOlder: () => {
      shown += 1;
    },
    cleaner: {
      find: async (accepts) => ({ urls: ["old-1", "old-2"].filter(accepts), truncated: false }),
      clear: vi.fn(),
    },
  });
  const dialog = await openClear();
  await within(dialog).findByText("None found yet. There are older notifications to look through.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Look for more" }));
  await within(dialog).findByText(
    "You haven't read these 2 notifications on this device. Delete them? This can't be undone.",
  );
});
