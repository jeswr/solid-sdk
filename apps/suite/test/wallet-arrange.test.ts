// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { WalletItemData } from "@jeswr/solid-wallet";
import { expect, it } from "vitest";
import { newPositions, usualOrder } from "@/apps/wallet/lib/arrange";
import { ticketEntry } from "@/apps/wallet/lib/calendar-entry";
import { orderCards } from "@/apps/wallet/lib/card-types";

const card = (name: string, data: Partial<WalletItemData> = {}): WalletItemData => ({
  name,
  kind: "membership",
  created: new Date(0),
  modified: new Date(0),
  ...data,
});
const names = (items: readonly WalletItemData[]) => items.map(({ name }) => name).join("");
const [a, b, c, d] = ["A", "B", "C", "D"].map((name) => card(name)) as [
  WalletItemData,
  WalletItemData,
  WalletItemData,
  WalletItemData,
];
/** The cards as they are once the places are saved. */
const saved = (ordered: readonly WalletItemData[]) => {
  const places = newPositions(ordered);
  return ordered.map((item) => {
    const place = places.find((entry) => entry.item === item);
    return place ? { ...item, position: place.position } : item;
  });
};

it("gives a place only to the cards that need one", () => {
  expect(newPositions([a, b, c, d])).toEqual([]);
  expect(newPositions([c, a, b, d])).toEqual([
    { item: c, position: 1 },
    { item: a, position: 2 },
    { item: b, position: 3 },
  ]);
  expect(names(orderCards(saved([c, a, b, d])))).toBe("CABD");
});
it("keeps any order, saves nothing twice, and goes back to the usual one", () => {
  for (const order of [
    [d, c, b, a],
    [a, c, b, d],
    [b, a, d, c],
  ]) {
    const cards = saved(order);
    expect(names(orderCards([...cards].reverse()))).toBe(names(order));
    expect(newPositions(orderCards(cards))).toEqual([]);
    const usual = saved(usualOrder(cards));
    expect(names(orderCards(usual))).toBe("ABCD");
    expect(usual.every(({ position }) => position === undefined)).toBe(true);
  }
});
// The order they were just given passed for the usual one, so it was never saved.
it("tells cards of one name apart, however the list comes", () => {
  const twin = (url: string, created = 0) => ({ ...card("Gym"), url, created: new Date(created) });
  const [first, second, third] = [twin("b"), twin("c"), twin("a", 5)] as const;
  for (const list of [
    [first, second, third],
    [third, second, first],
  ])
    expect(orderCards(list)).toEqual([first, second, third]);
  expect(orderCards([card("Gym"), first]).map((item) => "url" in item)).toEqual([false, true]);
  expect(orderCards([first, card("Gym")]).map((item) => "url" in item)).toEqual([false, true]);
  expect(newPositions([second, first, third])).toEqual([
    { item: second, position: 1 },
    { item: first, position: 2 },
  ]);
});
it("puts a new card after those that have a place, and favourites always first", () => {
  const cards = saved([d, a, b, c]);
  expect(names(orderCards([...cards, card("AA")]))).toBe("DABCAA");
  const star = card("Z", { favourite: true });
  const other = card("Y", { favourite: true });
  const both = saved([star, other, d, a]);
  expect(both.map(({ position }) => position)).toEqual([1, 2, 1, 2]);
  expect(names(orderCards([...both].reverse()))).toBe("ZYDA");
});

const ticket = {
  url: "https://pod.example/wallet/t.ttl",
  etag: null,
  ...card("Night train", {
    kind: "ticket",
    identifier: "EX4Q8R",
    code: "qrCode:SECRET",
    issuerName: "Example Rail",
    expires: new Date("2027-02-03"),
  }),
};
it("puts a ticket in Calendar for its day, without its number or its code", () => {
  const entry = ticketEntry(ticket);
  expect(entry).toEqual({
    source: ticket.url,
    name: "Night train",
    start: "2027-02-03",
    description: "Example Rail",
  });
  expect(JSON.stringify(entry)).not.toMatch(/EX4Q8R|SECRET/);
});
// Calendar would move an hour with the time zone of the person; the ticket's is that of the place.
it("tells the hour in the name, as the ticket has it", () => {
  expect(ticketEntry({ ...ticket, notes: "Seat: 4A\nTime: 21:50\nGate: 3" })).toMatchObject({
    name: "Night train, 21:50",
    start: "2027-02-03",
  });
  expect(ticketEntry({ ...ticket, notes: "Departs: 2027-02-03 9:05" })?.name).toBe(
    "Night train, 9:05",
  );
  expect(ticketEntry({ ...ticket, notes: "Doors: 18:30\nCall by 17:00" })?.name).toBe(
    "Night train",
  );
});
it("has nothing for Calendar of a card that isn't for one day, or has no day", () => {
  expect(ticketEntry({ ...ticket, kind: "passport" })).toBeUndefined();
  expect(ticketEntry({ ...ticket, expires: undefined })).toBeUndefined();
});

it("leaves an impossible clock time out of the event and never exports seat, gate or other notes", () => {
  for (const time of ["24:00", "72:61", "9:72", "19:5", "20:30 B12"]) {
    expect(ticketEntry({ ...ticket, notes: `Time: ${time}\nGate: B12\nSeat: 5D` })).toEqual(
      ticketEntry(ticket),
    );
  }
});
