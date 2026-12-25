// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { sampleBoardingPass } from "@/apps/wallet/demo/sample";
import { boardingPassDetails } from "@/apps/wallet/lib/boarding-pass";

const code = (name: string, day = "018", seat = "012A", flight = "0204 ") =>
  `pdf417:M1${name.padEnd(20)}EQX7RTP LHRLISEX ${flight}${day}Y${seat}0042 100`;
const now = new Date("2026-12-24T12:00:00Z");

describe("a boarding pass's code", () => {
  it("says who flies, where, when and in which seat", () => {
    expect(boardingPassDetails(code("WILDER/ALICE MRS"), now)).toEqual({
      name: "Flight LHR to LIS",
      identifier: "QX7RTP",
      holder: "Alice Wilder",
      date: "2027-01-18",
      notes: "Flight: EX 204\nSeat: 12A",
    });
  });
  it("reads the sample's own code", () => {
    const flight = new Date("2026-12-30T00:00:00Z");
    expect(boardingPassDetails(sampleBoardingPass(flight), now)).toMatchObject({
      holder: "Alice Wilder",
      date: "2026-12-30",
    });
  });
  it("takes a flight of the last weeks for this year's, and an earlier day for next year's", () => {
    expect(boardingPassDetails(code("A/B", "340"), now)?.date).toBe("2026-12-06");
    expect(boardingPassDetails(code("A/B", "200"), now)?.date).toBe("2027-07-19");
    expect(boardingPassDetails(code("A/B", "350"), new Date("2027-01-03"))?.date).toBe(
      "2026-12-16",
    );
    expect(boardingPassDetails(code("A/B", "000"), now)?.date).toBeUndefined();
    expect(boardingPassDetails(code("A/B", "399"), now)?.date).toBeUndefined();
  });
  it("leaves out a seat that isn't given yet and a name that is one word", () => {
    expect(boardingPassDetails(code("MADONNA", "018", "INF ", "0007A"), now)).toMatchObject({
      holder: "Madonna",
      notes: "Flight: EX 7A",
    });
    expect(boardingPassDetails(code("O'NEILL-SMITH/ÉVA"), now)?.holder).toBe("Éva O'Neill-Smith");
    expect(boardingPassDetails(code(""), now)?.holder).toBeUndefined();
  });
  it("goes without a reference that isn't there", () => {
    const blank = code("A/B").replace("QX7RTP ", " ".repeat(7));
    expect(boardingPassDetails(blank, now)).toMatchObject({ holder: "B A", identifier: undefined });
  });
  it("says nothing about any other code", () => {
    expect(boardingPassDetails("qrCode:HELLO", now)).toBeUndefined();
    expect(boardingPassDetails("", now)).toBeUndefined();
  });
});
