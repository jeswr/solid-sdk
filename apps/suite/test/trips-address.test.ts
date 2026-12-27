// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// The addresses that a link to a trip can have.
import { expect, it } from "vitest";
import {
  isTripAddress,
  MOST_NAMED,
  othersTrip,
  sharedTripHref,
} from "../src/apps/trips/lib/address";

const ben = "https://ben.example/pod/trips/lisbon.ttl";
const read = (href: string) => new URL(href, "https://suite.example").searchParams;

it("names the trip in full and its bookings by file name, once each and not without end", () => {
  const booking = (name: string) => `https://ben.example/pod/trips/reservations/${name}.ttl#it`;
  const href = sharedTripHref(ben, [booking("a b"), booking("c"), booking("c")]);
  expect(read(href).get("trip")).toBe(ben);
  expect(read(href).getAll("with")).toEqual(["a b.ttl", "c.ttl"]);
  expect(read(sharedTripHref(ben)).has("with")).toBe(false);
  const many = Array.from({ length: MOST_NAMED + 5 }, (_, at) => booking(`b${at}`));
  expect(read(sharedTripHref(ben, many)).getAll("with")).toHaveLength(MOST_NAMED);
});

it("knows a trip in someone else's pod from one of the reader's own", () => {
  const mine = "https://anna.example/";
  expect(othersTrip(ben, mine)).toBe(ben);
  for (const param of [null, undefined, "", "lisbon.ttl", `${mine}trips/lisbon.ttl`])
    expect(othersTrip(param, mine)).toBeUndefined();
});

it.each([
  "javascript:alert(1)//trips/a",
  "ftp://ben.example/trips/a.ttl",
  "https://ben.example/trips/",
  "https://ben.example/trips/reservations/a.ttl",
  "https://ben.example/notes/a.ttl",
  "https://ben.example/trips/a.ttl#it",
  "https://ben.example/trips/a.ttl?b",
  "https://ben.example/trips/list.ttl.acl",
  "https://ben.example/trips/.acr",
  "https://ben.example/trips/look%2Emeta",
  "https://ben.example/trips/reservations%2Fhotel.ttl",
  "https://ben.example/trips/%252Fhidden.ttl",
])("doesn't take %s for a trip", (url) => {
  expect(isTripAddress(url)).toBe(false);
});
