// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// The whole app on a pod in memory that can fail: what a form holds must survive it.
import "./drive-ui-dom";

import { createTripsStore, type Trip, type TripsStore } from "@jeswr/solid-trips";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ store: undefined as unknown, search: "" }));
vi.stubGlobal("location", window.location);
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("DocumentFragment", window.DocumentFragment);
window.HTMLElement.prototype.scrollIntoView = () => {};
vi.mock("next/navigation", () => ({
  usePathname: () => "/trips",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session }),
}));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => h("h1", {}, children),
  AppFrame: ({ children }: { children: ReactNode }) => h("main", {}, children),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/apps/calendar/components/add-to-calendar", () => ({ AddToCalendar: () => null }));
vi.mock("../src/apps/trips/lib/data/open", () => ({
  openTrips: async () => {
    const store = mocks.store as TripsStore;
    return { store, snapshot: await store.load() };
  },
}));
const session = { webId: "https://pod.example/me", storageUrl: "https://pod.example/" };
const { TripsApp } = await import("../src/apps/trips/components/trips-app");

const lost = new Error("connection reset");
const wait = () =>
  act(async () => {
    for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const labelled = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
  ) as HTMLElement;
const press = (name: string) => click(labelled(name));
/** Radix opens a menu on Enter. */
async function choose(menu: string, item: string) {
  await key(labelled(menu), "Enter");
  await press(item);
  await wait();
}
const field = (name: string) => {
  const label = [...document.querySelectorAll("label")].find((item) => item.textContent === name);
  return document.getElementById(label?.htmlFor as string) as
    | HTMLInputElement
    | HTMLTextAreaElement;
};
async function type(name: string, value: string) {
  const input = field(name);
  await act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const dialog = () => document.querySelector("[role=dialog]");
const question = () => document.querySelector("[role=alertdialog]");
const pressEscape = () => key(document.activeElement as Element, "Escape");
const toasts = () =>
  [...document.querySelectorAll("[data-sonner-toast]")].map((item) => item.textContent);

const offers = () =>
  [
    ...document.querySelectorAll<HTMLElement>('[data-sonner-toast][data-removed="false"] button'),
  ].filter((item) => item.textContent === "Open what you typed");

let storage: StorageClient;
let pod: StorageClient;
let other: TripsStore;
let leave: () => Promise<void>;
beforeEach(async () => {
  pod = createMemoryStorage({ protocol: "solid", root: "https://pod.example/" });
  storage = { ...pod };
  const open = (client: StorageClient) =>
    createTripsStore({
      storage: client,
      protect: async () => {},
      index: { register: async () => undefined, findAll: async () => new Map() },
    });
  other = open(pod);
  await other.initialise();
  const stay = await other.addReservation({ kind: "LodgingReservation", title: "Casa Azul" });
  const trip = await other.saveTrip({
    id: "pending:one",
    name: "Lisbon",
    startDate: "2027-01-08",
    endDate: "2027-01-11",
    reservations: [stay.id],
  });
  const store = open(storage);
  await store.initialise();
  mocks.store = store;
  mocks.search = new URLSearchParams({ trip: trip.id }).toString();
  ({ unmount: leave } = await mount(h(TripsApp)));
  await wait();
});

// Escape, a click outside and the close button used to throw away what was typed.
it.each([
  ["Edit trip", () => choose("More actions for this trip", "Edit trip"), "Trip name"],
  ["Edit booking", () => choose("Actions for Casa Azul", "Edit"), "Name of the place"],
  ["Add a booking", () => choose("Add bookings", "Enter the details"), "Flight number"],
  [
    "Add from a confirmation",
    () => choose("Add bookings", "From an email or file"),
    "Confirmation email",
  ],
])("%s asks before it throws work away, and closes at once when there is none", async (title, open, name) => {
  await open();
  expect(dialog()?.textContent).toContain(title);
  await pressEscape();
  expect(dialog()).toBeNull();
  await open();
  await type(name, "Something typed");
  await pressEscape();
  expect(question()?.textContent).toMatch(/^Discard .*\?/);
  await press("Keep editing");
  expect(question()).toBeNull();
  expect(field(name).value).toBe("Something typed");
  await press("Close");
  await press("Discard");
  expect(dialog()).toBeNull();
});

it("offers Undo again after it fails, until the booking is back", async () => {
  await choose("Actions for Casa Azul", "Delete");
  expect(document.querySelector("article")).toBeNull();
  storage.create = async () => {
    throw lost;
  };
  await press("Undo");
  await wait();
  expect(toasts().join()).toContain("Couldn't put everything back.");
  expect(toasts().join()).not.toContain("is back");
  storage.create = pod.create;
  await press("Undo");
  await wait();
  expect(toasts().join()).toContain("'Casa Azul' is back");
  expect(document.querySelector("article")?.textContent).toContain("Casa Azul");
  expect((await other.load()).reservations).toHaveLength(1);
});

// A page closed before Undo had finished lost the booking for good, without a word.
it("asks before the page closes on a change that has not reached the pod", async () => {
  const asks = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(asks()).toBe(false);
  await choose("Actions for Casa Azul", "Delete");
  expect(asks()).toBe(false);
  let go = () => {};
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  storage.create = async (...args) => {
    await gate;
    return pod.create(...args);
  };
  await press("Undo");
  await wait();
  expect(document.querySelector("article")?.textContent).toContain("Casa Azul");
  expect(asks()).toBe(true);
  // Moving to another app lets it finish, so closing the page there asks too.
  await leave();
  expect(asks()).toBe(true);
  // Back in Trips, a change that is saved sooner must not end the question for the first one.
  await mount(h(TripsApp));
  await wait();
  await choose("More actions for this trip", "Archive");
  expect((await other.load()).trips[0]?.archived).toBe(true);
  expect(asks()).toBe(true);
  go();
  await wait();
  expect(asks()).toBe(false);
  expect((await other.load()).reservations).toHaveLength(1);
});

it("keeps an open form when a refresh drops its trip, and doesn't make a new trip of it", async () => {
  let refuse = () => {};
  storage.write = (url) =>
    new Promise((_, reject) => {
      refuse = () =>
        reject(new StorageError("precondition-failed", { status: 412, method: "PUT", url }));
    });
  await choose("More actions for this trip", "Archive");
  await choose("Actions for Casa Azul", "Edit");
  await type("Name of the place", "Casa Verde");
  // Meanwhile the trip and its booking are deleted on another device.
  const { trips, reservations } = await other.load();
  await other.deleteTrip(trips[0] as Trip);
  for (const item of reservations) await other.removeReservation(item);
  storage.write = pod.write;
  await act(async () => refuse());
  await wait();
  expect(document.querySelector("h1")?.textContent).toBe("Trip not found");
  expect(field("Name of the place").value).toBe("Casa Verde");
  await press("Save changes");
  expect(dialog()?.textContent).toContain("This booking isn't in your pod any more");
  expect(field("Name of the place").value).toBe("Casa Verde");
  expect((await other.load()).trips).toEqual([]);
});

// The form closes at once, so a save that was refused later lost what had been typed in it.
it("opens a form again with what was typed when it couldn't be saved", async () => {
  const offline = async () => {
    throw lost;
  };
  storage.write = offline;
  await choose("More actions for this trip", "Edit trip");
  await type("Trip name", "Lisbon with Ana");
  await type("Notes", "Bring the adapter");
  await press("Save changes");
  await wait();
  expect(dialog()).toBeNull();
  expect(toasts().join()).toContain("couldn't confirm this change reached your pod");
  // While another form is open, the offer waits.
  await choose("Actions for Casa Azul", "Edit");
  await press("Open what you typed");
  expect(dialog()?.textContent).toContain("Edit booking");
  await type("Name of the place", "Casa Verde");
  await press("Save changes");
  await wait();
  expect(offers()).toHaveLength(2);

  // The page still holds words that are nowhere else.
  const asks = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(asks()).toBe(true);
  storage.write = pod.write;
  await click(offers()[0] as HTMLElement);
  expect(dialog()?.textContent).toContain("Edit booking");
  expect(dialog()?.textContent).toContain("Here is what you typed.");
  expect(field("Name of the place").value).toBe("Casa Verde");
  await press("Save changes");
  await wait();
  await click(offers()[0] as HTMLElement);
  expect(field("Trip name").value).toBe("Lisbon with Ana");
  expect(field("Notes").value).toBe("Bring the adapter");
  // It still holds something unsaved, so closing it asks.
  await pressEscape();
  expect(question()?.textContent).toMatch(/^Discard your changes\?/);
  await press("Keep editing");
  await press("Save changes");
  await wait();
  expect(asks()).toBe(false);
  const saved = await other.load();
  expect(saved.trips[0]).toMatchObject({ name: "Lisbon with Ana", notes: "Bring the adapter" });
  expect(saved.reservations[0]?.title).toBe("Casa Verde");
});

it("opens the form for a new booking or trip again when it couldn't be added", async () => {
  storage.create = async () => {
    throw lost;
  };
  await choose("Add bookings", "Enter the details");
  await type("Flight number", "EX 9");
  await press("Add booking");
  await wait();
  storage.create = pod.create;
  await press("Open what you typed");
  expect(dialog()?.textContent).toContain("Add a booking");
  expect(field("Flight number").value).toBe("EX 9");
  await press("Add booking");
  await wait();
  expect((await other.load()).reservations.map(({ number }) => number)).toContain("EX 9");
  // The offer is this page's, and goes with it.
  storage.create = async () => {
    throw lost;
  };
  await choose("Add bookings", "Enter the details");
  await press("Add booking");
  await wait();
  expect(offers()).toHaveLength(1);
  await leave();
  await mount(h(TripsApp));
  await wait();
  expect(offers()).toHaveLength(0);
});

// Two ticks waiting for the pod used to put the notes back as this page had read them.
it("ticks the packing list without undoing what another device wrote in the notes", async () => {
  await leave();
  const checklist = "Clothes\n- [ ] Hat\n- [ ] Socks\n\nBathroom\n- [ ] Soap";
  const [trip] = (await other.load()).trips;
  const seen = await other.saveTrip({ ...(trip as Trip), notes: "Cash", checklist });
  await mount(h(TripsApp));
  await wait();
  await other.saveTrip({
    ...seen,
    notes: "Bring cash",
    checklist: `- [ ] Map\n${checklist}`,
  });
  const tick = (name: string) => {
    const label = [...document.querySelectorAll("label")].find((item) => item.textContent === name);
    return click(document.getElementById(label?.htmlFor as string) as HTMLElement);
  };
  await tick("Hat");
  await tick("Soap");
  await wait();
  const saved = {
    notes: "Bring cash",
    checklist: "- [ ] Map\nClothes\n- [x] Hat\n- [ ] Socks\n\nBathroom\n- [x] Soap",
  };
  expect((await other.load()).trips[0]).toMatchObject(saved);
  expect(toasts().join()).not.toContain("Couldn't save");
  // Editing something else about the trip leaves the list as it is.
  await choose("More actions for this trip", "Edit trip");
  await type("Trip name", "Lisboa");
  await press("Save changes");
  await wait();
  expect((await other.load()).trips[0]).toMatchObject({
    name: "Lisboa",
    ...saved,
  });
});

it("names the location and count when a deleted trip's booking is used elsewhere", async () => {
  const [trip] = (await other.load()).trips;
  if (!trip) throw new Error("Expected an open trip");
  await other.saveTrip({ ...trip, id: "pending:again", name: "Faro", etag: undefined });
  await choose("More actions for this trip", "Delete");
  const kept = [...document.querySelectorAll("[role=status]")].find((item) =>
    item.textContent?.includes("Kept 1 booking"),
  );
  expect(kept?.textContent).toContain("Lisbon");
  expect(kept?.textContent).toContain("trips/reservations");
  expect(kept?.textContent).toContain("Drive");
  expect(labelled("Delete Casa Azul")).toBeUndefined();
  expect((await other.load()).reservations).toHaveLength(1);
  await press("Dismiss");
  expect(document.body.textContent).not.toContain("Kept 1 booking");
});

it("shows the exact unused booking and confirms before cleanup", async () => {
  const store = mocks.store as TripsStore;
  const [trip] = (await other.load()).trips;
  if (!trip) throw new Error("Expected an open trip");
  const readers = store.readers;
  vi.spyOn(store, "readers").mockImplementation((id) =>
    id === trip.id ? { people: ["another"], editors: ["another"], link: false } : readers(id),
  );
  vi.spyOn(store, "bookingLinks").mockResolvedValue({ trips: new Map(), complete: true });
  await choose("More actions for this trip", "Delete");
  expect(document.body.textContent).toContain("Kept 1 booking");
  await press("Delete Casa Azul");
  expect(question()?.textContent).toContain("Casa Azul");
  await press("Keep booking");
  expect((await other.load()).reservations).toHaveLength(1);
  await press("Delete Casa Azul");
  await press("Delete booking");
  await wait();
  expect((await other.load()).reservations).toEqual([]);
  expect(document.body.textContent).not.toContain("Kept 1 booking");
});

it("offers Undo immediately and doesn't announce a deletion that was refused", async () => {
  const reply = Promise.withResolvers<void>();
  vi.spyOn(mocks.store as TripsStore, "deleteTrip").mockImplementationOnce(
    async () => reply.promise,
  );
  await choose("More actions for this trip", "Delete");
  const pending = toasts().join();
  const undo = labelled("Undo");
  await act(async () => reply.reject(new Error("refused")));
  await wait();
  expect(undo).toBeDefined();
  expect(pending).not.toContain("Deleted 'Lisbon'");
  expect(toasts().join()).not.toContain("Deleted 'Lisbon'");
  expect(toasts().join()).toContain("Couldn't save this change");
  expect((await other.load()).trips).toHaveLength(1);
});
