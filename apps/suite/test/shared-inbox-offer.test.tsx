// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import type { SharedInboxRead } from "@jeswr/suite-sdk/shared";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import type { PodSession, SessionState } from "../src/lib/session/types";

const mocks = vi.hoisted(() => ({
  setUpInbox: vi.fn(),
  inboxState: vi.fn(),
  turnOffInbox: vi.fn(),
  success: vi.fn(),
}));
const changes = new Set<() => void>();
vi.mock("../src/lib/shared/inbox-setup", async (original) => ({
  ...(await original<typeof import("../src/lib/shared/inbox-setup")>()),
  setUpInbox: mocks.setUpInbox,
  inboxState: mocks.inboxState,
  turnOffInbox: mocks.turnOffInbox,
}));
vi.mock("../src/lib/shared/inbox-change", async (original) => ({
  ...(await original<typeof import("../src/lib/shared/inbox-change")>()),
  onInboxChange: (listener: () => void) => {
    changes.add(listener);
    return () => changes.delete(listener);
  },
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { success: mocks.success },
}));
let snapshot: SharedInboxRead | undefined;
const listeners = new Set<() => void>();
vi.mock("../src/lib/shared/inbox-store", () => ({
  sharedInboxStore: () => ({
    getSnapshot: () => snapshot,
    current: async () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  }),
}));

vi.mock("../src/lib/session/pod-session", async () => {
  const { SessionContext } = await import("../src/lib/session/shell-pod-session");
  return {
    PodSessionProvider: ({ children }: { children: ReactNode }) => (
      <SessionContext value={{ status: "ready", session: account() } as SessionState}>
        {children}
      </SessionContext>
    ),
  };
});
vi.mock("../src/shell/push/settings", () => ({ NativePushSettings: () => null }));
vi.mock("../src/shell/settings/notification-summary", () => ({
  NotificationSummarySettings: () => null,
}));
vi.mock("../src/shell/settings/preferences", () => ({
  usePreferences: () => ({ value: {}, update: vi.fn() }),
}));

import { InboxOfferOnce, InboxSetting } from "../src/lib/shared/inbox-offer";
import { InboxSetupError } from "../src/lib/shared/inbox-setup";
import { NotificationSettings } from "../src/shell/settings/notifications";
import { NoticesOffer } from "../src/shell/share/notices-offer";

const ROOT = "https://alice.example/";
const account = (webId = `${ROOT}profile/card#me`, mode = "solid") =>
  ({ mode, webId, storageUrl: ROOT }) as PodSession;
const none = { status: "none" } as SharedInboxRead;
const ok = {
  status: "ok",
  inbox: `${ROOT}inbox/`,
  notifications: [],
} as unknown as SharedInboxRead;
const settles = (read: SharedInboxRead) =>
  act(async () => {
    snapshot = read;
    for (const listener of listeners) listener();
  });
const turnOn = () => screen.queryByRole("button", { name: "Turn on notices" });

