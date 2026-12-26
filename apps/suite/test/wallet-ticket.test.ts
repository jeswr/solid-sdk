// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { readTicket, writeTicketField } from "@/apps/wallet/lib/ticket";

it("edits just the lines used by pass files, keeping all other text", () => {
  const note = "Ring Jo\nStarts: 7:45\nSeat: 22A\nGate: B6\nDoor time: 7:15";
  expect(readTicket(note)).toEqual({ time: "7:45", seat: "22A", gate: "B6" });
  const moved = writeTicketField(note, "time", "08:30");
  expect(moved).toBe(note.replace("7:45", "08:30"));
  const clear = writeTicketField(moved, "time", "");
  expect(clear).toBe(note.replace("Starts: 7:45\n", ""));
  expect(writeTicketField(clear, "time", "")).toBe(clear);
  expect(writeTicketField(clear, "seat", "Terrace ")).toContain("Seat: Terrace \n");
  expect(writeTicketField("Departs: 2027-09-03 06:00\nSeat: 5", "time", "")).toBe(
    "Departs: 2027-09-03\nSeat: 5",
  );
});
it("preserves incomplete notes and keeps one field per line when adding details", () => {
  const base = "Gate closes at 12:15\nTime: check in online\n";
  expect(readTicket()).toEqual({ time: "", seat: "", gate: "" });
  expect(readTicket(base)).toEqual(readTicket());
  const time = writeTicketField(base, "time", "12:10");
  expect(time).toBe(`${base}Time: 12:10`);
  const seat = writeTicketField(time, "seat", "C5");
  expect(seat).toBe(`${time}\nSeat: C5`);
  expect(writeTicketField("", "gate", "East")).toBe("Gate: East");
  expect(writeTicketField("Help\r\nGate: A", "gate", "")).toBe("Help");
  expect(writeTicketField("Seat: 4C\r\nHelp", "seat", "")).toBe("Help");
  expect(readTicket("DEPARTURE TIME: 2027-01-01 00:00\ngate:3\nSEAT: N1")).toEqual({
    time: "00:00",
    seat: "N1",
    gate: "3",
  });
});
