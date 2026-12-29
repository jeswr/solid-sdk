// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { airport, airports, atZone, isTimeZone, zonedTime, zoneOfPlace } from "../src/index.js";

describe("airports and places", () => {
  it("knows an airport by its code in any case, and says nothing for others", () => {
    expect(airport(" lhr ")).toEqual({
      code: "LHR",
      city: "London",
      name: "London Heathrow",
      zone: "Europe/London",
    });
    expect(airport("QQQ")).toBeUndefined();
    expect(airport(undefined)).toBeUndefined();
  });
  it("lists each airport once, in a zone this runtime has", () => {
    const all = airports();
    expect(new Set(all.map((entry) => entry.code)).size).toBe(all.length);
    expect(all.length).toBeGreaterThan(250);
    for (const entry of all) {
      expect(entry.code).toMatch(/^[A-Z]{3}$/);
      expect(entry.city).toBeTruthy();
      expect(isTimeZone(entry.zone)).toBe(true);
    }
  });
  it.each([
    ["12 Example Square, Lisbon", "Europe/Lisbon"],
    ["lisbon, portugal", "Europe/Lisbon"],
    ["New York", "America/New_York"],
    ["York", "Europe/London"],
    ["Malaga", "Europe/Madrid"],
    ["Ghent Sint-Pieters", "Europe/Brussels"],
    ["London Road, Edinburgh", "Europe/London"],
    ["Lisbon Street, Tokyo", "Asia/Tokyo"],
    ["Rio de Janeiro", "America/Sao_Paulo"],
    ["Nowhere in particular", undefined],
    ["", undefined],
    [undefined, undefined],
  ])("reads the zone of %s", (place, zone) => {
    expect(zoneOfPlace(place)).toBe(zone);
  });
});
describe("times in a zone", () => {
  it.each([
    ["2027-01-08T09:30", "Europe/Lisbon", "2027-01-08T09:30:00+00:00"],
    ["2027-07-08T09:30", "Europe/Lisbon", "2027-07-08T09:30:00+01:00"],
    ["2027-01-08T09:30:15", "America/New_York", "2027-01-08T09:30:15-05:00"],
    ["2027-01-08T00:10", "Asia/Kathmandu", "2027-01-08T00:10:00+05:45"],
    // Clocks go forward at 01:00 on 28 March 2027 and back at 02:00 on 31 October 2027.
    ["2027-03-28T00:59", "Europe/London", "2027-03-28T00:59:00+00:00"],
    ["2027-03-28T01:30", "Europe/London", "2027-03-28T01:30:00+00:00"],
    ["2027-03-28T02:00", "Europe/London", "2027-03-28T02:00:00+01:00"],
    ["2027-10-31T01:30", "Europe/London", "2027-10-31T01:30:00+01:00"],
    ["2027-10-31T02:00", "Europe/London", "2027-10-31T02:00:00+00:00"],
  ])("gives %s in %s its offset for that day", (local, zone, expected) => {
    expect(zonedTime(local, zone)).toBe(expected);
  });
  it("moves an instant onto a zone's clock", () => {
    expect(atZone("2027-07-08T08:30:00Z", "Europe/Lisbon")).toBe("2027-07-08T09:30:00+01:00");
    expect(atZone("2027-01-08T23:30:00-05:00", "Asia/Tokyo")).toBe("2027-01-09T13:30:00+09:00");
  });
  it("refuses what is not a time or a zone", () => {
    expect(() => zonedTime("2027-01-08", "Europe/Lisbon")).toThrow(TypeError);
    expect(() => zonedTime("2027-99-08T09:30", "Europe/Lisbon")).toThrow(TypeError);
    expect(() => atZone("soon", "Europe/Lisbon")).toThrow(TypeError);
    expect(isTimeZone("Lisbon Standard Time")).toBe(false);
    expect(isTimeZone(undefined)).toBe(false);
  });
});

it("finds no time zone in punctuation alone", () => expect(zoneOfPlace("... --")).toBeUndefined());
