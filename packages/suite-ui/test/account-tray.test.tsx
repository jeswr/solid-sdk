// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import {
  AccountSwitcher,
  DirectionProvider,
  NotificationsTray,
  type TrayNotification,
} from "../src/index.js";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
const accounts = [
  { id: "a", name: "Ada", host: "pod.example" },
  { id: "b", name: "Bea" },
  { id: "c", name: "Cy" },
];

// These controls contain only visible text and decorative SVGs. Use the computed
// accessible name, including names derived from the DOM, instead of reading aria-label.
function expectLabelInName(button: HTMLElement) {
  const visible = button.textContent?.trim().replace(/\s+/g, " ") ?? "";
  expect(visible).not.toBe("");
  expect(
    screen.getByRole("button", {
      name: (name, element) => element === button && name.includes(visible),
    }),
  ).toBe(button);
}

it.each([
  "en",
  "ar",
] as const)("includes initials, account name and optional host in %s switcher names", (locale) => {
  const rtl = locale === "ar";
  const name = rtl ? "ليلى علي" : "Bea Jones";
  const { container } = render(
    <I18nProvider locale={locale}>
      <DirectionProvider dir={rtl ? "rtl" : "ltr"}>
        <AccountSwitcher
          open
          onOpenChange={vi.fn()}
          onSwitch={vi.fn()}
          currentId="a"
          accounts={[
            { id: "a", name: "Ada Lovelace" },
            { id: "b", name: "Bea" },
            { id: "c", name, host: "pod.example" },
          ]}
        />
      </DirectionProvider>
    </I18nProvider>,
  );
  const rows = within(screen.getByRole("list")).getAllByRole("button");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain("Bea");
  expect(rows[1]?.textContent).toContain(name);
  expect(rows[1]?.textContent).toContain("pod.example");
  for (const row of rows) expectLabelInName(row);
  const trigger = within(container).getByRole("button");
  expect(trigger.textContent).toBe("AL");
  expectLabelInName(trigger);
});

