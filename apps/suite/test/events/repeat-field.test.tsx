// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { dayDate, type Invitation } from "@jeswr/solid-events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type KeptForm, keepForm, keptForm } from "../../src/apps/events/lib/kept-form";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, h, mount } from "../drive-ui-dom";

vi.mock("../../src/apps/events/state/contacts", () => {
  const contacts = { status: "ready", people: [], withoutAccount: [] };
  return { useContacts: () => contacts, emailsOf: async () => [] };
});
const ME = "https://host.example/me";
const session = { webId: ME, storageUrl: "https://host.example/" } as PodSession;

// After the DOM harness: suite-ui's dialogs pick their effects when they load.
import { EventForm } from "../../src/apps/events/components/event-form";

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
beforeEach(() => vi.stubGlobal("FormData", window.FormData));
afterEach(() => vi.restoreAllMocks());

const stored: Invitation = {
  name: "Supper",
  organizer: ME,
  // Thursday 7 January 2027 at 19:00 on this device.
  startDate: new Date(2027, 0, 7, 19),
  endDate: new Date(2027, 0, 7, 22),
  eventStatus: "https://schema.org/EventScheduled",
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(2026, 11, 1),
  modified: new Date(2026, 11, 1),
  url: "https://host.example/events/a/index.ttl",
  etag: '"a"',
};
const set = (field: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => {
    const kind = field.tagName === "SELECT" ? "HTMLSelectElement" : "HTMLInputElement";
    const { prototype } = (window as never as Record<string, { prototype: object }>)[kind] as never;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(
      new window.Event(kind === "HTMLSelectElement" ? "change" : "input", { bubbles: true }),
    );
  });
/** A field by its label, as a person finds it. */
function field<Kind extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(name: string) {
  const label = [...document.querySelectorAll("label")].find((one) => one.textContent === name);
  return (
    label?.htmlFor
      ? document.getElementById(label.htmlFor)
      : document.querySelector(`[aria-label="${name}"]`)
  ) as Kind;
}
const repeats = () => field<HTMLSelectElement>("Repeats");
const chosen = (select: HTMLSelectElement) => select.selectedOptions[0]?.textContent;
const texts = (select: HTMLSelectElement) => [...select.options].map((one) => one.textContent);
async function open(existing?: Invitation, more: object = {}) {
  const onSave = vi.fn(async () => undefined);
  const { unmount } = await mount(
    h(EventForm, { session, onClose: vi.fn(), onSave, existing, invitees: [], ...more } as never),
  );
  const save = async () => {
    await act(async () => {
      document
        .querySelector("form")
        ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });
    return (onSave.mock.lastCall as unknown as [Invitation] | undefined)?.[0];
  };
  return { save, onSave, unmount };
}
const alert = () => document.querySelector('[role="alert"]')?.textContent;

