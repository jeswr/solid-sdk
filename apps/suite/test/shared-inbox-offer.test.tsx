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

const mocks = vi.hoisted(() => ({ setUpInbox: vi.fn(), turnOffInbox: vi.fn(), success: vi.fn() }));
vi.mock("../src/lib/shared/inbox-setup", async (original) => ({
  ...(await original<typeof import("../src/lib/shared/inbox-setup")>()),
  setUpInbox: mocks.setUpInbox,
  turnOffInbox: mocks.turnOffInbox,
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
  await act(async () => fireEvent.click(turnOn() as HTMLElement));
  expect(screen.getByRole("alert").textContent).toMatch(/already shared in another way/);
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

it("turns it off, or on, in Settings", async () => {
  snapshot = ok;
  render(<InboxSetting session={account()} />);
  const off = () => screen.getByRole("button", { name: "Turn off notices" });
  mocks.turnOffInbox.mockRejectedValueOnce(new InboxSetupError("failed"));
  await act(async () => fireEvent.click(off()));
  expect(screen.getByRole("alert").textContent).toBe("That didn't work. Try again.");
  await act(async () => fireEvent.click(off()));
  expect(screen.queryByRole("alert")).toBeNull();
  await settles(none);
  expect(turnOn()).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
});

// It was missing on a real server: Settings is not an app, so nothing had opened the account there.
it("finds the account by itself on the Notifications page of Settings", async () => {
  snapshot = ok;
  render(<NotificationSettings />);
  expect(await screen.findByRole("button", { name: "Turn off notices" })).toBeTruthy();
});