beforeEach(() => {
  snapshot = undefined;
  localStorage.clear();
  mocks.setUpInbox.mockReset().mockResolvedValue(undefined);
  mocks.inboxState.mockReset().mockResolvedValue("on");
  mocks.turnOffInbox.mockReset().mockResolvedValue(undefined);
  mocks.success.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

it("offers an inbox only once the storage says there is none, and sets it up when pressed", async () => {
  render(<InboxOfferOnce session={account()} />);
  expect(turnOn()).toBeNull();
  await settles(none);
  expect(mocks.setUpInbox).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(turnOn() as HTMLElement));
  expect(mocks.setUpInbox).toHaveBeenCalledTimes(1);
  expect(mocks.success).toHaveBeenCalledWith("People can now tell you when they share something");
  await settles(ok);
  expect(turnOn()).toBeNull();
});

it("says why it could not be turned on, and lets the person try again", async () => {
  snapshot = none;
  mocks.setUpInbox.mockRejectedValueOnce(new InboxSetupError("shared"));
  render(<InboxOfferOnce session={account()} />);
  turnOn()?.focus();
  await act(async () => fireEvent.click(turnOn() as HTMLElement));
  expect(screen.getByRole("alert").textContent).toMatch(/already shared in another way/);
  expect(document.activeElement).toBe(turnOn());
  await act(async () => fireEvent.click(turnOn() as HTMLElement));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("remembers Not now for that account on this device", async () => {
  snapshot = none;
  const first = render(<InboxOfferOnce session={account()} />);
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(turnOn()).toBeNull();
  first.unmount();
  const again = render(<InboxOfferOnce session={account()} />);
  expect(turnOn()).toBeNull();
  again.unmount();
  render(<InboxOfferOnce session={account(`${ROOT}work#me`)} />);
  expect(turnOn()).not.toBeNull();
});

it("still goes away where nothing can be kept on the device", async () => {
  snapshot = none;
  const blocked = () => {
    throw new DOMException("Blocked", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  render(<InboxOfferOnce session={account()} />);
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(turnOn()).toBeNull();
});

it.each([
  ["the demo", account(undefined, "demo")],
  ["a profile kept elsewhere", account("https://id.example/alice#me")],
])("offers nothing to %s", async (_, session) => {
  snapshot = none;
  render(
    <>
      <InboxOfferOnce session={session} />
      <InboxSetting session={session} />
    </>,
  );
  expect(document.querySelector("button")).toBeNull();
});

const settings = () =>
  render(
    <main tabIndex={-1}>
      <InboxSetting session={account()} />
    </main>,
  );
const became = (state: string) =>
  act(async () => {
    mocks.inboxState.mockResolvedValue(state);
    for (const listener of changes) listener();
  });

it("turns it off, or on, in Settings, and keeps the keyboard on the page", async () => {
  settings();
  const off = () => screen.findByRole("button", { name: "Turn off notices" });
  mocks.turnOffInbox.mockRejectedValueOnce(new InboxSetupError("failed"));
  fireEvent.click(await off());
  expect((await screen.findByRole("alert")).textContent).toBe("That didn't work. Try again.");
  await act(async () => fireEvent.click(await off()));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(mocks.success).toHaveBeenCalledWith("People's apps can no longer leave you notices");
  expect(document.activeElement?.tagName).toBe("MAIN");
  await became("off");
  expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  (document.activeElement as HTMLElement).blur();
  await act(async () => fireEvent.click(turnOn() as HTMLElement));
  expect(document.activeElement?.tagName).toBe("MAIN");
});

it("leaves another app's inbox to that app", async () => {
  mocks.inboxState.mockResolvedValue("other");
  settings();
  expect(await screen.findByText(/Another app set up an inbox/)).toBeTruthy();
  expect(document.querySelector("button")).toBeNull();
});

it("claims nothing when it couldn't check, and checks again", async () => {
  mocks.inboxState.mockRejectedValueOnce(new InboxSetupError("failed"));
  settings();
  expect(await screen.findByText("Couldn't check whether notices are on.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Turn off notices" })).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(await screen.findByRole("button", { name: "Turn off notices" })).toBeTruthy();
  expect(document.activeElement?.tagName).toBe("MAIN");
});

it("does one thing at a time, and leaves the button where the keyboard is", async () => {
  let finish = () => {};
  mocks.turnOffInbox.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  settings();
  const off = await screen.findByRole("button", { name: "Turn off notices" });
  await act(async () => fireEvent.click(off));
  expect(off.textContent).toBe("Turning off…");
  expect((off as HTMLButtonElement).disabled).toBe(false);
  await act(async () => fireEvent.click(off));
  expect(mocks.turnOffInbox).toHaveBeenCalledTimes(1);
  await act(async () => finish());
});

// It was missing on a real server: Settings is not an app, so nothing had opened the account there.
it("finds the account by itself on the Notifications page of Settings", async () => {
  render(<NotificationSettings />);
  expect(await screen.findByRole("button", { name: "Turn off notices" })).toBeTruthy();
});

it("tells whoever offered it once notices are on, and not when turning them on failed", async () => {
  const onReady = vi.fn();
  const view = render(<NoticesOffer title="Hear back" session={account()} onReady={onReady} />);
  await settles(none);
  expect(turnOn()).not.toBeNull();
  const changed = () =>
    act(async () => {
      for (const listener of changes) listener();
    });
  await changed();
  expect(onReady).not.toHaveBeenCalled();
  await settles(ok);
  await changed();
  expect(onReady).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(changes.size).toBe(0);
});

it("still offers notices after asking for access when the tray's offer was put away", async () => {
  const tray = render(<InboxOfferOnce session={account()} />);
  await settles(none);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Not now" })));
  tray.unmount();
  render(<NoticesOffer title="Hear when the owner answers" session={account()} />);
  expect(screen.getByRole("region", { name: "Hear when the owner answers" })).not.toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Not now" })));
  expect(turnOn()).toBeNull();
});
