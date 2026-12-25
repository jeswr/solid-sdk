// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { Reservation, Trip } from "@jeswr/solid-trips";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Itinerary } from "../src/apps/trips/components/itinerary";

const trip: Trip = {
  id: "t",
  name: "Porto",
  startDate: "2027-03-01",
  endDate: "2027-03-05",
  notes: "Bring cash\n\n- [ ] Passport\n- [x] Charger",
  reservations: ["f", "h", "d", "e"],
};
const flight: Reservation = {
  id: "f",
  kind: "FlightReservation",
  title: "Flight out",
  start: "2027-03-01T08:00:00Z",
  end: "2027-03-01T10:00:00Z",
};
const hotel: Reservation = {
  id: "h",
  kind: "LodgingReservation",
  title: "Casa",
  address: "1 Rua",
  reservationNumber: "STAY1",
  start: "2027-03-01T15:00:00Z",
  end: "2027-03-05T11:00:00Z",
};
const dinner: Reservation = {
  id: "d",
  kind: "FoodEstablishmentReservation",
  title: "Dinner",
  start: "2027-03-03T19:00:00Z",
};
const late: Reservation = {
  ...dinner,
  id: "e",
  title: "Forgotten lunch",
  start: "2027-03-02T12:00:00Z",
};

const host = document.createElement("div");
document.body.append(host);
let root: Root;
beforeEach(() => {
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));
const now = new Date("2027-03-03T09:00:00Z");
const show = (bookings: Reservation[], at = now, extra: object = {}) =>
  act(() =>
    root.render(<Itinerary trip={trip} bookings={bookings} now={at} add={() => {}} {...extra} />),
  );
const fold = () => host.querySelector<HTMLButtonElement>(".tr-earlier");

it("begins with today while a trip is under way, with the days before one press away", async () => {
  await show([flight, hotel, dinner]);
  expect(fold()?.textContent).toBe("2 earlier days");
  expect(fold()?.getAttribute("aria-expanded")).toBe("false");
  const today = host.querySelector(".tr-days > section");
  expect(today?.querySelector("h2")?.textContent).toMatch(/3 March|March 3/);
  // Where to go back to tonight, which was booked for an earlier day.
  expect(today?.textContent).toContain("Staying at Casa");
  expect(today?.textContent).toContain("1 Rua");
  expect(today?.querySelector('[aria-label="Copy confirmation STAY1"]')).not.toBeNull();
  await act(() => fold()?.click());
  expect(host.querySelector(".tr-earlier-days")?.hasAttribute("data-folded")).toBe(false);
});
it("opens the days before when something is added to them", async () => {
  await show([flight, dinner]);
  await show([flight, dinner, late]);
  expect(fold()?.getAttribute("aria-expanded")).toBe("true");
});
it("never folds away a journey that is still under way", async () => {
  await show([{ ...flight, start: "2027-03-02T22:00:00Z", end: "2027-03-03T12:00:00Z" }, dinner]);
  expect(fold()?.textContent).toBe("1 earlier day");
  expect(host.querySelector(".tr-jump")?.textContent).toContain("Now");
});
it("shows every day before the trip and after it", async () => {
  for (const at of ["2027-02-20T09:00:00Z", "2027-03-20T09:00:00Z"]) {
    await show([flight, dinner], new Date(at));
    expect(fold()).toBeNull();
    expect(host.querySelectorAll(".tr-day")).toHaveLength(5);
  }
});
it("ticks, adds and removes what to pack without touching the other notes", async () => {
  let words: Pick<Trip, "notes" | "checklist"> = trip;
  function Editable() {
    const [value, setValue] = useState<typeof words>(trip);
    words = value;
    return (
      <Itinerary
        trip={{ ...trip, ...value }}
        bookings={[]}
        now={now}
        write={(change) => setValue(change({ ...trip, ...value }))}
      />
    );
  }
  await act(() => root.render(<Editable />));
  expect(host.querySelector(".tr-notes")?.textContent).toBe("Bring cash");
  const list = host.querySelector(".tr-packing") as HTMLElement;
  expect(list.querySelector("summary")?.textContent).toContain("1 of 2 packed");
  await act(() => list.querySelector<HTMLButtonElement>('[role="checkbox"]')?.click());
  expect(list.querySelector("summary")?.textContent).toContain("All packed");
  const input = list.querySelector("input[enterkeyhint]") as HTMLInputElement;
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(paste, { clipboardData: { getData: () => "Socks\nHat" } });
  await act(() => input.dispatchEvent(paste));
  // This list is kept among the notes, and stays there.
  expect(words.notes).toBe(
    "Bring cash\n\n- [x] Passport\n- [x] Charger\n- [ ] Socks\n- [ ] Hat",
  );
  expect(words.checklist).toBeUndefined();
  await act(() => list.querySelector<HTMLButtonElement>('[aria-label="Remove Socks"]')?.click());
  expect(words.notes).toBe("Bring cash\n\n- [x] Passport\n- [x] Charger\n- [ ] Hat");
});
it("lets a reader see the packing list and not change it", async () => {
  await show([flight]);
  const list = host.querySelector(".tr-packing") as HTMLElement;
  expect(list.textContent).toContain("Passport");
  expect(list.querySelector("form")).toBeNull();
  expect(list.querySelector('[role="checkbox"]')?.hasAttribute("disabled")).toBe(true);
});
it("adds up what the trip costs, each currency by itself", async () => {
  const priced = (item: Reservation, price: number, currency: string) => ({
    ...item,
    price,
    currency,
  });
  await show([flight, hotel, dinner]);
  expect(host.querySelector(".tr-cost")).toBeNull();
  await show([
    priced(flight, 120.1, "EUR"),
    priced(hotel, 200.2, "EUR"),
    priced(late, 30, "GBP"),
    dinner,
  ]);
  const cost = host.querySelector(".tr-cost")?.textContent;
  expect(cost).toMatch(/^Cost so far .*320\.30.* \+ .*30 for 3 of 4 bookings$/);
});
it("shows a booking's cost and notes, and what has no date yet with a way to add more", async () => {
  const idea: Reservation = {
    id: "h",
    kind: "EventReservation",
    title: "Tile museum",
    price: 8,
    currency: "EUR",
    notes: "Free on Sundays: https://example.org/tiles",
  };
  let added = 0;
  await show([idea], now, { addIdea: () => added++ });
  const undated = host.querySelector('[aria-label="No date yet"]') as HTMLElement;
  expect(undated.textContent).toContain("€8");
  expect(undated.querySelector("a[href='https://example.org/tiles']")).not.toBeNull();
  await act(() =>
    undated
      .querySelector<HTMLButtonElement>('[aria-label="Add something without a date"]')
      ?.click(),
  );
  expect(added).toBe(1);
});
