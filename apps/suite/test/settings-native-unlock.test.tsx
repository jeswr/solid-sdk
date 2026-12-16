// AUTHORED-BY Claude Opus 5.5
// sst-e090: Settings' toggle for the native unlock preference (backend API from sst-72th).
import { SecureStoreError } from "@jeswr/suite-native";
import { afterEach, expect, it, vi } from "vitest";
import type { NativeUnlockControl } from "../src/shell/session/types";
import { act, click, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({ nativeUnlock: undefined as NativeUnlockControl | undefined }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => (fixture.nativeUnlock ? { nativeUnlock: fixture.nativeUnlock } : {}),
}));

import { NativeUnlockSetting } from "../src/shell/settings/native-unlock";

afterEach(() => {
  fixture.nativeUnlock = undefined;
});

function control(stored: Promise<boolean | undefined>) {
  const set = vi.fn<NativeUnlockControl["set"]>(async () => {});
  fixture.nativeUnlock = { get: vi.fn(() => stored), set };
  return set;
}
const refusal = (code: "cancelled" | "lockout" | "failed") => new SecureStoreError(code);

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
  const set = control(Promise.resolve(false));
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  const input = () => view.host.querySelector("input") as HTMLInputElement;
  expect(input().checked).toBe(false);
  expect(view.host.textContent).toContain("Unlock with Face ID, fingerprint or passcode");
  await click(input());
  expect(set).toHaveBeenLastCalledWith(true);
  expect(input().checked).toBe(true);
  expect(input().disabled).toBe(false);
  await click(input());
  expect(set).toHaveBeenLastCalledWith(false);
  expect(input().checked).toBe(false);
  expect(view.host.querySelector('[role="status"]')).toBeNull();
  await view.unmount();
});

it.each([
  ["a refused confirmation", refusal("cancelled"), "Not changed: unlocking was cancelled."],
  ["a lockout", refusal("lockout"), "Not changed: unlocking was cancelled."],
  ["a failed change", refusal("failed"), "Couldn't change this setting. Try again."],
])("keeps the preference on after %s, and says so", async (_label, error, message) => {
  const set = control(Promise.resolve(true));
  set.mockRejectedValueOnce(error);
  const view = await mount(h(NativeUnlockSetting));
  await act(async () => {});
  const input = view.host.querySelector("input") as HTMLInputElement;
  await click(input);
  expect(set).toHaveBeenCalledWith(false);
  expect(input.checked).toBe(true);
  expect(input.disabled).toBe(false);
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe(message);
  // A later change clears the message.
  await click(input);
  expect(view.host.querySelector('[role="status"]')).toBeNull();
  await view.unmount();
});

it("ignores a preference that answers after the page closed", async () => {
  let answer = (_value: boolean) => {};
  control(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const view = await mount(h(NativeUnlockSetting));
  await view.unmount();
  await act(async () => answer(true));
  expect(view.host.innerHTML).toBe("");
});
