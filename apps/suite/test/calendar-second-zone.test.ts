// AUTHORED-BY Claude Opus 5.5
import "./helpers/british-dates";
import { beforeEach, expect, it } from "vitest";
import {
  parseSecondZone,
  secondZoneColumn,
  secondZoneHours,
  secondZoneKey,
  useSecondZone,
  zoneCity,
  zoneShortName,
} from "../src/apps/calendar/state/second-zone";
import { act, h, mount } from "./drive-ui-dom";

const WEBID = "https://alice.example/profile/card#me";
beforeEach(() => localStorage.clear());

it("accepts only zones the runtime knows", () => {
  expect(secondZoneKey(WEBID)).toBe(`suite:calendar:second-zone:${WEBID}`);
  expect(parseSecondZone("Asia/Kolkata")).toBe("Asia/Kolkata");
  expect(parseSecondZone("Mars/Olympus_Mons")).toBe("");
  expect(parseSecondZone("")).toBe("");
  expect(parseSecondZone(null)).toBe("");
});

it("labels each grid hour with the second zone's clock and its day", () => {
  const hours = secondZoneHours("2026-11-03", "America/New_York", "Europe/London");
  expect(hours).toHaveLength(24);
  expect(hours?.[0]).toEqual({ time: "19:00", dayOffset: -1 });
  expect(hours?.[5]).toEqual({ time: "00:00", dayOffset: 0 });
  expect(hours?.[15]).toEqual({ time: "10:00", dayOffset: 0 });
  const india = secondZoneHours("2026-11-03", "Asia/Kolkata", "Europe/London");
  expect(india?.[19]).toEqual({ time: "00:30", dayOffset: 1 });
  expect(india?.[9]).toEqual({ time: "14:30", dayOffset: 0 });
});

it("follows the second zone across its own clock change", () => {
  // New York leaves summer time on Sunday 1 November 2026 at 02:00 (06:00 UTC).
  const hours = secondZoneHours("2026-11-01", "America/New_York", "Europe/London");
  expect(hours?.[5]?.time).toBe("01:00");
  expect(hours?.[6]?.time).toBe("01:00");
  expect(hours?.[7]?.time).toBe("02:00");
});

it("shows no second column for no zone, the viewer's own zone or a bad zone", () => {
  expect(secondZoneHours("2026-11-03", "", "Europe/London")).toBeUndefined();
  expect(secondZoneHours("2026-11-03", "Europe/London", "Europe/London")).toBeUndefined();
  expect(secondZoneHours("2026-11-03", "Mars/Olympus_Mons", "Europe/London")).toBeUndefined();
  // The default viewer zone is the runtime's (Europe/London in this suite).
  expect(secondZoneHours("2026-11-03", "Europe/London")).toBeUndefined();
});

it("names zones briefly", () => {
  const at = new Date(Date.UTC(2026, 10, 3, 12));
  expect(zoneShortName("Europe/London", at)).toBe("GMT");
  expect(zoneShortName("Europe/London", new Date(Date.UTC(2026, 6, 3, 12)))).toBe("BST");
  expect(zoneShortName("Asia/Kolkata", at)).toBe("GMT+5:30");
});

it("keeps the choice per account and shares it between components", async () => {
  let latest: [string, (zone: string) => void] | undefined;
  function Probe() {
    latest = useSecondZone(WEBID);
    return h("output", null, latest[0] || "none");
  }
  const mounted = await mount(h(Probe));
  expect(mounted.host.textContent).toBe("none");
  await act(() => latest?.[1]("Asia/Tokyo"));
  expect(mounted.host.textContent).toBe("Asia/Tokyo");
  expect(localStorage.getItem(secondZoneKey(WEBID))).toBe("Asia/Tokyo");
  await act(() => latest?.[1]("Nowhere/Else"));
  expect(mounted.host.textContent).toBe("none");
  await mounted.unmount();
});

const LONDON = "Europe/London";
const NEW_YORK = "America/New_York";
function week(from: string): string[] {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
  );
}

