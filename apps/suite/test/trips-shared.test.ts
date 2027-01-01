// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// What the page of someone else's trip asks for, and what it says is missing.
import { expect, it } from "vitest";
import { MOST_NAMED } from "../src/apps/trips/lib/address";
import {
  bookingsNamed,
  knownBookings,
  rememberBookings,
  sharedTripsKey,
  withheld,
} from "../src/apps/trips/lib/shared";

const trip = "https://ben.example/trips/lisbon.ttl";
const beside = (name: string) => `https://ben.example/trips/reservations/${name}`;

it("takes only file names beside the trip from its link, once each and not without end", () => {
  expect(bookingsNamed(trip, ["a.ttl", "a.ttl", "../b.ttl", "https://x.example/c", ""])).toEqual([
    beside("a.ttl"),
  ]);
  const many = Array.from({ length: MOST_NAMED + 5 }, (_, at) => `${at}.ttl`);
  expect(bookingsNamed(trip, many)).toHaveLength(MOST_NAMED);
});

it("asks once for a private booking, and counts the others by what can be done about them", () => {
  const unread = [401, 401, 403, 404, 410, 500, undefined].map((status, at) => ({
    url: beside(`${at}`),
    status,
  }));
  const found = { unread, elsewhere: 2 };
  expect(withheld(found, new Set([beside("1")]), true)).toEqual({
    ask: [beside("0")],
    closed: 4,
    gone: 2,
    failed: 2,
  });
  expect(withheld(found, new Set(), false)).toMatchObject({ ask: [], closed: 5 });
});

it("keeps each account's list apart", () => {
  expect(sharedTripsKey("https://a.example/me")).not.toBe(sharedTripsKey("https://b.example/me"));
});

it("keeps the bookings of the trips in the list, and of no other", () => {
  const data = new Map<string, string>();
  const storage = () =>
    ({
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    }) as unknown as Storage;
  const me = "https://anna.example/me";
  const other = "https://ben.example/trips/other.ttl";
  expect(knownBookings(storage, me, trip)).toEqual([]);
  rememberBookings(storage, me, [{ url: trip }], {
    url: trip,
    bookings: [`${beside("a.ttl")}#it`],
  });
  rememberBookings(storage, me, [{ url: other }, { url: trip }], { url: other, bookings: [] });
  expect(knownBookings(storage, me, trip)).toEqual(["a.ttl"]);
  expect([...data.keys()]).toEqual([`trips:shared:${me}:bookings`]);
  // A partial refresh keeps only the previously opened names among the failed reads.
  for (const status of [undefined, 408, 429, 503]) {
    rememberBookings(storage, me, [{ url: trip }], {
      url: trip,
      bookings: [`${beside("b.ttl")}#it`],
      unread: [
        { url: beside("a.ttl"), status },
        { url: beside("new.ttl"), status },
      ],
    });
    expect(knownBookings(storage, me, trip)).toEqual(["b.ttl", "a.ttl"]);
  }
  // The agreement was taken back while the trip was being read: "a" is still asked for next time.
  // One that was never opened isn't, and neither is one its owner has closed.
  rememberBookings(storage, me, [{ url: trip }], {
    url: trip,
    bookings: [],
    unread: [
      { url: beside("a.ttl"), status: 401 },
      { url: beside("new.ttl"), status: 401 },
    ],
  });
  expect(knownBookings(storage, me, trip)).toEqual(["a.ttl"]);
  for (const status of [403, 404, 410]) {
    rememberBookings(storage, me, [{ url: trip }], {
      url: trip,
      bookings: [`${beside("a.ttl")}#it`],
    });
    rememberBookings(storage, me, [{ url: trip }], {
      url: trip,
      bookings: [],
      unread: [{ url: beside("a.ttl"), status }],
    });
    expect(knownBookings(storage, me, trip)).toEqual([]);
  }
  rememberBookings(storage, me, [{ url: other }]);
  expect(knownBookings(storage, me, trip)).toEqual([]);
  rememberBookings(storage, me, []);
  expect(data.size).toBe(0);
  // Whatever else is stored there is no list of names.
  for (const stored of ["[", "null", `{"${trip}":"a"}`, `{"${trip}":[1]}`]) {
    data.set(`trips:shared:${me}:bookings`, stored);
    expect(knownBookings(storage, me, trip)).toEqual([]);
  }
  const blocked = () => {
    throw new Error("blocked");
  };
  expect(knownBookings(blocked, me, trip)).toEqual([]);
  rememberBookings(blocked, me, [{ url: trip }], { url: trip, bookings: [] });
});
