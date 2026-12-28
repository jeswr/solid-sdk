// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { importICal } from "../src/apps/calendar/lib/ics";
import {
  WEEKDAYS,
  type Weekday,
  writingReminderFile,
} from "../src/apps/journal/lib/writing-reminder";
import { dateLocale } from "../src/lib/dates";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ save: vi.fn(), success: vi.fn() }));
vi.mock("../src/lib/native/save-file", () => ({ saveBlob: mocks.save }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { success: mocks.success },
}));
const { WritingReminder } = await import("../src/apps/journal/components/writing-reminder");

const address = "https://suite.example/journal";
const every = new Set(WEEKDAYS);

describe("the calendar file", () => {
  const read = (time: string, days: Iterable<Weekday>, now: string, timeZone = "Europe/London") => {
    const text = writingReminderFile({
      time,
      days: new Set(days),
      now: new Date(now),
      timeZone,
      address,
    });
    const [event] = importICal(text).events;
    if (!event) throw new Error("No event");
    return { text, event };
  };

  it("repeats every day with an alarm at the start, and says nothing of the journal", () => {
    // A Friday.
    const { text, event } = read("20:00", every, "2026-12-25T09:30:15.250Z");
    expect(event).toEqual({
      uid: "https://suite.example/journal#writing-reminder",
      dtstamp: "2026-12-25T09:30:15Z",
      name: "Write in your journal",
      description: address,
      start: "2026-12-25T20:00:00",
      end: "2026-12-25T20:15:00",
      recurrence: { frequency: "DAILY" },
      reminders: [
        { action: "DISPLAY", triggerOffset: "PT0S", description: "Write in your journal" },
      ],
    });
    expect(text.match(/BEGIN:VALARM/g)).toHaveLength(1);
  });

  it("keeps one calendar series across repeat saves and changes of time and days", () => {
    const first = read("20:00", every, "2026-12-25T09:30:00Z");
    const again = read("20:00", every, "2026-12-26T10:00:00Z");
    const changed = read("07:30", ["TU"], "2027-01-04T09:00:00Z", "Pacific/Auckland");
    for (const { event, text } of [again, changed]) {
      expect(event.uid).toBe(first.event.uid);
      expect(event.dtstamp).not.toBe(first.event.dtstamp);
      expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
      expect(text.match(/BEGIN:VALARM/g)).toHaveLength(1);
    }
    expect(changed.event.recurrence).toEqual({ frequency: "WEEKLY", byDay: ["TU"] });
    expect(changed.event.start).toBe("2027-01-05T07:30:00");
  });

  it("starts tomorrow once today's time has come", () => {
    expect(read("20:00", every, "2026-12-25T19:59:59Z").event.start).toBe("2026-12-25T20:00:00");
    expect(read("20:00", every, "2026-12-25T20:00:00Z").event.start).toBe("2026-12-26T20:00:00");
    expect(read("20:00", every, "2026-12-31T21:00:00Z").event.start).toBe("2027-01-01T20:00:00");
  });

  it("starts on the next chosen day", () => {
    const { event } = read("07:05", ["WE", "MO"], "2026-12-25T09:30:00Z");
    expect(event.start).toBe("2026-12-28T07:05:00");
    expect(event.recurrence).toEqual({ frequency: "WEEKLY", byDay: ["MO", "WE"] });
  });

  it("waits a week for a single day whose time has passed", () => {
    expect(read("20:00", ["FR"], "2026-12-25T12:00:00Z").event.start).toBe("2026-12-25T20:00:00");
    const { event } = read("08:00", ["FR"], "2026-12-25T12:00:00Z");
    expect(event.start).toBe("2027-01-01T08:00:00");
    expect(event.recurrence).toEqual({ frequency: "WEEKLY", byDay: ["FR"] });
  });

  it("keeps the clock time when the clocks change", () => {
    // Clocks go forward in London on Sunday 29 March 2026 and back on Sunday 25 October.
    const spring = read("20:00", every, "2026-03-28T21:00:00Z");
    expect(spring.event.start).toBe("2026-03-29T20:00:00");
    const autumn = read("20:00", ["SU"], "2026-10-24T22:30:00Z");
    expect(autumn.event.start).toBe("2026-10-25T20:00:00");
    // No zone and no UTC mark: the calendar reads it as its own clock, in winter and summer.
    for (const { text } of [spring, autumn]) expect(text).toMatch(/DTSTART:\d{8}T200000\r\n/);
    // In summer time it is already 20:30 there.
    expect(read("20:00", every, "2026-07-01T19:30:00Z").event.start).toBe("2026-07-02T20:00:00");
  });

  it("goes by the day and time where the person is", () => {
    // Already Saturday morning in Auckland, still Friday in New York.
    const now = "2026-12-25T18:00:00Z";
    expect(read("20:00", ["SA"], now, "Pacific/Auckland").event.start).toBe("2026-12-26T20:00:00");
    expect(read("20:00", every, now, "America/New_York").event.start).toBe("2026-12-25T20:00:00");
  });

  it("ends after midnight when it starts just before", () => {
    const { event } = read("23:50", every, "2026-12-31T12:00:00Z");
    expect([event.start, event.end]).toEqual(["2026-12-31T23:50:00", "2027-01-01T00:05:00"]);
  });

  it("refuses a time or a choice of days that means nothing", () => {
    for (const time of ["", "24:00", "8:00", "20:60"])
      expect(() => read(time, every, "2026-12-25T09:30:00Z")).toThrow("HH:MM");
    expect(() => read("20:00", [], "2026-12-25T09:30:00Z")).toThrow("at least one day");
  });
});