it("offers the usual ways to repeat in words that follow the start", async () => {
  const { save } = await open(stored);
  expect(chosen(repeats())).toBe("Doesn't repeat");
  expect(field("Ends repeating")).toBeNull();
  expect(texts(repeats())).toEqual([
    "Doesn't repeat",
    "Every day",
    "Every week on Thursday",
    "Every 2 weeks on Thursday",
    "Every month on day 7",
    "Every month on the first Thursday",
    "Custom…",
  ]);
  await set(repeats(), "monthWeekday");
  await set(field("Start date"), "2027-01-29");
  expect(chosen(repeats())).toBe("Every month on the last Friday");
  // A start that is cleared to type another keeps the words it had.
  await set(field("Start date"), "");
  expect(chosen(repeats())).toBe("Every month on the last Friday");
  await set(field("Start date"), "2027-01-31");
  await set(repeats(), "monthDate");
  expect(document.body.textContent).toContain("Months without a day 31 are left out.");
  await set(repeats(), "monthWeekday");
  expect(await save()).toMatchObject({ repeats: "FREQ=MONTHLY;BYDAY=-1SU", timeZone: HERE });
});
it("saves an event that doesn't repeat with nothing about it", async () => {
  const { save } = await open(stored);
  const saved = await save();
  expect(saved).toMatchObject({ name: "Supper" });
  expect(saved).not.toHaveProperty("repeats");
  expect(saved).not.toHaveProperty("timeZone");
});
it("takes any number of days, weeks or months, and a number of dates", async () => {
  const { save, onSave } = await open(stored);
  await set(repeats(), "custom");
  await set(field("Every how many"), "3");
  expect(field("On")).toBeNull();
  await set(field<HTMLSelectElement>("Days, weeks or months"), "month");
  expect(chosen(field("Days, weeks or months"))).toBe("months");
  expect(texts(field("On"))).toEqual(["day 7", "the first Thursday"]);
  await set(field<HTMLSelectElement>("On"), "weekday");
  await set(field<HTMLSelectElement>("Ends repeating"), "count");
  await set(field("Number of dates, up to 730"), "0");
  await save();
  expect(alert()).toBe("Choose a number of dates from 1 to 730.");
  expect(document.activeElement).toBe(field("Number of dates, up to 730"));
  await set(field("Number of dates, up to 730"), "1");
  await set(field("Every how many"), "");
  await save();
  expect(alert()).toBe("Choose a whole number from 1 to 99.");
  const often = field("Every how many");
  expect(document.activeElement).toBe(often);
  expect(
    document.getElementById(often.getAttribute("aria-describedby") as string)?.textContent,
  ).toBe(alert());
  expect(onSave).not.toHaveBeenCalled();
  await set(often, "1");
  expect(chosen(field("Days, weeks or months"))).toBe("month");
  await set(often, "2");
  expect(await save()).toMatchObject({ repeats: "FREQ=MONTHLY;INTERVAL=2;BYDAY=1TH;COUNT=1" });
});
it("ends on a day, and says under the fields what is wrong", async () => {
  const { save } = await open(stored);
  await set(repeats(), "day");
  await set(field<HTMLSelectElement>("Ends repeating"), "until");
  await save();
  expect(alert()).toBe("Choose the last day it can be on.");
  await set(field("Last day it can be on"), "2027-01-10");
  await set(field("End date"), "2027-01-09");
  await save();
  expect(alert()).toContain("Each date must end before the next one starts.");
  expect(document.activeElement).toBe(field("End date"));
  await set(field("End date"), "2027-01-07");
  const until = new Date(2027, 0, 10, 23, 59, 59).toISOString().replace(/[-:]|\.\d+/g, "");
  expect((await save())?.repeats).toBe(`FREQ=DAILY;UNTIL=${until}`);
});
it.each([
  ["Etc/GMT+8", "GMT-8"],
  ["Etc/GMT-9", "GMT+9"],
])("shows the clock offset, not the reversed IANA sign in %s", async (timeZone, offset) => {
  const { save } = await open({ ...stored, repeats: "FREQ=WEEKLY", timeZone });
  expect(document.body.textContent).toContain(`Its dates follow the clock in ${offset}.`);
  expect(await save()).toMatchObject({ timeZone });
});
it("keeps an event's own rule, time zone and days left out, until it stops repeating", async () => {
  const zone = HERE === "Asia/Tokyo" ? "America/New_York" : "Asia/Tokyo";
  // Up to an hour in the middle of a day, as another app may write it.
  const rule = "FREQ=WEEKLY;UNTIL=20270311T120000Z";
  const startDate = new Date("2027-01-07T02:00:00Z");
  const endDate = new Date("2027-01-07T05:00:00Z");
  const skippedDates = [dayDate(zone === "Asia/Tokyo" ? "2027-01-14" : "2027-01-13")];
  const existing = { ...stored, startDate, endDate, repeats: rule, timeZone: zone, skippedDates };
  const { save, unmount } = await open(existing);
  expect(document.body.textContent).toContain(
    `Its dates follow the clock in ${zone === "Asia/Tokyo" ? "Tokyo" : "New York"}.`,
  );
  expect(await save()).toMatchObject({ repeats: rule, timeZone: zone, skippedDates });
  await unmount();
  const again = await open(existing);
  await set(repeats(), "never");
  const once = await again.save();
  for (const key of ["repeats", "timeZone", "skippedDates"]) expect(once).not.toHaveProperty(key);
});
it("leaves a rule from elsewhere alone and says so, also when the start moves", async () => {
  const { save } = await open({ ...stored, repeats: "FREQ=YEARLY", timeZone: HERE });
  expect(chosen(repeats())).toBe("Set elsewhere");
  expect(document.body.textContent).toContain("was set elsewhere and can't be shown here");
  await set(field("Start date"), "2027-01-08");
  expect(await save()).toMatchObject({ repeats: "FREQ=YEARLY", timeZone: HERE });
});
it("replaces a rule from elsewhere once another is chosen", async () => {
  const { save } = await open({ ...stored, repeats: "FREQ=YEARLY", timeZone: "Nowhere/Special" });
  await set(repeats(), "week");
  expect(texts(repeats())).toContain("Set elsewhere");
  expect(await save()).toMatchObject({ repeats: "FREQ=WEEKLY", timeZone: HERE });
});
it("keeps how a new event repeats through a reload, however far it is written", async () => {
  const onEdit = vi.fn();
  const { startDate, endDate } = stored;
  const template = { startDate, endDate, visibility: "link" as const };
  const first = await open(undefined, { onEdit, template });
  await set(repeats(), "fortnight");
  await set(field<HTMLSelectElement>("Ends repeating"), "until");
  const held = () => (onEdit.mock.lastCall as [KeptForm])[0];
  expect(held().template).toMatchObject({ repeats: "FREQ=WEEKLY;INTERVAL=2", timeZone: HERE });
  await set(field("Last day it can be on"), "2027-02-04");
  // The year as it is typed: nothing breaks on the way.
  await set(field("Start date"), "0002-01-07");
  await set(field("Start date"), "2027-01-07");
  keepForm(ME, { ...held(), id: "one" });
  const kept = keptForm(ME) as KeptForm;
  await first.unmount();
  await open(undefined, { template: kept.template });
  expect(chosen(repeats())).toBe("Every 2 weeks on Thursday");
  expect(field("Last day it can be on").value).toBe("2027-02-04");
});
it("keeps the exact unfinished fields on reload without turning them into another rule", async () => {
  const onEdit = vi.fn();
  const first = await open(undefined, { onEdit });
  await set(field("Start date"), "2030-01-08");
  await set(repeats(), "custom");
  await set(field("Every how many"), "101");
  await set(field<HTMLSelectElement>("Days, weeks or months"), "month");
  await set(field<HTMLSelectElement>("On"), "weekday");
  await set(field<HTMLSelectElement>("Ends repeating"), "count");
  await set(field("Number of dates, up to 730"), "0");
  await set(field("End date"), "2030-01-09");
  await set(field("End time"), "");
  keepForm(ME, { ...(onEdit.mock.lastCall as [KeptForm])[0], id: "one" });
  await first.unmount();
  const kept = keptForm(ME) as KeptForm;
  const restored = await open(undefined, {
    template: kept.template,
    kept: { ...kept, onRestart: vi.fn() },
  });
  expect(repeats().value).toBe("custom");
  expect(field("Every how many").value).toBe("101");
  expect(field("On").value).toBe("weekday");
  expect(field("Number of dates, up to 730").value).toBe("0");
  expect(field("End date").value).toBe("2030-01-09");
  expect(field("End time").value).toBe("");
  await restored.save();
  expect(restored.onSave).not.toHaveBeenCalled();
});
it("brings back days left out as dates", () => {
  const skippedDates = [dayDate("2027-01-14"), dayDate("2027-01-21")];
  keepForm(ME, {
    id: "one",
    template: { repeats: "FREQ=WEEKLY", timeZone: "Europe/London", skippedDates },
    invitees: [],
  });
  expect(keptForm(ME)?.template).toEqual({
    repeats: "FREQ=WEEKLY",
    timeZone: "Europe/London",
    skippedDates,
  });
});
