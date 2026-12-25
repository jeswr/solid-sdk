// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Reading a trip in someone else's pod: what is asked for, and what is taken from the answers.
import { expect, it } from "vitest";
import {
  bookingBeside,
  isTrusted,
  MAX_SHARED_BOOKINGS,
  NotATripError,
  type ReservationInput,
  readSharedTrip,
  serializeReservation,
  serializeTrip,
  type Trip,
} from "../src/index.js";

const url = "https://alice.example/trips/lisbon.ttl";
const beside = (name: string) => `https://alice.example/trips/reservations/${name}`;
const base: Trip = {
  id: `${url}#it`,
  name: "Lisbon",
  startDate: "2027-01-08",
  endDate: "2027-01-11",
  reservations: [],
};
const stay: ReservationInput = {
  kind: "LodgingReservation",
  title: "Casa Azul",
  reservationNumber: "ABC123",
  source: "https://alice.example/mail/messages/1",
};
async function pod(trip: Partial<Trip>, files: Record<string, string | number> = {}) {
  const all = new Map(Object.entries(files));
  all.set(url, await serializeTrip({ ...base, ...trip }));
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    asked.push(target);
    init?.signal?.throwIfAborted();
    const body = all.get(target) ?? 404;
    if (body === 0) throw new TypeError("no connection");
    return typeof body === "number"
      ? new Response(null, { status: body })
      : new Response(body, { headers: { "content-type": "text/turtle" } });
  };
  return { fetch, asked };
}

it("reads the trip and the bookings beside it, and passes on no claim that one is right", async () => {
  const { fetch } = await pod(
    { notes: "Bring a hat", reservations: ["a", "b"].map((name) => `${beside(name)}#it`) },
    {
      [beside("a")]: await serializeReservation(beside("a"), { ...stay, trust: "verified" }),
      [beside("b")]: await serializeReservation(beside("b"), { ...stay, trust: "unverified" }),
    },
  );
  const shared = await readSharedTrip(fetch, url);
  expect(shared).toMatchObject({
    trip: { name: "Lisbon", notes: "Bring a hat" },
    unread: [],
    elsewhere: 0,
  });
  expect(shared.bookings).toHaveLength(2);
  const [a, b] = shared.bookings;
  expect(a).toMatchObject({ title: "Casa Azul", reservationNumber: "ABC123" });
  expect(shared.bookings.some(isTrusted)).toBe(false);
  expect(a).not.toHaveProperty("trust");
  expect(a).not.toHaveProperty("origin");
  expect(a).not.toHaveProperty("source");
  expect(b?.trust).toBe("unverified");
});
it("asks for nothing but the trip and the bookings beside it", async () => {
  const { fetch, asked } = await pod({
    reservations: [
      "https://tracker.example/x#it",
      "https://alice.example/mail/messages/1#it",
      "https://alice.example/trips/reservations/deeper/a#it",
      "https://alice.example/trips/reservations/a?x=1#it",
      `${beside("a")}#other`,
      "https://alice.example/bob/trips/reservations/a#it",
    ],
  });
  expect(await readSharedTrip(fetch, url)).toMatchObject({
    bookings: [],
    unread: [],
    elsewhere: 6,
  });
  expect(asked).toEqual([url]);
});
it("lists each booking that can't be read with the answer it got", async () => {
  const names = ["a", "b", "c", "d"];
  const { fetch } = await pod(
    { reservations: names.map((name) => `${beside(name)}#it`) },
    { [beside("a")]: 401, [beside("b")]: 403, [beside("c")]: 0, [beside("d")]: "" },
  );
  const { unread } = await readSharedTrip(fetch, url);
  expect(unread).toHaveLength(4);
  expect(unread).toEqual(
    expect.arrayContaining([
      { url: beside("a"), status: 401 },
      { url: beside("b"), status: 403 },
      { url: beside("c"), status: undefined },
      { url: beside("d"), status: undefined },
    ]),
  );
});
it("bounds how much is read and how long a text is", async () => {
  const { fetch, asked } = await pod({
    name: "n".repeat(1000),
    notes: "w".repeat(50_000),
    reservations: Array.from(
      { length: MAX_SHARED_BOOKINGS + 5 },
      (_, at) => `${beside(`${at}`)}#it`,
    ),
  });
  const { trip, elsewhere } = await readSharedTrip(fetch, url);
  expect(asked).toHaveLength(MAX_SHARED_BOOKINGS + 1);
  expect(elsewhere).toBe(5);
  expect(trip.name).toHaveLength(301);
  expect(trip.notes).toHaveLength(10_001);
  expect(trip.id).toBe(`${url}#it`);
});
it("rejects with the answer for the trip itself, and for a file that is no trip", async () => {
  const { fetch } = await pod({}, { [beside("a")]: await serializeReservation(beside("a"), stay) });
  await expect(readSharedTrip(fetch, beside("gone"))).rejects.toMatchObject({ status: 404 });
  await expect(readSharedTrip(fetch, beside("a"))).rejects.toBeInstanceOf(NotATripError);
  const backwards = (await serializeTrip(base)).replace("2027-01-11", "2026-01-11");
  await expect(
    readSharedTrip(
      async () => new Response(backwards, { headers: { "content-type": "text/turtle" } }),
      url,
    ),
  ).rejects.toBeInstanceOf(NotATripError);
});
it("stops when it is no longer wanted", async () => {
  const { fetch } = await pod({ reservations: [`${beside("a")}#it`] });
  const controller = new AbortController();
  const stopping: typeof globalThis.fetch = (input, init) => {
    if (String(input) === beside("a")) controller.abort();
    return fetch(input, init);
  };
  await expect(readSharedTrip(stopping, url, controller.signal)).rejects.toThrow(/abort/i);
});
it("names a booking by its file name only", () => {
  expect(bookingBeside(url, "a.ttl")).toBe(beside("a.ttl"));
  for (const name of ["", "..", ".", "a/b", "a?b", "a#b", "a\\b", "a b"])
    expect(bookingBeside(url, name)).toBeUndefined();
});
it("leaves out the tickets of a booking, which only its owner can open", async () => {
  const tickets = [{ name: "Seat 1", url: "https://alice.example/trips/tickets/one.pdf" }];
  const { fetch, asked } = await pod(
    { reservations: [`${beside("a")}#it`] },
    { [beside("a")]: await serializeReservation(beside("a"), { ...stay, tickets }) },
  );
  expect((await readSharedTrip(fetch, url)).bookings[0]).not.toHaveProperty("tickets");
  expect(asked).toEqual([url, beside("a")]);
});

it("treats metadata and addresses beyond the direct booking folder as elsewhere", async () => {
  const names = ["bad%", "x.acl", "x.meta", "x.acr", "%2eacl", "x%5cy", "x%2fz", "x%252fz"];
  const { fetch, asked } = await pod({ reservations: names.map((name) => `${beside(name)}#it`) });
  const shared = await readSharedTrip(fetch, url);
  expect(asked).toEqual([url]);
  expect(shared.elsewhere).toBe(names.length);
});