describe("the dialog", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  const open = async () => {
    // Only the date: the dialog and the storage of the test page need their timers.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T09:30:00Z") });
    const onClose = vi.fn();
    await mount(h(WritingReminder, { onClose }));
    return onClose;
  };
  const button = (name: string) => {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
    );
    if (!found) throw new Error(`No button "${name}"`);
    return found;
  };
  const dayButtons = () => [
    ...document.querySelectorAll<HTMLButtonElement>('fieldset[aria-label="Days"] button'),
  ];
  const nameOf = (day: number) =>
    new Date(2024, 0, 7 + day).toLocaleDateString(dateLocale(), { weekday: "long" });
  const alert = () => document.querySelector('[role="alert"]')?.textContent;
  const setTime = (value: string) =>
    act(() => {
      const input = document.querySelector<HTMLInputElement>("#jn-reminder-time");
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
        input,
        value,
      );
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const saved = async () => {
    const [blob, name, type] = mocks.save.mock.calls[0] as [Blob, string, string];
    expect([name, type]).toEqual(["writing-reminder.ics", "text/calendar"]);
    return importICal(await blob.text()).events[0];
  };

  it("starts at 20:00 every day and says the person's own calendar does the reminding", async () => {
    mocks.save.mockResolvedValue(true);
    const onClose = await open();
    expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
      /your own calendar\. Open the file to add the reminder.*change or stop it, use your calendar/,
    );
    expect(document.querySelector('label[for="jn-reminder-time"]')?.textContent).toBe("Time");
    expect(dayButtons().map((item) => item.getAttribute("aria-pressed"))).toEqual(
      Array(7).fill("true"),
    );
    expect(new Set(dayButtons().map((item) => item.getAttribute("aria-label"))).size).toBe(7);
    await click(button("Save for my calendar"));
    expect(await saved()).toMatchObject({
      start: "2026-12-25T20:00:00",
      description: "https://suite.example/journal",
      recurrence: { frequency: "DAILY" },
    });
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("puts the days in the order of the reader's own week", async () => {
    const languages = vi.spyOn(navigator, "languages", "get");
    for (const [language, first] of [
      ["en-US", 0],
      ["en-GB", 1],
    ] as const) {
      languages.mockReturnValue([language]);
      const { unmount } = await mount(h(WritingReminder, { onClose: vi.fn() }));
      expect(dayButtons().map((item) => item.getAttribute("aria-label"))).toEqual(
        [0, 1, 2, 3, 4, 5, 6].map((day) => nameOf(first + day)),
      );
      await unmount();
    }
    languages.mockRestore();
  });

  it("saves the days and time chosen", async () => {
    mocks.save.mockResolvedValue(true);
    await open();
    await setTime("07:30");
    for (const day of [0, 1, 2, 3, 4, 5, 6]) await click(button(nameOf(day)));
    await click(button(nameOf(1)));
    expect(button(nameOf(1)).getAttribute("aria-pressed")).toBe("true");
    expect(button(nameOf(2)).getAttribute("aria-pressed")).toBe("false");
    await click(button("Save for my calendar"));
    expect(await saved()).toMatchObject({
      start: "2026-12-28T07:30:00",
      recurrence: { frequency: "WEEKLY", byDay: ["MO"] },
    });
  });

  it("says what is missing instead of saving", async () => {
    const onClose = await open();
    for (const item of dayButtons()) await click(item);
    await click(button("Save for my calendar"));
    expect(alert()).toBe("Choose at least one day first.");
    await click(button(nameOf(3)));
    expect(alert()).toBeUndefined();
    await setTime("");
    await click(button("Save for my calendar"));
    expect(alert()).toBe("Choose a time first.");
    await setTime("21:00");
    expect(alert()).toBeUndefined();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open after a failure or a dismissed share sheet, and claims nothing", async () => {
    const onClose = await open();
    mocks.save.mockRejectedValueOnce(new Error("disk full"));
    await click(button("Save for my calendar"));
    expect(alert()).toBe("The reminder couldn't be saved. Try again.");
    mocks.save.mockResolvedValueOnce(false);
    await click(button("Save for my calendar"));
    expect(alert()).toBeUndefined();
    expect(button("Save for my calendar").disabled).toBe(false);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("saves once however often the button is pressed", async () => {
    const pending = deferred<boolean>();
    mocks.save.mockReturnValue(pending.promise);
    await open();
    await click(button("Save for my calendar"));
    expect(button("Save for my calendar").disabled).toBe(true);
    await click(button("Save for my calendar"));
    expect(mocks.save).toHaveBeenCalledOnce();
    await act(() => pending.resolve(true));
  });

  it.each(["switch", "close"])("doesn't announce a late reminder save after %s", async (leave) => {
    let active = true;
    const pending = deferred<boolean>();
    mocks.save.mockReturnValueOnce(pending.promise);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const { unmount } = await mount(h(WritingReminder, { onClose, onSaved, active: () => active }));
    await click(button("Save for my calendar"));
    expect(mocks.save).toHaveBeenCalledOnce();
    if (leave === "switch") active = false;
    else await unmount();
    await act(() => pending.resolve(true));
    expect(mocks.success).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("makes a repeat export explicit and doesn't save a second file on Done", async () => {
    const onClose = vi.fn();
    const last = { time: "07:30", days: new Set<Weekday>(["MO", "TU"]) };
    await mount(h(WritingReminder, { onClose, last }));
    expect(document.querySelector<HTMLInputElement>("#jn-reminder-time")?.value).toBe("07:30");
    expect(button(nameOf(1)).getAttribute("aria-pressed")).toBe("true");
    expect(button(nameOf(0)).getAttribute("aria-pressed")).toBe("false");
    expect(button("Save another copy").closest("[data-form-actions]")).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("already saved");
    await click(button(nameOf(0)));
    expect(button("Save for my calendar")).toBeDefined();
    await click(button(nameOf(0)));
    await click(button("Done"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("links to the public address from the phone apps", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    mocks.save.mockResolvedValue(true);
    await open();
    await click(button("Save for my calendar"));
    expect((await saved())?.description).toBe("https://solid-suite.vercel.app/journal");
  });

  it("closes without saving on Cancel", async () => {
    const onClose = await open();
    await click(button("Cancel"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
