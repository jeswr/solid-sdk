// AUTHORED-BY Claude Opus 5.5
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import {
  DEFAULT_REMINDER_CHOICES,
  defaultReminderKey,
  parseDefaultReminder,
  useDefaultReminder,
  withDefaultReminder,
} from "../src/apps/calendar/state/default-reminder";
import { act, h, mount } from "./drive-ui-dom";

const WEBID = "https://alice.example/profile/card#me";
let latest: [string, (value: string) => void] | undefined;
function Probe({ webId = WEBID }: { webId?: string }) {
  latest = useDefaultReminder(webId);
  return h("output", null, latest[0] || "none");
}
beforeEach(() => {
  localStorage.clear();
  latest = undefined;
});

it("accepts only listed offsets", () => {
  expect(DEFAULT_REMINDER_CHOICES[0]).toEqual(["", "None"]);
  expect(parseDefaultReminder("-PT10M")).toBe("-PT10M");
  expect(parseDefaultReminder("PT0M")).toBe("PT0M");
  expect(parseDefaultReminder("-PT7M")).toBe("");
  expect(parseDefaultReminder(null)).toBe("");
  expect(defaultReminderKey(WEBID)).toBe(`suite:calendar:default-reminder:${WEBID}`);
});

it("adds the default only to events without a reminder list", () => {
  const event = { name: "Lunch", start: "2026-11-01" };
  expect(withDefaultReminder(event, "")).toBe(event);
  expect(withDefaultReminder(event, "-PT1H")).toEqual({
    ...event,
    reminders: [{ triggerOffset: "-PT1H" }],
  });
  const none = { ...event, reminders: [] };
  expect(withDefaultReminder(none, "-PT1H")).toBe(none);
});

it("shares the setting across components, tabs and accounts", async () => {
  expect(renderToString(h(Probe))).toContain("none");
  const first = await mount(
    h("div", null, h(Probe), h(Probe, { webId: "https://bob.example/#me" })),
  );
  expect(first.host.textContent).toBe("nonenone");
  await act(() => latest?.[1]("-PT30M"));
  expect(localStorage.getItem(defaultReminderKey("https://bob.example/#me"))).toBe("-PT30M");
  expect(first.host.textContent).toBe("none-PT30M");
  await act(() => latest?.[1]("bogus"));
  expect(first.host.textContent).toBe("nonenone");
  localStorage.setItem(defaultReminderKey(WEBID), "-P1D");
  await act(() => window.dispatchEvent(new Event("storage")));
  expect(first.host.textContent).toBe("-P1Dnone");
  await first.unmount();
});

it("works without browser storage", async () => {
  const get = vi.spyOn(Object.getPrototypeOf(localStorage), "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  const set = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  try {
    const mounted = await mount(h(Probe));
    await act(() => latest?.[1]("-PT5M"));
    expect(mounted.host.textContent).toBe("none");
    await mounted.unmount();
  } finally {
    get.mockRestore();
    set.mockRestore();
  }
});
