// AUTHORED-BY Claude Opus 5.5
// sst-e090: Settings' toggle for the native unlock preference (backend API from sst-72th).
import { SecureStoreError } from "@jeswr/suite-native";
import { afterEach, expect, it, vi } from "vitest";
import type { NativeUnlockControl, NativeUnlockState } from "../src/shell/session/types";
import { act, click, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({ nativeUnlock: undefined as NativeUnlockControl | undefined }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => (fixture.nativeUnlock ? { nativeUnlock: fixture.nativeUnlock } : {}),
}));

import { NativeUnlockSetting } from "../src/shell/settings/native-unlock";

afterEach(() => {
  fixture.nativeUnlock = undefined;
});

function control(stored: Promise<NativeUnlockState | undefined>) {
  const set = vi.fn<NativeUnlockControl["set"]>(async () => {});
  fixture.nativeUnlock = { get: vi.fn(() => stored), set };
  return set;
}
const refusal = (code: "cancelled" | "background" | "lockout" | "failed") =>
  new SecureStoreError(code);
const supported = (enabled: boolean) => Promise.resolve({ enabled, available: true });
const status = (view: { host: HTMLElement }) =>
  view.host.querySelector('[role="status"]')?.textContent;

it("is hidden on the web, where no backend keeps the preference", async () => {
  const view = await mount(h(NativeUnlockSetting));
  expect(view.host.innerHTML).toBe("");
  await view.unmount();
});

it.each([
  ["outside the native app", () => Promise.resolve(undefined)],
  ["on a native build without the preference", () => Promise.reject(new Error("not implemented"))],
])("is hidden %s", async (_label, stored) => {
  control(stored());
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  expect(view.host.querySelector("input")).toBeNull();
  await view.unmount();
});

it("shows the stored preference and turns it on and off", async () => {
  const set = control(supported(false));
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  const input = () => view.host.querySelector("input") as HTMLInputElement;
  expect(input().checked).toBe(false);
  expect(input().disabled).toBe(false);
  expect(view.host.textContent).toContain("Unlock with Face ID, fingerprint or passcode");
  expect(view.host.textContent).toContain("Solid Suite asks before it uses your sign-in");
  // The status region is mounted, empty, before any message fills it.
  expect(status(view)).toBe("");
  await click(input());
  expect(set).toHaveBeenLastCalledWith(true);
  expect(input().checked).toBe(true);
  expect(input().getAttribute("aria-disabled")).toBeNull();
  await click(input());
  expect(set).toHaveBeenLastCalledWith(false);
  expect(input().checked).toBe(false);
  expect(status(view)).toBe("");
  await view.unmount();
});

it.each([
  true,
  false,
])("on a device without a screen lock shows the toggle off and disabled, and why (stored %s)", async (enabled) => {
  const set = control(Promise.resolve({ enabled, available: false }));
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  const input = view.host.querySelector("input") as HTMLInputElement;
  expect(input.checked).toBe(false);
  expect(input.disabled).toBe(true);
  const help = view.host.querySelector(`#${input.getAttribute("aria-describedby")}`);
  expect(help?.textContent).toBe("Set a screen lock on this device to use this.");
  expect(view.host.textContent).not.toContain("asks before it uses your sign-in");
  await click(input);
  expect(set).not.toHaveBeenCalled();
  await view.unmount();
});

it("keeps focus on the toggle while the prompt is open, and ignores changes meanwhile", async () => {
  let finish = () => {};
  const set = control(supported(true));
  set.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  const input = view.host.querySelector("input") as HTMLInputElement;
  input.focus();
  await click(input);
  expect(set).toHaveBeenCalledTimes(1);
  expect(input.disabled).toBe(false);
  expect(input.getAttribute("aria-disabled")).toBe("true");
  expect(input.getAttribute("aria-busy")).toBe("true");
  expect(document.activeElement).toBe(input);
  await click(input);
  expect(set).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(input.checked).toBe(false);
  expect(input.getAttribute("aria-disabled")).toBeNull();
  expect(input.getAttribute("aria-busy")).toBeNull();
  await view.unmount();
});

it.each([
  ["a refused confirmation", refusal("cancelled"), "Not changed: unlocking was cancelled."],
  [
    "a prompt sent to the background",
    refusal("background"),
    "Not changed: unlocking was cancelled.",
  ],
  ["a lockout", refusal("lockout"), "Not changed: too many attempts. Try again later."],
  ["a failed change", refusal("failed"), "Couldn't change this setting. Try again."],
])("keeps the preference on after %s, and says so", async (_label, error, message) => {
  const set = control(supported(true));
  set.mockRejectedValueOnce(error);
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  const input = view.host.querySelector("input") as HTMLInputElement;
  await click(input);
  expect(set).toHaveBeenCalledWith(false);
  expect(input.checked).toBe(true);
  expect(input.getAttribute("aria-disabled")).toBeNull();
  expect(status(view)).toBe(message);
  // A later change clears the message; the region stays.
  await click(input);
  expect(status(view)).toBe("");
  await view.unmount();
});

it("ignores a preference that answers after the page closed", async () => {
  let answer = (_value: NativeUnlockState) => {};
  control(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const view = await mount(h(NativeUnlockSetting));
  await view.unmount();
  await act(async () => answer({ enabled: true, available: true }));
  expect(view.host.innerHTML).toBe("");
});
