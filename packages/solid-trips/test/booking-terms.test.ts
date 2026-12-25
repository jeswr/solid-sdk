// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { expect, it, vi } from "vitest";
import { buildReservation, entities, parseReservations, SCHEMA } from "../src/index.js";

const url = "https://example.test/trips/reservations/one.ttl";
const id = `${url}#it`;
it("leaves out unreadable provider, status, date, and ticket terms in a connector booking", () => {
  const data = new Store(
    entities.LodgingReservation.build(id, { tickets: [`${url}#without-details`] }),
  );
  const root = new TermWrapper(id, data, DataFactory);
  for (const field of ["provider", "reservationStatus", "checkinTime"]) {
    OptionalAs.object(root, SCHEMA + field, 45, (number, factory) =>
      factory.literal(
        String(number),
        factory.namedNode("http://www.w3.org/2001/XMLSchema#integer"),
      ),
    );
  }
  OptionalAs.object(root, SCHEMA + "dateModified", url, (value, factory) =>
    factory.namedNode(value),
  );
  const [read] = parseReservations(data, url);
  expect(read?.kind).toBe("LodgingReservation");
  for (const key of ["provider", "status", "start", "modified", "tickets"] as const)
    expect(read?.[key]).toBeUndefined();
});
it("does not write a booking whose times would change on reading", () => {
  const read = vi.spyOn(entities.FlightReservation, "parse").mockReturnValueOnce(undefined);
  try {
    expect(() => buildReservation(url, { kind: "FlightReservation", start: "2027-04-02" })).toThrow(
      "Use a valid ISO",
    );
  } finally {
    read.mockRestore();
  }
});
