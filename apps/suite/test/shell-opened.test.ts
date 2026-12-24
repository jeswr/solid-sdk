// AUTHORED-BY Claude Opus 5.6
import * as React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

beforeEach(() => {
  vi.resetModules();
  // Only the module under test starts again: hooks need the React that renders them.
  vi.doMock("react", () => React);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, "requestIdleCallback");
});

/** A page load: the module keeps its own state, so each test imports it afresh. */
async function open() {
  const { OPENING_MS, useOpened } = await import("../src/shell/lib/opened");
  let seen: boolean | undefined;
  function Probe() {
    seen = useOpened();
    return null;
  }
  return { OPENING_MS, Probe, seen: () => seen };
}

it("holds work for other apps back until the first app has had its time, once per page", async () => {
  const page = await open();
  await mount(h(page.Probe));
  await act(async () => vi.advanceTimersByTime(page.OPENING_MS - 1));
  expect(page.seen()).toBe(false);
  await act(async () => vi.advanceTimersByTime(1));
  expect(page.seen()).toBe(true);
  // Whatever mounts later does not wait again.
  await mount(h(page.Probe));
  expect(page.seen()).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it("then waits for the browser to be idle, where it can say so", async () => {
  const idle = vi.fn();
  Object.assign(globalThis, { requestIdleCallback: idle });
  const page = await open();
  await mount(h(page.Probe));
  await act(async () => vi.advanceTimersByTime(page.OPENING_MS));
  expect(page.seen()).toBe(false);
  expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: 5000 });
  await act(async () => idle.mock.calls[0]?.[0]());
  expect(page.seen()).toBe(true);
});

it("renders on the server as not yet opened", async () => {
  const page = await open();
  renderToString(h(page.Probe));
  expect(page.seen()).toBe(false);
});