it("reports account intents without changing the active session; Escape returns to the account button", async () => {
  const user = userEvent.setup();
  const props = {
    accounts,
    currentId: "a",
    onCopyId: vi.fn(),
    onSwitch: vi.fn(),
    onRemove: vi.fn(),
    onAdd: vi.fn(),
    onSignOut: vi.fn(),
    onSignOutAll: vi.fn(),
  };
  function Demo() {
    const [open, onOpenChange] = useState(false);
    return <AccountSwitcher {...{ open, onOpenChange, ...props }} />;
  }
  render(<Demo />);
  const trigger = screen.getByRole("button", { name: "Account: Ada" });
  await user.tab();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "Account menu" })).toBeTruthy();
  expect(screen.getByText("stored at pod.example")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy Account ID" }));
  await user.keyboard("{Enter}{Tab}{ArrowDown}{Enter}");
  expect(props.onCopyId).toHaveBeenCalledExactlyOnceWith("a");
  expect(props.onSwitch).toHaveBeenCalledExactlyOnceWith("c");
  expect(trigger.getAttribute("aria-label")).toBe("Account: Ada");
  await user.click(screen.getByRole("button", { name: "Remove Bea" }));
  await user.click(screen.getByRole("button", { name: "Add another account" }));
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await user.click(screen.getByRole("button", { name: "Sign out of all accounts" }));
  expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("b");
  expect(props.onAdd).toHaveBeenCalledOnce();
  expect(props.onSignOut).toHaveBeenCalledExactlyOnceWith("a");
  expect(props.onSignOutAll).toHaveBeenCalledOnce();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

const notifications: TrayNotification[] = [
  { id: "b", group: "earlier", title: "Offer", href: "/offers" },
  {
    id: "a",
    group: "today",
    title: "Access request",
    unread: true,
    actions: [
      { id: "approve", label: "Approve" },
      { id: "deny", label: "Deny", disabled: true },
    ],
  },
];

it.each([
  ["ar", 1, "1", "إشعار واحد غير مقروء"],
  ["ar", 2, "2", "إشعاران غير مقروءين"],
  ["ar", 12, "12", "الإشعارات"],
  ["en", 1, "1", "Notifications, 1 unread"],
  ["en", 120, "99+", "Notifications, 120 unread"],
] as const)("includes the visible badge and full unread summary in %s for %i", (locale, count, badge, summary) => {
  render(
    <I18nProvider locale={locale}>
      <DirectionProvider dir={locale === "ar" ? "rtl" : "ltr"}>
        <NotificationsTray
          open={false}
          onOpenChange={vi.fn()}
          unreadCount={count}
          items={notifications}
        />
      </DirectionProvider>
    </I18nProvider>,
  );
  const bell = screen.getByRole("button", { name: (name) => name.includes(summary) });
  expect(bell.textContent).toBe(badge);
  expect(screen.getByRole("status").textContent).toContain(summary);
  expectLabelInName(bell);
});

it("announces unread changes even when the visible badge stays capped or disappears", () => {
  const props = { open: false, onOpenChange: vi.fn(), items: notifications };
  const view = render(<NotificationsTray {...props} unreadCount={120} />);
  const status = screen.getByRole("status");
  const bell = screen.getByRole("button");
  expect(status.textContent).toBe("Notifications, 120 unread");
  expect(bell.querySelector('[role="status"]')).toBeNull();
  view.rerender(<NotificationsTray {...props} unreadCount={121} />);
  expect(bell.textContent).toBe("99+");
  expect(screen.getByRole("status")).toBe(status);
  expect(status.textContent).toBe("Notifications, 121 unread");
  view.rerender(<NotificationsTray {...props} unreadCount={0} />);
  expect(bell.textContent).toBe("");
  expect(screen.getByRole("status")).toBe(status);
  expect(status.textContent).toBe("Notifications, 0 unread");
});

// Observe the outcome after React handles the event, then stop jsdom navigation.
function expectNativeNavigation(link: HTMLElement, options: MouseEventInit = {}) {
  let prevented: boolean | undefined;
  document.addEventListener(
    "click",
    (event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    },
    { once: true },
  );
  fireEvent.click(link, options);
  expect(prevented).toBe(false);
}

it("leaves modified clicks to the browser and closes after the host handles a notification link", async () => {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const onSelect = vi.fn((_item, event) => event.preventDefault());
  render(
    <NotificationsTray
      open
      items={notifications}
      onOpenChange={onOpenChange}
      onSelect={onSelect}
    />,
  );
  const link = screen.getByRole("link", { name: "Offer" });
  expect(link.getAttribute("href")).toBe("/offers");
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
    expectNativeNavigation(link, { [key]: true });
  }
  expect(onSelect).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalled();
  link.focus();
  await user.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(
    notifications[0],
    expect.objectContaining({ defaultPrevented: true }),
  );
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it("requests close on an ordinary notification link without a router", () => {
  const onOpenChange = vi.fn();
  render(<NotificationsTray open items={notifications} onOpenChange={onOpenChange} />);
  const link = screen.getByRole("link", { name: "Offer" });
  expectNativeNavigation(link);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it("labels the bell with the full unread count, groups entries, and restores focus after dismissal", async () => {
  const user = userEvent.setup();
  const onAction = vi.fn();
  const onMarkAllRead = vi.fn();
  const onDismiss = vi.fn();
  function Demo() {
    const [items, setItems] = useState(notifications);
    const [open, onOpenChange] = useState(false);
    return (
      <NotificationsTray
        {...{ open, onOpenChange, items, onAction, onMarkAllRead }}
        unreadCount={items.length ? 120 : 0}
        onDismiss={(id) => {
          onDismiss(id);
          setItems(items.filter((item) => item.id !== id));
        }}
      />
    );
  }
  render(<Demo />);
  const trigger = screen.getByRole("button", { name: "99+ · Notifications, 120 unread" });
  expect(trigger.textContent).toContain("99+");
  await user.click(trigger);
  expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
    "Today",
    "Earlier",
  ]);
  expect(screen.getByRole("link", { name: "Offer" }).getAttribute("href")).toBe("/offers");
  await user.click(screen.getByRole("button", { name: "Mark all read" }));
  expect(onMarkAllRead).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Deny" }));
  await user.click(screen.getByRole("button", { name: "Approve" }));
  expect(onAction).toHaveBeenCalledExactlyOnceWith("a", "approve");
  await user.click(screen.getByRole("button", { name: "Dismiss Access request" }));
  expect(onDismiss).toHaveBeenCalledExactlyOnceWith("a");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dismiss Offer" }));
  await user.keyboard("{Enter}");
  expect(screen.getByText("You're all caught up")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("group", { name: "Notifications" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it("keeps the mark-read control focused and prevents repeated activation when the host clears the count", async () => {
  const user = userEvent.setup();
  const onMarkAllRead = vi.fn();
  const props = { items: notifications, open: true, onOpenChange: vi.fn(), onMarkAllRead };
  const view = render(<NotificationsTray {...props} />);
  const mark = screen.getByRole("button", { name: "Mark all read" });
  await user.click(mark);
  view.rerender(<NotificationsTray {...props} unreadCount={0} />);
  expect(document.activeElement).toBe(mark);
  expect(mark.getAttribute("aria-disabled")).toBe("true");
  await user.keyboard("{Enter}");
  expect(onMarkAllRead).toHaveBeenCalledOnce();
});