it("computes the column for the shown day and notes a change elsewhere in the week (26 Oct 2026)", () => {
  // New York leaves summer time on Sunday 1 November; London left a week earlier.
  const days = week("2026-10-26");
  const monday = secondZoneColumn(days, "2026-10-26", NEW_YORK, LONDON);
  expect(monday?.hours[12]).toEqual({ time: "08:00", dayOffset: 0 });
  expect(monday?.names).toEqual(["GMT-4", "GMT"]);
  expect(monday?.note).toBe(
    "New York changes its clocks on Sun 1 Nov. The New York times beside the grid are for Mon 26 Oct.",
  );
  expect(monday?.short).toBe("Clocks change Sun 1 Nov");
  expect(monday?.label).toBe(
    "Times in New York (GMT-4) and London (GMT). New York changes its clocks on Sun 1 Nov. The New York times beside the grid are for Mon 26 Oct",
  );
  // On Sunday itself, the 12:00 line reads 07:00 New York time, not 08:00.
  const sunday = secondZoneColumn(days, "2026-11-01", NEW_YORK, LONDON);
  expect(sunday?.hours[0]).toEqual({ time: "20:00", dayOffset: -1 });
  expect(sunday?.hours[5]?.time).toBe("01:00");
  expect(sunday?.hours[6]?.time).toBe("01:00");
  expect(sunday?.hours[12]).toEqual({ time: "07:00", dayOffset: 0 });
  expect(sunday?.names).toEqual(["GMT-5", "GMT"]);
  // A day view on the change day notes it too, without naming the shown day.
  expect(secondZoneColumn(["2026-11-01"], "2026-11-01", NEW_YORK, LONDON)?.note).toBe(
    "New York changes its clocks on Sun 1 Nov.",
  );
  // The following week has no change: no note.
  const next = secondZoneColumn(week("2026-11-02"), "2026-11-02", NEW_YORK, LONDON);
  expect(next).toEqual({
    hours: expect.any(Array),
    names: ["GMT-5", "GMT"],
    label: "Times in New York (GMT-5) and London (GMT)",
  });
});

it("handles the viewer's 23-hour day (London, Sun 28 Mar 2027) and the Monday after", () => {
  const hours = secondZoneHours("2027-03-28", NEW_YORK, LONDON);
  expect(hours?.[0]).toEqual({ time: "20:00", dayOffset: -1 });
  // 01:00 does not exist on London's clock that day: the line has no second time.
  expect(hours?.[1]).toEqual({ time: "", dayOffset: 0 });
  expect(hours?.[2]).toEqual({ time: "21:00", dayOffset: -1 });
  expect(hours?.[12]).toEqual({ time: "07:00", dayOffset: 0 });
  const column = secondZoneColumn(week("2027-03-22"), "2027-03-28", NEW_YORK, LONDON);
  expect(column?.names).toEqual(["GMT-4", "BST"]);
  expect(column?.note).toBe(
    "London changes its clocks on Sun 28 Mar. The New York times beside the grid are for Sun 28 Mar.",
  );
  // Monday 29 March 2027: both on summer time, the gap is 5 hours all week.
  const monday = secondZoneColumn(week("2027-03-29"), "2027-03-29", NEW_YORK, LONDON);
  expect(monday?.hours[0]).toEqual({ time: "19:00", dayOffset: -1 });
  expect(monday?.hours[12]).toEqual({ time: "07:00", dayOffset: 0 });
  expect(monday?.hours.every((hour) => hour.time !== "")).toBe(true);
  expect(monday?.note).toBeUndefined();
});

it("uses the first of the repeated hour on the viewer's 25-hour day (London, Sun 25 Oct 2026)", () => {
  const hours = secondZoneHours("2026-10-25", NEW_YORK, LONDON);
  expect(hours?.[0]).toEqual({ time: "19:00", dayOffset: -1 });
  expect(hours?.[1]).toEqual({ time: "20:00", dayOffset: -1 });
  expect(hours?.[2]).toEqual({ time: "22:00", dayOffset: -1 });
});

it("notes nothing when both clocks move together, and both when they move by different amounts", () => {
  expect(secondZoneColumn(week("2026-10-19"), "2026-10-19", "Europe/Paris", LONDON)?.note).toBe(
    undefined,
  );
  // Sydney moves an hour and Lord Howe Island half an hour on the same Sunday.
  const column = secondZoneColumn(
    ["2026-10-04"],
    "2026-10-04",
    "Australia/Lord_Howe",
    "Australia/Sydney",
  );
  expect(column?.note).toBe(
    "Lord Howe changes its clocks on Sun 4 Oct. Sydney changes its clocks on Sun 4 Oct.",
  );
  expect(column?.short).toBe("Clocks change Sun 4 Oct");
});

it("gives up on dates the runtime cannot convert", () => {
  expect(secondZoneColumn(["2026-11-03"], "2026-11-03", "", LONDON)).toBeUndefined();
  expect(
    secondZoneColumn(["2099-12-30", "2099-12-31"], "2099-12-30", NEW_YORK, LONDON),
  ).toBeUndefined();
});

it("names a zone's place plainly", () => {
  expect(zoneCity("America/New_York")).toBe("New York");
  expect(zoneCity("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
  expect(zoneCity("UTC")).toBe("UTC");
});
