// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { type ReservationInput, type TripsStore, zonedTime } from "@jeswr/solid-trips";
import { ALICE, BOOKINGS, storyDates } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";

const seeds = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function ensureSample(
  session: PodSession,
  store: TripsStore,
  now = new Date(),
): Promise<void> {
  if (session.mode !== "demo") return Promise.resolve();
  const previous = seeds.get(session.fetch);
  if (previous) return previous;
  const task = seed(store, now).catch((error: unknown) => {
    seeds.delete(session.fetch);
    throw error;
  });
  seeds.set(session.fetch, task);
  return task;
}
/** Lisbon and London share a clock all year; Ghent is an hour ahead. */
async function seed(store: TripsStore, now: Date) {
  if ((await store.load()).trips.length) return;
  const { ghent, lisbon } = storyDates(now.getTime());
  const groups: {
    name: string;
    destination: string;
    dates: { start: string; end: string };
    notes: string;
    bookings: ReservationInput[];
  }[] = [
    {
      name: "A long weekend in Lisbon",
      destination: "Lisbon",
      dates: lisbon,
      notes:
        "With Maya and Bob. We split the flat three ways; the running total is in the Lisbon costs sheet.",
      bookings: [
        {
          kind: "FlightReservation",
          title: "Flight to Lisbon",
          provider: "Example Air",
          reservationNumber: BOOKINGS.flight,
          number: "EX204",
          fromCode: "LHR",
          toCode: "LIS",
          from: "London Heathrow",
          to: "Lisbon",
          start: zonedTime(`${lisbon.start}T09:30`, "Europe/Lisbon"),
          end: zonedTime(`${lisbon.start}T12:15`, "Europe/Lisbon"),
          trust: "verified",
        },
        {
          kind: "LodgingReservation",
          provider: "Example Stays",
          reservationNumber: BOOKINGS.stay,
          title: "Casa da Aurora (fictional)",
          address: "12 Example Square, Lisbon",
          start: zonedTime(`${lisbon.start}T15:00`, "Europe/Lisbon"),
          end: zonedTime(`${lisbon.end}T11:00`, "Europe/Lisbon"),
          trust: "unverified",
        },
        {
          kind: "FlightReservation",
          provider: "Example Air",
          reservationNumber: `${BOOKINGS.flight}-RETURN`,
          number: "EX205",
          fromCode: "LIS",
          toCode: "LHR",
          from: "Lisbon",
          to: "London Heathrow",
          start: zonedTime(`${lisbon.end}T17:20`, "Europe/Lisbon"),
          end: zonedTime(`${lisbon.end}T20:00`, "Europe/Lisbon"),
          trust: "verified",
        },
      ],
    },
    {
      name: "Ghent by train",
      destination: "Ghent",
      dates: ghent,
      notes: "Three days with Carol. Canals, castles and rather a lot of waffles.",
      bookings: [
        {
          kind: "TrainReservation",
          title: "Train to Ghent",
          provider: "Example Rail",
          reservationNumber: BOOKINGS.ghentTrain,
          number: "ER81",
          from: "London St Pancras",
          to: "Ghent Sint-Pieters",
          start: zonedTime(`${ghent.start}T10:00`, "Europe/London"),
          end: zonedTime(`${ghent.start}T14:05`, "Europe/Brussels"),
          trust: "verified",
        },
        {
          kind: "LodgingReservation",
          title: "Canal House Rooms (fictional)",
          provider: "Example Stays",
          reservationNumber: "STAY17",
          address: "8 Example Quay, Ghent",
          start: zonedTime(`${ghent.start}T15:00`, "Europe/Brussels"),
          end: zonedTime(`${ghent.end}T11:00`, "Europe/Brussels"),
          trust: "verified",
        },
        {
          kind: "TrainReservation",
          title: "Train home",
          provider: "Example Rail",
          reservationNumber: `${BOOKINGS.ghentTrain}-RETURN`,
          number: "ER96",
          from: "Ghent Sint-Pieters",
          to: "London St Pancras",
          start: zonedTime(`${ghent.end}T16:10`, "Europe/Brussels"),
          end: zonedTime(`${ghent.end}T19:20`, "Europe/London"),
          trust: "verified",
        },
      ],
    },
  ];
  for (const group of groups) {
    const reservations = [];
    for (const booking of group.bookings)
      reservations.push((await store.addReservation({ ...booking, underName: ALICE.name })).id);
    await store.saveTrip({
      id: `sample:${group.dates.start}`,
      name: group.name,
      destination: group.destination,
      startDate: group.dates.start,
      endDate: group.dates.end,
      notes: group.notes,
      reservations,
    });
  }
}
