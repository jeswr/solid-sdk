// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  moveStart,
  optionsSummary,
  readWhen,
  reminderOffset,
  reminderParts,
  type When,
  whenFields,
} from "../src/apps/calendar/state/when";

const at = (text: string) => new Date(`2027-01-${text}:00.000Z`);
const timed: When = {
  allDay: false,
  startDay: "2027-01-04",
  startTime: "23:30",
  endDay: "2027-01-05",
  endTime: "00:30",
};

describe("the editor's date and time fields", () => {
  it("name the last day of an all-day event, not the day after it", () => {
    expect(readWhen("2027-01-04", "2027-01-07")).toMatchObject({
      allDay: true,
      startDay: "2027-01-04",
      endDay: "2027-01-06",
    });
    expect(readWhen("2027-01-04", undefined)).toMatchObject({ endDay: "2027-01-04" });
    expect(whenFields(readWhen("2027-01-04", "2027-01-07"))).toEqual({
      start: "2027-01-04",
      end: "2027-01-07",
    });
  });
  it("read timed events as wall-clock parts; one without an end lasts an hour", () => {
    expect(readWhen(at("04T23:30"), undefined)).toEqual(timed);
    expect(readWhen(at("04T23:30"), at("05T00:30"))).toEqual(timed);
    expect(whenFields(timed)).toEqual({ start: at("04T23:30"), end: at("05T00:30") });
  });
  it("leave an emptied part undefined", () => {
    expect(whenFields({ ...timed, startTime: "", endDay: "" })).toEqual({
      start: undefined,
      end: undefined,
    });
    expect(whenFields({ ...timed, allDay: true, startDay: "", endDay: "" })).toEqual({
      start: undefined,
      end: undefined,
    });
  });
  it("keep the event's length when its start moves", () => {
    expect(moveStart(timed, { startTime: "09:15" })).toMatchObject({
      endDay: "2027-01-04",
      endTime: "10:15",
    });
    expect(moveStart(timed, { startDay: "2027-02-28" })).toMatchObject({
      endDay: "2027-03-01",
      endTime: "00:30",
    });
    const days = readWhen("2027-01-04", "2027-01-07");
    expect(moveStart(days, { startDay: "2027-01-10" })).toMatchObject({ endDay: "2027-01-12" });
  });
  it("leave the end alone while a field is empty or the event would have no length", () => {
    expect(moveStart(timed, { startTime: "" })).toEqual({ ...timed, startTime: "" });
    const empty = { ...timed, endTime: "" };
    expect(moveStart(empty, { startTime: "09:00" })).toEqual({ ...empty, startTime: "09:00" });
    const backwards = { ...timed, endDay: "2027-01-01" };
    expect(moveStart(backwards, { startTime: "09:00" })).toEqual({
      ...backwards,
      startTime: "09:00",
    });
  });
});

describe("reminders", () => {
  it.each([
    ["-PT15M", 15, "minutes"],
    ["-PT90M", 90, "minutes"],
    ["-PT120M", 2, "hours"],
    ["-P2D", 2, "days"],
    ["-P14D", 2, "weeks"],
    ["PT0S", 0, "minutes"],
  ] as const)("reads %s as an amount and a unit", (offset, amount, unit) => {
    expect(reminderParts(offset)).toEqual({ amount, unit });
  });
  it("leaves one after the start, or in odd seconds, as it is stored", () => {
    expect(reminderParts("PT5M")).toBeUndefined();
    expect(reminderParts("-PT30S")).toBeUndefined();
  });
  it("writes whole amounts, and weeks as days", () => {
    expect(reminderOffset(20, "minutes")).toBe("-PT20M");
    expect(reminderOffset(3.9, "hours")).toBe("-PT3H");
    expect(reminderOffset(1, "days")).toBe("-P1D");
    expect(reminderOffset(2, "weeks")).toBe("-P14D");
    expect(reminderOffset(-1, "days")).toBe("PT0M");
    expect(reminderOffset(Number.NaN, "days")).toBe("PT0M");
  });
});

it("sums up the collapsed options in one line", () => {
  const say = (offset: { triggerOffset?: string | undefined }) => offset.triggerOffset ?? "";
  expect(optionsSummary({}, "Does not repeat", say)).toBe("Does not repeat · No reminders");
  expect(
    optionsSummary(
      { timeZone: "America/New_York", reminders: [{ triggerOffset: "At event start" }] },
      "Weekly on Mon",
      say,
    ),
  ).toBe("New York time · Weekly on Mon · Reminder at event start");
  expect(
    optionsSummary({ reminders: [{ triggerOffset: "a" }, { triggerOffset: "b" }] }, "Daily", say),
  ).toBe("Daily · 2 reminders");
});
