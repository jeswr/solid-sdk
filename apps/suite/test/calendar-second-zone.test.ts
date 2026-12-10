// AUTHORED-BY Claude Opus 5.5
import { beforeEach, expect, it } from "vitest";
import {
  parseSecondZone,
  secondZoneHours,
  secondZoneKey,
  useSecondZone,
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
