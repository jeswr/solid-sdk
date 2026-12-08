// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DateTimeField } from "../src/date-time/date-time-field.js";
import { parseDateTime } from "../src/date-time/date-value.js";

// The host zone skips 01:00 to 02:00 on 28 March 2027.
process.env.TZ = "Europe/London";
afterEach(cleanup);
const reference = new Date("2027-03-27T10:00:00Z");

describe("wall-clock parsing", () => {
  it("keeps a time the host zone's clock change skips", () => {
    // Read as a host instant, 01:30 that night does not exist and comes back as 02:30.
    expect(parseDateTime("28 March 2027 1:30am", "en-GB", reference)).toEqual({
      status: "valid",
      value: { kind: "dateTime", dateTime: "2027-03-28T01:30:00.000Z" },
    });
    expect(
      new Date("2027-03-28T01:30:00.000Z").toLocaleTimeString("en-GB", {
        timeZone: "Europe/London",
      }),
    ).toBe("02:30:00");
    expect(parseDateTime("28 March 2027 1:30am", "en-GB", reference, { wallClock: true })).toEqual({
      status: "valid",
      value: { kind: "dateTime", dateTime: "2027-03-28T01:30:00.000Z" },
    });
    // In summer the host is an hour ahead of UTC: the wall clock is still written as typed.
    expect(parseDateTime("5 July 2027 9am", "en-GB", reference)).toEqual({
      status: "valid",
      value: { kind: "dateTime", dateTime: "2027-07-05T08:00:00.000Z" },
    });
    expect(parseDateTime("5 July 2027 9am", "en-GB", reference, { wallClock: true })).toEqual({
      status: "valid",
      value: { kind: "dateTime", dateTime: "2027-07-05T09:00:00.000Z" },
    });
    expect(parseDateTime("tomorrow 1:30am", "en-GB", reference, { wallClock: true })).toEqual({
      status: "valid",
      value: { kind: "dateTime", dateTime: "2027-03-28T01:30:00.000Z" },
    });
  });
  it("reads all-day dates from the typed day, and refuses text that names a zone", () => {
    expect(parseDateTime("tomorrow", "en-GB", reference, { wallClock: true })).toEqual({
      status: "valid",
      value: { kind: "date", date: "2027-03-28" },
    });
    expect(parseDateTime("10/11/2027", "en-US", reference, { wallClock: true })).toEqual({
      status: "valid",
      value: { kind: "date", date: "2027-10-11" },
    });
    expect(parseDateTime("tomorrow 5pm EST", "en-GB", reference).status).toBe("valid");
    expect(parseDateTime("tomorrow 5pm EST", "en-GB", reference, { wallClock: true }).status).toBe(
      "invalid",
    );
    expect(parseDateTime("nonsense", "en-GB", reference, { wallClock: true }).status).toBe(
      "invalid",
    );
  });
});

describe("DateTimeField with wallClock", () => {
  it("shows and emits the wall clock, also inside the host zone's skipped hour", () => {
    const onChange = vi.fn();
    const view = render(
      <DateTimeField
        label="Start"
        locale="en-GB"
        wallClock
        value={{ kind: "dateTime", dateTime: "2027-03-28T01:30:00.000Z" }}
        onChange={onChange}
        referenceDate={reference}
      />,
    );
    const input = screen.getByLabelText("Start") as HTMLInputElement;
    expect(input.value).toBe("Sunday, 28 March 2027 at 01:30");
    expect(screen.getByRole("status").textContent).toBe("Sunday, 28 March 2027 at 01:30");
    fireEvent.change(input, { target: { value: "28 March 2027 1:45am" } });
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "dateTime",
      dateTime: "2027-03-28T01:45:00.000Z",
    });
    expect(screen.getByRole("status").textContent).toBe("Sunday, 28 March 2027 at 01:45");
    // An account locale change reinterprets the draft in the same mode.
    fireEvent.change(input, { target: { value: "10/11/2027 1:30am" } });
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "dateTime",
      dateTime: "2027-11-10T01:30:00.000Z",
    });
    const typed = { kind: "dateTime" as const, dateTime: "2027-11-10T01:30:00.000Z" };
    for (const locale of ["en-GB", "en-US"])
      view.rerender(
        <DateTimeField
          label="Start"
          locale={locale}
          wallClock
          value={typed}
          onChange={onChange}
          referenceDate={reference}
        />,
      );
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "dateTime",
      dateTime: "2027-10-11T01:30:00.000Z",
    });
  });
  it("without wallClock shows the same value in the host zone, an hour later", () => {
    render(
      <DateTimeField
        label="Start"
        locale="en-GB"
        value={{ kind: "dateTime", dateTime: "2027-03-28T01:30:00.000Z" }}
        onChange={vi.fn()}
      />,
    );
    expect((screen.getByLabelText("Start") as HTMLInputElement).value).toBe(
      "Sunday, 28 March 2027 at 02:30",
    );
  });
});
