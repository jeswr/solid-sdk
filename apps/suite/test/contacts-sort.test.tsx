// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Reuse the workspace's installed UI test tooling; this app adds no dependencies.
import {
  act,
  cleanup,
  renderHook,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { sortKey, useContactSort } from "../src/apps/contacts/state/use-sort";

const WEBID = "https://alice.example/profile/card#me";
const account = vi.hoisted(() => ({ ready: true }));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () =>
    account.ready ? { status: "ready", session: { webId: WEBID } } : { status: "loading" },
}));
beforeEach(() => {
  account.ready = true;
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const show = () => renderHook(() => useContactSort()).result;
const choose = (result: ReturnType<typeof show>, sort: "first" | "last") =>
  act(() => result.current[1](sort));

it("keeps the order for the account until the usual one is chosen again", () => {
  const list = show();
  expect(list.current[0]).toBe("first");
  choose(list, "last");
  expect(list.current[0]).toBe("last");
  expect(show().current[0]).toBe("last");
  choose(list, "first");
  expect(localStorage.getItem(sortKey(WEBID))).toBeNull();
  expect(show().current[0]).toBe("first");
});
it("holds the choice for the visit when the browser keeps nothing, or nobody is signed in", () => {
  for (const method of ["getItem", "setItem"] as const)
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new Error("blocked");
    });
  const blocked = show();
  choose(blocked, "last");
  expect(blocked.current[0]).toBe("last");
  vi.restoreAllMocks();
  account.ready = false;
  const nobody = show();
  choose(nobody, "last");
  expect(nobody.current[0]).toBe("last");
  expect(localStorage.length).toBe(0);
});
